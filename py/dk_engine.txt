"""Motor econométrico do Beta, da Data Kapital (versão 0.3).

Corre no navegador, através do Pyodide, ou em Python normal. Todas as funções
devolvem dicionários serializáveis em JSON. O copiloto de IA só pode citar números
que este motor calcula: cada resultado traz um dicionário "factos" para a verificação.

Cada resultado tem duas camadas: o resumo (métricas, quadro principal, diagnósticos e
gráficos) e o detalhe estatístico ("detalhe"), com hipóteses, valores críticos, quadros
completos e a saída original dos estimadores, para quem quer ver tudo.
"""
import io
import json
import math
import re
import unicodedata
import warnings

import numpy as np
import pandas as pd
import statsmodels.api as sm
from scipy import stats
from statsmodels.stats.diagnostic import (acorr_breusch_godfrey, acorr_ljungbox, breaks_cusumolsresid,
                                          het_breuschpagan, lilliefors, linear_reset)
from statsmodels.stats.outliers_influence import variance_inflation_factor
from statsmodels.stats.stattools import durbin_watson, jarque_bera
from statsmodels.tsa.api import VAR
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.filters.hp_filter import hpfilter
from statsmodels.tsa.stattools import acf, adfuller, coint, kpss, pacf, zivot_andrews

VERSAO = "0.4.1"
DADOS = {}  # nome -> {"df": DataFrame, "meta": dict}
NOMES_TEMPO = {"ano", "year", "data", "date", "periodo", "período", "trimestre",
               "quarter", "mes", "mês", "month", "t", "tempo"}
PERIODOS = {"anual": 1, "trimestral": 4, "mensal": 12}
LAMBDA_HP = {"anual": 100, "trimestral": 1600, "mensal": 14400}
ALTERNATIVAS = {"bilateral": "two-sided", "maior": "greater", "menor": "less"}


class ErroMotor(Exception):
    """Erro previsto, com mensagem pronta para o utilizador."""


# ----------------------------------------------------------------- utilitários
def _num(x, nd=12):
    try:
        x = float(x)
    except (TypeError, ValueError):
        return None
    if math.isnan(x) or math.isinf(x):
        return None
    return 0.0 if x == 0 else float(f"{x:.{nd}g}")


def _limpar(obj):
    """Converte tipos do NumPy e NaN para JSON."""
    if isinstance(obj, dict):
        return {str(k): _limpar(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_limpar(v) for v in obj]
    if isinstance(obj, (np.integer,)):
        return int(obj)
    if isinstance(obj, (float, np.floating)):
        return _num(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    if isinstance(obj, np.ndarray):
        return _limpar(obj.tolist())
    return obj


def _conjunto(nome):
    if nome not in DADOS:
        raise ErroMotor("Não há dados carregados com esse nome. Carregue um conjunto de dados primeiro.")
    return DADOS[nome]["df"], DADOS[nome]["meta"]


def _rotulos(df, meta):
    t = meta.get("tempo")
    if t and t in df.columns:
        return [_rotulo(v) for v in df[t].tolist()]
    pn = meta.get("painel")
    if pn and pn["id"] in df.columns and pn["tempo"] in df.columns:
        return [f"{a} {_rotulo(b)}" for a, b in zip(df[pn["id"]].tolist(), df[pn["tempo"]].tolist())]
    ident = meta.get("id")
    if ident and ident in df.columns:
        return [str(v) for v in df[ident].tolist()]
    return [str(j + 1) for j in range(len(df))]


def _temporal(meta):
    return bool(meta.get("tempo"))


def _estrutura(meta):
    if meta.get("tempo"):
        return "temporal"
    if meta.get("painel"):
        return "painel"
    return "seccional" if meta.get("id") else "simples"


def _rotulo(v):
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)


def _frequencia(rot):
    amostra = [r for r in rot[:24] if r]
    if not amostra:
        return None
    if all(re.fullmatch(r"\d{4}", r) for r in amostra):
        return "anual"
    if all(re.fullmatch(r"\d{4}\s*[TtQq]\d", r) for r in amostra):
        return "trimestral"
    if all(re.fullmatch(r"\d{4}-\d{1,2}", r) for r in amostra):
        return "mensal"
    return None


def _numerica(df, col):
    if col not in df.columns:
        raise ErroMotor(f"A variável «{col}» não existe neste conjunto de dados.")
    s = df[col]
    if not pd.api.types.is_numeric_dtype(s):
        raise ErroMotor(f"A variável «{col}» não é numérica.")
    return s.astype(float)


def _janela(rot, amostra):
    """Índices [i0, i1) da amostra escolhida pelos rótulos de tempo."""
    if not amostra:
        return 0, len(rot)
    ini, fim = amostra.get("inicio"), amostra.get("fim")
    i0 = rot.index(str(ini)) if ini not in (None, "") and str(ini) in rot else 0
    i1 = rot.index(str(fim)) + 1 if fim not in (None, "") and str(fim) in rot else len(rot)
    if i0 >= i1:
        raise ErroMotor("O início da amostra tem de ser anterior ao fim.")
    return i0, i1


def _quadro(df, cols, amostra=None):
    """Selecciona colunas numéricas, aplica a amostra e retira observações incompletas."""
    d0, meta = df
    rot = _rotulos(d0, meta)
    i0, i1 = _janela(rot, amostra)
    d = pd.DataFrame({c: _numerica(d0, c) for c in cols})
    d["__rot__"] = rot
    d = d.iloc[i0:i1].dropna(subset=cols)
    return d[cols], d["__rot__"].tolist()


def _sig(p):
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return ""
    return "***" if p < 0.01 else "**" if p < 0.05 else "*" if p < 0.1 else ""


def _estado(p, limiar=0.05, mau_se_baixo=True):
    if p is None:
        return "info"
    if mau_se_baixo:
        return "atencao" if p < limiar else "ok"
    return "ok" if p < limiar else "atencao"


def _pct(alfa):
    return f"{alfa * 100:g}%".replace(".", ",")


def _decisao(p, alfa=0.05):
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return "—"
    return f"Rejeita-se H0 a {_pct(alfa)}" if p < alfa else f"Não se rejeita H0 a {_pct(alfa)}"


def _rot_futuros(rotulos, passos):
    if not rotulos:
        return [f"t+{i}" for i in range(1, passos + 1)]
    ult = rotulos[-1]
    if re.fullmatch(r"(\d{4})", ult):
        return [str(int(ult) + i) for i in range(1, passos + 1)]
    m = re.fullmatch(r"(\d{4})\s*[TtQq](\d)", ult)
    if m:
        a, q = int(m.group(1)), int(m.group(2))
        out = []
        for _ in range(passos):
            q += 1
            if q > 4:
                a, q = a + 1, 1
            out.append(f"{a}T{q}")
        return out
    m = re.fullmatch(r"(\d{4})-(\d{1,2})", ult)
    if m:
        a, mm = int(m.group(1)), int(m.group(2))
        out = []
        for _ in range(passos):
            mm += 1
            if mm > 12:
                a, mm = a + 1, 1
            out.append(f"{a}-{mm:02d}")
        return out
    return [f"{ult}+{i}" for i in range(1, passos + 1)]


def _estat(x):
    """Estatísticas descritivas completas de uma série sem valores em falta."""
    n = len(x)
    media, dp = x.mean(), x.std()
    ep = dp / math.sqrt(n)
    tcrit = stats.t.ppf(0.975, n - 1)
    q1, q3 = x.quantile(0.25), x.quantile(0.75)
    return {"n": n, "media": media, "ep_media": ep, "ic_inf": media - tcrit * ep, "ic_sup": media + tcrit * ep,
            "mediana": x.median(), "dp": dp, "variancia": x.var(), "cv": 100 * dp / abs(media) if media else None,
            "min": x.min(), "q1": q1, "q3": q3, "max": x.max(), "amplitude": x.max() - x.min(), "aiq": q3 - q1,
            "assimetria": x.skew(), "curtose": x.kurt()}


def _histograma(x, titulo, fonte, refs=None):
    n = len(x)
    k = int(min(20, max(5, math.ceil(math.log2(n) + 1))))
    cont, lim = np.histogram(x, bins=k)
    return {"tipo": "histograma", "titulo": titulo, "fonte": fonte,
            "classes": [{"de": lim[i], "ate": lim[i + 1], "n": int(cont[i])} for i in range(k)],
            "referencias": refs or []}


def _caixa(nome, x):
    q1, med, q3 = np.percentile(x, [25, 50, 75])
    aiq = q3 - q1
    lo, hi = q1 - 1.5 * aiq, q3 + 1.5 * aiq
    dentro = x[(x >= lo) & (x <= hi)]
    return {"nome": nome, "q1": q1, "mediana": med, "q3": q3, "media": float(np.mean(x)), "n": int(len(x)),
            "min": float(dentro.min()) if len(dentro) else float(x.min()),
            "max": float(dentro.max()) if len(dentro) else float(x.max()),
            "atipicos": [float(v) for v in x[(x < lo) | (x > hi)]][:30]}


def _dispersao(x, y, nx, ny, titulo, fonte, rotulos=None, rotular=False):
    x, y = np.asarray(x, float), np.asarray(y, float)
    b, a = np.polyfit(x, y, 1) if len(x) > 2 else (None, None)
    return {"tipo": "dispersao", "titulo": titulo, "x_nome": nx, "y_nome": ny, "fonte": fonte,
            "pontos": [[float(u), float(v)] for u, v in zip(x, y)], "rotulos": rotulos, "rotular": bool(rotular and rotulos),
            "reta": {"a": a, "b": b} if b is not None else None}


def _qq(x, titulo, fonte):
    (teor, ordem), (b, a, _) = stats.probplot(x, dist="norm")
    return {"tipo": "dispersao", "titulo": titulo, "x_nome": "Quantis teóricos da normal", "y_nome": "Quantis da amostra",
            "fonte": fonte, "pontos": [[float(u), float(v)] for u, v in zip(teor, ordem)], "reta": {"a": a, "b": b}}


def _correlograma(serie, titulo, fonte, parcial=False):
    n = len(serie)
    nl = int(max(4, min(16, n // 3)))
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        v = (pacf(serie, nlags=nl, method="ywm") if parcial else acf(serie, nlags=nl, fft=False))[1:]
    return {"tipo": "barras", "titulo": titulo, "x": [str(i) for i in range(1, nl + 1)], "valores": list(v),
            "faixa": 1.96 / math.sqrt(n), "fonte": fonte,
            "nota": "Barras fora das linhas tracejadas (±1,96/√N) indicam autocorrelação significativa a 5%."}


def _secao_quadro(titulo, colunas, linhas, formatos=None, notas=None, formatos_linhas=None):
    q = {"colunas": colunas, "linhas": linhas, "formatos": formatos or ["txt"] + ["num"] * (len(colunas) - 1)}
    if notas:
        q["notas"] = notas
    if formatos_linhas:
        q["formatos_linhas"] = formatos_linhas
    return {"titulo": titulo, "tipo": "quadro", "quadro": q}


def _secao_texto(titulo, texto, nota=None):
    return {"titulo": titulo, "tipo": "texto", "texto": texto, "nota": nota}


def _secao_nota(titulo, paragrafos):
    return {"titulo": titulo, "tipo": "nota", "paragrafos": paragrafos}


def _secao_grafico(grafico):
    return {"titulo": grafico.get("titulo", ""), "tipo": "grafico", "grafico": grafico}


# ----------------------------------------------------------------- código
def _codigo_transf(nova, t):
    v, k, lag = t.get("de"), t["tipo"], int(t.get("lag", 1) or 1)
    x = f'dados["{v}"]'
    regras = {
        "log": f"np.log({x})", "diff": f"{x}.diff({lag})", "diff2": f"{x}.diff().diff()",
        "dlog": f"100 * np.log({x}).diff()", "pct": f"100 * ({x} / {x}.shift({lag}) - 1)",
        "homologa": f"100 * ({x} / {x}.shift({lag}) - 1)", "lag": f"{x}.shift({lag})", "quadrado": f"{x} ** 2",
        "raiz": f"np.sqrt({x})", "inverso": f"1 / {x}", "padronizar": f"({x} - {x}.mean()) / {x}.std()",
        "indice": f"100 * {x} / {x}.dropna().iloc[0]", "mm": f"{x}.rolling({lag}).mean()",
    }
    if k in regras:
        return [f'dados["{nova}"] = {regras[k]}']
    if k in ("hp_ciclo", "hp_tendencia"):
        parte = 0 if k == "hp_ciclo" else 1
        return ["from statsmodels.tsa.filters.hp_filter import hpfilter",
                f'dados["{nova}"] = hpfilter({x}.dropna(), lamb={t.get("lambda", 1600)})[{parte}]']
    if k == "tendencia":
        return [f'dados["{nova}"] = np.arange(1, len(dados) + 1)']
    if k == "dummy":
        return [f'dados["{nova}"] = 0', f'dados.loc[{t["i0"]}:{t["i1"] - 1}, "{nova}"] = 1  # {t["inicio"]} a {t["fim"]}']
    if k == "sazonal":
        return [f'dados["{nova}"] = (np.arange(len(dados)) % {t["periodo"]} == {t["posicao"]}).astype(int)']
    return []


def _codigo_base(nome, amostra=None):
    df, meta = _conjunto(nome)
    linhas = ["import numpy as np", "import pandas as pd", "import statsmodels.api as sm",
              f'dados = pd.read_csv("{meta.get("ficheiro", "dados.csv")}")  # exportado da app DK']
    for nova, t in meta.get("derivadas", {}).items():
        for linha in _codigo_transf(nova, t):
            if not (linha.startswith("from ") and linha in linhas):
                linhas.append(linha)
    if amostra:
        i0, i1 = _janela(_rotulos(df, meta), amostra)
        if i0 > 0 or i1 < len(df):
            linhas.append(f"dados = dados.iloc[{i0}:{i1}]  # amostra {amostra.get('inicio') or ''} a {amostra.get('fim') or ''}")
    return linhas


# ----------------------------------------------------------------------- dados
def _converter(s):
    if pd.api.types.is_numeric_dtype(s):
        return s.astype(float), True
    txt = s.astype(str).str.strip().replace({"": None, "nan": None, "NaN": None, "-": None, "..": None, "…": None})
    nao_vazios = txt.dropna()
    if nao_vazios.empty:
        return s, False
    limpo = nao_vazios.str.replace(" ", "", regex=False).str.replace(" ", "", regex=False)
    limpo = limpo.str.replace("%", "", regex=False)
    virg = limpo.str.contains(r"\d,\d", regex=True).mean() > 0.5
    if virg:
        limpo = limpo.str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
    conv = pd.to_numeric(limpo, errors="coerce")
    if conv.notna().mean() >= 0.9:
        base = txt.str.replace(" ", "", regex=False).str.replace(" ", "", regex=False).str.replace("%", "", regex=False)
        if virg:
            base = base.str.replace(".", "", regex=False).str.replace(",", ".", regex=False)
        return pd.to_numeric(base, errors="coerce").astype(float), True
    return s, False


def _detectar_tempo(df):
    for c in df.columns:
        if str(c).strip().lower() in NOMES_TEMPO:
            return c
    for c in df.columns[:2]:
        s = df[c]
        if pd.api.types.is_numeric_dtype(s) and s.notna().all():
            v = s.values
            if np.all(v == np.round(v)) and v.min() >= 1800 and v.max() <= 2100 and np.all(np.diff(v) > 0):
                return c
        elif (pd.api.types.is_string_dtype(s) or s.dtype == object) and \
                s.astype(str).str.fullmatch(r"\d{4}(\s*[TtQq]\d|-\d{1,2})?").mean() > 0.9:
            return c
    return None


def _sem_tempo(meta, metodo):
    est = _estrutura(meta)
    if est == "painel":
        o_que = "um painel, com várias unidades em cada período"
    elif est == "seccional":
        o_que = f"um corte transversal ({_unidades(meta, 2, True)} num mesmo momento)"
    else:
        o_que = "um conjunto sem uma coluna de tempo reconhecida"
    return (f"{metodo} aplica-se a séries temporais, ordenadas no tempo, e este conjunto é {o_que}. "
            "Use a análise descritiva, a inferência e a regressão, ou escolha um conjunto com uma coluna de tempo (ano, trimestre ou mês).")


def _detectar_id(df, com=None):
    """Primeira coluna de texto que identifica cada linha (sozinha ou, num painel, com a coluna de tempo)."""
    for c in df.columns:
        s = df[c]
        if c == com or pd.api.types.is_numeric_dtype(s) or s.isna().any():
            continue
        chave = s.astype(str).str.strip()
        if com is not None:
            chave = chave + "|" + df[com].astype(str)
        if not chave.duplicated().any():
            return c
    return None


def carregar_csv(nome, texto, fonte=None, ficheiro=None):
    if not texto or not texto.strip():
        raise ErroMotor("O ficheiro está vazio.")
    amostra = texto[:20000]
    primeira = amostra.splitlines()[0] if amostra.splitlines() else ""
    contagem = {s: primeira.count(s) for s in [";", "\t", ",", "|"]}
    sep = max(contagem, key=contagem.get) if max(contagem.values()) > 0 else ","
    try:
        df = pd.read_csv(io.StringIO(texto), sep=sep, dtype=str, keep_default_na=False, skipinitialspace=True)
    except Exception as e:  # noqa: BLE001
        raise ErroMotor(f"Não foi possível ler o ficheiro como tabela: {e}") from e
    df.columns = [str(c).strip() or f"coluna_{i + 1}" for i, c in enumerate(df.columns)]
    if df.columns.duplicated().any():
        raise ErroMotor("Há colunas com o mesmo nome. Renomeie-as antes de carregar.")
    for c in df.columns:
        conv, ok = _converter(df[c])
        if ok:
            df[c] = conv
        else:
            df[c] = df[c].astype(object).where(df[c].astype(str).str.strip() != "", None)
    if len(df) < 3:
        raise ErroMotor("O conjunto de dados tem menos de três linhas.")
    meta = {"fonte": fonte, "ficheiro": ficheiro or f"{nome}.csv", "derivadas": {}}
    meta["tempo"] = _detectar_tempo(df)
    t = meta["tempo"]
    if t and df[t].dropna().duplicated().any():
        # o mesmo período repete-se: é um painel (unidades × tempo) e não uma série temporal
        meta["tempo"] = None
        ident = _detectar_id(df, com=t)
        if ident:
            meta["painel"] = {"id": ident, "tempo": t}
            meta["id"] = ident
    elif not t:
        meta["id"] = _detectar_id(df)
    DADOS[nome] = {"df": df, "meta": meta}
    return resumo(nome)


def resumo(nome):
    df, meta = _conjunto(nome)
    cols = []
    for c in df.columns:
        s = df[c]
        if c == meta.get("tempo") or (meta.get("painel") and c == meta["painel"]["tempo"]):
            tipo = "tempo"
        elif pd.api.types.is_numeric_dtype(s):
            tipo = "numérica"
        else:
            tipo = "texto"
        info = {"nome": c, "tipo": tipo, "n": int(s.notna().sum()), "em_falta": int(s.isna().sum()),
                "derivada": c in meta.get("derivadas", {}), "numerica": bool(pd.api.types.is_numeric_dtype(s))}
        if info["derivada"]:
            info["origem"] = meta["derivadas"][c]
        if tipo == "numérica" and s.notna().any():
            info.update(media=_num(s.mean()), dp=_num(s.std()), min=_num(s.min()), max=_num(s.max()))
            vals = s.astype(float).values
            if len(vals) > 72:
                vals = vals[np.linspace(0, len(vals) - 1, 72).round().astype(int)]
            info["spark"] = [None if math.isnan(v) else float(f"{v:.6g}") for v in vals]
        if tipo == "texto":
            info["categorias"] = int(s.dropna().nunique())
            if c == meta.get("id") and not meta.get("painel"):
                info["identificador"] = True
        cols.append(info)
    rot = _rotulos(df, meta)
    previa = df.head(40).astype(object).where(df.head(40).notna(), None).values.tolist()
    return _limpar({"nome": nome, "linhas": int(len(df)), "colunas": cols, "tempo": meta.get("tempo"),
                    "inicio": rot[0] if rot else None, "fim": rot[-1] if rot else None,
                    "frequencia": _frequencia(rot) if meta.get("tempo") else None,
                    "rotulos": rot if meta.get("tempo") else None,
                    "estrutura": _estrutura(meta), "id": meta.get("id"),
                    "painel": ({**meta["painel"], "unidades": int(df[meta["painel"]["id"]].nunique()),
                                "periodos": int(df[meta["painel"]["tempo"]].nunique()),
                                "inicio": _rotulo(df[meta["painel"]["tempo"]].min()), "fim": _rotulo(df[meta["painel"]["tempo"]].max())}
                               if meta.get("painel") else None),
                    "fonte": meta.get("fonte"), "previa": {"colunas": list(df.columns), "linhas": previa}})


def resumo_ia(nome):
    """Resumo sem dados brutos, para o copiloto."""
    r = resumo(nome)
    return {"conjunto": nome, "observacoes": r["linhas"], "periodo": [r["inicio"], r["fim"]] if r["tempo"] else None,
            "estrutura": r["estrutura"], "identificador": r["id"], "painel": r["painel"],
            "frequencia": r["frequencia"], "variavel_tempo": r["tempo"], "fonte": r["fonte"],
            "variaveis": [{k: v for k, v in c.items() if k in ("nome", "tipo", "n", "media", "dp", "min", "max", "origem", "categorias")}
                          for c in r["colunas"]]}


NOMES_TRANSF = {"log": "log_{v}", "diff": "d_{v}", "diff2": "d2_{v}", "dlog": "cresc_{v}", "pct": "var_{v}",
                "homologa": "vh_{v}", "lag": "{v}_l{k}", "quadrado": "quad_{v}", "raiz": "raiz_{v}", "inverso": "inv_{v}",
                "padronizar": "z_{v}", "indice": "ind_{v}", "hp_ciclo": "ciclo_{v}", "hp_tendencia": "tend_{v}",
                "mm": "mm{k}_{v}"}


def _aplicar(s, tipo, k, freq):
    """Devolve a série transformada e informação adicional para o registo."""
    extra = {}
    positivos = (s.dropna() > 0).all()
    if tipo == "log":
        if not positivos:
            raise ErroMotor("O logaritmo exige valores estritamente positivos.")
        out = np.log(s)
    elif tipo == "diff":
        out = s.diff(k)
    elif tipo == "diff2":
        out = s.diff().diff()
    elif tipo == "dlog":
        if not positivos:
            raise ErroMotor("A taxa de crescimento logarítmica exige valores estritamente positivos.")
        out = 100 * np.log(s).diff()
    elif tipo == "pct":
        out = 100 * (s / s.shift(k) - 1)
    elif tipo == "homologa":
        if freq not in ("trimestral", "mensal"):
            raise ErroMotor("A variação homóloga aplica-se a dados trimestrais ou mensais. Em dados anuais, use a variação percentual.")
        k = PERIODOS[freq]
        out = 100 * (s / s.shift(k) - 1)
    elif tipo == "lag":
        out = s.shift(k)
    elif tipo == "quadrado":
        out = s ** 2
    elif tipo == "raiz":
        if (s.dropna() < 0).any():
            raise ErroMotor("A raiz quadrada exige valores não negativos.")
        out = np.sqrt(s)
    elif tipo == "inverso":
        if (s.dropna() == 0).any():
            raise ErroMotor("O inverso não está definido quando há valores iguais a zero.")
        out = 1 / s
    elif tipo == "padronizar":
        out = (s - s.mean()) / s.std()
    elif tipo == "indice":
        base = s.dropna()
        if base.empty or base.iloc[0] == 0:
            raise ErroMotor("O índice precisa de uma primeira observação diferente de zero.")
        out = 100 * s / base.iloc[0]
    elif tipo in ("hp_ciclo", "hp_tendencia"):
        x = s.dropna()
        if len(x) < 8:
            raise ErroMotor("O filtro de Hodrick-Prescott precisa de pelo menos 8 observações.")
        lam = LAMBDA_HP.get(freq, 1600)
        ciclo, tend = hpfilter(x, lamb=lam)
        out = (ciclo if tipo == "hp_ciclo" else tend).reindex(s.index)
        extra["lambda"] = lam
    elif tipo == "mm":
        k = max(2, k)
        out = s.rolling(k).mean()
    else:
        raise ErroMotor("Transformação desconhecida.")
    return out, k, extra


def _criar(df, meta, variavel, tipo, lag=1, novo=None):
    s = _numerica(df, variavel)
    k = int(lag or 1)
    freq = _frequencia(_rotulos(df, meta)) if meta.get("tempo") else None
    out, k, extra = _aplicar(s, tipo, k, freq)
    padrao = NOMES_TRANSF[tipo].format(v=variavel, k=k)
    novo = (novo or padrao).strip()
    if novo in df.columns and novo not in meta["derivadas"]:
        raise ErroMotor(f"Já existe uma variável chamada «{novo}».")
    df[novo] = out
    meta["derivadas"][novo] = {"de": variavel, "tipo": tipo, "lag": k, **extra}
    return novo


def transformar(nome, variavel, tipo, lag=1, novo=None):
    df, meta = _conjunto(nome)
    criada = _criar(df, meta, variavel, tipo, lag, novo)
    r = resumo(nome)
    r["criada"] = criada
    return r


def preparar(nome, pedidos):
    """Garante as variáveis transformadas pedidas numa estimação e devolve os seus nomes.

    pedidos: lista de {"variavel": x, "transf": "nivel" | "log" | "lag:2" | ...}."""
    df, meta = _conjunto(nome)
    nomes = []
    for p in pedidos or []:
        v, t = p.get("variavel"), (p.get("transf") or "nivel")
        if t == "nivel":
            _numerica(df, v)
            nomes.append(v)
            continue
        tipo, _, k = t.partition(":")
        k = int(k) if k else int(p.get("lag") or 1)
        if tipo not in NOMES_TRANSF:
            raise ErroMotor("Transformação desconhecida.")
        existente = next((n for n, i in meta["derivadas"].items()
                          if i.get("de") == v and i["tipo"] == tipo and int(i.get("lag", 1)) == (k if tipo in ("diff", "lag", "pct", "mm") else int(i.get("lag", 1)))), None)
        nomes.append(existente or _criar(df, meta, v, tipo, k))
    r = resumo(nome)
    r["nomes"] = nomes
    return r


def criar_especial(nome, tipo, inicio=None, fim=None, novo=None):
    """Variáveis construídas: tendência linear, variável binária (dummy) de período e dummies sazonais."""
    df, meta = _conjunto(nome)
    rot = _rotulos(df, meta)
    criadas = []
    if tipo == "tendencia":
        novo = novo or ("tendencia" if "tendencia" not in df.columns or "tendencia" in meta["derivadas"] else "tendencia_linear")
        df[novo] = np.arange(1, len(df) + 1, dtype=float)
        meta["derivadas"][novo] = {"de": None, "tipo": "tendencia"}
        criadas.append(novo)
    elif tipo == "dummy":
        i0, i1 = _janela(rot, {"inicio": inicio, "fim": fim})
        novo = novo or re.sub(r"[^\w]", "_", f"dummy_{rot[i0]}" if i1 - i0 == 1 and not meta.get("tempo") else f"dummy_{rot[i0]}_{rot[i1 - 1]}")
        v = np.zeros(len(df))
        v[i0:i1] = 1
        df[novo] = v
        meta["derivadas"][novo] = {"de": None, "tipo": "dummy", "inicio": rot[i0], "fim": rot[i1 - 1], "i0": i0, "i1": i1}
        criadas.append(novo)
    elif tipo == "sazonal":
        freq = _frequencia(rot) if meta.get("tempo") else None
        if freq not in ("trimestral", "mensal"):
            raise ErroMotor("As dummies sazonais aplicam-se a dados trimestrais ou mensais.")
        per = PERIODOS[freq]
        if freq == "trimestral":
            pos0 = int(re.fullmatch(r"\d{4}\s*[TtQq](\d)", rot[0]).group(1)) - 1
        else:
            pos0 = int(rot[0].split("-")[1]) - 1
        pref = "trim" if freq == "trimestral" else "mes"
        for j in range(1, per):  # o primeiro período do ano é a base
            nomej = f"{pref}{j + 1}"
            posicao = (j - pos0) % per
            df[nomej] = (np.arange(len(df)) % per == posicao).astype(float)
            meta["derivadas"][nomej] = {"de": None, "tipo": "sazonal", "periodo": per, "posicao": posicao}
            criadas.append(nomej)
    else:
        raise ErroMotor("Tipo de variável desconhecido.")
    r = resumo(nome)
    r["criadas"] = criadas
    return r


def definir_fonte(nome, fonte=None):
    """Regista a fonte indicada pelo utilizador para um ficheiro carregado."""
    _, meta = _conjunto(nome)
    meta["fonte"] = (fonte or "").strip()[:300] or None
    return resumo(nome)


def exportar_csv(nome):
    df, _ = _conjunto(nome)
    return {"csv": df.to_csv(index=False)}


# ---------------------------------------------------------------- estatísticas
LINHAS_ESTAT = [("n", "N", "int"), ("em_falta", "Em falta", "int"), ("media", "Média", None),
                ("ep_media", "Erro-padrão da média", None), ("ic_inf", "IC 95% da média (inf.)", None),
                ("ic_sup", "IC 95% da média (sup.)", None), ("mediana", "Mediana", None), ("dp", "Desvio-padrão", None),
                ("variancia", "Variância", None), ("cv", "Coeficiente de variação (%)", None), ("min", "Mínimo", None),
                ("q1", "1.º quartil", None), ("q3", "3.º quartil", None), ("max", "Máximo", None),
                ("amplitude", "Amplitude", None), ("aiq", "Amplitude interquartil", None),
                ("assimetria", "Assimetria", None), ("curtose", "Curtose (excesso)", None)]


def _estrelas(p):
    return "***" if p is not None and p < 0.01 else "**" if p is not None and p < 0.05 else "*" if p is not None and p < 0.1 else ""


def _correlacoes(janela, variaveis):
    """Matrizes de Pearson, p-valores e Spearman nas observações completas, e Pearson nas variações."""
    d = pd.DataFrame({v: janela[v] for v in variaveis}).dropna()
    n = len(d)
    if n < 4:
        return None, d
    C = d.corr()
    Rs = d.corr(method="spearman")
    P = pd.DataFrame(index=variaveis, columns=variaveis, dtype=object)
    for a in variaveis:
        for b in variaveis:
            P.loc[a, b] = None if a == b else (stats.pearsonr(d[a], d[b])[1] if d[a].std() > 0 and d[b].std() > 0 else None)
    pos = {v: bool((janela[v].dropna() > 0).all()) for v in variaveis}
    tipo_dif = "dlog" if all(pos.values()) else "diff" if not any(pos.values()) else "misto"
    with np.errstate(all="ignore"):
        dd = pd.DataFrame({v: (100 * np.log(janela[v]).diff() if pos[v] else janela[v].diff()) for v in variaveis}).dropna()
    Cdif = dd.corr() if len(dd) >= 5 else None
    return {"r": C, "p": P, "spearman": Rs, "n": n, "dif": Cdif, "tipo_dif": tipo_dif}, d


def descrever(nome, variaveis, amostra=None):
    if not variaveis:
        raise ErroMotor("Escolha pelo menos uma variável.")
    variaveis = list(dict.fromkeys(variaveis))
    df, meta = _conjunto(nome)
    fonte = meta.get("fonte")
    rot_all = _rotulos(df, meta)
    i0, i1 = _janela(rot_all, amostra)
    rot = rot_all[i0:i1]
    freq = _frequencia(rot_all) if meta.get("tempo") else None
    linhas, forma, factos, series, est, normal, atip, hist = [], [], {}, [], {}, [], [], []
    janela = {}
    for v in variaveis:
        s = _numerica(df, v).iloc[i0:i1].reset_index(drop=True)
        janela[v] = s
        x = s.dropna()
        if len(x) < 3:
            raise ErroMotor(f"A variável «{v}» tem menos de três observações na amostra.")
        e = _estat(x)
        e["em_falta"] = int(s.isna().sum())
        sw = stats.shapiro(x) if 3 <= len(x) <= 5000 and x.std() > 0 else None
        jb, jbp, _, _ = jarque_bera(x)
        e["shapiro_p"] = float(sw[1]) if sw else None
        est[v] = e
        linhas.append([v, e["n"], e["media"], e["mediana"], e["dp"], e["min"], e["max"]])
        for k, val in e.items():
            factos[f"{k}.{v}"] = val
        series.append({"nome": v, "valores": s.tolist()})
        normal.append([v, sw[0] if sw else None, sw[1] if sw else None, jb, jbp,
                       "normal" if (sw[1] if sw else jbp) >= 0.05 else "não normal"])
        factos.update({f"shapiro_p.{v}": sw[1] if sw else None, f"jb_p.{v}": jbp})
        lo, hi = e["q1"] - 1.5 * e["aiq"], e["q3"] + 1.5 * e["aiq"]
        fora = [rot[i] for i, val in enumerate(s.tolist()) if val is not None and not math.isnan(val) and (val < lo or val > hi)]
        atip.append([v, lo, hi, len(fora), "; ".join(fora[:12]) + (" …" if len(fora) > 12 else "") if fora else "—"])
        forma.append([v, e["cv"] if e["min"] > 0 else None, e["assimetria"], e["curtose"], sw[1] if sw else None, len(fora), e["em_falta"]])
        hist.append(_secao_grafico(_histograma(x, f"Distribuição de {v}", fonte, [{"valor": e["media"], "rotulo": "média"}])))
    quadros = [{"titulo": "Estatísticas descritivas", "colunas": ["Variável", "N", "Média", "Mediana", "Desvio-padrão", "Mínimo", "Máximo"],
                "formatos": ["txt", "int", "num", "num", "num", "num", "num"], "linhas": linhas},
               {"titulo": "Forma da distribuição e qualidade dos dados",
                "colunas": ["Variável", "Coef. de variação (%)", "Assimetria", "Curtose (excesso)", "Shapiro-Wilk (p)", "Atípicos", "Em falta"],
                "formatos": ["txt", "num", "num", "num", "p", "int", "int"], "linhas": forma,
                "notas": "O coeficiente de variação só se calcula para variáveis positivas. Atípicos pela regra de Tukey (1,5 × AIQ). "
                         "Shapiro-Wilk: H0 de normalidade; p < 0,05 rejeita-a."}]
    detalhe = [_secao_quadro("Estatísticas completas", ["Estatística"] + list(variaveis),
                             [[rotulo] + [est[v][k] for v in variaveis] for k, rotulo, _ in LINHAS_ESTAT],
                             formatos_linhas=[f for _, _, f in LINHAS_ESTAT],
                             notas="Desvio-padrão e variância amostrais (divisor N − 1). Curtose em excesso: 0 na distribuição normal. "
                                   "O intervalo de confiança da média usa a distribuição t de Student.")]
    estrutura = _estrutura(meta)
    if estrutura == "temporal":
        graf = [{"tipo": "linhas", "titulo": "Evolução das variáveis", "x": rot, "series": series,
                 "separar": len(variaveis) > 1, "fonte": fonte}]
    else:
        graf = _graficos_unidades(df, meta, variaveis, janela, rot, fonte, i0)
    corr = None
    matriz = None
    if len(variaveis) > 1:
        corr, d = _correlacoes(janela, variaveis)
        if corr:
            C, P = corr["r"], corr["p"]
            quadros.append({"titulo": f"Matriz de correlações de Pearson (N = {corr['n']})",
                            "colunas": ["Variável"] + list(variaveis), "formatos": ["txt"] * (len(variaveis) + 1),
                            "linhas": [[a] + ["1" if a == b else _fmt(C.loc[a, b], 2) + _estrelas(P.loc[a, b]) for b in variaveis] for a in variaveis],
                            "notas": "*** p < 0,01; ** p < 0,05; * p < 0,1 (H0: correlação nula). Calculada nas observações em que todas as variáveis têm valor."})
            matriz = {"variaveis": list(variaveis), "r": [[C.loc[a, b] for b in variaveis] for a in variaveis],
                      "p": [[P.loc[a, b] for b in variaveis] for a in variaveis], "n": corr["n"]}
            graf.append({"tipo": "matriz", "titulo": "Mapa de calor das correlações", "variaveis": list(variaveis),
                         "r": matriz["r"], "p": matriz["p"], "n": corr["n"], "fonte": fonte})
            pares = []
            for i, a in enumerate(variaveis):
                for b in variaveis[i + 1:]:
                    if d[a].std() == 0 or d[b].std() == 0:
                        continue
                    pr = stats.pearsonr(d[a], d[b])
                    ic = pr.confidence_interval(0.95)
                    sp = stats.spearmanr(d[a], d[b])
                    kt = stats.kendalltau(d[a], d[b])
                    pares.append([f"{a} × {b}", len(d), pr.statistic, ic.low, ic.high, pr.pvalue, sp.statistic, sp.pvalue, kt.statistic, kt.pvalue])
                    factos.update({f"corr.{a}.{b}": pr.statistic, f"corr_p.{a}.{b}": pr.pvalue, f"spearman.{a}.{b}": sp.statistic,
                                   f"kendall.{a}.{b}": kt.statistic})
                    if corr.get("dif") is not None:
                        factos[f"corr_dif.{a}.{b}"] = corr["dif"].loc[a, b]
            if pares:
                detalhe.append(_secao_quadro("Correlações: estimativas e testes de significância",
                                             ["Par", "N", "Pearson r", "IC 95% inf.", "IC 95% sup.", "p-valor", "Spearman ρ", "p-valor", "Kendall τ", "p-valor"],
                                             pares, ["txt", "int", "num", "num", "num", "p", "num", "p", "num", "p"],
                                             "H0: correlação nula. O intervalo de Pearson usa a transformação de Fisher. "
                                             "Spearman e Kendall medem associação monótona e são robustos a valores atípicos."))
            if corr.get("dif") is not None:
                Cd = corr["dif"]
                rotd = "taxas de crescimento (Δlog × 100)" if corr["tipo_dif"] == "dlog" else "primeiras diferenças"
                detalhe.append(_secao_quadro(f"Correlações de Pearson nas {rotd}", ["Variável"] + list(variaveis),
                                             [[a] + [Cd.loc[a, b] for b in variaveis] for a in variaveis],
                                             notas="Sem a tendência comum, estas correlações medem a associação entre as variações das variáveis."))
            pares_ord = sorted([(a, b) for i, a in enumerate(variaveis) for b in variaveis[i + 1:]], key=lambda ab: -abs(C.loc[ab[0], ab[1]]))
            a, b = pares_ord[0]
            graf.append(_dispersao(d[a], d[b], a, b, f"{b} contra {a}", fonte, [rot[i] for i in d.index],
                                   rotular=bool(meta.get("id")) and not meta.get("tempo")))
    for h in hist[:4]:
        graf.append(h["grafico"])
    detalhe.append(_secao_quadro("Normalidade de cada variável", ["Variável", "Shapiro-Wilk W", "p-valor", "Jarque-Bera", "p-valor", "Leitura a 5%"],
                                 normal, ["txt", "num", "p", "num", "p", "txt"],
                                 "H0: a variável segue uma distribuição normal. Com poucas observações, os testes têm pouca potência."))
    detalhe.append(_secao_quadro("Valores atípicos (regra de Tukey)", ["Variável", "Limite inferior", "Limite superior", "N.º de atípicos",
                                                                       "Períodos" if estrutura == "temporal" else "Observações"],
                                 atip, ["txt", "num", "num", "int", "txt"],
                                 "São atípicos os valores abaixo de Q1 − 1,5 × AIQ ou acima de Q3 + 1,5 × AIQ."))
    detalhe += hist[4:]
    detalhe.append(_secao_nota("Como se calculam", [
        "Média: x̄ = Σxᵢ / N. Desvio-padrão amostral: s = √[Σ(xᵢ − x̄)² / (N − 1)].",
        "Erro-padrão da média: s / √N. Intervalo de confiança a 95%: x̄ ± t(0,975; N − 1) × s / √N.",
        "Coeficiente de variação: 100 × s / |x̄|. Assimetria e curtose: estimadores ajustados à amostra (curtose em excesso).",
        "Correlação de Pearson: r = Σ(xᵢ − x̄)(yᵢ − ȳ) / √[Σ(xᵢ − x̄)² Σ(yᵢ − ȳ)²]; o teste usa t = r √(N − 2) / √(1 − r²)."]))
    codigo = _codigo_base(nome, amostra) + [f"print(dados[{list(variaveis)!r}].describe())",
                                            f"print(dados[{list(variaveis)!r}].skew(), dados[{list(variaveis)!r}].kurt())"]
    if len(variaveis) > 1:
        codigo.append(f"print(dados[{list(variaveis)!r}].corr())")
    leitura = _leitura_descritiva(meta, df, list(variaveis), est, janela, rot, freq, corr)
    if estrutura == "temporal":
        m0 = {"nome": "Período", "valor": f"{rot[0]} a {rot[-1]}" if rot else "—", "fmt": "txt"}
    elif estrutura == "painel":
        pn = meta["painel"]
        ent = ((meta.get("contexto") or {}).get("unidade") or {}).get("entidades") or "unidades"
        m0 = {"nome": "Painel", "valor": f"{df[pn['id']].nunique()} {ent}, {_rotulo(df[pn['tempo']].min())} a {_rotulo(df[pn['tempo']].max())}", "fmt": "txt"}
    else:
        m0 = {"nome": "Unidades", "valor": _unidades(meta, len(rot)), "fmt": "txt"}
    return _limpar({"tipo": "descrever", "titulo": "Estatística descritiva e análise das variáveis",
                    "especificacao": {"variaveis": list(variaveis), "amostra": [rot[0], rot[-1]] if rot and estrutura == "temporal" else None,
                                      "n": len(rot), "estrutura": estrutura},
                    "quadros": quadros, "graficos": graf, "detalhe": detalhe, "matriz": matriz, "leitura": leitura,
                    "factos": factos, "codigo": "\n".join(codigo), "diagnosticos": [], "avisos": [],
                    "metricas": [m0, {"nome": "Observações", "valor": len(rot), "fmt": "int"},
                                 {"nome": "Variáveis", "valor": len(variaveis), "fmt": "int"}]})


def _graficos_unidades(df, meta, variaveis, janela, rot, fonte, i0=0):
    """Gráficos de um corte transversal ou de um painel: ordenação das unidades e, no painel, a média das unidades ao longo do tempo."""
    graf = []
    pn = meta.get("painel")
    unid = _unidades(meta, 2, plural_so=True)
    for v in variaveis[:2]:
        s = janela[v]
        if pn:
            ids = df[pn["id"]].iloc[i0:i0 + len(s)].reset_index(drop=True)
            tempos = df[pn["tempo"]].iloc[i0:i0 + len(s)].reset_index(drop=True)
            ok = s.notna()
            if not ok.any():
                continue
            ultimo = tempos[ok].max()
            sel = ok & (tempos == ultimo)
            pares = sorted([(str(ids[j]), float(s[j])) for j in s.index[sel]], key=lambda t: -t[1])
            titulo = f"{v} em {_rotulo(ultimo)}, por unidade"
        else:
            pares = sorted([(rot[j], float(val)) for j, val in enumerate(s.tolist()) if val is not None and not math.isnan(val)], key=lambda t: -t[1])
            titulo = f"{v}: valores por unidade"
        if not pares:
            continue
        nota = None
        if len(pares) > 30:
            nota = f"Os 15 valores mais altos e os 10 mais baixos de {len(pares)} {unid}."
            pares = pares[:15] + [("…", None)] + pares[-10:]
        graf.append({"tipo": "ranking", "titulo": titulo, "categorias": [a for a, _ in pares], "valores": [b for _, b in pares],
                     "fonte": fonte, "nota": nota})
    if pn and variaveis:
        v = variaveis[0]
        tempos = df[pn["tempo"]].iloc[i0:i0 + len(janela[v])].reset_index(drop=True)
        g = pd.DataFrame({"t": tempos, "x": janela[v].values}).dropna().groupby("t")["x"]
        if g.ngroups >= 3:
            med = g.mean()
            graf.append({"tipo": "linhas", "titulo": f"{v}: média, mínimo e máximo das unidades em cada período",
                         "x": [_rotulo(t) for t in med.index],
                         "series": [{"nome": "Média", "valores": med.tolist()},
                                    {"nome": "Mínimo", "valores": g.min().tolist(), "tracejado": True},
                                    {"nome": "Máximo", "valores": g.max().tolist(), "tracejado": True}],
                         "fonte": fonte})
    return graf


# ---------------------------------------------------------------- inferência
def _grupos_periodos(s, rot, cortes):
    """Divide uma série em subperíodos que começam em cada corte."""
    pos = sorted({rot.index(str(c)) for c in cortes if str(c) in rot})
    if not pos:
        raise ErroMotor("Escolha o período em que começa o segundo grupo.")
    lim = [0] + [p for p in pos if 0 < p < len(rot)] + [len(rot)]
    grupos = []
    for a, b in zip(lim[:-1], lim[1:]):
        x = s.iloc[a:b].dropna()
        grupos.append((f"{rot[a]} a {rot[b - 1]}", x))
    return grupos


def _resumo_grupos(grupos):
    return [[g, len(x), x.mean(), x.std(), x.median(), x.min(), x.max()] for g, x in grupos]


def inferencia(nome, teste, variavel=None, variaveis=None, valor=0.0, cortes=None, grupo=None,
               emparelhado=False, alternativa="bilateral", alfa=0.05, amostra=None):
    df, meta = _conjunto(nome)
    fonte = meta.get("fonte")
    alfa = float(alfa or 0.05)
    alt = ALTERNATIVAS.get(alternativa, "two-sided")
    sinal = {"two-sided": "≠", "greater": ">", "less": "<"}[alt]
    rot_all = _rotulos(df, meta)
    i0, i1 = _janela(rot_all, amostra)
    rot = rot_all[i0:i1]
    serie = (lambda v: _numerica(df, v).iloc[i0:i1].reset_index(drop=True))  # noqa: E731
    testes, factos, diag, graf, detalhe, quadros, metricas, avisos = [], {}, [], [], [], [], [], []
    codigo = _codigo_base(nome, amostra) + ["from scipy import stats"]
    info_l = {"alfa": alfa, "rot": rot}
    temporal = bool(meta.get("tempo"))

    def regista(chave, nome_t, h0, est, gl, p):
        testes.append([nome_t, h0, est, gl, p, _decisao(p, alfa)])
        factos.update({f"{chave}": est, f"{chave}_p": p})
        if gl is not None:
            factos[f"{chave}_gl"] = gl

    def normalidade_grupo(rotulo, x):
        if len(x) >= 3:
            p = stats.shapiro(x)[1]
            diag.append({"nome": f"Normalidade: {rotulo} (Shapiro-Wilk)", "estatistica": stats.shapiro(x)[0], "p": p,
                         "estado": "ok" if p >= 0.05 or len(x) >= 30 else "atencao",
                         "texto": "Não se rejeita a normalidade a 5%." if p >= 0.05 else
                         ("Rejeita-se a normalidade, mas com 30 ou mais observações o teste t continua aproximadamente válido." if len(x) >= 30 else
                          "Rejeita-se a normalidade com menos de 30 observações: dê mais peso ao teste não paramétrico.")})

    if teste == "media":
        x = serie(variavel).dropna()
        if len(x) < 3:
            raise ErroMotor("O teste precisa de pelo menos três observações.")
        mu0 = float(valor or 0)
        t = stats.ttest_1samp(x, mu0, alternative=alt)
        ic = t.confidence_interval(1 - alfa)
        regista("t", "t de Student (uma amostra)", f"μ = {_fmt(mu0)}", t.statistic, t.df, t.pvalue)
        w_p = None
        try:
            w = stats.wilcoxon(x - mu0, alternative=alt)
            regista("wilcoxon", "Wilcoxon (postos sinalizados)", f"mediana = {_fmt(mu0)}", w.statistic, None, w.pvalue)
            w_p = float(w.pvalue)
        except ValueError:
            pass
        e = _estat(x)
        d_cohen = (e["media"] - mu0) / e["dp"] if e["dp"] else None
        factos.update({"media": e["media"], "dp": e["dp"], "n": len(x), "ic_inf": ic.low, "ic_sup": ic.high, "d_cohen": d_cohen, "mu0": mu0})
        quadros.append({"titulo": "Amostra", "colunas": ["Variável", "N", "Média", "Desvio-padrão", "Mediana", f"IC {_pct(1 - alfa)} inf.", f"IC {_pct(1 - alfa)} sup."],
                        "formatos": ["txt", "int", "num", "num", "num", "num", "num"],
                        "linhas": [[variavel, len(x), e["media"], e["dp"], e["mediana"], ic.low, ic.high]]})
        normalidade_grupo(variavel, x)
        info_l.update(variavel=variavel, x=x, mu0=mu0, p=float(t.pvalue), ic=(ic.low, ic.high), d=d_cohen, w_p=w_p,
                      rho1=_dinamica(serie(variavel).tolist())["rho1"] if temporal else None)
        titulo = f"Teste à média: {variavel}"
        h = [["H0", f"A média de {variavel} é igual a {_fmt(mu0)} (μ = {_fmt(mu0)})."],
             ["H1", f"A média é {'diferente de' if alt == 'two-sided' else 'maior do que' if alt == 'greater' else 'menor do que'} {_fmt(mu0)} (μ {sinal} {_fmt(mu0)})."],
             ["Estatística", f"t = (x̄ − μ0) / (s / √N), com N − 1 = {len(x) - 1} graus de liberdade."],
             ["Valor crítico", f"t crítico = {_fmt(_tcrit(alfa, len(x) - 1, alt))} ({_pct(alfa)}, {'bilateral' if alt == 'two-sided' else 'unilateral'})."],
             ["Dimensão do efeito", f"d de Cohen = {_fmt(d_cohen)} (0,2 pequeno; 0,5 médio; 0,8 grande)."]]
        graf.append(_histograma(x, f"Distribuição de {variavel}", fonte, [{"valor": e["media"], "rotulo": "média"}, {"valor": mu0, "rotulo": "μ0"}]))
        codigo += [f'x = dados["{variavel}"].dropna()', f'print(stats.ttest_1samp(x, {mu0}, alternative="{alt}"))',
                   f'print(stats.wilcoxon(x - {mu0}, alternative="{alt}"))']
    elif teste in ("duas_variaveis", "periodos"):
        if teste == "duas_variaveis":
            a, b = (variaveis or [None, None])[:2]
            if not a or not b or a == b:
                raise ErroMotor("Escolha duas variáveis diferentes.")
            if emparelhado:
                d = pd.DataFrame({a: serie(a), b: serie(b)}).dropna()
                xa, xb = d[a], d[b]
            else:
                xa, xb = serie(a).dropna(), serie(b).dropna()
            grupos = [(a, xa), (b, xb)]
        else:
            grupos = _grupos_periodos(serie(variavel), rot, cortes or [])
            if len(grupos) != 2:
                grupos = grupos[:2]
            emparelhado = False
        (ga, xa), (gb, xb) = grupos
        if min(len(xa), len(xb)) < 3:
            raise ErroMotor("Cada grupo precisa de pelo menos três observações.")
        w_p = mw_p = lev_p = None
        if emparelhado:
            t = stats.ttest_rel(xa, xb, alternative=alt)
            ic = t.confidence_interval(1 - alfa)
            regista("t", "t de Student (amostras emparelhadas)", "μ(A − B) = 0", t.statistic, t.df, t.pvalue)
            try:
                w = stats.wilcoxon(xa - xb, alternative=alt)
                regista("wilcoxon", "Wilcoxon (postos sinalizados)", "mediana(A − B) = 0", w.statistic, None, w.pvalue)
                w_p = float(w.pvalue)
            except ValueError:
                pass
            dif = xa - xb
            d_eff = dif.mean() / dif.std() if dif.std() else None
            normalidade_grupo("diferenças A − B", dif)
            codigo += [f'd = dados[["{ga}", "{gb}"]].dropna()', f'print(stats.ttest_rel(d["{ga}"], d["{gb}"], alternative="{alt}"))']
        else:
            t = stats.ttest_ind(xa, xb, equal_var=False, alternative=alt)
            ic = t.confidence_interval(1 - alfa)
            regista("t", "t de Welch (variâncias diferentes)", "μA = μB", t.statistic, t.df, t.pvalue)
            ts = stats.ttest_ind(xa, xb, equal_var=True, alternative=alt)
            regista("t_student", "t de Student (variâncias iguais)", "μA = μB", ts.statistic, ts.df, ts.pvalue)
            mw = stats.mannwhitneyu(xa, xb, alternative=alt)
            regista("mann_whitney", "Mann-Whitney U", "distribuições iguais", mw.statistic, None, mw.pvalue)
            lv = stats.levene(xa, xb, center="median")
            regista("levene", "Levene (Brown-Forsythe)", "σ²A = σ²B", lv.statistic, None, lv.pvalue)
            mw_p, lev_p = float(mw.pvalue), float(lv.pvalue)
            sp = math.sqrt(((len(xa) - 1) * xa.var() + (len(xb) - 1) * xb.var()) / (len(xa) + len(xb) - 2))
            d_eff = (xa.mean() - xb.mean()) / sp if sp else None
            for g, x in grupos:
                normalidade_grupo(g, x)
            diag.append({"nome": "Igualdade das variâncias (Levene)", "estatistica": lv.statistic, "p": lv.pvalue,
                         "estado": "info", "texto": "Variâncias semelhantes a 5%: os testes de Welch e de Student coincidem praticamente." if lv.pvalue >= 0.05 else
                         "Variâncias diferentes a 5%: use o teste de Welch, que não as supõe iguais."})
            if teste == "periodos":
                c0 = _inicio_corte(rot, cortes)
                codigo += [f's = dados["{variavel}"].reset_index(drop=True)',
                           f"a, b = s.iloc[:{c0}].dropna(), s.iloc[{c0}:].dropna()  # antes e a partir de {rot[c0]}"]
            else:
                codigo += [f'a, b = dados["{ga}"].dropna(), dados["{gb}"].dropna()']
            codigo += [f'print(stats.ttest_ind(a, b, equal_var=False, alternative="{alt}"))',
                       f'print(stats.mannwhitneyu(a, b, alternative="{alt}"))', 'print(stats.levene(a, b, center="median"))']
        factos.update({"media_a": xa.mean(), "media_b": xb.mean(), "dif_medias": xa.mean() - xb.mean(),
                       "ic_inf": ic.low, "ic_sup": ic.high, "d_cohen": d_eff, "n_a": len(xa), "n_b": len(xb)})
        info_l.update(ga=ga, gb=gb, xa=xa, xb=xb, p=float(t.pvalue), ic=(ic.low, ic.high), d=d_eff, w_p=w_p, mw_p=mw_p, lev_p=lev_p,
                      emparelhado=emparelhado, variavel=variavel, cortes=cortes)
        if teste == "periodos" and temporal:
            info_l["rho1"] = _dinamica(serie(variavel).tolist())["rho1"]
            c0 = _inicio_corte(rot, cortes)
            rot_t = _rotulos(df, meta)
            info_l["acc_regressao"] = {"rotulo": "Comparar numa regressão com erros HAC", "passos": [
                {"tipo": "criar_dummy", "inicio": rot[c0], "fim": rot_t[-1]},
                {"tipo": "metodo", "metodo": "mqo"},
                {"tipo": "sel", "metodo": "mqo", "valores": {"y": variavel, "xs": ["$dummy"], "erros": "HAC", "constante": True}}]}
        quadros.append({"titulo": "Grupos comparados", "colunas": ["Grupo", "N", "Média", "Desvio-padrão", "Mediana", "Mínimo", "Máximo"],
                        "formatos": ["txt", "int", "num", "num", "num", "num", "num"], "linhas": _resumo_grupos(grupos)})
        titulo = (f"Comparação de duas médias: {ga} e {gb}" + (" (emparelhadas)" if emparelhado else "")) if teste == "duas_variaveis" else \
            f"Comparação entre períodos: {variavel}"
        h = [["H0", f"As médias são iguais ({'μ(A − B) = 0' if emparelhado else 'μA = μB'}), com A = {ga} e B = {gb}."],
             ["H1", f"A média de A é {'diferente da' if alt == 'two-sided' else 'maior do que a' if alt == 'greater' else 'menor do que a'} de B."],
             ["Diferença das médias", f"{_fmt(xa.mean() - xb.mean())}, com IC {_pct(1 - alfa)} de {_fmt(ic.low)} a {_fmt(ic.high)}."],
             ["Estatística", "Welch: t = (x̄A − x̄B) / √(s²A/NA + s²B/NB), com graus de liberdade de Welch-Satterthwaite." if not emparelhado else
              "t = d̄ / (s_d / √N), em que d são as diferenças A − B emparelhadas."],
             ["Dimensão do efeito", f"d de Cohen = {_fmt(d_eff)} (0,2 pequeno; 0,5 médio; 0,8 grande)."]]
        graf.append({"tipo": "caixas", "titulo": f"Distribuição por grupo", "fonte": fonte, "grupos": [_caixa(g, x.values) for g, x in grupos]})
    elif teste == "anova":
        if grupo:
            col = df[grupo].iloc[i0:i1].reset_index(drop=True)
            s = serie(variavel)
            cats = [c for c in col.dropna().unique()]
            if len(cats) > 25:
                raise ErroMotor(f"A coluna «{grupo}» tem {len(cats)} categorias: a comparação aceita no máximo 25 grupos.")
            grupos = [(str(c), s[col == c].dropna()) for c in cats]
        else:
            grupos = _grupos_periodos(serie(variavel), rot, cortes or [])
        grupos = [(g, x) for g, x in grupos if len(x) >= 2]
        if len(grupos) < 2:
            raise ErroMotor("A comparação precisa de pelo menos dois grupos com duas observações cada.")
        xs = [x.values for _, x in grupos]
        f = stats.f_oneway(*xs)
        k, n = len(xs), sum(len(x) for x in xs)
        regista("f", "ANOVA a um factor", "todas as médias iguais", f.statistic, f"{k - 1}; {n - k}", f.pvalue)
        try:
            from statsmodels.stats.oneway import anova_oneway
            wl = anova_oneway(xs, use_var="unequal")
            regista("f_welch", "ANOVA de Welch (variâncias diferentes)", "todas as médias iguais", wl.statistic,
                    f"{_fmt(wl.df[0])}; {_fmt(wl.df[1])}", wl.pvalue)
        except Exception:  # noqa: BLE001
            pass
        kw = stats.kruskal(*xs)
        regista("kruskal", "Kruskal-Wallis", "distribuições iguais", kw.statistic, k - 1, kw.pvalue)
        lv = stats.levene(*xs, center="median")
        regista("levene", "Levene (Brown-Forsythe)", "variâncias iguais", lv.statistic, None, lv.pvalue)
        welch_p = None
        try:
            welch_p = float(wl.pvalue)
        except Exception:  # noqa: BLE001
            pass
        tudo = np.concatenate(xs)
        sqe = sum(len(x) * (x.mean() - tudo.mean()) ** 2 for x in xs)
        sqt = ((tudo - tudo.mean()) ** 2).sum()
        sqr = sqt - sqe
        factos.update({"eta2": sqe / sqt if sqt else None, "k": k, "n": n})
        quadros.append({"titulo": "Grupos comparados", "colunas": ["Grupo", "N", "Média", "Desvio-padrão", "Mediana", "Mínimo", "Máximo"],
                        "formatos": ["txt", "int", "num", "num", "num", "num", "num"], "linhas": _resumo_grupos(grupos)})
        detalhe.append(_secao_quadro("Quadro da ANOVA", ["Fonte", "Soma dos quadrados", "gl", "Quadrado médio", "F", "p-valor"],
                                     [["Entre grupos", sqe, k - 1, sqe / (k - 1), f.statistic, f.pvalue],
                                      ["Dentro dos grupos", sqr, n - k, sqr / (n - k), None, None],
                                      ["Total", sqt, n - 1, None, None, None]],
                                     ["txt", "num", "int", "num", "num", "p"],
                                     f"η² = SQ entre / SQ total = {_fmt(sqe / sqt if sqt else None)}: parte da variância explicada pelos grupos."))
        try:
            from statsmodels.stats.multicomp import pairwise_tukeyhsd
            tk = pairwise_tukeyhsd(tudo, np.concatenate([[g] * len(x) for g, x in grupos]), alpha=alfa)
            dados_tk = tk.summary().data[1:]
            info_l["tukey_sig"] = [(str(r[0]), str(r[1])) for r in dados_tk if r[6]]
            if k > 8:
                dados_tk = [r for r in dados_tk if r[6]]
            detalhe.append(_secao_quadro("Comparações múltiplas (Tukey HSD)" + (": pares com diferença significativa" if k > 8 else ""), ["Grupo A", "Grupo B", "Diferença (B − A)", "p ajustado", "IC inf.", "IC sup.", "Rejeita H0"],
                                         [[str(r[0]), str(r[1]), r[2], r[3], r[4], r[5], "sim" if r[6] else "não"] for r in dados_tk],
                                         ["txt", "txt", "num", "p", "num", "num", "txt"],
                                         "Controla a probabilidade de pelo menos um falso positivo no conjunto das comparações."))
        except Exception:  # noqa: BLE001
            pass
        for g, x in grupos:
            normalidade_grupo(g, x)
        diag.append({"nome": "Homogeneidade das variâncias (Levene)", "estatistica": lv.statistic, "p": lv.pvalue,
                     "estado": "ok" if lv.pvalue >= 0.05 else "atencao",
                     "texto": "Variâncias semelhantes entre grupos a 5%." if lv.pvalue >= 0.05 else
                     "As variâncias diferem entre grupos: dê preferência à ANOVA de Welch ou ao Kruskal-Wallis."})
        info_l.update(variavel=variavel, grupos=grupos, p=float(f.pvalue), kw_p=float(kw.pvalue), welch_p=welch_p, lev_p=float(lv.pvalue),
                      eta2=sqe / sqt if sqt else None)
        titulo = f"Comparação de vários grupos: {variavel}"
        h = [["H0", f"As médias de {variavel} são iguais em todos os grupos."],
             ["H1", "Pelo menos uma média difere das restantes."],
             ["Estatística", f"F = [SQ entre / (k − 1)] / [SQ dentro / (N − k)], com k = {k} grupos e N = {n} observações."],
             ["Valor crítico", f"F crítico = {_fmt(stats.f.ppf(1 - alfa, k - 1, n - k))} ({_pct(alfa)})."],
             ["Dimensão do efeito", f"η² = {_fmt(sqe / sqt if sqt else None)}."]]
        graf.append({"tipo": "caixas", "titulo": "Distribuição por grupo", "fonte": fonte, "grupos": [_caixa(g, x.values) for g, x in grupos]})
        codigo += ["# grupos definidos na app", "print(stats.f_oneway(*grupos))", "print(stats.kruskal(*grupos))"]
    elif teste == "correlacao":
        vs = list(variaveis or [])
        if len(vs) < 2:
            raise ErroMotor("Escolha pelo menos duas variáveis.")
        d = pd.DataFrame({v: serie(v) for v in vs})
        d["__r"] = rot
        d = d.dropna()
        if len(d) < 4:
            raise ErroMotor("São precisas pelo menos quatro observações completas.")
        linhas_c = []
        for i, a in enumerate(vs):
            for b in vs[i + 1:]:
                pr = stats.pearsonr(d[a], d[b])
                ic = pr.confidence_interval(1 - alfa)
                sp = stats.spearmanr(d[a], d[b])
                kt = stats.kendalltau(d[a], d[b])
                linhas_c.append([f"{a} × {b}", pr.statistic, ic.low, ic.high, pr.pvalue, sp.statistic, sp.pvalue, kt.statistic, kt.pvalue])
                testes.append([f"Pearson: {a} × {b}", "ρ = 0", pr.statistic, len(d) - 2, pr.pvalue, _decisao(pr.pvalue, alfa)])
                testes.append([f"Spearman: {a} × {b}", "ρs = 0", sp.statistic, None, sp.pvalue, _decisao(sp.pvalue, alfa)])
                factos.update({f"pearson.{a}.{b}": pr.statistic, f"pearson_p.{a}.{b}": pr.pvalue, f"spearman.{a}.{b}": sp.statistic,
                               f"spearman_p.{a}.{b}": sp.pvalue, f"kendall.{a}.{b}": kt.statistic, f"ic_inf.{a}.{b}": ic.low, f"ic_sup.{a}.{b}": ic.high})
        factos["n"] = len(d)
        jan = {v: serie(v) for v in vs}
        corr_i, _ = _correlacoes(jan, vs)
        if corr_i:
            corr_i["mapa"] = False
            info_l.update(vs=vs, d=d, corr=corr_i, temporal=temporal)
        quadros.append({"titulo": f"Coeficientes de correlação (N = {len(d)})",
                        "colunas": ["Par", "Pearson r", f"IC {_pct(1 - alfa)} inf.", f"IC {_pct(1 - alfa)} sup.", "p-valor", "Spearman ρ", "p-valor", "Kendall τ", "p-valor"],
                        "formatos": ["txt", "num", "num", "num", "p", "num", "p", "num", "p"], "linhas": linhas_c})
        titulo = "Correlação: " + ", ".join(vs)
        h = [["H0", "A correlação entre as duas variáveis é nula (ρ = 0)."],
             ["H1", "A correlação é diferente de zero."],
             ["Estatística de Pearson", f"t = r √(N − 2) / √(1 − r²), com N − 2 = {len(d) - 2} graus de liberdade."],
             ["Cuidado", "Correlação não é causalidade; em séries temporais com tendência, a correlação pode ser espúria."]]
        graf.append(_dispersao(d[vs[0]], d[vs[1]], vs[0], vs[1], f"{vs[1]} contra {vs[0]}", fonte, d["__r"].tolist()))
        codigo += [f"d = dados[{vs!r}].dropna()", f'print(stats.pearsonr(d["{vs[0]}"], d["{vs[1]}"]))',
                   f'print(stats.spearmanr(d["{vs[0]}"], d["{vs[1]}"]))']
    elif teste == "normalidade":
        x = serie(variavel).dropna()
        if len(x) < 8:
            raise ErroMotor("Os testes de normalidade precisam de pelo menos oito observações.")
        sw = stats.shapiro(x)
        regista("shapiro", "Shapiro-Wilk", "distribuição normal", sw.statistic, None, sw.pvalue)
        jb, jbp, ass, cur = jarque_bera(x)
        regista("jb", "Jarque-Bera", "distribuição normal", jb, 2, jbp)
        dp = stats.normaltest(x)
        regista("dagostino", "D'Agostino-Pearson K²", "distribuição normal", dp.statistic, 2, dp.pvalue)
        lf = lilliefors(x, dist="norm")
        regista("lilliefors", "Kolmogorov-Smirnov (Lilliefors)", "distribuição normal", lf[0], None, lf[1])
        ad = stats.anderson(x, "norm")
        c5 = float(ad.critical_values[list(ad.significance_level).index(5.0)])
        testes.append(["Anderson-Darling", "distribuição normal", ad.statistic, None, None,
                       f"{'Rejeita-se' if ad.statistic > c5 else 'Não se rejeita'} H0 a 5% (valor crítico {_fmt(c5)})"])
        factos.update({"anderson": ad.statistic, "anderson_c5": c5, "assimetria": ass, "curtose": cur, "n": len(x)})
        sx = serie(variavel)
        zz = ((sx - sx.mean()) / sx.std()).abs().dropna().sort_values(ascending=False)
        info_l.update(variavel=variavel, sw_p=float(sw.pvalue), jb_p=float(jbp), dp_p=float(dp.pvalue), lf_p=float(lf[1]), ass=float(ass), cur=float(cur),
                      extremos=[(rot[i], float(sx.iloc[i])) for i in zz.index[:3] if zz[i] > 2])
        e = _estat(x)
        quadros.append({"titulo": "Forma da distribuição", "colunas": ["Variável", "N", "Média", "Desvio-padrão", "Assimetria", "Curtose (excesso)"],
                        "formatos": ["txt", "int", "num", "num", "num", "num"], "linhas": [[variavel, len(x), e["media"], e["dp"], e["assimetria"], e["curtose"]]]})
        titulo = f"Normalidade: {variavel}"
        h = [["H0", f"{variavel} segue uma distribuição normal."], ["H1", "A distribuição não é normal."],
             ["Leitura", "Shapiro-Wilk é o mais potente em amostras pequenas; Jarque-Bera usa a assimetria e a curtose; "
                         "o gráfico de quantis mostra onde a distribuição se afasta da normal."]]
        graf += [_histograma(x, f"Distribuição de {variavel}", fonte, [{"valor": e["media"], "rotulo": "média"}]),
                 _qq(x, f"Gráfico de quantis (Q-Q) de {variavel}", fonte)]
        codigo += [f'x = dados["{variavel}"].dropna()', "print(stats.shapiro(x), stats.jarque_bera(x), stats.normaltest(x))"]
    elif teste == "quiquadrado":
        a, b = (variaveis or [None, None])[:2]
        if not a or not b or a == b:
            raise ErroMotor("Escolha duas variáveis categóricas diferentes.")
        sub = df[[a, b]].iloc[i0:i1].dropna()
        tab = pd.crosstab(sub[a], sub[b])
        if tab.shape[0] < 2 or tab.shape[1] < 2 or tab.shape[0] * tab.shape[1] > 144:
            raise ErroMotor("O qui-quadrado precisa de duas variáveis com 2 a 12 categorias cada.")
        chi2, p, gl, esp = stats.chi2_contingency(tab)
        regista("qui2", "Qui-quadrado de independência", "variáveis independentes", chi2, gl, p)
        nn = tab.values.sum()
        v_cramer = math.sqrt(chi2 / (nn * (min(tab.shape) - 1)))
        pequenas = float((esp < 5).mean())
        factos.update({"v_cramer": v_cramer, "n": int(nn)})
        info_l.update(a=a, b=b, p=float(p), gl=int(gl), v_cramer=v_cramer, pequenas=pequenas)
        diag.append({"nome": "Frequências esperadas", "estatistica": pequenas * 100, "p": None,
                     "estado": "ok" if pequenas <= 0.2 else "atencao",
                     "texto": "Menos de 20% das células têm frequência esperada abaixo de 5: o teste é adequado." if pequenas <= 0.2 else
                     "Mais de 20% das células têm frequência esperada abaixo de 5: o qui-quadrado é pouco fiável; agrupe categorias."})
        quadros.append({"titulo": "Frequências observadas", "colunas": [f"{a} ↓ / {b} →"] + [str(c) for c in tab.columns],
                        "formatos": ["txt"] + ["int"] * tab.shape[1], "linhas": [[str(i)] + list(tab.loc[i]) for i in tab.index]})
        detalhe.append(_secao_quadro("Frequências esperadas sob independência", [f"{a} ↓ / {b} →"] + [str(c) for c in tab.columns],
                                     [[str(i)] + list(esp[k]) for k, i in enumerate(tab.index)]))
        titulo = f"Independência: {a} e {b}"
        h = [["H0", f"{a} e {b} são independentes."], ["H1", "Existe associação entre as duas variáveis."],
             ["Estatística", f"χ² = Σ (O − E)² / E, com (linhas − 1)(colunas − 1) = {gl} graus de liberdade."],
             ["Dimensão do efeito", f"V de Cramér = {_fmt(v_cramer)} (0 sem associação; 1 associação perfeita)."]]
        codigo += [f'tab = pd.crosstab(dados["{a}"], dados["{b}"])', "print(stats.chi2_contingency(tab))"]
    else:
        raise ErroMotor("Teste desconhecido.")

    principal = testes[0]
    metricas = [{"nome": "Estatística", "valor": principal[2], "fmt": "num"},
                {"nome": "p-valor", "valor": principal[4], "fmt": "p"},
                {"nome": "Decisão", "valor": principal[5].split(" a ")[0] if principal[4] is not None else principal[5], "fmt": "txt"},
                {"nome": "Nível de significância", "valor": _pct(alfa), "fmt": "txt"}]
    quadros.insert(0, {"titulo": "Testes de hipóteses", "colunas": ["Teste", "H0", "Estatística", "gl", "p-valor", "Decisão"],
                       "formatos": ["txt", "txt", "num", "txt", "p", "txt"],
                       "linhas": [[r[0], r[1], r[2], None if r[3] is None else _fmt(r[3]) if not isinstance(r[3], str) else r[3], r[4], r[5]] for r in testes],
                       "notas": f"Hipótese alternativa: {'bilateral' if alt == 'two-sided' else 'unilateral, ' + ('maior' if alt == 'greater' else 'menor')}. "
                                f"Rejeita-se H0 quando o p-valor é inferior a {_pct(alfa)}."})
    p0 = principal[4]
    diag.insert(0, {"nome": "Conclusão do teste principal", "estatistica": principal[2], "p": p0,
                    "estado": "info", "texto": f"{principal[0]}: {principal[5][:1].lower()}{principal[5][1:]}." if p0 is not None else principal[5]})
    detalhe.insert(0, {"titulo": "Hipóteses e decisão", "tipo": "lista", "itens": h})
    detalhe.append(_secao_nota("Como ler o p-valor", [
        "O p-valor é a probabilidade de obter um resultado pelo menos tão extremo como o observado se H0 for verdadeira.",
        f"Um p-valor abaixo de {_pct(alfa)} leva a rejeitar H0; um p-valor acima não prova H0, apenas indica falta de evidência contra ela.",
        "A significância estatística não mede a importância económica: veja também a dimensão do efeito e o intervalo de confiança."]))
    try:
        leitura = _leitura_inferencia(meta, df, teste if not (teste == "correlacao" and "corr" not in info_l) else "_", info_l)
    except Exception as e:  # noqa: BLE001
        leitura = {"sintese": "", "seccoes": [], "qualidade": [], "erro": f"{type(e).__name__}: {e}"}
    return _limpar({"tipo": "inferencia", "titulo": titulo, "leitura": leitura,
                    "especificacao": {"teste": teste, "variavel": variavel, "variaveis": variaveis, "valor": valor, "cortes": cortes,
                                      "grupo": grupo, "emparelhado": emparelhado, "alternativa": alternativa, "alfa": alfa,
                                      "amostra": [rot[0], rot[-1]] if rot and temporal else None, "n": len(rot)},
                    "metricas": metricas, "quadros": quadros, "diagnosticos": diag, "graficos": graf, "detalhe": detalhe,
                    "factos": factos, "codigo": "\n".join(codigo), "avisos": avisos})


def _fmt(x, casas=3):
    if x is None or (isinstance(x, float) and math.isnan(x)):
        return "—"
    if isinstance(x, (int, np.integer)) or (isinstance(x, (float, np.floating)) and float(x).is_integer() and abs(x) < 1e15):
        return str(int(x)).replace("-", "−")
    return f"{x:.{casas}f}".replace(".", ",").replace("-", "−")


def _tcrit(alfa, gl, alt):
    return stats.t.ppf(1 - alfa / 2, gl) if alt == "two-sided" else stats.t.ppf(1 - alfa, gl)


def _inicio_corte(rot, cortes):
    pos = [rot.index(str(c)) for c in (cortes or []) if str(c) in rot]
    return min(pos) if pos else 0


# ------------------------------------------------------------------- regressão
def _linha_teste(nome, h0, est, gl, p, crit, alfa=0.05):
    return [nome, h0, est, gl, p, crit, _decisao(p, alfa) if p is not None else ("—" if crit is None or est is None else
                                                                                   ("Rejeita-se H0 a 5%" if est > crit else "Não se rejeita H0 a 5%"))]


def mqo(nome, y, xs, constante=True, erros="HC1", lags_hac=None, amostra=None):
    if not y or not xs:
        raise ErroMotor("Escolha a variável dependente e pelo menos uma explicativa.")
    if y in xs:
        raise ErroMotor("A variável dependente não pode estar entre as explicativas.")
    df0, meta = _conjunto(nome)
    fonte = meta.get("fonte")
    d, rot = _quadro((df0, meta), [y] + list(xs), amostra)
    n, k = len(d), len(xs) + (1 if constante else 0)
    if n <= k + 2:
        raise ErroMotor(f"Há {n} observações completas para {k} parâmetros: não chega para estimar.")
    Y = d[y]
    X = sm.add_constant(d[list(xs)], has_constant="add") if constante else d[list(xs)]
    modelo = sm.OLS(Y, X)
    simples = modelo.fit()
    L_hac = int(lags_hac) if lags_hac else max(1, int(np.floor(4 * (n / 100) ** (2 / 9))))
    if erros == "HC1":
        res, nota = modelo.fit(cov_type="HC1"), "Erros-padrão robustos à heterocedasticidade (HC1)."
    elif erros == "HAC":
        if not meta.get("tempo"):
            raise ErroMotor("Os erros-padrão HAC pressupõem observações ordenadas no tempo. Neste conjunto, use os erros robustos (HC1)"
                            + (" ou os agrupados por unidade." if meta.get("painel") else "."))
        res, nota = modelo.fit(cov_type="HAC", cov_kwds={"maxlags": L_hac}), f"Erros-padrão HAC de Newey-West com {L_hac} desfasamento(s)."
    elif erros == "cluster":
        if not meta.get("painel"):
            raise ErroMotor("Os erros-padrão agrupados por unidade aplicam-se a dados em painel.")
        grupos_c = pd.factorize(df0[meta["painel"]["id"]].loc[d.index])[0]
        n_c = int(len(set(grupos_c)))
        res = modelo.fit(cov_type="cluster", cov_kwds={"groups": grupos_c})
        nota = (f"Erros-padrão agrupados por {_nome_unid(meta)[:-1] if _nome_unid(meta).endswith('s') else 'unidade'} ({n_c} grupos), "
                "robustos à heterocedasticidade e à correlação dentro de cada unidade.")
    else:
        res, nota = simples, "Erros-padrão habituais (homocedásticos)."
    ci = res.conf_int(0.05)
    linhas, factos = [], {}
    for p in res.params.index:
        nomep = "Constante" if p == "const" else p
        vals = [res.params[p], res.bse[p], res.tvalues[p], res.pvalues[p], ci.loc[p, 0], ci.loc[p, 1]]
        linhas.append([nomep] + vals + [_sig(res.pvalues[p])])
        for kf, val in zip(["coef", "ep", "t", "p", "ic_inf", "ic_sup"], vals):
            factos[f"{kf}.{nomep}"] = val
    metricas = [{"nome": "R²", "valor": res.rsquared, "fmt": "num"},
                {"nome": "R² ajustado", "valor": res.rsquared_adj, "fmt": "num"},
                {"nome": "Observações", "valor": n, "fmt": "int"},
                {"nome": "F (p-valor)", "valor": res.f_pvalue, "fmt": "p"}]
    factos.update({"r2": res.rsquared, "r2_ajustado": res.rsquared_adj, "n": n, "f": res.fvalue,
                   "f_p": res.f_pvalue, "aic": res.aic, "bic": res.bic, "dp_residuos": math.sqrt(simples.scale)})
    quadros = [{"titulo": f"Variável dependente: {y}",
                "colunas": ["Variável", "Coeficiente", "Erro-padrão", "t", "p-valor", "IC 95% inf.", "IC 95% sup.", ""],
                "formatos": ["txt", "num", "num", "num", "p", "num", "num", "txt"], "linhas": linhas,
                "notas": nota + " *** p < 0,01; ** p < 0,05; * p < 0,1."},
               {"titulo": "Qualidade do ajustamento",
                "colunas": ["Medida", "Valor"], "formatos": ["txt", "num"],
                "linhas": [["R²", res.rsquared], ["R² ajustado", res.rsquared_adj], ["Estatística F", res.fvalue],
                           ["p-valor do F", res.f_pvalue], ["AIC", res.aic], ["BIC", res.bic],
                           ["Desvio-padrão dos resíduos", math.sqrt(simples.scale)], ["Observações", n]],
                "formatos_linhas": [None, None, None, "p", None, None, None, "int"]}]
    diag, testes_det = [], []
    gl_m, gl_r = int(res.df_model), int(res.df_resid)
    if constante and gl_m > 0:
        testes_det.append(_linha_teste("F de significância global", "todos os coeficientes (excepto a constante) são nulos",
                                       res.fvalue, f"{gl_m}; {gl_r}", res.f_pvalue, stats.f.ppf(0.95, gl_m, gl_r)))
    resid = simples.resid
    jb, jbp, _, _ = jarque_bera(resid)
    diag.append({"nome": "Normalidade dos resíduos (Jarque-Bera)", "estatistica": jb, "p": jbp,
                 "estado": _estado(jbp),
                 "texto": "Não se rejeita a normalidade dos resíduos a 5%." if jbp >= 0.05 else
                 "Rejeita-se a normalidade dos resíduos a 5%: em amostras pequenas, os testes t e F ficam menos fiáveis."})
    testes_det.append(_linha_teste("Jarque-Bera", "resíduos normais", jb, "2", jbp, stats.chi2.ppf(0.95, 2)))
    Xbp = X if constante else sm.add_constant(X, has_constant="add")
    bp, bpp, _, _ = het_breuschpagan(resid, Xbp)
    txt_bp = ("Não há sinal de heterocedasticidade a 5%." if bpp >= 0.05 else
              "Há sinal de heterocedasticidade a 5%; os erros-padrão robustos já a corrigem." if erros in ("HC1", "HAC", "cluster") else
              "Há sinal de heterocedasticidade a 5%: use erros-padrão robustos (HC1).")
    diag.append({"nome": "Heterocedasticidade (Breusch-Pagan)", "estatistica": bp, "p": bpp,
                 "estado": "ok" if bpp >= 0.05 or erros in ("HC1", "HAC", "cluster") else "atencao", "texto": txt_bp})
    testes_det.append(_linha_teste("Breusch-Pagan", "variância dos erros constante", bp, str(Xbp.shape[1] - 1), bpp,
                                   stats.chi2.ppf(0.95, Xbp.shape[1] - 1)))
    temporal = bool(meta.get("tempo"))
    dw = durbin_watson(resid) if temporal else None
    if temporal:
        diag.append({"nome": "Autocorrelação de 1.ª ordem (Durbin-Watson)", "estatistica": dw, "p": None,
                     "estado": "ok" if 1.5 <= dw <= 2.5 else "atencao",
                     "texto": "Valor perto de 2: sem sinal forte de autocorrelação de primeira ordem." if 1.5 <= dw <= 2.5 else
                     "Valor longe de 2: há sinal de autocorrelação dos resíduos."})
        testes_det.append(["Durbin-Watson", "sem autocorrelação de 1.ª ordem", dw, None, None, None,
                           "Regra prática: valores entre 1,5 e 2,5 não preocupam"])
    Lbg = max(1, min(4, n // 5))
    try:
        if not temporal:
            raise ValueError("sem ordem temporal")
        bg, bgp, _, _ = acorr_breusch_godfrey(simples, nlags=Lbg)
        diag.append({"nome": f"Autocorrelação até à ordem {Lbg} (Breusch-Godfrey)", "estatistica": bg, "p": bgp,
                     "estado": "ok" if bgp >= 0.05 or erros == "HAC" else "atencao",
                     "texto": f"Não há sinal de autocorrelação dos resíduos até à ordem {Lbg}." if bgp >= 0.05 else
                     ("Há autocorrelação dos resíduos; os erros HAC já a têm em conta." if erros == "HAC" else
                      "Há autocorrelação dos resíduos: use erros HAC (Newey-West) ou reveja a especificação.")})
        factos.update({"bg": bg, "bg_p": bgp})
        testes_det.append(_linha_teste("Breusch-Godfrey", f"sem autocorrelação até à ordem {Lbg}", bg, str(Lbg), bgp, stats.chi2.ppf(0.95, Lbg)))
    except Exception:  # noqa: BLE001
        pass
    try:
        rr = linear_reset(simples, power=3, test_type="fitted", use_f=True)
        rp, rs = float(rr.pvalue), float(np.squeeze(rr.fvalue))
        g1, g2 = int(rr.df_num), int(rr.df_denom)
        diag.append({"nome": "Forma funcional (RESET de Ramsey)", "estatistica": rs, "p": rp, "estado": _estado(rp),
                     "texto": "Não há sinal de má especificação da forma funcional a 5%." if rp >= 0.05 else
                     "O RESET sugere forma funcional mal especificada: podem faltar termos não lineares ou variáveis."})
        factos.update({"reset": rs, "reset_p": rp})
        testes_det.append(_linha_teste("RESET de Ramsey", "forma funcional correcta", rs, f"{g1}; {g2}", rp, stats.f.ppf(0.95, g1, g2)))
    except Exception:  # noqa: BLE001
        pass
    if len(xs) > 1:
        Xv = sm.add_constant(d[list(xs)], has_constant="add").values
        vifs = [variance_inflation_factor(Xv, i + 1) for i in range(len(xs))]
        vmax = max(vifs)
        diag.append({"nome": "Multicolinearidade (VIF máximo)", "estatistica": vmax, "p": None,
                     "estado": "ok" if vmax < 10 else "atencao",
                     "texto": "Multicolinearidade baixa: todos os VIF abaixo de 10." if vmax < 10 else
                     "Multicolinearidade elevada (VIF acima de 10): os coeficientes individuais ficam imprecisos."})
        quadros.append({"titulo": "Factores de inflação da variância (VIF)", "colunas": ["Variável", "VIF"],
                        "formatos": ["txt", "num"], "linhas": [[x, v] for x, v in zip(xs, vifs)]})
        for x, v in zip(xs, vifs):
            factos[f"vif.{x}"] = v
    if n < 30:
        diag.append({"nome": "Dimensão da amostra", "estatistica": n, "p": None, "estado": "atencao",
                     "texto": "Amostra pequena (menos de 30 observações): interprete os testes com cautela."})
    adf_p, coint_p = {}, None
    if meta.get("tempo") and n >= 15:
        for v in [y] + list(xs):
            if (meta.get("derivadas") or {}).get(v, {}).get("tipo") in ("dummy", "tendencia", "sazonal") or d[v].std() == 0:
                continue
            try:
                adf_p[v] = float(adfuller(d[v], autolag="AIC")[1])
            except Exception:  # noqa: BLE001
                pass
        try:
            ny = adf_p.get(y, 0)
            nx = [adf_p.get(x, 0) for x in xs]
            if ny > 0.1 and any(p > 0.1 for p in nx):
                ce, cp, cc = coint(Y, d[[x for x in xs if x in adf_p]], trend="c")
                factos["coint_p"] = cp
                coint_p = float(cp)
                diag.append({"nome": "Regressão espúria (cointegração de Engle-Granger)", "estatistica": None, "p": cp,
                             "estado": "ok" if cp < 0.1 else "atencao",
                             "texto": "As séries parecem ter raiz unitária, mas há sinal de cointegração: o risco de regressão espúria é baixo." if cp < 0.1 else
                             "As séries parecem ter raiz unitária e não há sinal de cointegração: risco de regressão espúria. Estime em diferenças ou reveja o modelo."})
                testes_det.append(_linha_teste("Engle-Granger", "sem cointegração", ce, None, cp, cc[1]))
        except Exception:  # noqa: BLE001
            pass
    cusum_p, chow = None, None
    if meta.get("tempo") and n >= 15:
        try:
            cs, cusum_p, ccrit = breaks_cusumolsresid(np.asarray(resid), ddof=k)
            cusum_p = float(cusum_p)
            testes_det.append(_linha_teste("CUSUM (Ploberger e Krämer)", "coeficientes estáveis ao longo da amostra", float(cs), None, cusum_p,
                                           float(dict(ccrit).get(5, ccrit[1][1]) if isinstance(ccrit, (list, tuple)) else np.nan)))
            factos.update({"cusum": float(cs), "cusum_p": cusum_p})
            diag.append({"nome": "Estabilidade dos coeficientes (CUSUM)", "estatistica": float(cs), "p": cusum_p, "estado": _estado(cusum_p),
                         "texto": "Não há sinal de instabilidade dos coeficientes a 5%." if cusum_p >= 0.05 else
                         "Os coeficientes parecem mudar ao longo da amostra: pode haver uma quebra estrutural."})
        except Exception:  # noqa: BLE001
            cusum_p = None
        qb = _quebra(meta, rot, _rotulos(df0, meta))
        if qb and qb["inicio"] in rot:
            c0 = rot.index(qb["inicio"])
            if c0 >= k + 2 and n - c0 >= k + 2:
                try:
                    s1 = sm.OLS(Y.iloc[:c0], X.iloc[:c0]).fit().ssr
                    s2 = sm.OLS(Y.iloc[c0:], X.iloc[c0:]).fit().ssr
                    fc = ((simples.ssr - s1 - s2) / k) / ((s1 + s2) / (n - 2 * k))
                    pc = float(1 - stats.f.cdf(fc, k, n - 2 * k))
                    chow = {"f": float(fc), "p": pc, "inicio": qb["inicio"]}
                    testes_det.append(_linha_teste(f"Chow (quebra em {qb['inicio']})", "coeficientes iguais antes e depois da quebra", float(fc),
                                                   f"{k}; {n - 2 * k}", pc, stats.f.ppf(0.95, k, n - 2 * k)))
                    factos.update({"chow": float(fc), "chow_p": pc})
                except Exception:  # noqa: BLE001
                    chow = None
    for dd in diag:
        nomek = dd["nome"].split(" (")[-1].rstrip(")").lower().replace(" ", "_").replace("-", "_")
        if dd.get("estatistica") is not None:
            factos.setdefault(f"diag.{nomek}", dd["estatistica"])
        if dd.get("p") is not None:
            factos.setdefault(f"diag_p.{nomek}", dd["p"])
    if meta.get("tempo"):
        graf = [{"tipo": "linhas", "titulo": f"{y}: observado e ajustado", "x": rot,
                 "series": [{"nome": "Observado", "valores": Y.tolist()},
                            {"nome": "Ajustado", "valores": simples.fittedvalues.tolist(), "tracejado": True}],
                 "fonte": fonte},
                {"tipo": "barras", "titulo": "Resíduos", "x": rot, "valores": resid.tolist(), "fonte": fonte}]
    else:
        g0 = _dispersao(simples.fittedvalues, Y, "Valor ajustado", "Valor observado", f"{y}: observado contra ajustado", fonte, rot,
                        rotular=bool(meta.get("id")))
        g0["reta"] = {"a": 0.0, "b": 1.0}
        g0["nota"] = "A recta marca observado = ajustado."
        graf = [g0]
        pares = sorted(zip(rot, resid.tolist()), key=lambda t: -t[1])
        nota_r = None
        if len(pares) > 30:
            nota_r = f"Os 12 resíduos mais altos e os 12 mais baixos de {len(pares)}."
            pares = pares[:12] + [("…", None)] + pares[-12:]
        graf.append({"tipo": "ranking", "titulo": "Resíduos por unidade: acima (positivo) e abaixo (negativo) do previsto pelo modelo",
                     "categorias": [a for a, _ in pares], "valores": [b for _, b in pares], "fonte": fonte, "nota": nota_r})
    # ------------------------------------------------------------- detalhe
    sqt = simples.centered_tss if constante else simples.uncentered_tss
    sqe, sqr = sqt - simples.ssr, simples.ssr
    detalhe = [_secao_quadro("Testes de hipóteses em detalhe",
                             ["Teste", "H0", "Estatística", "gl", "p-valor", "Valor crítico 5%", "Decisão"], testes_det,
                             ["txt", "txt", "num", "txt", "p", "num", "txt"],
                             "Os testes de diagnóstico usam os resíduos do MQO habitual; a decisão compara o p-valor com 5%."),
               _secao_quadro("Análise da variância", ["Fonte", "Soma dos quadrados", "gl", "Quadrado médio", "F", "p-valor"],
                             [["Regressão", sqe, gl_m, sqe / gl_m if gl_m else None, simples.fvalue if constante else None, simples.f_pvalue if constante else None],
                              ["Resíduos", sqr, gl_r, sqr / gl_r, None, None], ["Total", sqt, gl_m + gl_r, None, None, None]],
                             ["txt", "num", "int", "num", "num", "p"],
                             "R² = SQ regressão / SQ total. O F deste quadro usa a variância habitual; com erros robustos, o F do resumo é o robusto."
                             if erros != "nonrobust" else "R² = SQ regressão / SQ total.")]
    ic_linhas = []
    for p in res.params.index:
        linha = ["Constante" if p == "const" else p]
        for a in (0.10, 0.05, 0.01):
            c_ = res.conf_int(a)
            linha += [c_.loc[p, 0], c_.loc[p, 1]]
        ic_linhas.append(linha)
    detalhe.append(_secao_quadro("Intervalos de confiança dos coeficientes",
                                 ["Variável", "90% inf.", "90% sup.", "95% inf.", "95% sup.", "99% inf.", "99% sup."], ic_linhas))
    cov = res.cov_params()
    nomes_cov = ["Constante" if c == "const" else c for c in cov.columns]
    detalhe.append(_secao_quadro("Matriz de covariâncias dos coeficientes", ["Variável"] + nomes_cov,
                                 [[nomes_cov[i]] + list(cov.iloc[i]) for i in range(len(nomes_cov))], notas=nota))
    er = _estat(pd.Series(resid.values))
    detalhe.append(_secao_quadro("Resíduos", ["Estatística", "Valor"],
                                 [["Mínimo", er["min"]], ["1.º quartil", er["q1"]], ["Mediana", er["mediana"]], ["3.º quartil", er["q3"]],
                                  ["Máximo", er["max"]], ["Desvio-padrão", er["dp"]], ["Assimetria", er["assimetria"]], ["Curtose (excesso)", er["curtose"]]]))
    grandes, influentes = [], []
    try:
        infl = simples.get_influence()
        cook = infl.cooks_distance[0]
        lev = infl.hat_matrix_diag
        stud = infl.resid_studentized_external
        ordem = np.argsort(-cook)[:min(6, n)]
        grandes = sorted([(rot[i], float(stud[i])) for i in range(n) if abs(stud[i]) > 2], key=lambda t: -abs(t[1]))[:3]
        influentes = [rot[i] for i in ordem if cook[i] > 4 / n][:4]
        detalhe.append(_secao_quadro("Observações mais influentes (distância de Cook)",
                                     ["Período" if meta.get("tempo") else "Observação", "Resíduo", "Resíduo estudentizado", "Alavancagem", "Distância de Cook"],
                                     [[rot[i], resid.iloc[i], stud[i], lev[i], cook[i]] for i in ordem],
                                     ["txt", "num", "num", "num", "num"],
                                     f"Referências: Cook acima de 4/N = {_fmt(4 / n)}; alavancagem acima de 2k/N = {_fmt(2 * k / n)}; "
                                     "resíduo estudentizado acima de 2 em valor absoluto."))
    except Exception:  # noqa: BLE001
        pass
    detalhe.append(_secao_grafico(_dispersao(simples.fittedvalues, resid, "Valores ajustados", "Resíduos",
                                             "Resíduos contra valores ajustados", fonte, rot)))
    detalhe.append(_secao_grafico(_qq(resid.values, "Gráfico de quantis (Q-Q) dos resíduos", fonte)))
    detalhe.append(_secao_texto("Saída completa do estimador", str(res.summary()),
                                "Formato original da biblioteca statsmodels, em inglês."))
    detalhe.append(_secao_nota("Como se calcula", [
        "Estimador: β̂ = (X′X)⁻¹ X′y. Resíduos: e = y − Xβ̂. Variância do erro: σ̂² = e′e / (N − k).",
        "Erros-padrão habituais: √diag[σ̂² (X′X)⁻¹]. HC1 usa a matriz «sanduíche» de White com o factor N / (N − k); "
        "HAC (Newey-West) pondera também as autocovariâncias dos resíduos.",
        "R² = 1 − SQ resíduos / SQ total; R² ajustado = 1 − (1 − R²)(N − 1) / (N − k).",
        "t = β̂ⱼ / ep(β̂ⱼ). O p-valor compara t com a distribuição t de Student com N − k graus de liberdade."]))
    info_l = {"rot": rot, "n": n, "k": k, "r2": res.rsquared, "r2a": res.rsquared_adj, "f_p": res.f_pvalue if constante and gl_m > 0 else None,
              "erros": erros, "erros_txt": {"HC1": "robustos à heterocedasticidade (HC1).",
                                            "HAC": f"HAC de Newey-West com {L_hac} desfasamento(s), robustos à heterocedasticidade e à autocorrelação.",
                                            "cluster": f"agrupados por unidade ({_nome_unid(meta)}), robustos à heterocedasticidade e à correlação entre "
                                                       "as observações da mesma unidade ao longo do tempo."}.get(
                  erros, "os habituais, que supõem erros com variância constante e sem autocorrelação."),
              "coef": {x: float(res.params[x]) for x in xs}, "p": {x: float(res.pvalues[x]) for x in xs},
              "dw": float(dw) if dw is not None else None, "bg_p": factos.get("bg_p"), "painel": bool(meta.get("painel")), "bp_p": float(bpp), "jb_p": float(jbp), "reset_p": factos.get("reset_p"),
              "vifs": {x: factos.get(f"vif.{x}") for x in xs} if len(xs) > 1 else {}, "adf": adf_p, "coint_p": coint_p,
              "cusum_p": cusum_p, "chow": chow, "temporal": bool(meta.get("tempo")),
              "grandes": grandes, "influentes": influentes}
    try:
        leitura = _leitura_mqo(meta, df0, y, list(xs), info_l)
    except Exception as e:  # noqa: BLE001
        leitura = {"sintese": "", "seccoes": [], "qualidade": [], "erro": f"{type(e).__name__}: {e}"}
    cov_c = {"HC1": ', cov_type="HC1"', "HAC": f', cov_type="HAC", cov_kwds={{"maxlags": {L_hac}}}'}.get(erros, "")
    codigo = _codigo_base(nome, amostra) + [
        f"d = dados[{[y] + list(xs)!r}].dropna()",
        f"X = sm.add_constant(d[{list(xs)!r}])" if constante else f"X = d[{list(xs)!r}]",
        f'modelo = sm.OLS(d["{y}"], X).fit({cov_c.lstrip(", ")})',
        "print(modelo.summary())"]
    return _limpar({"tipo": "mqo", "titulo": f"Regressão linear (MQO): {y}", "leitura": leitura,
                    "especificacao": {"y": y, "xs": list(xs), "constante": constante, "erros": erros, "n": n,
                                      "amostra": [rot[0], rot[-1]] if rot and meta.get("tempo") else None},
                    "metricas": metricas, "quadros": quadros, "diagnosticos": diag, "graficos": graf, "detalhe": detalhe,
                    "factos": factos, "codigo": "\n".join(codigo), "avisos": []})


# -------------------------------------------------------------- séries temporais
def _veredicto(p_adf, p_kpss):
    est_adf = p_adf < 0.05
    est_kpss = p_kpss >= 0.05
    if est_adf and est_kpss:
        return "estacionária"
    if not est_adf and not est_kpss:
        return "não estacionária"
    return "inconclusiva"


def _testes(serie, regressao):
    adf = adfuller(serie, regression=regressao, autolag="AIC")
    with warnings.catch_warnings(record=True) as w:
        warnings.simplefilter("always")
        k = kpss(serie, regression=regressao, nlags="auto")
    limite = None
    if any("p-value" in str(x.message) for x in w):
        limite = ">" if k[1] >= 0.1 else "<"
    return adf, k, limite


def _regressao_adf(serie, regressao):
    """Regressão auxiliar do ADF: Δy(t) = α [+ βt] + γ y(t−1) + Σ δᵢ Δy(t−i) + ε."""
    _, _, _, rs = adfuller(serie, regression=regressao, autolag="AIC", regresults=True)
    ols = rs.resols
    p = rs.usedlag
    nomes = ["y(t−1)"] + [f"Δy(t−{i})" for i in range(1, p + 1)]
    if regressao in ("c", "ct"):
        nomes.append("Constante")
    if regressao == "ct":
        nomes.append("Tendência")
    linhas = [[nomes[i] if i < len(nomes) else f"x{i + 1}", ols.params[i], ols.bse[i], ols.tvalues[i]] for i in range(len(ols.params))]
    return linhas, p, int(rs.nobs), float(rs.icbest) if rs.icbest is not None else None


def raiz_unitaria(nome, variavel, regressao="c", amostra=None):
    df0, meta = _conjunto(nome)
    if not meta.get("tempo"):
        raise ErroMotor(_sem_tempo(meta, "Os testes de raiz unitária"))
    fonte = meta.get("fonte")
    d, rot = _quadro((df0, meta), [variavel], amostra)
    s = d[variavel]
    if len(s) < 12:
        raise ErroMotor("Os testes de raiz unitária precisam de pelo menos 12 observações.")
    linhas, factos, res, crit, regs = [], {}, {}, [], []
    for rotulo, chave, serie in [("Nível", "nivel", s), ("1.ª diferença", "dif", s.diff().dropna())]:
        adf, k, limite = _testes(serie, regressao)
        v = _veredicto(adf[1], k[1])
        res[chave] = v
        linhas.append([rotulo, "ADF (H0: raiz unitária)", adf[0], adf[1], int(adf[2]), adf[4]["5%"], "estacionária" if adf[1] < 0.05 else "não estacionária"])
        linhas.append([rotulo, "KPSS (H0: estacionária)", k[0], k[1], int(k[2]), k[3]["5%"],
                       ("estacionária" if k[1] >= 0.05 else "não estacionária") + (f" (p {limite} {0.1 if limite == '>' else 0.01:.2f})".replace(".", ",") if limite else "")])
        factos.update({f"adf.{chave}": adf[0], f"adf_p.{chave}": adf[1], f"kpss.{chave}": k[0], f"kpss_p.{chave}": k[1],
                       f"adf_lags.{chave}": adf[2], f"adf_crit5.{chave}": adf[4]["5%"], f"kpss_crit5.{chave}": k[3]["5%"]})
        crit.append([rotulo, "ADF", adf[0], adf[4]["1%"], adf[4]["5%"], adf[4]["10%"]])
        crit.append([rotulo, "KPSS", k[0], k[3]["1%"], k[3]["5%"], k[3]["10%"]])
        try:
            lr, pl, nobs, ic = _regressao_adf(serie, regressao)
            regs.append(_secao_quadro(f"Regressão auxiliar do ADF ({rotulo.lower()}): {pl} desfasamento(s), {nobs} observações",
                                      ["Termo", "Coeficiente", "Erro-padrão", "t"], lr,
                                      notas="O teste ADF é o t do coeficiente de y(t−1), comparado com os valores críticos de MacKinnon "
                                            "(não com a distribuição t habitual). Desfasamentos escolhidos pelo AIC."))
        except Exception:  # noqa: BLE001
            pass
    if res["nivel"] == "estacionária":
        dsug, concl = 0, f"«{variavel}» é estacionária em nível: I(0)."
    elif res["dif"] in ("estacionária", "inconclusiva"):
        dsug, concl = 1, f"«{variavel}» parece integrada de ordem 1, I(1): use-a em diferenças nos modelos que exigem estacionaridade."
    else:
        dsug, concl = 2, f"«{variavel}» não fica estacionária com uma diferença: pode ser I(2) ou ter quebras estruturais."
    factos["d_sugerido"] = dsug
    za_info = None
    if len(s) >= 20:
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                za = zivot_andrews(s.values, regression="c" if regressao == "c" else "ct", autolag="AIC")
            zst, zp, zcv, zlag, zbp = za[0], za[1], za[2], za[3], za[4]
            zq = rot[int(zbp)] if 0 <= int(zbp) < len(rot) else None
            za_info = {"estatistica": float(zst), "p": float(zp), "quebra": zq}
            linhas.append(["Nível", "Zivot-Andrews (H0: raiz unitária, admitindo uma quebra)", zst, zp, int(zlag), zcv["5%"],
                           ("estacionária com quebra" if zp < 0.05 else "não estacionária") + (f"; quebra em {zq}" if zq else "")])
            crit.append(["Nível", "Zivot-Andrews", zst, zcv["1%"], zcv["5%"], zcv["10%"]])
            factos.update({"za": float(zst), "za_p": float(zp)})
        except Exception:  # noqa: BLE001
            za_info = None
    diag = [{"nome": "Ordem de integração sugerida", "estatistica": dsug, "p": None,
             "estado": "ok" if dsug == 0 else "atencao" if dsug == 2 else "info", "texto": concl}]
    if len(s) < 30:
        diag.append({"nome": "Dimensão da amostra", "estatistica": len(s), "p": None, "estado": "atencao",
                     "texto": "Com menos de 30 observações, os testes de raiz unitária têm pouca potência."})
    det = "constante" if regressao == "c" else "constante e tendência"
    graf = [{"tipo": "linhas", "titulo": f"{variavel} em nível e em 1.ª diferença", "x": rot,
             "series": [{"nome": "Nível", "valores": s.tolist()},
                        {"nome": "1.ª diferença", "valores": s.diff().tolist()}], "separar": True,
             "fonte": fonte}]
    detalhe = [{"titulo": "Hipóteses", "tipo": "lista", "itens": [
        ["ADF", "H0: a série tem raiz unitária (não é estacionária). H1: a série é estacionária. Rejeita-se H0 quando a estatística é mais negativa do que o valor crítico."],
        ["KPSS", "H0: a série é estacionária. H1: tem raiz unitária. Rejeita-se H0 quando a estatística excede o valor crítico."],
        ["Leitura conjunta", "ADF rejeita e KPSS não rejeita: estacionária. ADF não rejeita e KPSS rejeita: não estacionária. Resultados opostos: inconclusivo."],
        ["Zivot-Andrews", "H0: raiz unitária. H1: estacionária com uma quebra no nível na data que mais favorece H1, escolhida pelo próprio teste. Calculado com 20 ou mais observações."],
        ["Termos determinísticos", f"{det.capitalize()}. Use a tendência quando a série cresce de forma sistemática ao longo do tempo."]]},
        _secao_quadro("Valores críticos", ["Série", "Teste", "Estatística", "1%", "5%", "10%"], crit,
                      ["txt", "txt", "num", "num", "num", "num"], "ADF: valores críticos de MacKinnon. KPSS: valores de Kwiatkowski e outros (1992).")]
    detalhe += regs
    detalhe.append(_secao_grafico(_correlograma(s.values, f"Autocorrelação (FAC) de {variavel} em nível", fonte)))
    detalhe.append(_secao_grafico(_correlograma(s.diff().dropna().values, f"Autocorrelação (FAC) da 1.ª diferença de {variavel}", fonte)))
    detalhe.append(_secao_nota("Como ler", [
        "Uma série não estacionária tem média ou variância que mudam no tempo; a sua autocorrelação decai muito devagar.",
        "Regredir séries não estacionárias umas nas outras pode produzir relações espúrias, com R² elevado e sem significado económico.",
        "Com poucas observações ou quebras estruturais (por exemplo, a mudança da série das contas nacionais em 2015), os testes perdem fiabilidade."]))
    codigo = _codigo_base(nome, amostra) + [
        "from statsmodels.tsa.stattools import adfuller, kpss",
        f's = dados["{variavel}"].dropna()',
        f'print(adfuller(s, regression="{regressao}", autolag="AIC"))',
        f'print(kpss(s, regression="{regressao}", nlags="auto"))',
        f'print(adfuller(s.diff().dropna(), regression="{regressao}", autolag="AIC"))',
        f'print(kpss(s.diff().dropna(), regression="{regressao}", nlags="auto"))']
    try:
        leitura = _leitura_raiz(meta, df0, variavel, {"rot": rot, "n": len(s), "regressao": regressao, "factos": factos, "res": res,
                                                      "dsug": dsug, "za": za_info, "r_t": _dinamica(s.tolist())["r_t"], "din": _dinamica(s.tolist())})
    except Exception as e:  # noqa: BLE001
        leitura = {"sintese": "", "seccoes": [], "qualidade": [], "erro": f"{type(e).__name__}: {e}"}
    return _limpar({"tipo": "raiz", "titulo": f"Raiz unitária: {variavel}", "leitura": leitura,
                    "especificacao": {"variavel": variavel, "regressao": regressao, "n": len(s), "amostra": [rot[0], rot[-1]]},
                    "metricas": [{"nome": "Ordem sugerida", "valor": f"I({dsug})", "fmt": "txt"},
                                 {"nome": "Observações", "valor": len(s), "fmt": "int"}],
                    "quadros": [{"titulo": f"Testes ADF e KPSS (termos determinísticos: {det})",
                                 "colunas": ["Série", "Teste", "Estatística", "p-valor", "Desfasamentos", "Valor crítico 5%", "Conclusão a 5%"],
                                 "formatos": ["txt", "txt", "num", "p", "int", "num", "txt"], "linhas": linhas,
                                 "notas": "O ADF testa a hipótese de raiz unitária; o KPSS testa a de estacionaridade. Os p-valores do KPSS são interpolados entre 0,01 e 0,10."}],
                    "diagnosticos": diag, "graficos": graf, "detalhe": detalhe, "factos": factos,
                    "codigo": "\n".join(codigo), "avisos": []})


def _d_sugerido(s):
    try:
        adf, k, _ = _testes(s, "c")
        if _veredicto(adf[1], k[1]) == "estacionária":
            return 0
        adf2, k2, _ = _testes(s.diff().dropna(), "c")
        return 1 if _veredicto(adf2[1], k2[1]) != "não estacionária" else 2
    except Exception:  # noqa: BLE001
        return 1


NOMES_ARIMA = {"const": "Constante", "x1": "Deriva", "drift": "Deriva", "sigma2": "Variância dos choques (σ²)"}


def _nome_param(p):
    if p in NOMES_ARIMA:
        return NOMES_ARIMA[p]
    m = re.fullmatch(r"(ar|ma)\.L(\d+)", p)
    if m:
        return f"{m.group(1).upper()}({m.group(2)})"
    return p


def arima(nome, variavel, p=1, d=None, q=0, automatico=True, deriva=False, passos=8, amostra=None):
    df0, meta = _conjunto(nome)
    if not meta.get("tempo"):
        raise ErroMotor(_sem_tempo(meta, "O modelo ARIMA"))
    fonte = meta.get("fonte")
    dd, rot = _quadro((df0, meta), [variavel], amostra)
    s = dd[variavel].reset_index(drop=True)
    n = len(s)
    if n < 15:
        raise ErroMotor("Um ARIMA precisa de pelo menos 15 observações.")
    passos = max(1, min(int(passos or 8), 40))
    grelha, avisos_arima = [], []
    if automatico:
        d = _d_sugerido(s) if d in (None, "", "auto") else int(d)
        if d >= 2 and n < 30:
            d = 1
            avisos_arima.append("Os testes sugerem d = 2, mas com menos de 30 observações o motor usa d = 1, a escolha mais prudente. Pode fixar d manualmente.")
        tr = "c" if d == 0 else ("t" if deriva else "n")
        limite = 3 if n >= 40 else 2 if n >= 20 else 1
        melhor = None
        for pp in range(limite + 1):
            for qq in range(limite + 1):
                try:
                    with warnings.catch_warnings():
                        warnings.simplefilter("ignore")
                        m = ARIMA(s.values, order=(pp, d, qq), trend=tr).fit()
                    grelha.append([f"ARIMA({pp},{d},{qq})", m.aic, m.bic])
                    if melhor is None or m.aic < melhor[0]:
                        melhor = (m.aic, pp, qq)
                except Exception:  # noqa: BLE001
                    continue
        if melhor is None:
            raise ErroMotor("Nenhum modelo ARIMA convergiu com estes dados.")
        p, q = melhor[1], melhor[2]
    else:
        p, d, q = int(p), int(d if d not in (None, "", "auto") else 0), int(q)
    tr = "c" if d == 0 else ("t" if deriva else "n")
    m = ARIMA(s.values, order=(p, d, q), trend=tr).fit()
    ci = m.conf_int(0.05)
    linhas, factos = [], {}
    for i, nomep in enumerate(m.param_names):
        lab = _nome_param(nomep)
        if nomep == "sigma2":
            # A inferência sobre a variância dos choques não interessa aqui e é numericamente frágil.
            linhas.append([lab, m.params[i], None, None, None, None, None, ""])
            factos[f"coef.{lab}"] = m.params[i]
            continue
        vals = [m.params[i], m.bse[i], m.tvalues[i], m.pvalues[i], ci[i][0], ci[i][1]]
        linhas.append([lab] + vals + [_sig(m.pvalues[i])])
        for kf, val in zip(["coef", "ep", "z", "p", "ic_inf", "ic_sup"], vals):
            factos[f"{kf}.{lab}"] = val
    factos.update({"aic": m.aic, "bic": m.bic, "hqic": m.hqic, "loglik": m.llf, "n": n, "p": p, "d": d, "q": q})
    diag = []
    resid = m.resid[d:] if d > 0 else m.resid
    L = max(1, min(10, n // 5))
    lb = acorr_ljungbox(resid, lags=[L], return_df=True)
    lbs, lbp = float(lb["lb_stat"].iloc[0]), float(lb["lb_pvalue"].iloc[0])
    diag.append({"nome": f"Autocorrelação dos resíduos (Ljung-Box, {L} desfasamentos)", "estatistica": lbs, "p": lbp,
                 "estado": _estado(lbp), "texto": "Os resíduos comportam-se como ruído branco a 5%." if lbp >= 0.05 else
                 "Os resíduos ainda têm autocorrelação: experimente outras ordens p e q."})
    jb, jbp, _, _ = jarque_bera(resid)
    diag.append({"nome": "Normalidade dos resíduos (Jarque-Bera)", "estatistica": jb, "p": jbp, "estado": _estado(jbp),
                 "texto": "Não se rejeita a normalidade dos resíduos a 5%." if jbp >= 0.05 else
                 "Rejeita-se a normalidade dos resíduos: os intervalos de previsão podem estar mal calibrados."})
    raizes_ok = all(abs(r) > 1 for r in list(m.arroots) + list(m.maroots))
    diag.append({"nome": "Estacionaridade e invertibilidade", "estatistica": None, "p": None,
                 "estado": "ok" if raizes_ok else "atencao",
                 "texto": "Todas as raízes estão fora do círculo unitário." if raizes_ok else
                 "Há raízes perto ou dentro do círculo unitário: o modelo pode ser instável."})
    factos.update({"lb": lbs, "lb_p": lbp, "jb": jb, "jb_p": jbp})
    prev = m.get_forecast(passos)
    media = prev.predicted_mean
    ic = prev.conf_int(alpha=0.05)
    futuros = _rot_futuros(rot, passos)
    linhas_prev = [[futuros[i], media[i], ic[i][0], ic[i][1]] for i in range(passos)]
    for i in range(passos):
        factos[f"previsao.{futuros[i]}"] = media[i]
        factos[f"previsao_inf.{futuros[i]}"] = ic[i][0]
        factos[f"previsao_sup.{futuros[i]}"] = ic[i][1]
    quadros = [{"titulo": f"ARIMA({p},{d},{q}) para {variavel}",
                "colunas": ["Parâmetro", "Estimativa", "Erro-padrão", "z", "p-valor", "IC 95% inf.", "IC 95% sup.", ""],
                "formatos": ["txt", "num", "num", "num", "p", "num", "num", "txt"], "linhas": linhas,
                "notas": f"Estimação por máxima verosimilhança com {n} observações. *** p < 0,01; ** p < 0,05; * p < 0,1."},
               {"titulo": f"Previsão a {passos} {'período' if passos == 1 else 'períodos'}", "colunas": ["Período", "Previsão", "IC 95% inf.", "IC 95% sup."],
                "formatos": ["txt", "num", "num", "num"], "linhas": linhas_prev}]
    if grelha:
        grelha.sort(key=lambda r: r[1])
        quadros.append({"titulo": "Modelos comparados (ordenados pelo AIC)", "colunas": ["Modelo", "AIC", "BIC"],
                        "formatos": ["txt", "num", "num"], "linhas": grelha[:8],
                        "notas": f"A ordem de integração d = {d} veio dos testes ADF e KPSS." if automatico else None})
    hist = 60
    graf = [{"tipo": "leque", "titulo": f"{variavel}: histórico e previsão", "x": rot[-hist:],
             "historico": s.tolist()[-hist:], "x_prev": futuros, "previsao": list(media),
             "inf": [r[0] for r in ic], "sup": [r[1] for r in ic], "fonte": fonte}]
    # ------------------------------------------------------------- detalhe
    lbs_linhas = []
    nlb = max(1, min(12, len(resid) // 3))
    lbt = acorr_ljungbox(resid, lags=list(range(1, nlb + 1)), return_df=True)
    for lag in range(1, nlb + 1):
        lbs_linhas.append([lag, float(lbt["lb_stat"].iloc[lag - 1]), float(lbt["lb_pvalue"].iloc[lag - 1])])
    raizes = [["AR", complex(r).real, complex(r).imag, abs(r)] for r in m.arroots] + \
             [["MA", complex(r).real, complex(r).imag, abs(r)] for r in m.maroots]
    termos = []
    if p:
        termos.append("(1 − " + " − ".join(f"φ{i}L{'' if i == 1 else f'^{i}'}" for i in range(1, p + 1)) + ")")
    if d:
        termos.append("(1 − L)" + ("" if d == 1 else f"^{d}"))
    lado_esq = " ".join(termos) + " yₜ" if termos else "yₜ"
    lado_dir = ("c + " if tr == "c" else "δ·t + " if tr == "t" else "") + \
               ("(1 + " + " + ".join(f"θ{i}L{'' if i == 1 else f'^{i}'}" for i in range(1, q + 1)) + ") εₜ" if q else "εₜ")
    detalhe = [{"titulo": "Especificação", "tipo": "lista", "itens": [
        ["Equação", f"{lado_esq} = {lado_dir}, em que L é o operador de desfasamento e εₜ é ruído branco."],
        ["Escolha da ordem", "Automática: d pelos testes ADF e KPSS; p e q pelo menor AIC na grelha de modelos." if automatico else "Fixada pelo utilizador."],
        ["Estimação", "Máxima verosimilhança exacta (filtro de Kalman)."],
        ["Critérios de informação", f"AIC = {_fmt(m.aic)}; BIC = {_fmt(m.bic)}; HQIC = {_fmt(m.hqic)}; log-verosimilhança = {_fmt(m.llf)}."]]},
        _secao_quadro("Ljung-Box por desfasamento", ["Desfasamentos", "Q", "p-valor"], lbs_linhas, ["int", "num", "p"],
                      "H0: os resíduos não têm autocorrelação até ao desfasamento indicado.")]
    if raizes:
        detalhe.append(_secao_quadro("Raízes dos polinómios", ["Polinómio", "Parte real", "Parte imaginária", "Módulo"], raizes,
                                     ["txt", "num", "num", "num"], "O modelo é estacionário e invertível se todos os módulos forem maiores do que 1."))
    detalhe.append(_secao_grafico(_correlograma(np.asarray(resid), "Autocorrelação (FAC) dos resíduos", fonte)))
    detalhe.append(_secao_grafico(_histograma(pd.Series(resid), "Distribuição dos resíduos", fonte)))
    detalhe.append(_secao_texto("Saída completa do estimador", str(m.summary()), "Formato original da biblioteca statsmodels, em inglês."))
    codigo = _codigo_base(nome, amostra) + [
        "from statsmodels.tsa.arima.model import ARIMA",
        f's = dados["{variavel}"].dropna().values',
        f'modelo = ARIMA(s, order=({p}, {d}, {q}), trend="{tr}").fit()',
        "print(modelo.summary())",
        f"print(modelo.get_forecast({passos}).summary_frame(alpha=0.05))"]
    ar1 = None
    for i, nomep in enumerate(m.param_names):
        if nomep == "ar.L1":
            ar1 = {"coef": float(m.params[i]), "p": float(m.pvalues[i])}
    raizes_mod = [abs(r) for r in list(m.arroots) + list(m.maroots)]
    try:
        leitura = _leitura_arima(meta, df0, variavel, {
            "ordem": (p, d, q), "automatico": automatico, "n_modelos": len(grelha), "ar1": ar1, "lb_p": lbp, "jb_p": float(jbp),
            "raiz_min": min(raizes_mod) if raizes_mod else None, "n": n, "din": _dinamica(s.tolist()),
            "prev": {"periodo": futuros[-1], "media": float(media[-1]), "inf": float(ic[-1][0]), "sup": float(ic[-1][1])}})
    except Exception as e:  # noqa: BLE001
        leitura = {"sintese": "", "seccoes": [], "qualidade": [], "erro": f"{type(e).__name__}: {e}"}
    return _limpar({"tipo": "arima", "titulo": f"ARIMA({p},{d},{q}): {variavel}", "leitura": leitura,
                    "especificacao": {"variavel": variavel, "ordem": [p, d, q], "automatico": automatico,
                                      "deriva": deriva, "passos": passos, "n": n, "amostra": [rot[0], rot[-1]]},
                    "metricas": [{"nome": "Modelo", "valor": f"ARIMA({p},{d},{q})", "fmt": "txt"},
                                 {"nome": "AIC", "valor": m.aic, "fmt": "num"},
                                 {"nome": "Observações", "valor": n, "fmt": "int"}],
                    "quadros": quadros, "diagnosticos": diag, "graficos": graf, "detalhe": detalhe, "factos": factos,
                    "codigo": "\n".join(codigo), "avisos": avisos_arima})


def var(nome, variaveis, max_lags=None, criterio="aic", passos=8, horizonte=10, amostra=None):
    if not variaveis or len(variaveis) < 2:
        raise ErroMotor("Um VAR precisa de pelo menos duas variáveis.")
    if len(variaveis) > 6:
        raise ErroMotor("Use no máximo seis variáveis num VAR nesta versão.")
    df0, meta = _conjunto(nome)
    if not meta.get("tempo"):
        raise ErroMotor(_sem_tempo(meta, "O modelo VAR"))
    fonte = meta.get("fonte")
    d, rot = _quadro((df0, meta), list(variaveis), amostra)
    d = d.reset_index(drop=True)
    n, k = d.shape
    teto = int((n - 1) / (k + 1)) - 1
    if teto < 1:
        raise ErroMotor(f"Com {n} observações e {k} variáveis não há graus de liberdade para um VAR.")
    padrao = max(1, min(8, n // 10))
    ml = max(1, min(int(max_lags) if max_lags else padrao, teto))
    modelo = VAR(d)
    sel = modelo.select_order(ml)
    ics = sel.ics
    escolhido = sel.selected_orders
    crit = criterio if criterio in escolhido else "aic"
    p = max(1, int(escolhido[crit]))
    res = modelo.fit(p)
    factos = {"p": p, "n": int(res.nobs), "k": k}
    linhas_sel = []
    for lag in range(len(ics["aic"])):
        linhas_sel.append([lag] + [ics[c][lag] for c in ("aic", "bic", "hqic", "fpe")])
    quadros = [{"titulo": "Escolha do número de desfasamentos",
                "colunas": ["Desfasamentos", "AIC", "BIC", "HQIC", "FPE"], "formatos": ["int", "num", "num", "num", "num"],
                "linhas": linhas_sel,
                "notas": "Ordem escolhida por cada critério: " + "; ".join(f"{c.upper()} = {escolhido[c]}" for c in ("aic", "bic", "hqic", "fpe")) +
                f". Usado: {crit.upper()} (mínimo de 1)."}]
    for c in ("aic", "bic", "hqic", "fpe"):
        factos[f"ordem.{c}"] = escolhido[c]
    for eq in variaveis:
        linhas = []
        for termo in res.params.index:
            mt = re.fullmatch(r"L(\d+)\.(.+)", termo)
            lab = "Constante" if termo == "const" else f"{mt.group(2)} (t−{mt.group(1)})" if mt else termo
            c, ep, pv = res.params.loc[termo, eq], res.stderr.loc[termo, eq], res.pvalues.loc[termo, eq]
            linhas.append([lab, c, ep, pv, _sig(pv)])
            factos[f"coef.{eq}.{lab}"] = c
            factos[f"p.{eq}.{lab}"] = pv
        quadros.append({"titulo": f"Equação de {eq}", "colunas": ["Termo", "Coeficiente", "Erro-padrão", "p-valor", ""],
                        "formatos": ["txt", "num", "num", "p", "txt"], "linhas": linhas, "recolhido": True})
    gl, granger_det = [], []
    for caus in variaveis:
        linha = [caus]
        for efeito in variaveis:
            if caus == efeito:
                linha.append(None)
                continue
            t = res.test_causality(efeito, [caus], kind="f")
            linha.append(float(t.pvalue))
            factos[f"granger_p.{caus}.{efeito}"] = float(t.pvalue)
            g1, g2 = t.df if isinstance(t.df, (list, tuple)) else (t.df, None)
            granger_det.append([f"{caus} → {efeito}", float(t.test_statistic), g1, g2, float(t.crit_value), float(t.pvalue), _decisao(float(t.pvalue))])
        gl.append(linha)
    quadros.insert(1, {"titulo": "Causalidade de Granger (p-valores)", "colunas": ["Causa ↓ / efeito →"] + list(variaveis),
                       "formatos": ["txt"] + ["p"] * k, "linhas": gl,
                       "notas": "Cada célula testa se a variável da linha ajuda a prever a da coluna. p < 0,05: rejeita-se a ausência de causalidade de Granger."})
    diag = []
    estavel = bool(res.is_stable())
    modmin = float(np.min(np.abs(res.roots))) if len(res.roots) else None
    diag.append({"nome": "Estabilidade do VAR", "estatistica": modmin, "p": None, "estado": "ok" if estavel else "atencao",
                 "texto": "O VAR é estável: todas as raízes do polinómio característico estão fora do círculo unitário." if estavel else
                 "O VAR não é estável: as funções impulso-resposta e as previsões não são fiáveis. Use as variáveis em diferenças."})
    factos["raiz_min"] = modmin
    try:
        nl = max(p + 1, min(10, int(res.nobs) // 5))
        w = res.test_whiteness(nlags=nl)
        diag.append({"nome": f"Autocorrelação dos resíduos (Portmanteau, {nl} desfasamentos)", "estatistica": float(w.test_statistic),
                     "p": float(w.pvalue), "estado": _estado(float(w.pvalue)),
                     "texto": "Não há sinal de autocorrelação residual a 5%." if w.pvalue >= 0.05 else
                     "Há autocorrelação residual: experimente mais desfasamentos."})
        factos["portmanteau_p"] = float(w.pvalue)
    except Exception:  # noqa: BLE001
        pass
    try:
        nt = res.test_normality()
        diag.append({"nome": "Normalidade dos resíduos (Jarque-Bera multivariado)", "estatistica": float(nt.test_statistic),
                     "p": float(nt.pvalue), "estado": _estado(float(nt.pvalue)),
                     "texto": "Não se rejeita a normalidade dos resíduos a 5%." if nt.pvalue >= 0.05 else
                     "Rejeita-se a normalidade dos resíduos a 5%."})
        factos["normalidade_p"] = float(nt.pvalue)
    except Exception:  # noqa: BLE001
        pass
    nparam = k * p + 1
    if n < 50 or nparam > int(res.nobs) / 3:
        diag.append({"nome": "Graus de liberdade", "estatistica": nparam, "p": None, "estado": "atencao",
                     "texto": f"Cada equação estima {nparam} parâmetros com {int(res.nobs)} observações: as estimativas são imprecisas."})
    nao_est = []
    for v in variaveis:
        try:
            if adfuller(d[v], autolag="AIC")[1] > 0.1:
                nao_est.append(v)
        except Exception:  # noqa: BLE001
            pass
    if nao_est:
        diag.append({"nome": "Estacionaridade das variáveis (ADF)", "estatistica": None, "p": None, "estado": "atencao",
                     "texto": "Parecem ter raiz unitária: " + ", ".join(nao_est) +
                     ". Considere usá-las em diferenças (pode escolher a transformação no formulário) ou testar cointegração."})
    horizonte = max(4, min(int(horizonte or 10), 24))
    irf = res.irf(horizonte)
    oirf = irf.orth_irfs
    ep = irf.stderr(orth=True)
    respostas = []
    for i, resp in enumerate(variaveis):
        for j, choque in enumerate(variaveis):
            vals = oirf[:, i, j]
            respostas.append({"resposta": resp, "choque": choque, "valores": vals.tolist(),
                              "inf": (vals - 1.96 * ep[:, i, j]).tolist(), "sup": (vals + 1.96 * ep[:, i, j]).tolist()})
            factos[f"irf.{resp}.{choque}.1"] = vals[1] if len(vals) > 1 else vals[0]
            factos[f"irf.{resp}.{choque}.0"] = vals[0]
    fevd = res.fevd(horizonte)
    lin_fevd = []
    for i, resp in enumerate(variaveis):
        dec = fevd.decomp[i][horizonte - 1]
        lin_fevd.append([resp] + list(dec * 100))
        for j, choque in enumerate(variaveis):
            factos[f"fevd.{resp}.{choque}"] = dec[j] * 100
    quadros.insert(2, {"titulo": f"Decomposição da variância do erro de previsão a {horizonte} períodos (%)",
                       "colunas": ["Variável ↓ / choque →"] + list(variaveis), "formatos": ["txt"] + ["num"] * k,
                       "linhas": lin_fevd, "notas": "Identificação de Cholesky pela ordem das variáveis escolhida."})
    passos = max(1, min(int(passos or 8), 24))
    media, inf, sup = res.forecast_interval(d.values[-p:], passos, alpha=0.05)
    futuros = _rot_futuros(rot, passos)
    graf = [{"tipo": "irf", "titulo": "Funções impulso-resposta ortogonalizadas (choque de um desvio-padrão)",
             "variaveis": list(variaveis), "horizonte": horizonte, "respostas": respostas,
             "nota": "Intervalos de 95% assintóticos; identificação de Cholesky pela ordem das variáveis."}]
    for i, v in enumerate(variaveis):
        graf.append({"tipo": "leque", "titulo": f"{v}: histórico e previsão do VAR", "x": rot[-60:],
                     "historico": d[v].tolist()[-60:], "x_prev": futuros, "previsao": media[:, i].tolist(),
                     "inf": inf[:, i].tolist(), "sup": sup[:, i].tolist(), "fonte": fonte, "pequeno": True})
        for h in range(passos):
            factos[f"previsao.{v}.{futuros[h]}"] = media[h, i]
    # ------------------------------------------------------------- detalhe
    rc = res.resid_corr
    detalhe = [{"titulo": "Especificação", "tipo": "lista", "itens": [
        ["Modelo", f"yₜ = c + A₁yₜ₋₁ + … + A{p}yₜ₋{p} + uₜ, com {k} variáveis e {p} desfasamento(s): {nparam} parâmetros por equação."],
        ["Estimação", "Mínimos quadrados equação a equação (equivalente a máxima verosimilhança gaussiana)."],
        ["Critérios de informação", f"AIC = {_fmt(res.aic)}; BIC = {_fmt(res.bic)}; HQIC = {_fmt(res.hqic)}; FPE = {_fmt(res.fpe, 6)}; log-verosimilhança = {_fmt(res.llf)}."],
        ["Identificação", "Choques ortogonalizados pela decomposição de Cholesky: a primeira variável não reage no próprio período aos choques das seguintes."]]},
        _secao_quadro("Testes de causalidade de Granger", ["Hipótese", "F", "gl num.", "gl den.", "Valor crítico 5%", "p-valor", "Decisão"],
                      granger_det, ["txt", "num", "int", "int", "num", "p", "txt"],
                      "H0: os desfasamentos da causa não ajudam a prever o efeito (coeficientes conjuntamente nulos)."),
        _secao_quadro("Correlação dos resíduos", ["Variável"] + list(variaveis), [[variaveis[i]] + list(rc[i]) for i in range(k)],
                      notas="Correlações contemporâneas elevadas tornam a ordem de Cholesky mais importante para as respostas a impulsos."),
        _secao_quadro("Módulos das raízes do polinómio característico", ["Raiz", "Módulo"],
                      [[i + 1, float(abs(r))] for i, r in enumerate(res.roots)], ["int", "num"],
                      "O VAR é estável se todos os módulos forem maiores do que 1.")]
    for i, resp in enumerate(variaveis):
        detalhe.append(_secao_quadro(f"Decomposição da variância de {resp} por horizonte (%)", ["Horizonte"] + list(variaveis),
                                     [[h + 1] + list(fevd.decomp[i][h] * 100) for h in range(horizonte)], ["int"] + ["num"] * k))
    detalhe.append(_secao_texto("Saída completa do estimador", str(res.summary()), "Formato original da biblioteca statsmodels, em inglês."))
    codigo = _codigo_base(nome, amostra) + [
        "from statsmodels.tsa.api import VAR",
        f"d = dados[{list(variaveis)!r}].dropna()",
        "modelo = VAR(d)",
        f"print(modelo.select_order({ml}).summary())",
        f"res = modelo.fit({p})",
        "print(res.summary())",
        f'print(res.test_causality("{variaveis[0]}", ["{variaveis[1]}"], kind="f").summary())',
        f"res.irf({horizonte}).plot(orth=True)"]
    irf1 = []
    for r_ in respostas:
        if r_["resposta"] != r_["choque"] and len(r_["valores"]) > 1:
            irf1.append({"resposta": r_["resposta"], "choque": r_["choque"], "valor": r_["valores"][1], "inf": r_["inf"][1], "sup": r_["sup"][1]})
    rc_off = [abs(rc[i][j]) for i in range(k) for j in range(k) if i != j]
    try:
        leitura = _leitura_var(meta, df0, list(variaveis), {
            "p": p, "criterio": crit, "nobs": int(res.nobs), "nparam": nparam, "estavel": estavel, "horizonte": horizonte,
            "granger": {(c, e): factos.get(f"granger_p.{c}.{e}") for c in variaveis for e in variaveis if c != e},
            "fevd": {resp: {ch: factos.get(f"fevd.{resp}.{ch}") for ch in variaveis} for resp in variaveis},
            "irf1": irf1, "nao_est": nao_est, "portmanteau_p": factos.get("portmanteau_p"), "normalidade_p": factos.get("normalidade_p"),
            "resid_corr_max": max(rc_off) if rc_off else None})
    except Exception as e:  # noqa: BLE001
        leitura = {"sintese": "", "seccoes": [], "qualidade": [], "erro": f"{type(e).__name__}: {e}"}
    return _limpar({"tipo": "var", "titulo": f"VAR({p}): " + ", ".join(variaveis), "leitura": leitura,
                    "especificacao": {"variaveis": list(variaveis), "p": p, "criterio": crit, "n": int(res.nobs),
                                      "passos": passos, "horizonte": horizonte, "amostra": [rot[0], rot[-1]]},
                    "metricas": [{"nome": "Desfasamentos", "valor": p, "fmt": "int"},
                                 {"nome": "Observações usadas", "valor": int(res.nobs), "fmt": "int"},
                                 {"nome": "Estável", "valor": "sim" if estavel else "não", "fmt": "txt"}],
                    "quadros": quadros, "diagnosticos": diag, "graficos": graf, "detalhe": detalhe, "factos": factos,
                    "codigo": "\n".join(codigo), "avisos": []})


# =========================================================================
# Leituras (versão 0.3): interpretação em texto corrido e qualidade da amostra
# =========================================================================
# Cada análise devolve "leitura": {"sintese", "seccoes": [{"titulo", "paragrafos"}], "qualidade": [...]}.
# Os textos são escritos em português anterior ao Acordo Ortográfico de 1990, em parágrafos, sem listas.
# Cada problema da amostra explica o que se observou, porque acontece e como se corrige; quando a
# correcção cabe na app, "accao" descreve os passos que o botão aplica.

FREQ_TXT = {"anual": ("anuais", "ano", "anos"), "trimestral": ("trimestrais", "trimestre", "trimestres"),
            "mensal": ("mensais", "mês", "meses")}

EVENTOS = {
    "Angola": {
        1992: "o regresso da guerra civil depois das eleições de 1992",
        1993: "o período de guerra civil e de hiperinflação da década de 1990",
        1994: "o período de guerra civil e de hiperinflação da década de 1990",
        1995: "o período de hiperinflação da década de 1990",
        1996: "o período de hiperinflação da década de 1990",
        1997: "o período de hiperinflação da década de 1990",
        1998: "o recomeço da guerra civil e a queda do preço do petróleo",
        1999: "o período de guerra civil e de inflação muito elevada",
        2002: "o fim da guerra civil, em Abril de 2002",
        2008: "o pico do preço do petróleo e o início da crise financeira internacional",
        2009: "a crise financeira internacional e a queda do preço do petróleo",
        2014: "o início da queda do preço do petróleo, na segunda metade do ano",
        2015: "a queda do preço do petróleo e a mudança de série das Contas Nacionais do INE",
        2016: "a recessão e a crise cambial associadas ao preço baixo do petróleo",
        2018: "a liberalização do regime cambial e a forte depreciação do kwanza",
        2019: "a continuação da depreciação do kwanza",
        2020: "a pandemia de COVID-19 e o colapso do preço do petróleo",
        2023: "a forte depreciação do kwanza a meio do ano",
    },
    "Mundo": {
        1986: "o colapso do preço do petróleo de 1986",
        1990: "a subida do preço do petróleo com a invasão do Kuwait",
        1998: "a queda do preço do petróleo depois da crise asiática",
        2008: "o pico e a queda abrupta do preço do petróleo",
        2009: "a crise financeira internacional",
        2014: "o início da queda do preço do petróleo",
        2015: "a queda do preço do petróleo entre 2014 e 2016",
        2016: "a queda do preço do petróleo entre 2014 e 2016",
        2020: "a pandemia de COVID-19",
        2022: "a subida dos preços da energia depois da invasão da Ucrânia",
    },
    "EUA": {
        1974: "o primeiro choque petrolífero e a recessão de 1973 a 1975",
        1975: "a recessão de 1973 a 1975",
        1980: "a recessão de 1980 e a política monetária restritiva",
        1981: "a recessão de 1981 e 1982",
        1982: "a recessão de 1981 e 1982",
        1991: "a recessão de 1990 e 1991",
        2001: "a recessão de 2001",
        2008: "a Grande Recessão",
        2009: "a Grande Recessão",
    },
}

DESCR_T = {"log": "o logaritmo", "diff": "a primeira diferença", "diff2": "a segunda diferença",
           "dlog": "a taxa de crescimento", "pct": "a variação percentual", "homologa": "a variação homóloga",
           "quadrado": "o quadrado", "raiz": "a raiz quadrada", "inverso": "o inverso", "padronizar": "o valor padronizado",
           "indice": "o índice", "hp_ciclo": "a componente cíclica", "hp_tendencia": "a tendência de Hodrick-Prescott",
           "mm": "a média móvel"}
UNID_T = {"log": None, "dlog": "%", "pct": "%", "homologa": "%", "quadrado": None, "raiz": None, "inverso": None,
          "padronizar": "desvios-padrão", "indice": None}
ESTACIONARIAS = {"diff", "diff2", "dlog", "pct", "homologa", "hp_ciclo", "padronizar"}
UNIDADE_RE = re.compile(r"%|Kz|USD|dólar|barril|milh|milhar|TWh|kwanza", re.I)
CONTRACCOES = {("de", "o"): "do", ("de", "a"): "da", ("de", "os"): "dos", ("de", "as"): "das",
               ("em", "o"): "no", ("em", "a"): "na", ("em", "os"): "nos", ("em", "as"): "nas",
               ("a", "o"): "ao", ("a", "a"): "à", ("a", "os"): "aos", ("a", "as"): "às",
               ("por", "o"): "pelo", ("por", "a"): "pela", ("por", "os"): "pelos", ("por", "as"): "pelas"}


def definir_contexto(nome, rotulos=None, pais=None, quebra=None, preliminar=None, titulo=None, unidade=None):
    """Regista rótulos e contexto do conjunto (país, quebras de série, dados preliminares, unidade de observação) para as leituras."""
    _, meta = _conjunto(nome)
    meta["contexto"] = {"rotulos": dict(rotulos or {}), "pais": pais, "quebra": quebra,
                        "preliminar": str(preliminar) if preliminar else None, "titulo": titulo,
                        "unidade": dict(unidade) if isinstance(unidade, dict) and unidade.get("plural") else None}
    return {"ok": True}


# Artigo definido das províncias de Angola, para frases em que o nome é sujeito («o Huambo tem…»).
ARTIGO_PROV = {"Bengo": "o", "Bié": "o", "Cuando": "o", "Cuando Cubango": "o", "Cuanza Norte": "o", "Cuanza Sul": "o", "Cubango": "o",
               "Cunene": "o", "Huambo": "o", "Icolo e Bengo": "o", "Moxico": "o", "Moxico Leste": "o", "Namibe": "o", "Uíge": "o",
               "Zaire": "o", "Huíla": "a", "Lunda Norte": "a", "Lunda Sul": "a"}


def _sujeito(rotulo, inicio=False, painel=False):
    """Nome de uma unidade como sujeito da frase, com artigo quando é uma província que o pede; num painel, «Luanda, em 2024»."""
    m = re.fullmatch(r"(.+?) (\d{4}(?:\s*[TtQq]\d|-\d{1,2})?)", str(rotulo)) if painel else None
    nome, quando = (m.group(1), m.group(2)) if m else (str(rotulo), None)
    art = ARTIGO_PROV.get(nome)
    txt = f"{art} {nome}" if art else nome
    if inicio:
        txt = txt[0].upper() + txt[1:]
    return f"{txt}, em {quando}," if quando else txt


def _prep(prep, rotulo, painel=False):
    """«em Luanda», «no Huambo», «da Huíla»: preposição com o artigo das províncias; num painel, «em Luanda, em 2024»."""
    m = re.fullmatch(r"(.+?) (\d{4}(?:\s*[TtQq]\d|-\d{1,2})?)", str(rotulo)) if painel else None
    nome, quando = (m.group(1), m.group(2)) if m else (str(rotulo), None)
    art = ARTIGO_PROV.get(nome)
    contr = {("em", "o"): "no", ("em", "a"): "na", ("de", "o"): "do", ("de", "a"): "da", ("a", "o"): "ao", ("a", "a"): "à"}
    txt = f"{contr[(prep, art)]} {nome}" if art else f"{prep} {nome}"
    return f"{txt}, em {quando}" if quando else txt


def _em(rotulo, painel=False):
    return _prep("em", rotulo, painel)


def _nome_unid(meta):
    """Nome das unidades comparadas: «províncias», «municípios» ou «unidades»."""
    u = (meta.get("contexto") or {}).get("unidade") or {}
    if meta.get("painel"):
        return u.get("entidades") or "unidades"
    return u.get("plural") or "unidades"


def _unidades(meta, n, plural_so=False):
    """«21 províncias», «1 província» ou, sem unidade conhecida, «21 observações»."""
    u = (meta.get("contexto") or {}).get("unidade") or {}
    sing, plur = u.get("singular") or "observação", u.get("plural") or "observações"
    if plural_so:
        return plur
    return f"{n} {sing if n == 1 else plur}"


# ----------------------------------------------------------------- texto
def _t(x, casas=None):
    """Número para texto corrido: vírgula decimal, espaço nos milhares e sinal de menos tipográfico."""
    if x is None:
        return "—"
    try:
        x = float(x)
    except (TypeError, ValueError):
        return str(x)
    if math.isnan(x) or math.isinf(x):
        return "—"
    ax = abs(x)
    if casas is None:
        casas = 0 if ax >= 1000 else 1 if ax >= 100 else 2 if ax >= 0.995 else 3 if ax >= 0.01 or ax == 0 else 4
    txt = f"{ax:,.{casas}f}".replace(",", " ").replace(".", ",")
    neg = x < 0 and float(f"{ax:.{casas}f}") != 0
    return ("−" if neg else "") + txt


def _tp(p):
    if p is None or (isinstance(p, float) and math.isnan(p)):
        return "p-valor indisponível"
    return "p < 0,001" if p < 0.001 else "p = " + f"{p:.3f}".replace(".", ",")


def _tu(x, u=None, casas=None):
    if casas is None and u and u.startswith("%") and x is not None:
        try:
            casas = 2 if abs(float(x)) < 100 else 1
        except (TypeError, ValueError):
            casas = None
    s = _t(x, casas)
    if not u or s == "—":
        return s
    return s + u if u.startswith("%") else f"{s} {u}"


def _tdif(x, u=None, casas=None):
    """Diferença entre valores: em pontos percentuais quando a unidade é uma percentagem."""
    if u and u.startswith("%"):
        q = _t(x, 2 if casas is None else casas)
        return f"{q} {'ponto percentual' if q in ('1,00', '−1,00') else 'pontos percentuais'}{u[1:]}"
    return _tu(x, u, casas)


def _tpct(x, casas=0):
    return _t(x, casas) + "%"


def _lista(itens, conj="e"):
    itens = [i for i in itens if i]
    if not itens:
        return ""
    return itens[0] if len(itens) == 1 else ", ".join(itens[:-1]) + f" {conj} " + itens[-1]


def _lista_pv(itens):
    """Enumeração com ponto e vírgula, para itens que já têm vírgulas."""
    itens = [i for i in itens if i]
    if len(itens) <= 1:
        return "".join(itens)
    return "; ".join(itens[:-1]) + "; e " + itens[-1]


def _cap(s):
    """Maiúscula inicial; o sinal «, se existir, é saltado. Não mexe em frases que começam por um número."""
    for i, ch in enumerate(s):
        if ch.isalpha():
            return s[:i] + ch.upper() + s[i + 1:]
        if ch.isdigit():
            return s
    return s


def _tem_tendencia(dn):
    """Tendência forte: linear (|r| com o tempo ≥ 0,8) ou exponencial (logaritmo quase linear e a crescer)."""
    if not dn or dn.get("r_t") is None:
        return False
    return abs(dn["r_t"]) >= 0.8 or ((dn.get("r2_exp") or 0) >= 0.9 and (dn.get("g_exp") or 0) > 1)


def _com(prep, nome):
    """Contrai a preposição com o artigo do nome: «de» + «o logaritmo» dá «do logaritmo»."""
    art, _, resto = nome.partition(" ")
    c = CONTRACCOES.get((prep, art))
    return f"{c} {resto}" if c and resto else f"{prep} {nome}"


def _q(nivel, titulo, texto, accao=None):
    return {"nivel": nivel, "titulo": titulo, "texto": texto, "accao": accao}


def _forca(r):
    a = abs(r)
    return "muito forte" if a >= 0.9 else "forte" if a >= 0.7 else "moderada" if a >= 0.4 else "fraca" if a >= 0.2 else "praticamente nula"


def _efeito_d(d):
    if d is None:
        return "indeterminada"
    a = abs(d)
    return "grande" if a >= 0.8 else "média" if a >= 0.5 else "pequena" if a >= 0.2 else "muito pequena"


# ------------------------------------------------------------- variáveis
def _partir_rotulo(r):
    nome, u = r.strip(), None
    m = re.match(r"^(.*?)\s*\(([^()]*)\)\s*$", nome)
    if m:
        cand = m.group(2).split(";")[0].strip()
        nome = m.group(1).strip()
        u = cand if UNIDADE_RE.search(cand) else None
    if not u:
        m = re.match(r"^(.*?)\s+em\s+(%\s*d[oa]\s+.+)$", nome)
        if m:
            nome, u = m.group(1).strip(), m.group(2).strip()
    return nome, u


def _dv(meta, v):
    """Nome legível, unidade e transformação de uma variável, para os textos."""
    der = (meta.get("derivadas") or {}).get(v)
    if der:
        t = der.get("tipo")
        if t == "tendencia":
            return {"cod": v, "nome": "a tendência linear", "unidade": None, "tipo": "tendencia", "base": None}
        if t == "dummy":
            unid = not meta.get("tempo") and der.get("inicio") == der.get("fim")
            return {"cod": v, "nome": (f"a variável binária de {der.get('inicio')}" if unid else
                                       f"a variável binária de {der.get('inicio')} a {der.get('fim')}"), "unidade": None,
                    "tipo": "dummy", "base": None, "inicio": der.get("inicio"), "fim": der.get("fim"), "unidade_obs": unid,
                    "painel": bool(meta.get("painel"))}
        if t == "sazonal":
            return {"cod": v, "nome": f"a variável sazonal «{v}»", "unidade": None, "tipo": "sazonal", "base": None}
        b = _dv(meta, der.get("de"))
        k = int(der.get("lag", 1) or 1)
        if t == "lag":
            nome = f"{b['nome']} no período anterior" if k == 1 else f"{b['nome']} com {k} períodos de atraso"
        else:
            nome = f"{DESCR_T.get(t, 'a transformação')} {_com('de', b['nome'])}"
            if t == "mm":
                nome += f" de {k} períodos"
        unidade = UNID_T[t] if t in UNID_T else b["unidade"]
        return {"cod": v, "nome": nome, "unidade": unidade, "tipo": t, "base": b.get("base") or der.get("de"),
                "base_tipo": b.get("tipo"), "k": k, "base_nome": b["nome"], "base_unidade": b["unidade"]}
    rot = ((meta.get("contexto") or {}).get("rotulos") or {}).get(v)
    if rot:
        nome, u = _partir_rotulo(rot)
        return {"cod": v, "nome": f"«{nome}»", "unidade": u, "tipo": None, "base": v}
    return {"cod": v, "nome": f"«{v}»", "unidade": None, "tipo": None, "base": v}


def _orig_transf(meta, v):
    """Variável de origem e transformação, como o formulário as guarda (para os botões de correcção)."""
    der = (meta.get("derivadas") or {}).get(v)
    if not der or der.get("tipo") in ("tendencia", "dummy", "sazonal") or not der.get("de"):
        return v, "nivel"
    t = der["tipo"]
    k = int(der.get("lag", 1) or 1)
    if (meta.get("derivadas") or {}).get(der["de"]):  # transformação de uma transformação: usa a coluna directamente
        return v, "nivel"
    return der["de"], (f"{t}:{k}" if t in ("lag", "diff", "pct", "mm") and k != 1 else t)


def _positiva(df, v):
    try:
        s = df[v].dropna()
        return bool(len(s)) and bool((s > 0).all())
    except Exception:  # noqa: BLE001
        return False


def _estacionarizar(meta, df, vs):
    """Transformação que torna estacionárias as variáveis em nível ou em logaritmo (Δlog se positivas, Δ nas outras)."""
    out = {}
    for v in vs:
        dv = _dv(meta, v)
        if dv["tipo"] in ESTACIONARIAS or dv["tipo"] in ("tendencia", "dummy", "sazonal"):
            continue
        orig, _ = _orig_transf(meta, v)
        if orig == v and dv["tipo"] not in (None, "log"):
            continue
        out[orig] = "dlog" if _positiva(df, orig) else "diff"
    return out


def _anos(rot):
    out = []
    for r in rot or []:
        m = re.match(r"(\d{4})", str(r))
        out.append(int(m.group(1)) if m else None)
    return out


def _eventos_txt(meta, periodos):
    pais = (meta.get("contexto") or {}).get("pais")
    if not pais:
        return ""
    tab = dict(EVENTOS["Mundo"]) if pais in ("Angola", "Mundo") else {}
    tab.update(EVENTOS.get(pais, {}))
    vistos, partes = set(), []
    for r in periodos:
        m = re.match(r"(\d{4})", str(r))
        ev = tab.get(int(m.group(1))) if m else None
        if ev and ev not in vistos:
            vistos.add(ev)
            partes.append(f"{r} coincide com {ev}" if not partes else f"{r}, com {ev}")
        if len(partes) == 4:
            break
    return (_cap("; ".join(partes)) + ".") if partes else ""


def _quebra(meta, rot, rot_todos=None):
    q = (meta.get("contexto") or {}).get("quebra")
    if not q or not rot:
        return None
    try:
        ano = int(str(q.get("periodo"))[:4])
    except ValueError:
        return None
    anos = [a for a in _anos(rot) if a]
    if not anos or not (min(anos) < ano <= max(anos)):
        return None
    inicio = next((r for r in rot if str(r).startswith(str(ano))), None)
    fim = (rot_todos or rot)[-1]
    return {"inicio": inicio, "fim": fim, "ano": ano, "texto": q.get("texto", "")}


def _preliminar(meta, rot):
    """Texto do primeiro período preliminar presente na amostra («2025», «Janeiro de 2024», «2025T3»), ou None."""
    pre = (meta.get("contexto") or {}).get("preliminar")
    if not pre or not rot or not meta.get("tempo"):
        return None
    m = re.fullmatch(r"(\d{4})-(\d{1,2})", pre)
    if m:
        if not any(re.fullmatch(r"\d{4}-\d{1,2}", str(r)) and _chave_mes(r) >= _chave_mes(pre) for r in rot):
            return None
        return f"{MESES_TXT[int(m.group(2)) - 1]} de {m.group(1)}"
    anos = [a for a in _anos(rot) if a]
    try:
        p = int(pre[:4])
    except ValueError:
        return None
    if not anos or max(anos) < p:
        return None
    return pre if re.fullmatch(r"\d{4}\s*[TtQq]\d", pre) else str(p)


MESES_TXT = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"]


def _chave_mes(r):
    a, m = str(r).split("-")[:2]
    return int(a) * 12 + int(m)


def _dinamica(valores):
    """Tendência, persistência e crescimento exponencial de uma série ordenada no tempo."""
    x = np.asarray([v for v in valores if v is not None and not (isinstance(v, float) and math.isnan(v))], float)
    out = {"r_t": None, "rho1": None, "r2_exp": None, "g_exp": None, "r2_lin": None, "n": len(x)}
    if len(x) < 6 or np.std(x) == 0:
        return out
    t = np.arange(len(x))
    out["r_t"] = float(np.corrcoef(t, x)[0, 1])
    out["r2_lin"] = out["r_t"] ** 2
    if np.std(x[:-1]) > 0 and np.std(x[1:]) > 0:
        out["rho1"] = float(np.corrcoef(x[:-1], x[1:])[0, 1])
    if (x > 0).all():
        lx = np.log(x)
        b, a = np.polyfit(t, lx, 1)
        sst = ((lx - lx.mean()) ** 2).sum()
        out["r2_exp"] = float(1 - ((lx - (a + b * t)) ** 2).sum() / sst) if sst > 0 else None
        out["g_exp"] = float(100 * (math.exp(b) - 1))
    return out


def _sazonalidade(x, per):
    """Autocorrelação no desfasamento sazonal das primeiras diferenças."""
    try:
        d = pd.Series(x).dropna().diff().dropna().values
        if len(d) < 3 * per:
            return None
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            return float(acf(d, nlags=per, fft=False)[per])
    except Exception:  # noqa: BLE001
        return None


def _sintese(qual, base="A amostra"):
    graves = sum(1 for q in qual if q["nivel"] == "problema")
    atencao = sum(1 for q in qual if q["nivel"] == "atencao")
    if graves:
        return (f"Há {graves} {'problema' if graves == 1 else 'problemas'} que {'afecta' if graves == 1 else 'afectam'} a validade dos resultados"
                + (f" e {atencao} {'ponto' if atencao == 1 else 'pontos'} de atenção" if atencao else "") + ". As causas e as correcções estão explicadas abaixo.")
    if atencao == 1:
        return f"{base} tem 1 ponto de atenção, explicado abaixo com a respectiva correcção."
    if atencao:
        return f"{base} tem {atencao} pontos de atenção, explicados abaixo com as respectivas correcções."
    return f"{base} não mostra problemas relevantes nos diagnósticos feitos."


# ------------------------------------------------------------ descritiva
def _leitura_descritiva(meta, df, variaveis, est, janela, rot, freq, corr=None):
    """janela: {v: série na amostra, com NaN}; corr: matrizes de correlação (ver descrever)."""
    pal = FREQ_TXT.get(freq)
    dvs = {v: _dv(meta, v) for v in variaveis}
    seccoes, qual = [], []
    falta_txt, atip_txt, atip_trend, log_vars, sazonais, constantes = [], [], [], [], [], []
    acc_falta = None
    din = {}
    temporal, painel = _temporal(meta), bool(meta.get("painel"))
    nomes_unid = bool(meta.get("id")) and not temporal
    for i, v in enumerate(variaveis):
        e, dv, s = est[v], dvs[v], janela[v]
        u, x = dv["unidade"], s.dropna()
        n, falta = int(e["n"]), int(e["em_falta"])
        dn = _dinamica(s.tolist()) if freq else {}
        din[v] = dn
        if not e["dp"]:
            constantes.append(dv["nome"])
        if i < 6:
            if temporal:
                per = f" entre {rot[0]} e {rot[-1]}" if rot else ""
                p1 = f"{_cap(dv['nome'])} tem {n} observações{(' ' + pal[0]) if pal else ''}{per}"
                p1 += (f", com {falta} {'período' if falta == 1 else 'períodos'} sem valor" if falta else "") + ". "
            else:
                p1 = f"{_cap(dv['nome'])} tem valor em {_unidades(meta, n)}" + (f" e falta em {falta}" if falta else "") + ". "
            med, mdn, dp = e["media"], e["mediana"], e["dp"]
            if dp and abs(med - mdn) <= 0.1 * dp:
                comp = "a proximidade dos dois valores indica uma distribuição aproximadamente simétrica"
            elif med > mdn:
                comp = "a média acima da mediana mostra que alguns valores elevados puxam a distribuição para a direita"
            else:
                comp = "a média abaixo da mediana mostra que alguns valores baixos puxam a distribuição para a esquerda"
            p1 += f"A média é de {_tu(med, u)} e a mediana de {_tu(mdn, u)}; {comp}. "
            p1 += f"O desvio-padrão é de {_tu(dp, u)}"
            if e["min"] > 0 and e.get("cv") is not None:
                cv = e["cv"]
                p1 += f", o que corresponde a um coeficiente de variação de {_tpct(cv)}, uma dispersão {'baixa' if cv < 15 else 'moderada' if cv < 50 else 'elevada'} face à média"
            if nomes_unid and e["max"] != e["min"]:
                jmax, jmin = int(s.idxmax()), int(s.idxmin())
                p1 += (f". O valor mais alto, {_tu(e['max'], u)}, regista-se {_em(rot[jmax], painel)}, e o mais baixo, {_tu(e['min'], u)}, "
                       f"{_em(rot[jmin], painel)}.")
            else:
                p1 += f", e os valores vão de {_tu(e['min'], u)} a {_tu(e['max'], u)}."
            a, k = e.get("assimetria"), e.get("curtose")
            p2 = ""
            if a is not None and not math.isnan(a):
                if abs(a) < 0.5:
                    p2 = f"A assimetria é reduzida ({_t(a, 2)})"
                else:
                    p2 = (f"A assimetria é {'moderada' if abs(a) < 1 else 'forte'} e {'positiva' if a > 0 else 'negativa'} ({_t(a, 2)}), "
                          f"com a cauda mais longa do lado dos valores {'altos' if a > 0 else 'baixos'}")
                if k is not None and not math.isnan(k):
                    p2 += (f", e a curtose em excesso de {_t(k, 2)} indica caudas mais pesadas do que as da distribuição normal, isto é, valores extremos mais frequentes" if k > 1 else
                           f", e a curtose em excesso de {_t(k, 2)} indica caudas mais leves do que as da distribuição normal" if k < -1 else
                           ", e a curtose é próxima da de uma distribuição normal")
                p2 += ". "
            swp = e.get("shapiro_p")
            if swp is not None:
                if swp >= 0.05:
                    p2 += f"O teste de Shapiro-Wilk não rejeita a normalidade a 5% ({_tp(swp)}). "
                elif n < 30:
                    p2 += (f"O teste de Shapiro-Wilk rejeita a normalidade a 5% ({_tp(swp)}); com menos de 30 observações, "
                           "convém dar preferência a testes não paramétricos ou transformar a variável. ")
                else:
                    p2 += (f"O teste de Shapiro-Wilk rejeita a normalidade a 5% ({_tp(swp)}), mas com {n} observações os testes sobre a média "
                           "continuam aproximadamente válidos, pelo teorema do limite central. ")
            if dn.get("r_t") is not None:
                rt, r1 = dn["r_t"], dn["rho1"]
                if _tem_tendencia(dn):
                    expo = (dn.get("r2_exp") or 0) >= 0.9 and (dn.get("g_exp") or 0) > 0 and dn["r2_exp"] > (dn.get("r2_lin") or 0)
                    if abs(rt) >= 0.8:
                        p2 += f"No tempo, a série tem uma tendência {'crescente' if rt > 0 else 'decrescente'} muito marcada (correlação linear com o tempo de {_t(rt, 2)})"
                    else:
                        p2 += "No tempo, a série cresce de forma exponencial, mais depressa nos últimos períodos"
                    p2 += ((f" e cada valor está fortemente ligado ao anterior (autocorrelação de primeira ordem de {_t(r1, 2)})" if r1 is not None else "")
                           + ". Por isso, a média e o desvio-padrão descrevem sobretudo a trajectória de longo prazo, e não a variação de um período para o outro.")
                    if expo:
                        p2 += (f" O logaritmo da série segue quase uma recta (R² de {_t(dn['r2_exp'], 2)}), sinal de crescimento a uma taxa "
                               f"aproximadamente constante, de cerca de {_tpct(dn['g_exp'], 1)} por {pal[1] if pal else 'período'}.")
                elif r1 is not None and r1 >= 0.7:
                    p2 += f"No tempo, a série é muito persistente: a autocorrelação de primeira ordem é de {_t(r1, 2)}, pelo que um choque num período se prolonga pelos seguintes."
                elif r1 is not None and abs(r1) < 0.3 and abs(rt) < 0.3:
                    p2 += f"No tempo, a série oscila sem tendência clara e com pouca memória (autocorrelação de primeira ordem de {_t(r1, 2)}), um comportamento típico de taxas de variação."
                elif r1 is not None:
                    p2 += f"No tempo, a autocorrelação de primeira ordem é de {_t(r1, 2)}: há alguma persistência de um período para o outro."
            seccoes.append({"titulo": _cap(dv["nome"]).strip("«»") if dv["nome"].startswith("«") else _cap(dv["nome"]),
                            "paragrafos": [p1.strip(), p2.strip()] if p2.strip() else [p1.strip()]})
        # ---- qualidade: valores em falta
        if falta:
            pos = [j for j, val in enumerate(s.tolist()) if val is None or (isinstance(val, float) and math.isnan(val))]
            lead = 0
            while lead < len(pos) and pos[lead] == lead:
                lead += 1
            trail = 0
            while trail < len(pos) and pos[-1 - trail] == len(s) - 1 - trail:
                trail += 1
            if painel:
                pn = meta["painel"]
                ids_p = df[pn["id"]].iloc[:len(s)].astype(str).tolist() if len(s) == len(df) else None
                tempos_p = [_rotulo(t) for t in df[pn["tempo"]].tolist()] if len(s) == len(df) else None
                if ids_p:
                    n_ids = len(set(ids_p))
                    por_t = {}
                    for j in pos:
                        por_t.setdefault(tempos_p[j], []).append(ids_p[j])
                    todos = [t for t, l in por_t.items() if len(set(l)) == n_ids]
                    resto = [f"{ids_p[j]} {tempos_p[j]}" for j in pos if tempos_p[j] not in todos]
                    partes = []
                    if todos:
                        partes.append(f"em {_lista(todos)}, em nenhuma das {n_ids} {_nome_unid(meta)}")
                    if resto:
                        partes.append(_lista(resto[:8]) + (" e outras" if len(resto) > 8 else ""))
                    primeiro = bool(todos) and todos[0] == tempos_p[0]
                    falta_txt.append(("painel_inicio" if primeiro and not resto else "unidades", "; ".join(partes), dv["nome"]))
                else:
                    falta_txt.append(("unidades", _lista([rot[j] for j in pos][:8]), dv["nome"]))
            elif not temporal:
                faltam = [rot[j] for j in pos]
                falta_txt.append(("unidades", _lista(faltam[:8]) + (" e outras" if len(faltam) > 8 else ""), dv["nome"]))
            elif lead == falta and rot:
                onde = f"no primeiro período da amostra ({rot[0]})" if falta == 1 else f"nos primeiros {falta} períodos ({rot[0]} a {rot[lead - 1]})"
                falta_txt.append(("inicio", onde, dv["nome"]))
                if acc_falta is None or rot[lead] > acc_falta["inicio"]:
                    acc_falta = {"inicio": rot[lead], "fim": rot[-1]}
            elif trail == falta and rot:
                onde = f"no último período da amostra ({rot[-1]})" if falta == 1 else f"nos últimos {falta} períodos ({rot[-trail]} a {rot[-1]})"
                falta_txt.append(("fim", onde, dv["nome"]))
                fim = rot[-trail - 1]
                if acc_falta is None:
                    acc_falta = {"inicio": rot[0], "fim": fim}
                else:
                    acc_falta["fim"] = min(acc_falta["fim"], fim)
            elif rot:
                buracos = [rot[j] for j in pos][:8]
                falta_txt.append(("meio", f"{falta} falhas intercaladas ({', '.join(buracos)}{' …' if falta > 8 else ''})", dv["nome"]))
        # ---- qualidade: valores atípicos
        if n >= 8 and e["dp"]:
            lo, hi = e["q1"] - 1.5 * e["aiq"], e["q3"] + 1.5 * e["aiq"]
            fora = [(rot[j], val) for j, val in enumerate(s.tolist())
                    if val is not None and not (isinstance(val, float) and math.isnan(val)) and (val < lo or val > hi)]
            if fora:
                if _tem_tendencia(dn):
                    atip_trend.append(dv["nome"])
                else:
                    lst = _lista([f"{r} ({_tu(val, u)})" for r, val in fora[:6]]) + (" e outros" if len(fora) > 6 else "")
                    ev = _eventos_txt(meta, [r for r, _ in fora])
                    atip_txt.append((f"Em {dv['nome']}, ficam fora das barreiras de Tukey {lst}. " + (ev + " " if ev else "")).strip())
        # ---- qualidade: escala
        if e["min"] > 0 and dv["tipo"] in (None,) and not (u or "").startswith("%") and n >= 8:
            exp = dn.get("r2_exp") and dn["r2_exp"] >= 0.85 and (dn.get("g_exp") or 0) > 2
            if (e.get("assimetria") or 0) > 1 or (exp and (e.get("cv") or 0) > 50):
                log_vars.append(v)
        # ---- qualidade: sazonalidade
        if freq in ("trimestral", "mensal") and dv["tipo"] not in ("homologa", "dlog") and n >= 16:
            per = PERIODOS[freq]
            rs = _sazonalidade(s.values, per)
            if rs is not None and rs > 0.5 and rs > 2 / math.sqrt(n):
                sazonais.append((v, rs))
    if len(variaveis) > 6:
        outros = [f"{dvs[v]['nome']}, com média de {_tu(est[v]['media'], dvs[v]['unidade'])} e desvio-padrão de {_tu(est[v]['dp'], dvs[v]['unidade'])}"
                  for v in variaveis[6:]]
        seccoes.append({"titulo": "Outras variáveis", "paragrafos": [_cap(_lista(outros, "e")) + ". O quadro e o detalhe estatístico têm as medidas completas."]})
    # ------------------------------------------------------------ correlações
    if corr:
        sec, q_corr = _leitura_correlacoes(meta, df, variaveis, dvs, corr, din)
        seccoes.append(sec)
        qual += q_corr
    # ------------------------------------------------------------ itens de qualidade
    nmin = min(int(est[v]["n"]) for v in variaveis)
    if constantes:
        qual.append(_q("problema", "Variável sem variação",
                       f"{_cap(_lista(constantes))} não {'varia' if len(constantes) == 1 else 'variam'} na amostra escolhida. Uma variável constante não tem informação "
                       "para correlações nem para regressões (o seu coeficiente não é identificável). A causa costuma ser uma amostra demasiado curta ou uma coluna preenchida "
                       "com o mesmo valor; alargue a amostra ou confirme a coluna no ficheiro."))
    if falta_txt:
        acc = None
        if acc_falta and rot and (acc_falta["inicio"] != rot[0] or acc_falta["fim"] != rot[-1]):
            acc = {"rotulo": f"Usar a amostra comum ({acc_falta['inicio']} a {acc_falta['fim']})",
                   "passos": [{"tipo": "amostra", "inicio": acc_falta["inicio"], "fim": acc_falta["fim"]}]}
        # variáveis com o mesmo padrão de falhas numa só frase
        grupos = {}
        for tipo_f, onde, nome_v in falta_txt:
            grupos.setdefault((tipo_f, onde), []).append(nome_v)
        frases = []
        for (tipo_f, onde), nomes_v in grupos.items():
            varias = len(nomes_v) > 1
            quem = _cap(_lista(nomes_v))
            if tipo_f == "inicio":
                frases.append(f"{quem} não {'têm' if varias else 'tem'} valor {onde}, o que costuma acontecer quando a série começou a ser compilada mais tarde, "
                              "quando é uma taxa de variação (que perde os primeiros períodos) ou quando a fonte não cobre esses anos.")
            elif tipo_f == "fim":
                frases.append(f"{quem} não {'têm' if varias else 'tem'} valor {onde}, o que resulta, em geral, do atraso de publicação da fonte ou de projecções "
                              "que foram excluídas.")
            elif tipo_f == "painel_inicio":
                frases.append(f"{quem} não {'têm' if varias else 'tem'} valor {onde}, o que é próprio das taxas de variação, que perdem o primeiro período "
                              "da série, e não um problema dos dados.")
            elif tipo_f == "unidades":
                frases.append(f"{quem} não {'têm' if varias else 'tem'} valor {'' if onde.startswith('em ') else 'para '}{onde}, o que costuma acontecer quando "
                              "a fonte não publica o indicador para essas unidades, quando a unidade não existia no período de referência ou quando o valor foi "
                              "omitido por ser pouco fiável.")
            else:
                frases.append(f"{quem} {'têm' if varias else 'tem'} {onde}, que resultam habitualmente de interrupções na recolha ou de erros na construção do ficheiro.")
        if temporal:
            fecho = (" Nas estatísticas de cada variável contam apenas os períodos com dados, mas as correlações e os modelos usam só os períodos em que todas as variáveis "
                     "têm valor, o que encurta a amostra comum. A correcção mais segura é restringir a amostra a esse período comum. Evite preencher as falhas por "
                     "interpolação numa série curta: a interpolação cria uma suavidade artificial e subestima a variância.")
        else:
            fecho = (" Nas estatísticas de cada variável contam apenas as observações com dados, mas as correlações e os modelos usam só aquelas em que "
                     "todas as variáveis têm valor."
                     + ("" if all(t == "painel_inicio" for t, _, _ in falta_txt) else
                        " Confirme na fonte se a falta é definitiva. Não substitua as falhas pela média: isso reduz artificialmente a dispersão e enfraquece "
                        "as correlações."))
        qual.append(_q("info" if all(t == "painel_inicio" for t, _, _ in falta_txt) else "atencao", "Valores em falta", " ".join(frases) + fecho, acc))
    if atip_txt and temporal:
        qual.append(_q("atencao", "Valores atípicos", " ".join(atip_txt) +
                       " Um valor atípico não é necessariamente um erro: muitas vezes regista um choque real, como uma crise ou uma mudança de regime. Antes de decidir, "
                       "confirme o valor na fonte. Se for genuíno, mantenha-o e, numa regressão, acrescente uma variável binária (dummy) para esse período, que absorve o choque "
                       "sem distorcer os restantes coeficientes; se for um erro de registo, corrija-o no ficheiro. Eliminar observações só por serem extremas enviesa os resultados."))
    elif atip_txt:
        qual.append(_q("atencao", "Valores atípicos", " ".join(atip_txt) +
                       f" Numa comparação entre {_nome_unid(meta)}, um valor atípico reflecte, na maior parte das vezes, uma diferença real de dimensão ou de estrutura, "
                       "como acontece quando uma unidade concentra uma parte desproporcionada da população ou da actividade, e não um erro. Confirme o valor na fonte. Se for "
                       "genuíno, mantenha-o: o logaritmo aproxima as unidades maiores das restantes e, numa regressão, uma variável binária para essa unidade impede que ela, "
                       "sozinha, determine os coeficientes. Eliminar observações só por serem extremas enviesa os resultados."
                       + (" Num painel a preços correntes, os valores extremos podem reflectir também o período: os anos mais recentes tendem a ter os "
                          "valores mais altos por efeito da subida dos preços." if painel and any("Kz" in (dvs[v]["unidade"] or "") for v in variaveis) else "")))
    if atip_trend:
        qual.append(_q("info", "Atípicos aparentes em séries com tendência",
                       f"Em {_lista(atip_trend)}, a regra de Tukey assinala valores fora das barreiras, mas numa série com tendência forte esses valores são, sobretudo, os "
                       "mais recentes ou os mais antigos, e não choques. Para detectar choques verdadeiros, analise a taxa de crescimento ou a primeira diferença, onde a "
                       "tendência deixa de dominar."))
    if log_vars and not temporal:
        nomes = [dvs[v]["nome"] for v in log_vars]
        um = len(nomes) == 1
        qual.append(_q("info", "Escala e transformação",
                       f"{_cap(_lista(nomes))} {'é estritamente positiva e muito assimétrica' if um else 'são estritamente positivas e muito assimétricas'}: poucas "
                       f"{'observações' if painel else _nome_unid(meta)} concentram valores muito acima das restantes. Em nível, a média, a variância e as correlações "
                       "ficam dominadas por essas observações. O logaritmo comprime a escala, torna a distribuição mais simétrica e permite ler as diferenças em termos relativos, como percentagens; "
                       "numa regressão em logaritmos, os coeficientes passam a ser elasticidades.",
                       {"rotulo": "Analisar em logaritmo", "passos": [{"tipo": "transf", "metodo": "explorar", "variaveis": {_orig_transf(meta, v)[0]: "log" for v in log_vars}}]}))
    elif log_vars:
        nomes = [dvs[v]["nome"] for v in log_vars]
        nominal = any("Kz" in (dvs[v]["unidade"] or "") for v in log_vars)
        qual.append(_q("info", "Escala e transformação",
                       f"{_cap(_lista(nomes))} {'é estritamente positiva' if len(nomes) == 1 else 'são estritamente positivas'} e {'cresce' if len(nomes) == 1 else 'crescem'} "
                       "a um ritmo aproximadamente exponencial ou com forte assimetria"
                       + (", o que é típico de valores nominais em kwanzas, inflacionados pela subida dos preços e pela depreciação cambial" if nominal else "")
                       + ". Em nível, as estatísticas ficam dominadas pelos períodos mais recentes e a variabilidade aumenta com o próprio nível da série. O logaritmo "
                       "estabiliza a variância e torna as variações comparáveis ao longo do tempo; a diferença de logaritmos é, aproximadamente, a taxa de crescimento.",
                       {"rotulo": "Analisar em logaritmo", "passos": [{"tipo": "transf", "metodo": "explorar", "variaveis": {_orig_transf(meta, v)[0]: "log" for v in log_vars}}]}))
    if sazonais:
        nomes = [f"{dvs[v]['nome']} ({_t(r, 2)})" for v, r in sazonais]
        qual.append(_q("atencao", "Sazonalidade",
                       f"As variações de {_lista(nomes)} repetem-se no mesmo {'trimestre' if freq == 'trimestral' else 'mês'} de cada ano: a autocorrelação das primeiras "
                       f"diferenças no desfasamento {PERIODOS[freq]} é elevada (valores entre parênteses). Os dados não têm ajustamento sazonal, e esse padrão pode confundir-se "
                       "com relações económicas. Compare cada período com o mesmo período do ano anterior (variação homóloga) ou acrescente variáveis binárias sazonais nas regressões.",
                       {"rotulo": "Usar a variação homóloga", "passos": [{"tipo": "transf", "metodo": "explorar", "variaveis": {_orig_transf(meta, v)[0]: "homologa" for v, _ in sazonais}}]}))
    if nmin < 20:
        e0 = est[variaveis[0]]
        ic_txt = (f"o intervalo de confiança a 95% da média de {dvs[variaveis[0]]['nome']} vai de "
                  f"{_tu(e0['ic_inf'], dvs[variaveis[0]]['unidade'])} a {_tu(e0['ic_sup'], dvs[variaveis[0]]['unidade'])}")
        if temporal:
            qual.append(_q("atencao", "Dimensão da amostra",
                           f"Com {nmin} observações, as estimativas são pouco precisas: por exemplo, {ic_txt}. Nesta dimensão, os testes de normalidade e de "
                           "raiz unitária têm pouca potência, ou seja, podem não detectar problemas que existem. Se a fonte o permitir, use dados trimestrais ou uma série mais longa."))
        else:
            qual.append(_q("atencao", "Dimensão da amostra",
                           f"Com {_unidades(meta, nmin)}, as estimativas são pouco precisas: por exemplo, {ic_txt}. Nesta dimensão, os testes de normalidade têm "
                           "pouca potência, ou seja, podem não detectar problemas que existem. Numa comparação entre unidades, o número de observações está fixado pela "
                           "divisão administrativa: leia os testes com prudência e, se precisar de mais observações, use dados mais desagregados ou vários anos de cada unidade."))
    qb = _quebra(meta, rot, _rotulos(df, meta))
    if qb:
        qual.append(_q("atencao", "Mudança de série em " + str(qb["ano"]),
                       f"{qb['texto']} Os valores antes e depois de {qb['ano']} podem não ser directamente comparáveis, o que cria uma quebra artificial nos níveis e "
                       f"pode inflacionar a variância. Compare as médias dos dois períodos no separador Inferência ou inclua uma variável binária a partir de {qb['inicio']} nas regressões.",
                       {"rotulo": f"Criar dummy a partir de {qb['inicio']}", "passos": [{"tipo": "criar_dummy", "inicio": qb["inicio"], "fim": qb["fim"]}]}))
    pre = _preliminar(meta, rot)
    if pre:
        qual.append(_q("info", "Dados preliminares",
                       f"Os valores a partir de {pre} são preliminares e podem ser revistos pela fonte. Resultados que dependam muito desses períodos devem ser confirmados quando "
                       "saírem os dados definitivos."))
    return {"sintese": _sintese(qual), "seccoes": seccoes, "qualidade": qual}


def _leitura_correlacoes(meta, df, variaveis, dvs, corr, din):
    C, P, R_s, n, Cdif, tipo_dif = corr["r"], corr["p"], corr["spearman"], corr["n"], corr.get("dif"), corr.get("tipo_dif")
    pares = [(a, b) for i, a in enumerate(variaveis) for b in variaveis[i + 1:]]
    qual = []
    n_txt = f"{n} observações completas" if meta.get("tempo") or meta.get("painel") or not meta.get("id") else f"{_unidades(meta, n)} com dados completos"
    if not pares:
        return {"titulo": "Correlações", "paragrafos": []}, qual
    sig = [(a, b) for a, b in pares if P.loc[a, b] is not None and P.loc[a, b] < 0.05]
    forte = max(pares, key=lambda ab: abs(C.loc[ab[0], ab[1]]))
    a, b = forte
    r = C.loc[a, b]
    txt = (f"Com {n_txt}, {len(sig)} {'do' if len(pares) == 1 else 'dos'} {len(pares)} {'par' if len(pares) == 1 else 'pares'} de variáveis "
           f"{'tem' if len(sig) == 1 else 'têm'} correlação estatisticamente significativa a 5%. " if len(pares) > 1 else
           f"Com {n_txt}, ")
    txt += (f"{'A associação mais forte é entre' if len(pares) > 1 else 'a correlação de Pearson entre'} {dvs[a]['nome']} e {dvs[b]['nome']} "
            f"{'' if len(pares) > 1 else 'é de '}" + (f"(r = {_t(r, 2)}; {_tp(P.loc[a, b])})" if len(pares) > 1 else f"{_t(r, 2)} ({_tp(P.loc[a, b])})"))
    txt += (f": uma relação {_forca(r)} e {'positiva' if r > 0 else 'negativa'}, o que significa que, quando uma variável está acima da sua média, a outra tende a estar "
            f"{'também acima' if r > 0 else 'abaixo'} da sua." if abs(r) >= 0.2 else ": não há associação linear relevante entre as duas.")
    if len(pares) > 2:
        fr = min(pares, key=lambda ab: abs(C.loc[ab[0], ab[1]]))
        txt += f" A associação mais fraca é entre {dvs[fr[0]]['nome']} e {dvs[fr[1]]['nome']} (r = {_t(C.loc[fr[0], fr[1]], 2)})."
    txt2 = ("A correlação mede apenas a associação linear entre duas variáveis: não diz qual delas causa a outra, nem exclui que ambas dependam de um terceiro factor. "
            + ("O mapa de calor resume a matriz completa; o detalhe estatístico tem os intervalos de confiança e as medidas de Spearman e de Kendall, menos sensíveis a valores extremos."
               if corr.get("mapa", True) else
               "O quadro tem os intervalos de confiança e as medidas de Spearman e de Kendall, menos sensíveis a valores extremos."))
    # ---- correlação inflacionada pela tendência
    infl = []
    for a, b in pares:
        if abs(C.loc[a, b]) >= 0.7 and _tem_tendencia(din.get(a)) and _tem_tendencia(din.get(b)) and Cdif is not None:
            infl.append((a, b, C.loc[a, b], Cdif.loc[a, b]))
    if infl:
        frases = [f"entre {dvs[a]['nome']} e {dvs[b]['nome']}, a correlação passa de {_t(r0, 2)} para {_t(r1, 2)}" for a, b, r0, r1 in infl[:4]]
        cai = any(abs(r1) < abs(r0) - 0.3 for _, _, r0, r1 in infl)
        palavra = {"dlog": "nas taxas de crescimento", "diff": "nas primeiras diferenças"}.get(
            tipo_dif, "nas taxas de crescimento (ou nas primeiras diferenças, para as variáveis com valores negativos ou nulos)")
        texto = (f"As variáveis com tendência forte parecem muito correlacionadas mesmo quando a relação económica entre elas é fraca, porque partilham a mesma direcção "
                 f"ao longo do tempo. Medida {palavra}, {_lista_pv(frases)}. ")
        texto += ("A descida mostra que boa parte da associação em nível se deve à tendência comum, que pode resultar da inflação, do crescimento da população ou da "
                  "depreciação cambial, e não de uma ligação directa entre as variáveis. Para medir a relação económica, compare taxas de crescimento ou, se quiser "
                  "estimar uma relação de longo prazo em nível, teste a cointegração no separador Regressão." if cai else
                  "A associação mantém-se elevada sem a tendência, o que reforça a leitura de uma ligação real entre as variáveis.")
        acc = None
        if cai:
            alvo = _estacionarizar(meta, df, list({v for a, b, _, _ in infl for v in (a, b)}))
            if alvo:
                acc = {"rotulo": "Analisar em taxas de crescimento" if all(t == "dlog" for t in alvo.values()) else "Analisar em variações",
                       "passos": [{"tipo": "transf", "metodo": "explorar", "variaveis": alvo}]}
        qual.append(_q("atencao" if cai else "ok", "Correlação inflacionada pela tendência" if cai else "Correlação sem a tendência", texto, acc))
    # ---- colinearidade
    col = [(a, b, C.loc[a, b]) for a, b in pares if abs(C.loc[a, b]) >= 0.9]
    if col:
        frases = [f"{dvs[a]['nome']} e {dvs[b]['nome']} (r = {_t(r, 2)})" for a, b, r in col[:4]]
        qual.append(_q("atencao", "Colinearidade",
                       f"Há variáveis quase perfeitamente correlacionadas: {_lista(frases)}. Se as usar em conjunto como explicativas numa regressão, o modelo não consegue "
                       "separar o efeito de cada uma: os erros-padrão aumentam e os coeficientes ficam instáveis, podendo até trocar de sinal. Escolha uma das variáveis, "
                       "combine-as num rácio (por exemplo, em percentagem do PIB) ou use-as em taxas de crescimento."))
    # ---- Pearson contra Spearman
    gap = [(a, b, C.loc[a, b], R_s.loc[a, b]) for a, b in pares if abs(C.loc[a, b] - R_s.loc[a, b]) > 0.3]
    if gap:
        frases = [f"{dvs[a]['nome']} e {dvs[b]['nome']} (Pearson {_t(rp, 2)}; Spearman {_t(rs, 2)})" for a, b, rp, rs in gap[:3]]
        qual.append(_q("atencao", "Influência de valores extremos",
                       f"Para {_lista(frases)}, a correlação de Pearson difere bastante da de Spearman, calculada sobre as ordens dos valores. Quando isto acontece, poucos "
                       "valores extremos pesam muito no resultado de Pearson. Confirme no gráfico de dispersão se a associação é geral ou depende de um ou dois períodos; "
                       "nesse caso, prefira a medida de Spearman ou trate esses períodos com uma variável binária."))
    if n < 10:
        qual.append(_q("atencao", "Poucas observações para as correlações",
                       f"Com {n_txt}, um coeficiente de correlação elevado pode surgir por acaso: o intervalo de confiança de cada correlação é muito largo. "
                       "Trate as correlações como indicativas e confirme-as com mais dados."))
    return {"titulo": "Correlações entre as variáveis", "paragrafos": [txt, txt2]}, qual


# ------------------------------------------------------------ inferência
def _concl(p, alfa):
    return p is not None and p < alfa


def _leitura_inferencia(meta, df, teste, info):
    alfa = info.get("alfa", 0.05)
    a_txt = _pct(alfa)
    seccoes, qual = [], []
    rot = info.get("rot") or []
    if teste == "media":
        dv = _dv(meta, info["variavel"])
        u = dv["unidade"]
        x, mu0 = info["x"], info["mu0"]
        p = info["p"]
        rej = _concl(p, alfa)
        p1 = (f"A média de {dv['nome']} na amostra é de {_tu(x.mean(), u)}, com {len(x)} observações. O teste t de Student "
              f"{'rejeita' if rej else 'não rejeita'} a hipótese de que a média seja {_tu(mu0, u)} a {a_txt} ({_tp(p)}). "
              f"O intervalo de confiança a {_pct(1 - alfa)} para a média vai de {_tu(info['ic'][0], u)} a {_tu(info['ic'][1], u)}"
              f"{', e não inclui' if rej else ', e inclui'} o valor de referência. ")
        p1 += (f"A dimensão do efeito é {_efeito_d(info.get('d'))} (d de Cohen de {_t(info.get('d'), 2)}), o que indica "
               f"{'uma diferença economicamente relevante' if info.get('d') is not None and abs(info['d']) >= 0.5 else 'uma diferença modesta face à dispersão dos dados'}.")
        wp = info.get("w_p")
        p2 = ""
        if wp is not None:
            p2 = (f"O teste de Wilcoxon, que não supõe normalidade, {'chega à mesma conclusão' if _concl(wp, alfa) == rej else 'chega a uma conclusão diferente'} ({_tp(wp)})"
                  + ("." if _concl(wp, alfa) == rej else ", o que pede cautela: a decisão depende da forma da distribuição."))
        seccoes.append({"titulo": "Resultado do teste", "paragrafos": [p1] + ([p2] if p2 else [])})
        _qual_independencia(qual, meta, dv, info)
        _qual_normal_pequena(qual, [(dv["nome"], x)], info)
    elif teste in ("duas_variaveis", "periodos"):
        ga, gb, xa, xb = info["ga"], info["gb"], info["xa"], info["xb"]
        p, rej = info["p"], _concl(info["p"], alfa)
        if teste == "periodos":
            dv = _dv(meta, info["variavel"])
            u = dv["unidade"]
            p1 = (f"No período de {ga}, a média de {dv['nome']} foi de {_tu(xa.mean(), u)}; no de {gb}, foi de {_tu(xb.mean(), u)}. "
                  f"A diferença é de {_tdif(xa.mean() - xb.mean(), u)}. ")
        else:
            da, db = _dv(meta, ga), _dv(meta, gb)
            u = da["unidade"] if da["unidade"] == db["unidade"] else None
            p1 = (f"A média de {da['nome']} é de {_tu(xa.mean(), da['unidade'])} e a de {db['nome']} é de {_tu(xb.mean(), db['unidade'])}, "
                  f"uma diferença de {_tdif(xa.mean() - xb.mean(), u)}{(' (comparação emparelhada, período a período)' if meta.get('tempo') else ' (comparação emparelhada, unidade a unidade)') if info.get('emparelhado') else ''}. ")
        nome_t = "teste t para amostras emparelhadas" if info.get("emparelhado") else "teste t de Welch, que não supõe variâncias iguais,"
        p1 += (f"O {nome_t} {'mostra que a diferença é estatisticamente significativa' if rej else 'não permite concluir que a diferença seja estatisticamente significativa'} "
               f"a {a_txt} ({_tp(p)}); o intervalo de confiança a {_pct(1 - alfa)} para a diferença vai de {_tdif(info['ic'][0], u)} a {_tdif(info['ic'][1], u)}. ")
        d = info.get("d")
        p1 += f"Em termos práticos, a dimensão do efeito é {_efeito_d(d)} (d de Cohen de {_t(d, 2)})."
        p2 = ""
        np_p = info.get("mw_p") if not info.get("emparelhado") else info.get("w_p")
        if np_p is not None:
            nm = "Wilcoxon" if info.get("emparelhado") else "Mann-Whitney"
            p2 = (f"O teste não paramétrico de {nm}, que compara as ordens dos valores e não exige normalidade, "
                  f"{'confirma a conclusão' if _concl(np_p, alfa) == rej else 'chega a uma conclusão diferente'} ({_tp(np_p)}). ")
        if info.get("lev_p") is not None and not info.get("emparelhado"):
            p2 += ("As variâncias dos dois grupos são semelhantes a 5% (teste de Levene)." if info["lev_p"] >= 0.05 else
                   f"As variâncias dos dois grupos diferem a 5% (teste de Levene, {_tp(info['lev_p'])}); é por isso que a decisão se baseia no teste de Welch.")
        seccoes.append({"titulo": "Resultado do teste", "paragrafos": [p1] + ([p2.strip()] if p2.strip() else [])})
        if teste == "periodos":
            _qual_independencia(qual, meta, _dv(meta, info["variavel"]), info)
            qb = _quebra(meta, rot, _rotulos(df, meta))
            if qb and any(str(c).startswith(str(qb["ano"])) for c in (info.get("cortes") or [])):
                qual.append(_q("atencao", "Mudança de série no ponto de corte",
                               f"{qb['texto']} O corte escolhido coincide com essa mudança: parte da diferença entre os períodos pode reflectir a nova metodologia "
                               "e não apenas mudanças económicas. Para separar os dois efeitos, compare taxas de crescimento (menos afectadas pela mudança de base) "
                               "ou confirme o resultado com uma fonte que tenha a série retropolada."))
        nomes_g = ([(f"o período de {ga}", xa), (f"o período de {gb}", xb)] if teste == "periodos" else
                   [(_dv(meta, ga)["nome"], xa), (_dv(meta, gb)["nome"], xb)])
        _qual_normal_pequena(qual, nomes_g, info)
        if min(len(xa), len(xb)) < 10:
            qual.append(_q("atencao", "Grupos pequenos",
                           f"Os grupos têm {len(xa)} e {len(xb)} observações. Com grupos desta dimensão, o teste só detecta diferenças grandes: "
                           "a ausência de significância não prova que as médias sejam iguais, apenas que os dados não chegam para o mostrar."))
    elif teste == "anova":
        dv = _dv(meta, info["variavel"])
        u = dv["unidade"]
        grupos = info["grupos"]
        rej = _concl(info["p"], alfa)
        medias = sorted(grupos, key=lambda g: g[1].mean())
        p1 = (f"Foram comparados {len(grupos)} grupos. A média de {dv['nome']} vai de {_tu(medias[0][1].mean(), u)} ({medias[0][0]}) a "
              f"{_tu(medias[-1][1].mean(), u)} ({medias[-1][0]}). A ANOVA {'rejeita' if rej else 'não rejeita'} a igualdade de todas as médias a {a_txt} ({_tp(info['p'])}), "
              f"e os grupos explicam {_tpct(100 * (info.get('eta2') or 0))} da variância total (η²).")
        p2 = ""
        if info.get("kw_p") is not None:
            p2 += f"O teste de Kruskal-Wallis, não paramétrico, {'confirma' if _concl(info['kw_p'], alfa) == rej else 'contraria'} esta conclusão ({_tp(info['kw_p'])}). "
        if info.get("welch_p") is not None and info.get("lev_p") is not None and info["lev_p"] < 0.05:
            p2 += (f"Como as variâncias diferem entre grupos (Levene, {_tp(info['lev_p'])}), a referência deve ser a ANOVA de Welch, "
                   f"que {'rejeita' if _concl(info['welch_p'], alfa) else 'não rejeita'} a igualdade das médias ({_tp(info['welch_p'])}). ")
        sigs = info.get("tukey_sig") or []
        if rej and sigs:
            total_p = len(grupos) * (len(grupos) - 1) // 2
            if len(sigs) <= 4:
                p2 += "As comparações de Tukey, que corrigem o risco de falsos positivos em comparações múltiplas, apontam diferenças entre " + \
                      _lista([f"{a} e {b}" for a, b in sigs]) + "."
            else:
                medias = sorted(((str(g), float(x.mean())) for g, x in grupos), key=lambda t: -t[1])
                p2 += (f"As comparações de Tukey, que corrigem o risco de falsos positivos em comparações múltiplas, encontram diferenças significativas "
                       f"em {len(sigs)} dos {total_p} pares de grupos; a lista completa está no detalhe estatístico. As maiores distâncias separam os grupos "
                       f"de média mais alta ({_lista([g for g, _ in medias[:2]])}) dos de média mais baixa ({_lista([g for g, _ in medias[-2:]])}).")
        seccoes.append({"titulo": "Resultado do teste", "paragrafos": [p1] + ([p2.strip()] if p2.strip() else [])})
        _qual_normal_pequena(qual, [(f"o grupo {g}", x) for g, x in grupos], info, anova=True)
    elif teste == "correlacao":
        vs = info["vs"]
        dvs = {v: _dv(meta, v) for v in vs}
        din = {v: _dinamica(info["d"][v].tolist()) for v in vs} if info.get("temporal") else {}
        sec, q_corr = _leitura_correlacoes(meta, df, vs, dvs, info["corr"], din)
        seccoes.append(sec)
        qual += q_corr
    elif teste == "normalidade":
        dv = _dv(meta, info["variavel"])
        ps = [p for p in (info["sw_p"], info["jb_p"], info["dp_p"], info["lf_p"]) if p is not None]
        rejs = sum(1 for p in ps if p < alfa)
        p1 = ((f"Todos os {len(ps)} testes com p-valor rejeitam" if rejs == len(ps) else "Nenhum dos testes com p-valor rejeita" if rejs == 0 else
               f"{rejs} dos {len(ps)} testes com p-valor rejeitam") + f" a normalidade {_com('de', dv['nome'])} a {a_txt}. O de Shapiro-Wilk, o mais potente em amostras pequenas, "
              f"{'rejeita' if info['sw_p'] < alfa else 'não rejeita'} ({_tp(info['sw_p'])}); o de Jarque-Bera, baseado na assimetria e na curtose, "
              f"{'rejeita' if info['jb_p'] < alfa else 'não rejeita'} ({_tp(info['jb_p'])}). A assimetria é de {_t(info['ass'], 2)} e a curtose de {_t(info['cur'], 2)} "
              "(na normal, 0 e 3, respectivamente, na definição usada pelo Jarque-Bera).")
        seccoes.append({"titulo": "Resultado dos testes", "paragrafos": [p1]})
        if rejs >= max(1, len(ps) // 2 + 1) or info["sw_p"] < alfa:
            causas = []
            if abs(info["ass"]) >= 1:
                causas.append("uma assimetria forte, típica de variáveis positivas que crescem de forma multiplicativa (valores em kwanzas, preços, activos)")
            if info["cur"] > 4:
                causas.append("caudas pesadas, isto é, alguns períodos extremos, como crises ou mudanças de regime" if meta.get("tempo") else
                              "caudas pesadas, isto é, algumas unidades com valores extremos face às restantes")
            if info.get("bimodal"):
                causas.append("a mistura de dois regimes com médias diferentes, por exemplo antes e depois de uma quebra")
            ext = info.get("extremos") or []
            ev = _eventos_txt(meta, [r for r, _ in ext])
            texto = ("A distribuição afasta-se da normal" + (", e as causas prováveis são " + _lista_pv(causas) if causas else "") + ". "
                     + ((f"Os valores mais afastados da média são os de {_lista([r for r, _ in ext])}. " if meta.get("tempo") else
                         f"Destacam-se, pelos valores mais afastados da média, {_lista([_sujeito(r, False, bool(meta.get('painel'))) for r, _ in ext])}. ")
                        + (ev + " " if ev else "") if ext else "") +
                     "A não normalidade não invalida a análise, mas tem consequências: em amostras pequenas, os testes t e os intervalos de confiança baseados na normal "
                     "ficam menos fiáveis. As correcções habituais são três: transformar a variável (o logaritmo corrige a assimetria positiva), usar testes não paramétricos "
                     "(Wilcoxon, Mann-Whitney, Kruskal-Wallis) ou modelar "
                     + ("os períodos extremos" if meta.get("tempo") else "as unidades extremas") + " com variáveis binárias numa regressão.")
            orig, tr = _orig_transf(meta, info["variavel"])
            acc = None
            if tr == "nivel" and _positiva(df, orig) and info["ass"] > 0.8:
                acc = {"rotulo": "Testar o logaritmo", "passos": [{"tipo": "transf", "metodo": "inferencia", "variaveis": {orig: "log"}}]}
            qual.append(_q("atencao", "Distribuição não normal", texto, acc))
    elif teste == "quiquadrado":
        rej = _concl(info["p"], alfa)
        v = info.get("v_cramer")
        p1 = (f"O teste do qui-quadrado {'rejeita' if rej else 'não rejeita'} a independência entre «{info['a']}» e «{info['b']}» a {a_txt} ({_tp(info['p'])}, "
              f"com {info['gl']} graus de liberdade). O V de Cramér, de {_t(v, 2)}, indica uma associação "
              f"{'forte' if v is not None and v >= 0.5 else 'moderada' if v is not None and v >= 0.3 else 'fraca' if v is not None and v >= 0.1 else 'praticamente nula'}.")
        seccoes.append({"titulo": "Resultado do teste", "paragrafos": [p1]})
        if info.get("pequenas", 0) > 0.2:
            qual.append(_q("problema", "Frequências esperadas pequenas",
                           f"{_tpct(100 * info['pequenas'])} das células têm frequência esperada inferior a 5. Nestas condições, a distribuição do qui-quadrado aproxima mal "
                           "a da estatística e o p-valor deixa de ser fiável. A causa é haver categorias com poucas observações; agrupe categorias semelhantes ou recolha mais dados."))
    nota = ("Lembre-se de que o p-valor é a probabilidade de observar um resultado pelo menos tão extremo como este se a hipótese nula for verdadeira. "
            "Um p-valor acima do nível de significância não prova a hipótese nula; indica apenas que os dados não chegam para a rejeitar.")
    seccoes.append({"titulo": "Como ler", "paragrafos": [nota]})
    return {"sintese": _sintese(qual, "O teste"), "seccoes": seccoes, "qualidade": qual}


def _qual_independencia(qual, meta, dv, info):
    r1 = info.get("rho1")
    if r1 is None or r1 < 0.5:
        return
    acc = None
    if info.get("acc_regressao"):
        acc = info["acc_regressao"]
    qual.append(_q("atencao", "Observações dependentes",
                   f"Os testes t, de Wilcoxon e de Mann-Whitney supõem observações independentes, mas {dv['nome']} é persistente: a autocorrelação de primeira ordem é "
                   f"de {_t(r1, 2)}. Com dependência positiva, cada nova observação traz menos informação do que parece, o erro-padrão fica subestimado e o p-valor "
                   "parece mais pequeno do que é. É um problema habitual em séries temporais. Uma alternativa robusta é estimar a variável sobre uma variável binária "
                   "de período, no separador Regressão, com erros-padrão HAC de Newey-West, que têm em conta a autocorrelação.", acc))


def _qual_normal_pequena(qual, grupos, info, anova=False):
    alvo = []
    for g, x in grupos:
        try:
            if 3 <= len(x) < 30 and stats.shapiro(x)[1] < 0.05:
                alvo.append(str(g))
        except Exception:  # noqa: BLE001
            continue
    if len(alvo) > 3:
        nomes = [a.replace("o grupo ", "", 1) for a in alvo]
        qual.append(_q("atencao", "Normalidade em amostras pequenas",
                       f"Em {len(alvo)} dos {len(grupos)} grupos ({_lista(nomes[:6])}{' e outros' if len(nomes) > 6 else ''}), os dados não seguem a distribuição normal "
                       f"e há menos de 30 observações. {'A ANOVA' if anova else 'O teste t'} supõe normalidade quando os grupos são pequenos; sem ela, o p-valor pode "
                       "estar errado. Neste caso, dê mais peso ao teste não paramétrico de Kruskal-Wallis, que não depende dessa hipótese, ou transforme a variável "
                       "(por exemplo, em logaritmo) antes de testar."))
    elif alvo:
        qual.append(_q("atencao", "Normalidade em amostras pequenas",
                       f"Os dados {_com('de', _lista(alvo))} não seguem a distribuição normal e têm menos de 30 observações. {'A ANOVA' if anova else 'O teste t'} supõe normalidade quando a amostra é pequena; "
                       "sem ela, o p-valor pode estar errado. Neste caso, dê mais peso ao teste não paramétrico reportado ao lado, que não depende dessa hipótese, ou "
                       "transforme a variável (por exemplo, em logaritmo) antes de testar."))


# ------------------------------------------------------------------ MQO
def _sig_txt(p):
    if p is None:
        return "sem p-valor"
    if p < 0.01:
        return f"{_tp(p)}, significativo a 1%"
    if p < 0.05:
        return f"{_tp(p)}, significativo a 5%"
    if p < 0.1:
        return f"{_tp(p)}, significativo apenas a 10%"
    return f"{_tp(p)}, não significativo"


def _um(u):
    """Uma unidade da variável, por extenso: «milhões de Kz» dá «1 milhão de Kz»."""
    if not u:
        return "uma unidade"
    if u.startswith("%"):
        return "1 ponto percentual" + u[1:]
    for pl, sg in (("milhões", "1 milhão"), ("milhares", "1 milhar"), ("desvios-padrão", "1 desvio-padrão")):
        if u.startswith(pl):
            return sg + u[len(pl):]
    return "1 " + u


def _mov(b, u=None, casas=None, pct=False):
    """«um aumento de X» ou «uma diminuição de X», com unidade."""
    q = (_t(abs(b), casas) + "%") if pct else _tu(abs(b), u, casas)
    return f"{'um aumento' if b >= 0 else 'uma diminuição'} de {q}"


def _efeito_coef(dy, dx, b):
    """Frase com a leitura económica de um coeficiente, conforme as transformações de y e de x."""
    ty, tx = dy["tipo"], dx["tipo"]
    uy, ux = dy["unidade"], dx["unidade"]
    ylog = ty == "log"
    pct_y = 100 * (math.exp(b) - 1) if ylog and abs(b) < 5 else None
    if tx == "dummy" and dx.get("unidade_obs"):
        onde = _em(dx["inicio"], dx.get("painel"))
        dif = f"cerca de {_tpct(abs(pct_y), 1)}" if ylog and pct_y is not None else _tu(abs(b), uy)
        return (f"{onde}, {dy['nome']} é, em média, {dif} {'mais alto' if b > 0 else 'mais baixo'} do que nas restantes observações, "
                "mantendo o resto constante")
    if tx == "dummy":
        if ylog:
            return (f"nos períodos de {dx['inicio']} a {dx['fim']}, {dy['nome']} é, em média, cerca de {_tpct(abs(pct_y), 1)} "
                    f"{'mais alto' if b > 0 else 'mais baixo'} do que nos restantes, mantendo o resto constante")
        return (f"nos períodos de {dx['inicio']} a {dx['fim']}, {dy['nome']} é, em média, {_tu(abs(b), uy)} "
                f"{'mais alto' if b > 0 else 'mais baixo'} do que nos restantes, mantendo o resto constante")
    if tx == "tendencia":
        return (f"por cada período, {dy['nome']} varia cerca de {_tpct(pct_y, 2)}, mantendo o resto constante" if ylog else
                f"por cada período, {dy['nome']} varia {_tu(b, uy)}, mantendo o resto constante")
    if tx == "sazonal":
        return f"no período do ano assinalado por {dx['nome']}, {dy['nome']} difere em média {_tu(b, uy)} do período de base"
    if tx == "lag" and dx.get("base") == dy.get("base") and dx.get("base_tipo") == ty:
        return (f"{_tpct(100 * b)} de um desvio de {dy['nome']} num período mantém-se no período seguinte, uma medida da persistência da variável"
                if 0 < b < 1 else f"o valor anterior de {dy['nome']} entra com um coeficiente de {_t(b)}, o que indica uma dinâmica "
                + ("explosiva, a rever" if b >= 1 else "oscilatória"))
    xlog = tx == "log"
    ny = dy.get("base_nome") if ylog else dy["nome"]
    nx = dx.get("base_nome") if xlog else dx["nome"]
    if ylog and xlog:
        return (f"um aumento de 1% {_com('em', nx)} associa-se a {_mov(b, casas=2, pct=True)} {_com('em', ny)}, mantendo o resto constante; "
                f"é uma elasticidade{', superior a 1' if b > 1 else ', inferior a 1' if 0 < b < 1 else ''}")
    if ylog:
        return f"um aumento de {_um(ux)} {_com('em', nx)} associa-se a {_mov(pct_y, casas=2, pct=True)} {_com('em', ny)}, aproximadamente"
    if xlog:
        return f"um aumento de 1% {_com('em', nx)} associa-se a {_mov(b / 100, uy)} {_com('em', ny)}"
    if (ux or "").startswith("%") and (uy or "").startswith("%"):
        return (f"um aumento de 1 ponto percentual {_com('em', nx)} associa-se a {'um aumento' if b >= 0 else 'uma diminuição'} de {_t(abs(b), 2)} "
                f"{'ponto percentual' if abs(b) == 1 else 'pontos percentuais'} {_com('em', ny)}")
    return f"um aumento de {_um(ux)} {_com('em', nx)} associa-se a {_mov(b, uy)} {_com('em', ny)}"


def _leitura_mqo(meta, df, y, xs, info):
    dy = _dv(meta, y)
    dxs = {x: _dv(meta, x) for x in xs}
    rot, n, k = info["rot"], info["n"], info["k"]
    seccoes, qual = [], []
    r2, r2a, fp = info["r2"], info["r2a"], info.get("f_p")
    if info.get("temporal"):
        p1 = f"O modelo explica {_tpct(100 * r2)} da variação {_com('de', dy['nome'])} (R² ajustado de {_t(r2a, 3)}), com {n} observações"
        p1 += f" entre {rot[0]} e {rot[-1]}." if rot else "."
    else:
        p1 = (f"O modelo explica {_tpct(100 * r2)} das diferenças {_com('de', dy['nome'])} entre {_unidades(meta, 2, True)} (R² ajustado de {_t(r2a, 3)}), "
              f"com {_unidades(meta, n)}.")
    if fp is not None:
        p1 += (f" O teste F confirma que as variáveis explicativas são, em conjunto, estatisticamente significativas ({_tp(fp)})." if fp < 0.05 else
               f" O teste F não permite rejeitar que todas as variáveis explicativas sejam nulas em conjunto ({_tp(fp)}): o modelo, tal como está, explica pouco.")
    p1 += f" Os erros-padrão usados são {info['erros_txt']}"
    seccoes.append({"titulo": "Ajustamento", "paragrafos": [p1]})
    coefs = []
    for x in xs[:8]:
        b, p = info["coef"][x], info["p"][x]
        frase = _efeito_coef(dy, dxs[x], b)
        if p is not None and p < 0.1:
            coefs.append(f"O coeficiente {_com('de', dxs[x]['nome'])} é de {_t(b)} ({_sig_txt(p)}): {frase}.")
        else:
            coefs.append(f"O coeficiente {_com('de', dxs[x]['nome'])} ({_t(b)}; {_tp(p)}) não é estatisticamente significativo: os dados não permitem distinguir "
                         f"o efeito de zero, embora a estimativa aponte para uma relação {'positiva' if b > 0 else 'negativa'}.")
    if len(xs) > 8:
        coefs.append("Os restantes coeficientes estão no quadro principal.")
    coefs.append("Estes coeficientes medem associações condicionais, isto é, mantendo constantes as outras variáveis do modelo. Só têm leitura causal se as "
                 "variáveis explicativas não forem, elas próprias, influenciadas pela variável dependente nem por factores omitidos.")
    seccoes.append({"titulo": "Coeficientes", "paragrafos": [" ".join(coefs[:-1]), coefs[-1]] if len(coefs) > 1 else coefs})
    # ---------------------------------------------------------- qualidade
    todas = [y] + list(xs)
    adf = info.get("adf") or {}
    nao_est = [v for v in todas if adf.get(v) is not None and adf[v] > 0.1 and _dv(meta, v)["tipo"] not in ("dummy", "tendencia", "sazonal")]
    dw, cp = info.get("dw"), info.get("coint_p")
    estac = _estacionarizar(meta, df, todas)
    acc_estac = {"rotulo": "Reestimar em taxas de crescimento" if all(t == "dlog" for t in estac.values()) else "Reestimar em diferenças",
                 "passos": [{"tipo": "transf", "metodo": "mqo", "variaveis": estac}]} if estac else None
    gn = dw is not None and r2 > dw
    if y in nao_est and len(nao_est) >= 2:
        nomes = _lista([_dv(meta, v)["nome"] for v in nao_est])
        if cp is not None and cp < 0.1:
            qual.append(_q("info", "Séries não estacionárias, mas cointegradas",
                           f"{_cap(nomes)} parecem ter raiz unitária (o teste ADF não rejeita a não estacionaridade), mas o teste de Engle-Granger aos resíduos indica "
                           f"cointegração ({_tp(cp)}). Isto significa que as séries partilham uma tendência comum e que existe uma relação de equilíbrio de longo prazo, "
                           "que a regressão em nível estima de forma consistente. Os erros-padrão desta regressão não servem, porém, para testar essa relação com rigor. "
                           "Para estudar o ajustamento de curto prazo, estime um modelo de correcção do erro: as variáveis em diferenças e, como explicativa, o resíduo "
                           "desta regressão desfasado um período."))
        else:
            txt = (f"{_cap(nomes)} parecem ter raiz unitária: o teste ADF não rejeita a não estacionaridade"
                   + (f", e o teste de Engle-Granger não encontra cointegração ({_tp(cp)})" if cp is not None else "") + ". ")
            if gn:
                txt += (f"O R² ({_t(r2, 3)}) é, além disso, superior à estatística de Durbin-Watson ({_t(dw, 3)}), o sinal clássico de regressão espúria "
                        "identificado por Granger e Newbold (1974). ")
            txt += ("Quando se regridem séries com tendência estocástica umas nas outras, o R² tende a ser elevado e os coeficientes parecem significativos mesmo "
                    "que não exista relação económica entre elas: é a tendência comum que faz o trabalho. A correcção é estimar o modelo com as variáveis em "
                    "diferenças ou em taxas de crescimento, que são estacionárias; os coeficientes passam então a medir o efeito das variações de uma variável "
                    "nas variações da outra.")
            qual.append(_q("problema", "Risco de regressão espúria", txt, acc_estac))
    elif gn and info.get("temporal"):
        qual.append(_q("atencao", "R² superior ao Durbin-Watson",
                       f"O R² ({_t(r2, 3)}) é superior à estatística de Durbin-Watson ({_t(dw, 3)}). Pela regra de Granger e Newbold, este padrão é típico de regressões "
                       "entre séries com tendência e pode indicar uma relação espúria. Confirme a estacionaridade de cada variável no separador Raiz unitária e, se "
                       "for o caso, use as variáveis em diferenças.", acc_estac))
    bgp = info.get("bg_p")
    erros = info.get("erros")
    if bgp is not None and bgp < 0.05:
        txt = (f"O teste de Breusch-Godfrey rejeita a ausência de autocorrelação dos resíduos ({_tp(bgp)})"
               + (f", e o Durbin-Watson é de {_t(dw, 2)}, longe de 2" if dw is not None and not 1.5 <= dw <= 2.5 else "") + ". "
               "Os resíduos de um período ajudam a prever os do período seguinte: o modelo deixou de fora alguma dinâmica, seja uma variável persistente que "
               "não foi incluída, seja o efeito desfasado das explicativas ou da própria variável dependente, seja uma forma funcional inadequada. "
               "Com autocorrelação, os coeficientes podem continuar centrados, mas os erros-padrão habituais estão errados, em geral subestimados, e os testes t "
               "tornam-se demasiado optimistas. ")
        if erros == "HAC":
            txt += ("Os erros-padrão HAC de Newey-West, já em uso, corrigem a inferência. Para corrigir a causa, acrescente ao modelo a variável dependente "
                    "desfasada um período.")
            orig_y, _ = _orig_transf(meta, y)
            acc = {"rotulo": "Acrescentar a variável dependente desfasada",
                   "passos": [{"tipo": "criar_transf", "variavel": y, "transf": "lag:1"}, {"tipo": "add_x", "metodo": "mqo", "variavel": "$criada"}]}
            qual.append(_q("atencao", "Autocorrelação dos resíduos", txt, acc))
        else:
            txt += ("Há duas correcções complementares: usar erros-padrão HAC de Newey-West, que corrigem a inferência sem mudar os coeficientes, e acrescentar "
                    "a variável dependente desfasada, que capta a dinâmica em falta.")
            qual.append(_q("problema", "Autocorrelação dos resíduos", txt,
                           {"rotulo": "Reestimar com erros HAC", "passos": [{"tipo": "sel", "metodo": "mqo", "valores": {"erros": "HAC"}}]}))
    if info.get("painel") and erros != "cluster":
        qual.append(_q("atencao", "Observações repetidas da mesma unidade",
                       f"Num painel, cada uma das {_nome_unid(meta)} aparece em vários períodos, e os resíduos da mesma unidade tendem a estar correlacionados: "
                       "uma unidade que fica acima do previsto num ano costuma ficar acima também nos outros. Os erros-padrão "
                       f"{'habituais' if erros == 'nonrobust' else 'robustos (HC1)'} tratam todas as observações como independentes e, por isso, subestimam a "
                       "incerteza e tornam os testes t demasiado optimistas. Use erros-padrão agrupados por unidade, que corrigem a inferência sem mudar os "
                       "coeficientes. As diferenças permanentes entre unidades podem, além disso, confundir-se com o efeito das explicativas; com poucas unidades, "
                       "leia os coeficientes como associações.",
                       {"rotulo": "Reestimar com erros agrupados por unidade", "passos": [{"tipo": "sel", "metodo": "mqo", "valores": {"erros": "cluster"}}]}))
    bpp = info.get("bp_p")
    if bpp is not None and bpp < 0.05:
        niveis = [v for v in todas if _dv(meta, v)["tipo"] is None and _positiva(df, v)]
        acc_log = {"rotulo": "Reestimar em logaritmos", "passos": [{"tipo": "transf", "metodo": "mqo", "variaveis": {v: "log" for v in niveis}}]} if niveis else None
        if erros in ("HC1", "HAC", "cluster"):
            causa = ("Quando as variáveis estão em níveis nominais, a variância dos erros tende a crescer com o nível da série; passar para logaritmos corrige a causa, "
                     "e não apenas o sintoma." if info.get("temporal") else
                     "Quando se comparam unidades de dimensão muito diferente, a variância dos erros cresce com a dimensão da unidade; passar para logaritmos ou para "
                     "valores por habitante corrige a causa, e não apenas o sintoma.")
            qual.append(_q("info", "Heterocedasticidade",
                           f"O teste de Breusch-Pagan indica que a variância dos erros não é constante ({_tp(bpp)}). Os erros-padrão robustos já em uso corrigem a "
                           "inferência, por isso os testes t continuam válidos. " + causa, acc_log))
        else:
            qual.append(_q("problema", "Heterocedasticidade",
                           f"O teste de Breusch-Pagan indica que a variância dos erros não é constante ({_tp(bpp)}). Os erros-padrão habituais supõem variância "
                           "constante e ficam enviesados; os testes t deixam de ser fiáveis. Use erros-padrão robustos (HC1), que corrigem a inferência sem mudar "
                           "os coeficientes, e considere o logaritmo das variáveis em nível.",
                           {"rotulo": "Reestimar com erros robustos", "passos": [{"tipo": "sel", "metodo": "mqo", "valores": {"erros": "HC1"}}]}))
    jbp = info.get("jb_p")
    grandes = info.get("grandes") or []
    if jbp is not None and jbp < 0.05:
        ev = _eventos_txt(meta, [r for r, _ in grandes])
        txt = (f"Os resíduos não seguem a distribuição normal (Jarque-Bera, {_tp(jbp)})"
               + (f"; os maiores desvios estão em {_lista([r for r, _ in grandes[:3]])}" if grandes else "") + ". " + (ev + " " if ev else "")
               + ("Em amostras pequenas, isto reduz a fiabilidade dos testes t e F; em amostras grandes, o efeito é menor. " if n < 50 else
                  "Com esta dimensão de amostra, os testes t e F continuam aproximadamente válidos. ")
               + ("A causa mais comum são observações atípicas ou mudanças de regime. Se os períodos assinalados corresponderem a choques conhecidos, "
                  "acrescente uma variável binária que os isole." if info.get("temporal") else
                  "A causa mais comum são unidades atípicas, muito diferentes das restantes. Se as unidades assinaladas forem casos especiais conhecidos, como "
                  "a capital ou uma região muito especializada, acrescente uma variável binária que as isole ou estime o modelo em logaritmos."))
        acc = None
        if grandes:
            r0 = grandes[0][0]
            acc = {"rotulo": f"Acrescentar dummy para {r0}", "passos": [{"tipo": "criar_dummy", "inicio": r0, "fim": r0},
                                                                         {"tipo": "add_x", "metodo": "mqo", "variavel": "$dummy"}]}
        qual.append(_q("atencao" if n < 50 else "info", "Resíduos não normais", txt, acc))
    rp = info.get("reset_p")
    if rp is not None and rp < 0.05:
        niveis = {v: "log" for v in todas if _dv(meta, v)["tipo"] is None and _positiva(df, v)}
        qual.append(_q("atencao", "Forma funcional",
                       f"O teste RESET de Ramsey indica que a forma funcional pode estar errada ({_tp(rp)}): potências dos valores ajustados ajudam a explicar "
                       f"{dy['nome']}, o que sugere relações não lineares ou variáveis omitidas. Experimente o logaritmo das variáveis positivas, porque relações "
                       "multiplicativas se tornam lineares em logaritmos, ou acrescente o quadrado da variável explicativa principal.",
                       {"rotulo": "Reestimar em logaritmos", "passos": [{"tipo": "transf", "metodo": "mqo", "variaveis": niveis}]} if niveis else None))
    vifs = info.get("vifs") or {}
    altos = sorted([(x, v) for x, v in vifs.items() if v is not None and v >= 10], key=lambda t: -t[1])
    if altos:
        nomes = _lista([f"{dxs[x]['nome']} ({_t(v, 1)})" for x, v in altos[:4]])
        x0 = altos[0][0]
        orig0, _ = _orig_transf(meta, x0)
        qual.append(_q("atencao", "Multicolinearidade",
                       f"Os factores de inflação da variância de {nomes} estão acima de 10. As explicativas estão muito correlacionadas entre si e o modelo tem "
                       "dificuldade em separar o efeito de cada uma: os erros-padrão aumentam, e os coeficientes ficam instáveis e podem trocar de sinal com pequenas "
                       "mudanças na amostra. "
                       + ("Em séries temporais, a causa habitual é a tendência comum. Retire uma das variáveis redundantes, combine-as num rácio "
                          "ou use taxas de crescimento. " if info.get("temporal") else
                          "Em comparações entre unidades, a causa habitual é a dimensão: as variáveis em nível crescem todas com a população da unidade. Retire uma das "
                          "variáveis redundantes ou use valores por habitante ou em percentagem. ")
                       + "A multicolinearidade não enviesa as previsões do modelo; prejudica sobretudo a leitura de cada coeficiente.",
                       {"rotulo": f"Retirar {dxs[x0]['nome']}", "passos": [{"tipo": "remover_x", "metodo": "mqo", "variavel": orig0}]}))
    infl = info.get("influentes") or []
    if infl and not (jbp is not None and jbp < 0.05):
        ev = _eventos_txt(meta, infl)
        qual.append(_q("info", "Observações influentes",
                       f"{_cap(_lista(infl[:4]))} {'tem' if len(infl) == 1 else 'têm'} grande influência na estimativa (distância de Cook acima de 4/N): "
                       f"retirá-{'la' if len(infl) == 1 else 'las'} mudaria de forma visível os coeficientes. " + (ev + " " if ev else "") +
                       ("Confirme os valores na fonte; se forem choques reais, uma variável binária para esses períodos separa o seu efeito do da relação estimada."
                        if info.get("temporal") else
                        "Confirme os valores na fonte; se forem casos especiais reais, uma variável binária para essas unidades separa o seu efeito do da relação estimada.")))
    if n < 10 * k or n < 30:
        qual.append(_q("atencao", "Dimensão da amostra",
                       f"O modelo estima {k} parâmetros com {n if info.get('temporal') else _unidades(meta, n)}{' observações' if info.get('temporal') else ''}"
                       + (f", menos de dez por parâmetro" if n < 10 * k else "") + ". Com tão poucos dados, os coeficientes são imprecisos, os testes de diagnóstico "
                       "têm pouca potência e o modelo pode ajustar-se ao ruído da amostra. Mantenha o modelo simples, com poucas explicativas escolhidas pela teoria, "
                       + ("e, se possível, use dados trimestrais ou uma série mais longa." if info.get("temporal") else
                          "e, se possível, use dados mais desagregados ou vários anos de cada unidade.")))
    cus = info.get("cusum_p")
    chow = info.get("chow")
    qb = _quebra(meta, rot, _rotulos(df, meta))
    if (cus is not None and cus < 0.05) or (chow and chow["p"] < 0.05):
        partes = []
        if cus is not None and cus < 0.05:
            partes.append(f"o teste CUSUM indica instabilidade dos coeficientes ({_tp(cus)})")
        if chow and chow["p"] < 0.05:
            partes.append(f"o teste de Chow rejeita a igualdade dos coeficientes antes e depois de {chow['inicio']} ({_tp(chow['p'])})")
        txt = (_cap(_lista(partes)) + ". A relação estimada parece ter mudado ao longo da amostra, e um único conjunto de coeficientes pode não descrever "
               "bem nenhum dos subperíodos. As causas habituais são mudanças de regime económico, choques duradouros ou mudanças na forma como os dados são medidos. ")
        acc = None
        if qb:
            txt += f"{qb['texto']} Acrescentar uma variável binária a partir de {qb['inicio']} permite que o nível da relação mude nessa data."
            acc = {"rotulo": f"Acrescentar dummy a partir de {qb['inicio']}", "passos": [{"tipo": "criar_dummy", "inicio": qb["inicio"], "fim": qb["fim"]},
                                                                                       {"tipo": "add_x", "metodo": "mqo", "variavel": "$dummy"}]}
        else:
            txt += "Estime o modelo em subperíodos (escolhendo o início e o fim da amostra) ou acrescente uma variável binária para o período em que a relação muda."
        qual.append(_q("atencao", "Estabilidade dos coeficientes", txt, acc))
    elif qb and not any(_dv(meta, x)["tipo"] == "dummy" for x in xs):
        qual.append(_q("info", f"Mudança de série em {qb['ano']}",
                       f"{qb['texto']} Os testes de estabilidade não detectam uma quebra significativa, mas convém confirmar que o resultado se mantém com uma "
                       f"variável binária a partir de {qb['inicio']}.",
                       {"rotulo": f"Acrescentar dummy a partir de {qb['inicio']}", "passos": [{"tipo": "criar_dummy", "inicio": qb["inicio"], "fim": qb["fim"]},
                                                                                            {"tipo": "add_x", "metodo": "mqo", "variavel": "$dummy"}]}))
    pre = _preliminar(meta, rot)
    if pre:
        qual.append(_q("info", "Dados preliminares", f"Os valores a partir de {pre} são preliminares e podem ser revistos; confirme os resultados quando houver dados definitivos."))
    return {"sintese": _sintese(qual, "O modelo"), "seccoes": seccoes, "qualidade": qual}


# ------------------------------------------------------------ raiz unitária
def _leitura_raiz(meta, df, variavel, info):
    dv = _dv(meta, variavel)
    rot, n = info["rot"], info["n"]
    seccoes, qual = [], []
    det = "só com constante" if info["regressao"] == "c" else "com constante e tendência"
    f = info["factos"]

    def frase(chave, rotulo):
        pa, pk = f.get(f"adf_p.{chave}"), f.get(f"kpss_p.{chave}")
        return (f"{rotulo}, o teste ADF {'rejeita' if pa is not None and pa < 0.05 else 'não rejeita'} a hipótese de raiz unitária ({_tp(pa)}) e o KPSS "
                f"{'rejeita' if pk is not None and pk < 0.05 else 'não rejeita'} a hipótese de estacionaridade ({_tp(pk)}).")
    leitura = {"estacionária": "os dois testes concordam: a série é estacionária",
               "não estacionária": "os dois testes concordam: a série não é estacionária",
               "inconclusiva": "os dois testes discordam, pelo que o resultado é inconclusivo"}
    p1 = (f"Os testes foram feitos {_com('a', dv['nome'])} {det}, com {n} observações. " + frase("nivel", "Em nível") + f" Ou seja, {leitura[info['res']['nivel']]}. "
          + frase("dif", "Na primeira diferença") + f" Aqui, {leitura[info['res']['dif']]}.")
    ds = info["dsug"]
    p2 = {0: "Conclusão: a série é estacionária em nível, I(0). Pode entrar em nível em regressões e modelos que exigem estacionaridade, e os choques "
             "que sofre tendem a dissipar-se com o tempo.",
          1: "Conclusão: a série parece integrada de ordem 1, I(1): é a variação de um período para o outro, e não o nível, que é estacionária. Os choques "
             "têm efeitos permanentes sobre o nível. Em regressões com outras séries, use-a em diferenças ou em taxas de crescimento, ou teste a cointegração se "
             "quiser estimar uma relação de longo prazo em nível.",
          2: "Conclusão: a série não fica estacionária com uma diferença. Pode ser integrada de ordem 2, o que é raro em economia, ou, mais provavelmente, "
             "ter uma tendência exponencial ou quebras estruturais que enganam os testes."}[ds]
    seccoes.append({"titulo": "Resultado dos testes", "paragrafos": [p1, p2]})
    za = info.get("za")
    if za:
        ev = _eventos_txt(meta, [za["quebra"]]) if za.get("quebra") else ""
        p3 = (f"O teste de Zivot-Andrews, que admite uma quebra estrutural na data mais desfavorável, {'rejeita' if za['p'] < 0.05 else 'não rejeita'} a raiz "
              f"unitária ({_tp(za['p'])}) e situa a quebra mais provável em {za['quebra']}. " + (ev + " " if ev else ""))
        if za["p"] < 0.05 and ds >= 1:
            p3 += ("Este resultado sugere que a série pode ser estacionária em torno de uma quebra, e que a aparente raiz unitária resulta dessa mudança de nível. "
                   "Nesse caso, uma variável binária para a quebra pode ser preferível a diferenciar a série.")
        elif za["p"] >= 0.05 and ds >= 1:
            p3 += "Mesmo admitindo a quebra, a raiz unitária mantém-se, o que reforça a conclusão anterior."
        seccoes.append({"titulo": "Quebra estrutural", "paragrafos": [p3.strip()]})
        if za["p"] < 0.05 and ds >= 1 and za.get("quebra"):
            qual.append(_q("atencao", "Raiz unitária ou quebra estrutural?",
                           f"Os testes ADF e KPSS apontam para não estacionaridade, mas o teste de Zivot-Andrews rejeita a raiz unitária quando admite uma quebra em "
                           f"{za['quebra']}. Quebras estruturais (crises, mudanças de regime ou de metodologia) fazem com que os testes clássicos confundam uma "
                           "mudança de nível com uma tendência estocástica. Antes de diferenciar a série, considere modelar a quebra com uma variável binária.",
                           {"rotulo": f"Criar dummy a partir de {za['quebra']}", "passos": [{"tipo": "criar_dummy", "inicio": za["quebra"], "fim": _rotulos(df, meta)[-1]}]}))
    if n < 30:
        qual.append(_q("atencao", "Pouca potência dos testes",
                       f"Com {n} observações, os testes de raiz unitária têm pouca potência: o ADF tende a não rejeitar a raiz unitária mesmo quando a série é "
                       "estacionária, sobretudo se for muito persistente. Por isso o motor combina o ADF com o KPSS, cuja hipótese nula é a oposta. Se os dois "
                       "discordarem, decida com base na teoria económica e no gráfico, e confirme com uma série mais longa sempre que possível."))
    rt = info.get("r_t")
    if info["regressao"] == "c" and rt is not None and abs(rt) >= 0.8 and ds >= 1:
        qual.append(_q("atencao", "Termos determinísticos",
                       f"A série tem uma tendência muito marcada (correlação com o tempo de {_t(rt, 2)}), mas o teste foi feito só com constante. Nessa situação, "
                       "o ADF sem tendência tende a não rejeitar a raiz unitária mesmo em séries estacionárias em torno de uma tendência determinística. "
                       "Repita o teste com constante e tendência para separar as duas hipóteses.",
                       {"rotulo": "Testar com constante e tendência", "passos": [{"tipo": "sel", "metodo": "raiz", "valores": {"regressao": "ct"}}]}))
    orig, tr = _orig_transf(meta, variavel)
    din = info.get("din") or {}
    if tr == "nivel" and _positiva(df, orig) and (din.get("r2_exp") or 0) >= 0.85 and (din.get("g_exp") or 0) > 2:
        qual.append(_q("info", "Testar o logaritmo",
                       f"{_cap(dv['nome'])} cresce a ritmo aproximadamente exponencial. Nestes casos, é o logaritmo que tem uma tendência linear e uma variância "
                       "estável, e é sobre ele que os testes de raiz unitária fazem mais sentido; a primeira diferença do logaritmo é a taxa de crescimento.",
                       {"rotulo": "Testar o logaritmo", "passos": [{"tipo": "transf", "metodo": "raiz", "variaveis": {orig: "log"}}]}))
    qb = _quebra(meta, rot, _rotulos(df, meta))
    if qb and not za:
        qual.append(_q("info", f"Mudança de série em {qb['ano']}",
                       f"{qb['texto']} Uma mudança de nível nessa data pode levar os testes a confundir a quebra com uma raiz unitária."))
    return {"sintese": _sintese(qual, "A análise"), "seccoes": seccoes, "qualidade": qual}


# ------------------------------------------------------------------ ARIMA
def _leitura_arima(meta, df, variavel, info):
    dv = _dv(meta, variavel)
    u = dv["unidade"]
    p, d, q = info["ordem"]
    seccoes, qual = [], []
    p1 = f"O modelo estimado é um ARIMA({p},{d},{q}) para {dv['nome']}"
    p1 += (f", escolhido automaticamente pelo menor critério de Akaike entre {info['n_modelos']} combinações de ordens." if info.get("automatico") and info.get("n_modelos")
           else ", com as ordens fixadas pelo utilizador.")
    p1 += {0: " A série entra em nível (d = 0), porque os testes indicam estacionaridade.",
           1: " A série foi diferenciada uma vez (d = 1), porque os testes indicam raiz unitária: o modelo descreve as variações de um período para o outro.",
           2: " A série foi diferenciada duas vezes (d = 2)."}.get(d, "")
    ar1 = info.get("ar1")
    if ar1 is not None:
        p1 += (f" O coeficiente AR(1), de {_t(ar1['coef'], 2)}, mede a persistência: "
               + ("uma parte importante de cada choque passa ao período seguinte." if ar1["coef"] > 0.5 else
                  "os choques dissipam-se depressa." if 0 <= ar1["coef"] <= 0.5 else "há alternância de sinal entre períodos consecutivos."))
    pv = info.get("prev")
    if pv:
        largura = pv["sup"] - pv["inf"]
        p2 = (f"A previsão para {pv['periodo']}, o último período do horizonte, é de {_tu(pv['media'], u)}, com um intervalo de confiança a 95% entre "
              f"{_tu(pv['inf'], u)} e {_tu(pv['sup'], u)}. A largura do intervalo ({_tdif(largura, u)}) mostra a incerteza: num modelo ARIMA, ela aumenta "
              "com o horizonte, porque os erros de previsão se acumulam. Uma previsão destas extrapola o comportamento passado da série e não incorpora "
              "informação sobre choques futuros.")
        seccoes.append({"titulo": "Modelo e previsão", "paragrafos": [p1, p2]})
    else:
        seccoes.append({"titulo": "Modelo", "paragrafos": [p1]})
    lbp = info.get("lb_p")
    if lbp is not None and lbp < 0.05:
        acc = {"rotulo": "Procurar ordens automaticamente", "passos": [{"tipo": "sel", "metodo": "arima", "valores": {"automatico": True}}]} if not info.get("automatico") else None
        qual.append(_q("problema", "Autocorrelação nos resíduos",
                       f"O teste de Ljung-Box rejeita que os resíduos sejam ruído branco ({_tp(lbp)}): o modelo deixou dinâmica por explicar, que podia ser usada "
                       "para prever melhor. A causa é uma escolha de ordens p e q demasiado curta, ou um padrão sazonal não modelado. Aumente as ordens ou, em dados "
                       "trimestrais e mensais, trabalhe a variação homóloga.", acc))
    rm = info.get("raiz_min")
    if rm is not None and rm < 1.05:
        qual.append(_q("atencao", "Raízes perto do círculo unitário",
                       f"A raiz mais pequena do modelo tem módulo de {_t(rm, 3)}, muito perto de 1. Uma raiz AR perto de 1 indica que a série pode precisar de mais "
                       "uma diferença; uma raiz MA perto de 1 indica, pelo contrário, que a série foi diferenciada a mais. Em ambos os casos, as estimativas ficam "
                       "instáveis. Reveja a ordem de integração no separador Raiz unitária."))
    jbp = info.get("jb_p")
    if jbp is not None and jbp < 0.05:
        qual.append(_q("info", "Resíduos não normais",
                       f"Os resíduos não seguem a normal (Jarque-Bera, {_tp(jbp)}). Os intervalos de previsão supõem normalidade e podem, por isso, estar mal "
                       "calibrados: tendem a subestimar a probabilidade de choques extremos. A causa habitual são períodos de crise na amostra."))
    if info["n"] < 30:
        qual.append(_q("atencao", "Série curta para previsão",
                       f"Com {info['n']} observações, os parâmetros são estimados com pouca precisão e a escolha automática das ordens é instável. Use a previsão como "
                       "indicação de tendência e não como valor exacto, e prefira horizontes curtos."))
    orig, tr = _orig_transf(meta, variavel)
    din = info.get("din") or {}
    if tr == "nivel" and _positiva(df, orig) and (din.get("r2_exp") or 0) >= 0.85 and (din.get("g_exp") or 0) > 2:
        qual.append(_q("info", "Modelar o logaritmo",
                       f"{_cap(dv['nome'])} cresce a ritmo aproximadamente exponencial e a sua variabilidade aumenta com o nível. Um ARIMA sobre o logaritmo "
                       "descreve melhor este comportamento e produz intervalos de previsão mais realistas.",
                       {"rotulo": "Estimar sobre o logaritmo", "passos": [{"tipo": "transf", "metodo": "arima", "variaveis": {orig: "log"}}]}))
    return {"sintese": _sintese(qual, "O modelo"), "seccoes": seccoes, "qualidade": qual}


# -------------------------------------------------------------------- VAR
def _leitura_var(meta, df, variaveis, info):
    dvs = {v: _dv(meta, v) for v in variaveis}
    seccoes, qual = [], []
    p, h = info["p"], info["horizonte"]
    p1 = (f"O VAR tem {len(variaveis)} variáveis e {p} {'desfasamento' if p == 1 else 'desfasamentos'}, escolhidos pelo critério {info['criterio'].upper()}, e usa "
          f"{info['nobs']} observações. Cada equação estima {info['nparam']} parâmetros. "
          + ("O modelo é estável: os efeitos dos choques dissipam-se com o tempo, o que dá significado às funções impulso-resposta e às previsões." if info["estavel"] else
             "O modelo não é estável: os efeitos dos choques não se dissipam, e as funções impulso-resposta e as previsões perdem significado."))
    seccoes.append({"titulo": "Especificação", "paragrafos": [p1]})
    g = info["granger"]
    sig = [(c, e, pv) for (c, e), pv in g.items() if pv is not None and pv < 0.05]
    if sig:
        frases = [f"{dvs[c]['nome']} ajuda a prever {dvs[e]['nome']} ({_tp(pv)})" for c, e, pv in sig[:5]]
        p2 = "Os testes de causalidade de Granger indicam que " + _lista(frases) + ". "
        nsig = [(c, e) for (c, e), pv in g.items() if pv is not None and pv >= 0.05]
        if nsig:
            p2 += ("Na outra direcção, os desfasamentos não melhoram significativamente a previsão. " if len(nsig) == 1 else
                   f"Nas restantes {len(nsig)} direcções, os desfasamentos de uma variável não melhoram significativamente a previsão da outra. ")
    else:
        p2 = "Nenhuma variável ajuda significativamente a prever as outras a 5%, segundo os testes de causalidade de Granger. "
    p2 += ("Causalidade de Granger significa apenas capacidade de previsão: não prova que uma variável cause a outra em sentido económico.")
    fevd = info["fevd"]
    frases = []
    for resp in variaveis:
        prop = fevd[resp][resp]
        outros = sorted([(c, fevd[resp][c]) for c in variaveis if c != resp], key=lambda t: -t[1])
        if outros:
            frases.append(f"{_tpct(prop)} da variância do erro de previsão de {dvs[resp]['nome']} deve-se aos seus próprios choques e "
                          f"{_tpct(outros[0][1])} aos choques {_com('de', dvs[outros[0][0]]['nome'])}")
    p3 = f"Ao fim de {h} períodos, " + _lista_pv(frases) + "." if frases else ""
    irf = info.get("irf1") or []
    fr_irf = []
    for r in irf[:4]:
        signif = r["inf"] > 0 or r["sup"] < 0
        fr_irf.append(f"um choque {_com('em', dvs[r['choque']]['nome'])} leva {dvs[r['resposta']]['nome']} a {'subir' if r['valor'] > 0 else 'descer'} "
                      f"{_tdif(abs(r['valor']), dvs[r['resposta']]['unidade'])} no período seguinte{'' if signif else ', mas o intervalo de 95% inclui zero'}")
    p4 = ("Nas funções impulso-resposta, " + _lista_pv(fr_irf) + ". As respostas dependem da ordem das variáveis (identificação de Cholesky): a "
          "primeira variável não reage no próprio período aos choques das seguintes.") if fr_irf else ""
    seccoes.append({"titulo": "Dinâmica entre as variáveis", "paragrafos": [x for x in (p2, p3, p4) if x]})
    estac = _estacionarizar(meta, df, list(variaveis))
    if info.get("nao_est"):
        nomes = _lista([dvs[v]["nome"] for v in info["nao_est"]])
        qual.append(_q("atencao" if info["estavel"] else "problema", "Variáveis não estacionárias",
                       f"{_cap(nomes)} {'parece' if len(info['nao_est']) == 1 else 'parecem'} ter raiz unitária (o teste ADF não rejeita a não estacionaridade). "
                       "Um VAR em nível com variáveis não estacionárias pode produzir relações espúrias e testes de causalidade com distribuições não padrão. "
                       + ("Em taxas de crescimento, este resultado reflecte muitas vezes persistência elevada e pouca potência do teste, e não uma verdadeira raiz "
                          "unitária: confirme no separador Raiz unitária, onde o KPSS complementa o ADF, antes de diferenciar. "
                          if any((dvs[v]["unidade"] or "").startswith("%") for v in info["nao_est"]) else "") +
                       "Há duas correcções: estimar o VAR com as variáveis em diferenças ou taxas de crescimento, ou, se as variáveis forem cointegradas, "
                       "usar um modelo vectorial de correcção do erro (VECM), que preserva a relação de longo prazo.",
                       {"rotulo": "Reestimar em taxas de crescimento" if all(t == "dlog" for t in estac.values()) else "Reestimar em diferenças",
                        "passos": [{"tipo": "transf", "metodo": "var", "variaveis": estac}]} if estac else None))
    if not info["estavel"] and not info.get("nao_est"):
        qual.append(_q("problema", "VAR instável",
                       "Há raízes do polinómio característico dentro do círculo unitário. As previsões e as funções impulso-resposta explodem em vez de convergir. "
                       "A causa habitual são variáveis com tendência; use-as em diferenças.",
                       {"rotulo": "Reestimar em diferenças", "passos": [{"tipo": "transf", "metodo": "var", "variaveis": estac}]} if estac else None))
    wp = info.get("portmanteau_p")
    if wp is not None and wp < 0.05:
        qual.append(_q("atencao", "Autocorrelação nos resíduos",
                       f"O teste de Portmanteau rejeita a ausência de autocorrelação nos resíduos ({_tp(wp)}). O número de desfasamentos é insuficiente para captar "
                       "a dinâmica das variáveis; acrescente desfasamentos, desde que a amostra o permita.",
                       {"rotulo": "Permitir mais desfasamentos", "passos": [{"tipo": "sel", "metodo": "var", "valores": {"max_lags": str(p + 2), "criterio": "aic"}}]}))
    if info["nparam"] > info["nobs"] / 3 or info["nobs"] < 50:
        qual.append(_q("atencao", "Graus de liberdade",
                       f"Cada equação estima {info['nparam']} parâmetros com {info['nobs']} observações. Um VAR consome graus de liberdade depressa: cada variável e cada "
                       "desfasamento acrescentam um parâmetro a todas as equações. Com poucos dados, as estimativas ficam imprecisas e os intervalos das funções "
                       "impulso-resposta largos. Reduza o número de variáveis ou de desfasamentos, ou use dados de maior frequência."))
    rc = info.get("resid_corr_max")
    if rc is not None and rc >= 0.5:
        qual.append(_q("info", "Correlação contemporânea dos choques",
                       f"Os resíduos das equações têm correlação de até {_t(rc, 2)} entre si. Com choques tão correlacionados, as funções impulso-resposta dependem "
                       "muito da ordem das variáveis. Ponha primeiro as variáveis que menos reagem no próprio período, por exemplo o preço internacional do petróleo "
                       "antes das variáveis angolanas, e confirme se as conclusões resistem a outra ordem."))
    np_ = info.get("normalidade_p")
    if np_ is not None and np_ < 0.05:
        qual.append(_q("info", "Resíduos não normais",
                       f"Os resíduos não seguem a normal multivariada ({_tp(np_)}). Os intervalos das funções impulso-resposta e das previsões supõem normalidade e "
                       "podem subestimar o risco de choques extremos."))
    return {"sintese": _sintese(qual, "O modelo"), "seccoes": seccoes, "qualidade": qual}


# -------------------------------------------------------------------- entrada

# ---------------------------------------------------------------- combinação de conjuntos
ORDEM_FREQ = {"anual": 1, "trimestral": 2, "mensal": 3}
PLURAL_FREQ = {"anual": "anuais", "trimestral": "trimestrais", "mensal": "mensais"}
NOMES_AGREG = {"media": "pela média", "fim": "pelo valor do fim do período", "soma": "pela soma"}


def _chave_periodo(rotulo, freq_alvo):
    """Converte um rótulo de período («2015-03», «2015T1», «2015») na chave da frequência pedida, mais o tamanho do período."""
    r = str(rotulo).strip()
    m = re.fullmatch(r"(\d{4})-(\d{1,2})", r)
    if m:
        a, mes = int(m.group(1)), int(m.group(2))
        if freq_alvo == "mensal":
            return f"{a}-{mes:02d}", 1
        if freq_alvo == "trimestral":
            return f"{a}T{(mes - 1) // 3 + 1}", 3
        return str(a), 12
    m = re.fullmatch(r"(\d{4})\s*[TtQq](\d)", r)
    if m:
        a, t = int(m.group(1)), int(m.group(2))
        if freq_alvo == "trimestral":
            return f"{a}T{t}", 1
        if freq_alvo == "anual":
            return str(a), 4
        return None, None
    m = re.fullmatch(r"(\d{4})(?:\.0)?", r)
    if m and freq_alvo == "anual":
        return m.group(1), 1
    return None, None


def _para_frequencia(df, tempo, colunas, freq_orig, freq_alvo, agregacao):
    """Agrega as colunas de uma série temporal para uma frequência mais baixa; períodos incompletos ficam sem valor."""
    chaves = [_chave_periodo(_rotulo(v), freq_alvo) for v in df[tempo].tolist()]
    tab = pd.DataFrame({"__k": [k for k, _ in chaves]})
    for c in colunas:
        tab[c] = df[c].astype(float).values
    tab = tab[tab["__k"].notna()]
    if freq_orig == freq_alvo:
        return tab.groupby("__k", sort=False).last()
    tamanho = max((n for _, n in chaves if n), default=1)
    saida = {}
    for c in colunas:
        g = tab.groupby("__k", sort=False)[c]
        completos = g.count() == tamanho
        if agregacao == "soma":
            v = g.sum(min_count=1)
        elif agregacao == "fim":
            v = g.agg(lambda x: x.iloc[-1])
        else:
            v = g.mean()
        saida[c] = v.where(completos)
    return pd.DataFrame(saida)


def _ordem_periodo(k):
    m = re.fullmatch(r"(\d{4})(?:-(\d{2})|T(\d))?", str(k))
    if not m:
        return (9999, 99)
    return (int(m.group(1)), int(m.group(2) or m.group(3) or 0))


def _norm_unid(v):
    t = unicodedata.normalize("NFKD", str(v)).encode("ascii", "ignore").decode().lower()
    return re.sub(r"\s+", " ", re.sub(r"[-_/]", " ", t)).strip()


def combinar(nome, base, parte, variaveis=None, agregacao="media", fonte=None, unidades=None):
    """Junta as variáveis escolhidas de «parte» às de «base» num conjunto novo, «nome».

    Séries temporais juntam-se pelo período, depois de passar a de frequência mais alta para a mais baixa (média,
    soma ou fim do período; os períodos incompletos ficam sem valor). Cortes transversais juntam-se pelo nome da
    unidade; painéis, pela unidade e pelo período; uma série nacional junta-se a um painel pelo período."""
    if agregacao not in NOMES_AGREG:
        raise ErroMotor("Escolha a média, a soma ou o fim do período para converter as frequências.")
    dfa, ma = _conjunto(base)
    dfb, mb = _conjunto(parte)
    ea, eb = _estrutura(ma), _estrutura(mb)
    if ea in ("seccional", "painel") and eb == ea and unidades and len(unidades) == 2 and all(unidades) and unidades[0] != unidades[1]:
        raise ErroMotor(f"Os conjuntos têm unidades diferentes ({unidades[0]} e {unidades[1]}): juntá-los pelo nome emparelharia, por exemplo, "
                        "uma província com o município do mesmo nome.")
    deriv_a = set((ma.get("derivadas") or {}).keys())
    cols_a = [c for c in dfa.columns if c not in deriv_a]
    num_b = [c for c in dfb.columns if pd.api.types.is_numeric_dtype(dfb[c])
             and c not in ((mb.get("derivadas") or {}).keys())
             and c != mb.get("tempo") and not (mb.get("painel") and c == mb["painel"]["tempo"])]
    vs = [v for v in (variaveis or num_b) if v in num_b]
    if not vs:
        raise ErroMotor("Escolha pelo menos uma variável numérica do outro conjunto.")
    # nomes repetidos: acrescenta um sufixo
    sufixo = re.sub(r"[^a-z0-9]", "", str(parte).split("-")[-1].lower())[:10] or "b"
    novos, usados = {}, set(cols_a)
    for v in vs:
        n = v
        if n in usados:
            n = f"{v}_{sufixo}"
            k = 2
            while n in usados:
                n, k = f"{v}_{sufixo}{k}", k + 1
        novos[v] = n
        usados.add(n)
    notas = []

    if ea == "temporal" and eb == "temporal":
        ta, tb = ma["tempo"], mb["tempo"]
        fa = _frequencia([_rotulo(v) for v in dfa[ta].tolist()])
        fb = _frequencia([_rotulo(v) for v in dfb[tb].tolist()])
        if not fa or not fb:
            if fa != fb:
                raise ErroMotor("Não foi possível reconhecer a frequência de um dos conjuntos: use rótulos como «2015», «2015T1» ou «2015-01».")
            a = dfa[cols_a].copy()
            a["__k"] = [_rotulo(v) for v in dfa[ta].tolist()]
            b = dfb[vs].copy()
            b["__k"] = [_rotulo(v) for v in dfb[tb].tolist()]
            out = a.merge(b.groupby("__k", sort=False).last().rename(columns=novos), on="__k", how="outer").drop(columns="__k")
            alvo = nome_t = None
        else:
            alvo = fa if ORDEM_FREQ[fa] <= ORDEM_FREQ[fb] else fb
            num_a = [c for c in cols_a if c != ta and pd.api.types.is_numeric_dtype(dfa[c])]
            A = _para_frequencia(dfa, ta, num_a, fa, alvo, agregacao)
            B = _para_frequencia(dfb, tb, vs, fb, alvo, agregacao).rename(columns=novos)
            for f, quem, cols in ((fa, "do conjunto de base", num_a), (fb, "acrescentadas", list(novos.values()))):
                if f != alvo:
                    n_per = {"anual": "ano", "trimestral": "trimestre"}[alvo]
                    notas.append(f"As séries {quem}, {PLURAL_FREQ[f]}, passaram a {PLURAL_FREQ[alvo]} {NOMES_AGREG[agregacao]} de cada {n_per}; "
                                 f"um {n_per} incompleto fica sem valor.")
            juntos = A.join(B, how="outer").dropna(how="all")
            chaves = sorted(juntos.index, key=_ordem_periodo)
            juntos = juntos.loc[chaves]
            nome_t = ta if fa == alvo else {"anual": "ano", "trimestral": "trimestre", "mensal": "mes"}[alvo]
            out = juntos.reset_index(names=nome_t)
            if fa == alvo:
                texto_a = [c for c in cols_a if c != ta and c not in num_a]
                if texto_a:
                    extra = dfa[[ta] + texto_a].copy()
                    extra[ta] = [_rotulo(v) for v in extra[ta].tolist()]
                    out = out.merge(extra.drop_duplicates(ta), on=ta, how="left")
        col_t = ta if (not fa or fa == alvo) else nome_t
        num_out = [c for c in out.columns if c != col_t and pd.api.types.is_numeric_dtype(out[c])]
        comuns = int(out[num_out].dropna().shape[0])
        notas.append(f"O período comum, com todas as variáveis, tem {comuns} observações.")
    elif ea in ("seccional", "painel") and eb == ea:
        ida, idb = ma["id"], mb["id"]
        a = dfa[cols_a].copy()
        b = dfb[[idb] + ([mb["painel"]["tempo"]] if eb == "painel" else []) + vs].copy()
        a["__u"] = a[ida].map(_norm_unid)
        b["__u"] = b[idb].map(_norm_unid)
        chave = ["__u"]
        if ea == "painel":
            a["__t"] = a[ma["painel"]["tempo"]].map(_rotulo)
            b["__t"] = b[mb["painel"]["tempo"]].map(_rotulo)
            chave.append("__t")
        b = b.drop(columns=[c for c in (idb, (mb.get("painel") or {}).get("tempo")) if c and c in b.columns]).rename(columns=novos)
        b = b.drop_duplicates(chave)
        sem_a = sorted(set(a["__u"]) - set(b["__u"]))
        sem_b = sorted(set(b["__u"]) - set(a["__u"]))
        if not set(a["__u"]) & set(b["__u"]):
            raise ErroMotor("Nenhuma unidade dos dois conjuntos tem o mesmo nome (por exemplo, províncias de um lado e municípios do outro).")
        out = a.merge(b, on=chave, how="left").drop(columns=chave)
        nomes_a = dict(zip(a["__u"], a[ida]))
        nomes_b = dict(zip(dfb[idb].map(_norm_unid), dfb[idb]))
        if sem_a:
            notas.append(f"Sem correspondência no outro conjunto, ficam sem valor nas variáveis acrescentadas: {_lista([str(nomes_a[u]) for u in sem_a][:10])}"
                         + (" e outras." if len(sem_a) > 10 else "."))
        if sem_b:
            notas.append(f"Do outro conjunto ficaram de fora, por não existirem neste: {_lista([str(nomes_b[u]) for u in sem_b][:10])}"
                         + (" e outras." if len(sem_b) > 10 else "."))
        notas.append("As unidades juntaram-se pelo nome, sem distinguir maiúsculas, acentos nem hífenes.")
    elif ea == "painel" and eb == "temporal":
        tpa, tb = ma["painel"]["tempo"], mb["tempo"]
        fa = _frequencia(sorted({_rotulo(v) for v in dfa[tpa].tolist()}))
        fb = _frequencia([_rotulo(v) for v in dfb[tb].tolist()])
        if not fa or not fb or ORDEM_FREQ[fb] < ORDEM_FREQ[fa]:
            raise ErroMotor("A série a acrescentar ao painel tem de ter a mesma frequência do painel ou uma mais alta (por exemplo, mensal para um painel anual).")
        B = _para_frequencia(dfb, tb, vs, fb, fa, agregacao).rename(columns=novos)
        a = dfa[cols_a].copy()
        a["__k"] = a[tpa].map(_rotulo)
        out = a.merge(B, left_on="__k", right_index=True, how="left").drop(columns="__k")
        notas.append("As séries acrescentadas são nacionais: cada valor repete-se em todas as unidades do mesmo período.")
        if fb != fa:
            notas.append(f"Passaram de {PLURAL_FREQ[fb]} a {PLURAL_FREQ[fa]} {NOMES_AGREG[agregacao]} de cada período; um período incompleto fica sem valor.")
    else:
        txt = {"temporal": "uma série temporal", "seccional": "um corte transversal", "painel": "um painel", "simples": "um conjunto sem coluna de tempo nem identificador"}
        if ea == "temporal" and eb == "painel":
            raise ErroMotor("Para juntar uma série nacional a um painel, abra primeiro o painel e acrescente-lhe a série.")
        raise ErroMotor(f"Não é possível juntar {txt[ea]} a {txt[eb]}: os conjuntos têm de partilhar o período (séries temporais), "
                        "as unidades (cortes transversais) ou as unidades e o período (painéis).")

    buf = io.StringIO()
    out.to_csv(buf, index=False, float_format="%.10g")
    texto = buf.getvalue()
    fontes = "; ".join(f for f in (ma.get("fonte"), mb.get("fonte")) if f)
    r = carregar_csv(nome, texto, fonte=fonte or fontes, ficheiro=f"{nome}.csv")
    return {"resumo": r, "texto": texto, "renomeadas": {k: v for k, v in novos.items() if k != v}, "acrescentadas": list(novos.values()),
            "notas": notas}


FUNCOES = {"carregar_csv": carregar_csv, "combinar": combinar, "resumo": resumo, "resumo_ia": resumo_ia, "transformar": transformar,
           "preparar": preparar, "criar_especial": criar_especial, "exportar_csv": exportar_csv,
           "definir_fonte": definir_fonte, "descrever": descrever, "inferencia": inferencia, "mqo": mqo,
           "raiz_unitaria": raiz_unitaria, "arima": arima, "var": var, "definir_contexto": definir_contexto}

TRADUCOES = [("ConvergenceWarning", "A optimização não convergiu totalmente: confirme os resultados com outra especificação.")]


def chamar(pedido_json):
    """Ponto de entrada único: recebe {"fn": ..., "args": {...}} em JSON e devolve JSON."""
    try:
        pedido = json.loads(pedido_json)
        fn = FUNCOES.get(pedido.get("fn"))
        if fn is None:
            raise ErroMotor("Função desconhecida no motor.")
        with warnings.catch_warnings(record=True) as avisos:
            warnings.simplefilter("always")
            out = fn(**pedido.get("args", {}))
        msgs = []
        for a in avisos:
            texto = f"{a.category.__name__}: {a.message}"
            for chave, pt in TRADUCOES:
                if chave in texto and pt not in msgs:
                    msgs.append(pt)
        if isinstance(out, dict) and msgs:
            out.setdefault("avisos", []).extend(msgs)
        return json.dumps({"ok": True, "resultado": _limpar(out)}, ensure_ascii=False, allow_nan=False)
    except ErroMotor as e:
        return json.dumps({"ok": False, "erro": str(e)}, ensure_ascii=False)
    except TypeError as e:
        return json.dumps({"ok": False, "erro": f"Pedido inválido ao motor: {e}"}, ensure_ascii=False)
    except Exception as e:  # noqa: BLE001
        return json.dumps({"ok": False, "erro": f"Erro inesperado no motor ({type(e).__name__}): {e}"}, ensure_ascii=False)
