// Beta, da Data Kapital: interface, motor, leituras dos resultados, estudos sobre o tema, relatório e assistente.
import { CONFIG } from './config.js';
import { esc, fmtNum, fmtP, fmtInt, fmtCel, casasPara, hora, arred } from './formato.js';
import { desenhar, figuraHtml, sparkline } from './charts.js';
import { IA, detectarIA, perguntarIA, textoParaHtml } from './ai.js';
import { PEDIDOS, FERRAMENTAS } from './copiloto-regras.js';
import { carregarEstudos, escolherEstudos, temasDe, variaveisDoResultado, htmlEstudos, referenciaApa, citacao, TEMAS } from './estudos.js';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const S = {
  catalogo: [], conjunto: null, entrada: null, csv: null, resumo: null, resumoIA: null,
  metodo: 'explorar', sel: {}, amostra: { inicio: '', fim: '' }, resultado: null, mostrado: null, historico: [],
  modo: 'aprender', detalhe: false, conversa: [], controlador: null, aPedir: false,
  motorPronto: false, motorFalhou: false, downloads: undefined, carregados: 0, combinados: 0, juntar: null, estudos: [], filtro: '',
  rel: { titulo: '', autor: '', instituicao: '', figuras: true, detalhe: false, estudos: true, fora: new Set(), aGerar: false, feito: null },
};

const METODOS = {
  explorar: { nome: 'Descritiva', fn: 'descrever', accao: 'Analisar as variáveis',
    ajuda: 'Medidas de tendência central e de dispersão, forma da distribuição, matriz de correlação e gráficos, com a leitura da qualidade da amostra. É o primeiro passo do ciclo: conhecer as unidades, a escala e a evolução das séries antes de testar ou estimar.' },
  inferencia: { nome: 'Inferência', fn: 'inferencia', accao: 'Testar',
    ajuda: 'Testes de hipóteses: dizem se uma diferença ou uma relação observada na amostra é grande demais para ser obra do acaso.' },
  raiz: { nome: 'Raiz unitária', fn: 'raiz_unitaria', accao: 'Testar',
    ajuda: 'Verifica se a série é estacionária. Uma série com raiz unitária pede diferenças ou cointegração; sem isso, a regressão pode ser espúria.' },
  mqo: { nome: 'Regressão', fn: 'mqo', accao: 'Estimar',
    ajuda: 'Mede a associação entre a variável dependente e cada explicativa, mantendo as restantes constantes. Use as transformações para estimar elasticidades (logaritmos) ou relações entre taxas de crescimento.' },
  arima: { nome: 'ARIMA', fn: 'arima', accao: 'Estimar e prever',
    ajuda: 'Modela uma série com base no seu próprio passado e produz previsões com intervalos de confiança de 95%.' },
  var: { nome: 'VAR', fn: 'var', accao: 'Estimar',
    ajuda: 'Modela várias séries em conjunto: cada uma depende do passado de todas. Dá a causalidade de Granger, as respostas a impulsos e as previsões.' },
  relatorio: { nome: 'Relatório', fn: null, accao: 'Gerar o relatório em Word',
    ajuda: 'Junta as análises desta sessão num documento Word: interpretação de cada resultado, qualidade da amostra, enquadramento na literatura e referências, com todas as tabelas e figuras em anexo no formato da APA (7.ª edição).' },
};
const TIPO_METODO = { descrever: 'explorar', inferencia: 'inferencia', mqo: 'mqo', raiz: 'raiz', arima: 'arima', var: 'var' };
const NOME_TIPO = { descrever: 'Estatística descritiva', inferencia: 'Inferência estatística', mqo: 'Regressão', raiz: 'Raiz unitária', arima: 'Séries temporais', var: 'Séries temporais' };
const TRANSF = [
  ['nivel', 'Nível'], ['log', 'Logaritmo (ln)'], ['dlog', 'Crescimento (Δln × 100)'], ['pct', 'Variação (%)'],
  ['homologa', 'Variação homóloga (%)'], ['diff', 'Diferença (Δ)'], ['diff2', 'Segunda diferença (Δ²)'],
  ['lag:1', 'Desfasada (t−1)'], ['lag:2', 'Desfasada (t−2)'], ['quadrado', 'Quadrado (x²)'], ['raiz', 'Raiz quadrada (√x)'],
  ['inverso', 'Inverso (1/x)'], ['padronizar', 'Padronizada (z)'], ['indice', 'Índice (1.ª observação = 100)'],
  ['hp_ciclo', 'Ciclo (filtro HP)'], ['hp_tendencia', 'Tendência (filtro HP)'], ['mm:3', 'Média móvel de 3 períodos'],
];
const DESCR_TRANSF = {
  log: 'Logaritmo de', dlog: 'Crescimento logarítmico (%) de', pct: 'Variação (%) de', homologa: 'Variação homóloga (%) de',
  diff: 'Diferença de', diff2: 'Segunda diferença de', lag: 'Desfasamento de', quadrado: 'Quadrado de', raiz: 'Raiz quadrada de',
  inverso: 'Inverso de', padronizar: 'Padronização de', indice: 'Índice de', hp_ciclo: 'Ciclo (filtro HP) de',
  hp_tendencia: 'Tendência (filtro HP) de', mm: 'Média móvel de',
};
const TESTES = {
  media: { nome: 'Média de uma variável', ajuda: 'Testa se a média é igual a um valor de referência (t de Student) e, sem supor normalidade, se a mediana o é (Wilcoxon).' },
  periodos: { nome: 'Comparar dois períodos', tempo: true,
    ajuda: 'Testa se a média mudou entre dois períodos, antes e a partir de um corte: por exemplo, o crescimento antes e depois de 2015.' },
  duas_variaveis: { nome: 'Comparar duas variáveis', ajuda: 'Compara as médias de duas variáveis, emparelhadas período a período ou como amostras independentes.' },
  anova: { nome: 'Comparar vários grupos ou períodos', grupos: true,
    ajuda: 'ANOVA, ANOVA de Welch e Kruskal-Wallis; no detalhe, o quadro da ANOVA e as comparações múltiplas de Tukey.' },
  correlacao: { nome: 'Correlação', ajuda: 'Testa se a correlação entre variáveis é diferente de zero: Pearson (linear), Spearman e Kendall (monótona).' },
  normalidade: { nome: 'Normalidade', ajuda: 'Shapiro-Wilk, Jarque-Bera, D’Agostino, Lilliefors e Anderson-Darling, com o gráfico de quantis.' },
  quiquadrado: { nome: 'Independência entre categorias', categoricas: true,
    ajuda: 'Qui-quadrado de Pearson sobre a tabela de contingência, com o V de Cramér.' },
};
const NOMES_TEMPO = ['ano', 'year', 'data', 'date', 'periodo', 'trimestre', 'quarter', 'mes', 'month', 't', 'tempo'];

// ------------------------------------------------------------------ motor
const Motor = {
  worker: null, seq: 0, pendentes: new Map(), pronto: null,
  iniciar() {
    if (!this.pronto) {
      this.pronto = this.arrancar();
      this.pronto.catch((e) => {
        if (!S.motorFalhou) { S.motorFalhou = true; estadoMotor('falha', e && e.message); }
      });
    }
    return this.pronto;
  },
  async arrancar() {
    estadoMotor('a-carregar', 'A preparar o motor', 2);
    let codigo = null;
    for (const url of CONFIG.motor) {
      const r = await fetch(url).catch(() => null);
      if (r && r.ok) { codigo = await r.text(); break; }
    }
    if (!codigo) throw new Error('Não foi possível ler o código do motor.');
    return new Promise((resolver, rejeitar) => {
      const w = new Worker('js/engine-worker.js');
      this.worker = w;
      w.onmessage = (ev) => {
        const m = ev.data || {};
        if (m.tipo === 'progresso') estadoMotor('a-carregar', m.texto, m.pct);
        else if (m.tipo === 'aviso') console.warn('[motor]', m.texto);
        else if (m.tipo === 'pronto') { S.motorPronto = true; S.motorFalhou = false; estadoMotor('pronto'); resolver(m.versao); }
        else if (m.tipo === 'falha') { S.motorFalhou = true; estadoMotor('falha', m.erro); rejeitar(new Error(m.erro)); }
        else if (m.tipo === 'resposta') {
          const p = this.pendentes.get(m.id);
          if (p) { this.pendentes.delete(m.id); p(m.dados); }
        }
      };
      w.onerror = (e) => { S.motorFalhou = true; estadoMotor('falha', e.message || 'erro no worker'); rejeitar(new Error(e.message || 'erro no worker')); };
      w.postMessage({ tipo: 'iniciar', origens: CONFIG.pyodide, codigo });
    });
  },
  async chamar(fn, args) {
    await this.iniciar();
    const id = ++this.seq;
    const dados = await new Promise((res) => { this.pendentes.set(id, res); this.worker.postMessage({ tipo: 'chamar', id, fn, args }); });
    const r = JSON.parse(dados);
    if (!r.ok) throw new Error(r.erro);
    return r.resultado;
  },
  reiniciar() {
    try { this.worker && this.worker.terminate(); } catch { /* já terminado */ }
    for (const p of this.pendentes.values()) p(JSON.stringify({ ok: false, erro: 'O motor foi reiniciado.' }));
    this.pendentes.clear();
    Object.assign(this, { worker: null, pronto: null });
    S.motorPronto = false;
  },
};

function estadoMotor(estado, texto, pct) {
  const el = $('#estadoMotor');
  el.dataset.estado = estado;
  const barra = $('#estadoBarra');
  if (estado === 'a-carregar') {
    $('#estadoTexto').textContent = `${texto} · ${Math.round(pct || 0)}%`;
    barra.hidden = false;
    barra.value = pct || 0;
  } else if (estado === 'pronto') {
    $('#estadoTexto').textContent = 'Motor pronto';
    barra.hidden = true;
  } else {
    $('#estadoTexto').textContent = 'O motor não carregou';
    barra.hidden = true;
    el.title = texto || '';
  }
  $('#btRepetirMotor').hidden = estado !== 'falha';
  renderFormulario();
}

// ------------------------------------------------------- utilidades da página
function aviso(texto, tipo = 'info') {
  const el = $('#avisos');
  const p = document.createElement('p');
  p.className = `aviso-geral ${tipo}`;
  p.textContent = texto;
  const fechar = document.createElement('button');
  fechar.type = 'button';
  fechar.className = 'fechar';
  fechar.setAttribute('aria-label', 'Fechar aviso');
  fechar.textContent = '×';
  fechar.onclick = () => p.remove();
  p.append(fechar);
  el.prepend(p);
  while (el.children.length > 3) el.lastElementChild.remove();
  if (tipo !== 'erro') setTimeout(() => p.remove(), 9000);
}

function confirmar(botao, texto) {
  if (!botao) return;
  const antes = botao.dataset.rotulo || botao.textContent;
  botao.dataset.rotulo = antes;
  botao.textContent = texto;
  setTimeout(() => { botao.textContent = antes; }, 1600);
}

async function copiar(texto, botao) {
  try {
    await navigator.clipboard.writeText(texto);
    confirmar(botao, 'Copiado');
  } catch {
    confirmar(botao, 'Não foi possível copiar');
  }
}

async function obterDownloads() {
  if (S.downloads !== undefined) return S.downloads;
  const c = window.claude;
  if (!c || typeof c.use !== 'function') { S.downloads = 'navegador'; return S.downloads; }
  try { S.downloads = (await c.use('downloads')) || null; } catch { S.downloads = null; }
  return S.downloads;
}

// nome: ficheiro final; alternativo: nome com extensão aceite pela vista de artefacto (ex.: .txt em vez de .py).
async function descarregar({ nome, alternativo, dados, mime, botao }) {
  const d = await obterDownloads();
  if (d === 'navegador') {
    const url = URL.createObjectURL(dados instanceof Blob ? dados : new Blob([dados], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nome;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    confirmar(botao, 'Descarregado');
    return true;
  }
  if (!d) { aviso('Esta vista não permite descarregar ficheiros. Abra o Beta num navegador para guardar o ficheiro.'); return false; }
  try {
    await d.save({ filename: alternativo || nome, data: dados });
    confirmar(botao, 'Descarregado');
    return true;
  } catch (e) {
    const code = e && e.code;
    if (code === 'declined') return false;
    if (code === 'rate_limited') aviso('Já há um pedido de descarga aberto. Aguarde um momento.');
    else if (code === 'extension_not_enabled' || code === 'rejected_extension') aviso('Esta vista não permite guardar ficheiros deste formato. Abra o Beta num navegador para o descarregar.', 'erro');
    else if (code === 'host_unavailable') aviso('Esta aplicação não consegue guardar ficheiros. Abra o Beta num navegador ou num computador.', 'erro');
    else aviso('Não foi possível descarregar o ficheiro nesta vista.', 'erro');
    return false;
  }
}

function numSemGrupo(v, f) {
  if (v === null || v === undefined) return '';
  if (typeof v !== 'number') return String(v);
  if (f === 'p') return v < 0.001 ? '< 0,001' : v.toFixed(3).replace('.', ',');
  if (f === 'int' || (f === 'txt' && Number.isInteger(v))) return String(Math.round(v));
  const d = casasPara(v);
  if (d === null) return v.toExponential(3).replace('.', ',');
  return v.toFixed(d).replace('.', ',');
}

const fmtValor = (v) => (typeof v === 'number' ? (Number.isInteger(v) ? fmtInt(v) : fmtNum(v)) : String(v ?? '—'));

function rotuloVariavel(nome) {
  const col = S.resumo && S.resumo.colunas.find((c) => c.nome === nome);
  const cat = S.entrada && S.entrada.variaveis && S.entrada.variaveis[nome];
  if (cat) return cat;
  if (col && col.origem) {
    const o = col.origem;
    if (o.tipo === 'tendencia') return 'Tendência linear (1, 2, 3, …)';
    if (o.tipo === 'dummy') {
      if (o.inicio === o.fim && S.resumo && !S.resumo.tempo) return `Variável binária: 1 em ${o.inicio}, 0 nas outras observações`;
      return o.inicio === o.fim ? `Variável binária: 1 em ${o.inicio}, 0 nos outros períodos` : `Variável binária: 1 de ${o.inicio} a ${o.fim}, 0 nos outros períodos`;
    }
    if (o.tipo === 'sazonal') return 'Variável binária sazonal';
    const base = (S.entrada && S.entrada.variaveis && S.entrada.variaveis[o.de]) || o.de;
    const { nome: bn, unidade: bu } = partirRotulo(base);
    const extra = o.tipo === 'lag' ? ` (${o.lag} período${o.lag > 1 ? 's' : ''})` : o.tipo === 'mm' ? ` (${o.lag} períodos)` : '';
    // A unidade só se mantém nas transformações que não a mudam (desfasamentos, médias móveis, diferenças, filtro HP).
    const mesma = ['lag', 'mm', 'diff', 'diff2', 'hp_tendencia', 'hp_ciclo'].includes(o.tipo) && bu ? ` (${bu})` : '';
    return `${DESCR_TRANSF[o.tipo] || ''} «${bn || o.de}»${extra}${mesma}`.trim();
  }
  return '';
}

function variaveisTexto(maximo = 25) {
  return S.resumo ? S.resumo.colunas.filter((c) => c.tipo === 'texto' && !c.identificador && c.categorias >= 2 && c.categorias <= maximo) : [];
}

// Métodos que pedem uma série ordenada no tempo; ficam indisponíveis num corte transversal ou num painel.
const SO_TEMPO = new Set(['raiz', 'arima', 'var']);
const semTempo = () => !!(S.resumo && !S.resumo.local && !S.resumo.tempo);

function estruturaTexto() {
  const r = S.resumo, u = (S.entrada && S.entrada.unidade) || {};
  if (!r) return '';
  if (r.estrutura === 'painel' && r.painel) return `um painel de ${fmtInt(r.painel.unidades)} ${u.entidades || 'unidades'} entre ${r.painel.inicio} e ${r.painel.fim}`;
  if (r.estrutura === 'seccional') return `um corte transversal de ${fmtInt(r.linhas)} ${u.plural || 'observações'}`;
  return 'um conjunto sem coluna de tempo';
}

// ---------------------------------------------------------------- dados
async function carregarCatalogo() {
  const r = await fetch('data/catalogo.json');
  S.catalogo = await r.json();
  const grupos = new Map();
  for (const e of S.catalogo) {
    if (!grupos.has(e.grupo)) grupos.set(e.grupo, []);
    grupos.get(e.grupo).push(e);
  }
  $('#selConjunto').innerHTML = [...grupos].map(([g, es]) =>
    `<optgroup label="${esc(g)}">${es.map((e) => `<option value="${esc(e.id)}">${esc(e.titulo)}</option>`).join('')}</optgroup>`).join('')
    + '<optgroup label="Conjuntos combinados" id="grupoCombinados"></optgroup><optgroup label="Ficheiros carregados" id="grupoFicheiros"></optgroup>';
}

function resumoLocal(texto, ent) {
  const linhas = texto.replace(/\r/g, '').trim().split('\n');
  const sep = [';', '\t', ','].reduce((a, b) => (linhas[0].split(b).length > linhas[0].split(a).length ? b : a), ',');
  const cab = linhas[0].split(sep).map((s) => s.trim());
  const dados = linhas.slice(1).map((l) => l.split(sep).map((s) => s.trim()));
  let tempo = cab.find((c) => NOMES_TEMPO.includes(c.toLowerCase())) || null;
  if (tempo) {
    const j = cab.indexOf(tempo), vals = dados.map((l) => l[j]);
    if (new Set(vals).size < vals.length) tempo = null;
  }
  const colunas = cab.map((c, j) => {
    const brutos = dados.map((l) => (l[j] === undefined || l[j] === '' ? null : l[j]));
    const nums = brutos.map((v) => (v === null ? null : Number(v)));
    const validos = nums.filter((v) => v !== null && Number.isFinite(v));
    const numerica = validos.length > 0 && validos.length === brutos.filter((v) => v !== null).length;
    const info = { nome: c, tipo: c === tempo ? 'tempo' : numerica ? 'numérica' : 'texto', n: brutos.filter((v) => v !== null).length,
      em_falta: brutos.filter((v) => v === null).length, numerica, valores: numerica ? nums : brutos };
    if (numerica && c !== tempo) {
      const m = validos.reduce((a, b) => a + b, 0) / validos.length;
      Object.assign(info, { media: m, min: Math.min(...validos), max: Math.max(...validos),
        dp: Math.sqrt(validos.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, validos.length - 1)) });
    }
    return info;
  });
  const rot = tempo ? colunas.find((c) => c.nome === tempo).valores.map(String) : dados.map((_, i) => String(i + 1));
  let estrutura = tempo ? 'temporal' : 'seccional', painel = null;
  const tCol = colunas.find((c) => NOMES_TEMPO.includes(c.nome.toLowerCase()));
  const idCol = colunas.find((c) => c.tipo === 'texto');
  if (!tempo && tCol && idCol) {
    const ts = tCol.valores.filter((v) => v !== null).map(String).sort();
    estrutura = 'painel';
    painel = { id: idCol.nome, tempo: tCol.nome, unidades: new Set(idCol.valores).size, periodos: new Set(ts).size, inicio: ts[0], fim: ts[ts.length - 1] };
    tCol.tipo = 'tempo';
  }
  return { nome: ent.id, linhas: dados.length, colunas, tempo, inicio: rot[0], fim: rot[rot.length - 1], fonte: ent.fonte,
    rotulos: rot, local: true, estrutura, painel,
    previa: { colunas: cab, linhas: dados.slice(0, 40).map((l) => l.map((v, j) => (colunas[j].numerica && v !== '' ? Number(v) : v || null))) } };
}

function sugestoesPadrao() {
  const sug = (S.entrada && S.entrada.sugestoes) || {};
  const series = variaveisSeries().map((c) => c.nome);
  const regress = variaveisRegressao().map((c) => c.nome);
  const existe = (v) => series.includes(v) || regress.includes(v);
  const filtra = (l) => (l || []).filter(existe);
  const uma = (x, padrao) => {
    const o = typeof x === 'string' ? { variavel: x } : x || {};
    const v = existe(o.variavel) ? o.variavel : padrao;
    return { variavel: v, transf: o.transf && v === o.variavel ? { [v]: o.transf } : {} };
  };
  const explorar = filtra(sug.explorar).length ? filtra(sug.explorar) : series.slice(0, 3);
  const m = sug.mqo || {};
  const y = existe(m.y) ? m.y : series[0];
  const xs = filtra(m.xs).filter((v) => v !== y);
  const vv = Array.isArray(sug.var) ? { variaveis: sug.var } : sug.var || {};
  const varv = filtra(vv.variaveis).length >= 2 ? filtra(vv.variaveis) : series.slice(0, 2);
  const inf = sug.inferencia || {};
  const r = uma(sug.raiz, series[0]), a = uma(sug.arima, series[0]);
  const infv = uma({ variavel: inf.variavel, transf: inf.transf }, series[0]);
  const rot = (S.resumo && S.resumo.rotulos) || [];
  const corte = (inf.cortes || [])[0] || (rot.length ? rot[Math.floor(rot.length / 2)] : '');
  const infVars = filtra(inf.variaveis).length >= 2 ? filtra(inf.variaveis) : series.slice(0, 2);
  S.amostra = { inicio: '', fim: '' };
  S.sel = {
    explorar: { vars: explorar, transf: {} },
    inferencia: { teste: TESTES[inf.teste] ? inf.teste : 'media', variavel: infv.variavel, transf: { ...infv.transf },
      variaveis: infVars, valor: inf.valor ?? 0, cortes: [corte, ...(inf.cortes || []).slice(1), '', ''].slice(0, 3),
      grupo: variaveisTexto().some((c) => c.nome === inf.grupo) ? inf.grupo : '',
      emparelhado: !!inf.emparelhado, alternativa: 'bilateral', alfa: '0.05',
      categoricas: variaveisTexto(12).slice(0, 2).map((c) => c.nome) },
    mqo: { y, xs: xs.length ? xs : series.filter((v) => v !== y).slice(0, 1), constante: true,
      erros: S.resumo && S.resumo.estrutura === 'painel' ? 'cluster' : 'HC1', transf: { ...(m.transf || {}) } },
    raiz: { variavel: r.variavel, regressao: 'c', transf: r.transf },
    arima: { variavel: a.variavel, automatico: true, p: 1, d: '', q: 0, passos: 8, transf: a.transf },
    var: { variaveis: varv, criterio: 'aic', max_lags: '', passos: 8, transf: { ...(vv.transf || {}) } },
  };
}

async function escolherConjunto(id) {
  const ent = S.catalogo.find((e) => e.id === id);
  if (!ent) return;
  S.conjunto = id;
  S.entrada = { ...ent, origem: 'catálogo', ficheiroBase: ent.ficheiro.split('/').pop() };
  S.resultado = null;
  $('#selConjunto').value = id;
  let texto;
  try {
    texto = await (await fetch(ent.ficheiro)).text();
  } catch {
    aviso('Não foi possível ler o conjunto de dados.', 'erro');
    return;
  }
  if (S.conjunto !== id) return;
  S.csv = texto;
  if (!S.motorPronto) {
    S.resumo = resumoLocal(texto, ent);
    sugestoesPadrao();
    renderDados();
    renderFormulario();
    mostrarPreviaLocal();
  }
  await carregarNoMotor(id, { texto, fonte: ent.fonte, ficheiro: S.entrada.ficheiroBase });
}

async function carregarNoMotor(id, { texto, fonte, ficheiro }) {
  try {
    const resumo = await Motor.chamar('carregar_csv', { nome: id, texto, fonte, ficheiro });
    if (S.conjunto !== id) return;
    const e = S.entrada || {};
    // Rótulos, país, mudanças de série e dados preliminares: alimentam as leituras do motor.
    await Motor.chamar('definir_contexto', { nome: id, rotulos: e.variaveis || {}, pais: e.pais || null, quebra: e.quebra || null,
      preliminar: e.preliminar || null, titulo: e.titulo || null, unidade: e.unidade || null }).catch(() => null);
    await aplicarResumo(resumo);
    sugestoesPadrao();
    renderFormulario();
    await executarMetodo('explorar', { variaveis: S.sel.explorar.vars }, { origem: 'arranque' });
  } catch (e) {
    if (S.conjunto !== id) return;
    if (S.motorFalhou) mostrarFalhaMotor(e.message);
    else aviso(e.message, 'erro');
  }
}

async function aplicarResumo(resumo) {
  S.resumo = resumo;
  try { S.resumoIA = await Motor.chamar('resumo_ia', { nome: S.conjunto }); } catch { S.resumoIA = null; }
  renderDados();
}

async function carregarFicheiro(ficheiro) {
  if (!ficheiro) return;
  if (ficheiro.size > CONFIG.tamanhoMaximoFicheiro) {
    aviso(`O ficheiro tem ${fmtNum(ficheiro.size / 1048576, 1)} MB; o limite desta versão é de 5 MB.`, 'erro');
    return;
  }
  const buf = await ficheiro.arrayBuffer();
  let texto = new TextDecoder('utf-8').decode(buf);
  if (texto.includes('�')) texto = new TextDecoder('windows-1252').decode(buf);
  S.carregados += 1;
  const id = `ficheiro-${S.carregados}`;
  const fonte = `Ficheiro «${ficheiro.name}», fornecido pelo utilizador`;
  S.conjunto = id;
  S.entrada = { id, titulo: ficheiro.name, fonte, origem: 'ficheiro', ficheiroBase: ficheiro.name, variaveis: {}, sugestoes: null, nota: null };
  S.resultado = null;
  const opt = document.createElement('option');
  opt.value = id;
  opt.textContent = ficheiro.name;
  $('#grupoFicheiros').append(opt);
  $('#selConjunto').value = id;
  S.catalogo.push({ ...S.entrada, ficheiro: null, grupo: 'Ficheiros carregados', texto });
  if (!S.motorPronto) aviso('O ficheiro será lido assim que o motor estiver pronto.');
  await carregarNoMotor(id, { texto, fonte, ficheiro: ficheiro.name });
  mostrarVista('analise');
}

function renderDados() {
  const r = S.resumo, e = S.entrada;
  if (!r || !e) return;
  const nNum = r.colunas.filter((c) => c.tipo === 'numérica').length;
  const u = e.unidade || {};
  let ficha;
  if (r.estrutura === 'painel' && r.painel) {
    ficha = [['Estrutura', `Painel de ${fmtInt(r.painel.unidades)} ${u.entidades || 'unidades'}`], ['Período', `${r.painel.inicio} a ${r.painel.fim}`],
      ['Observações', fmtInt(r.linhas)], ['Variáveis numéricas', fmtInt(nNum)]];
  } else if (r.estrutura === 'seccional' || (!r.tempo && u.plural)) {
    ficha = [['Estrutura', 'Corte transversal'], ['Unidades', `${fmtInt(r.linhas)} ${u.plural || 'observações'}`], ['Variáveis numéricas', fmtInt(nNum)]];
  } else {
    ficha = [
      ['Período', r.inicio && r.fim ? `${r.inicio} a ${r.fim}` : '—'],
      ['Frequência', e.frequencia || r.frequencia || 'não indicada'],
      ['Observações', fmtInt(r.linhas)],
      ['Variáveis numéricas', fmtInt(nNum)],
    ];
  }
  $('#infoConjunto').innerHTML = `
    <h3 class="conj-titulo">${esc(e.titulo)}</h3>
    <dl class="ficha">${ficha.map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl>
    <p class="conj-fonte"><span>Fonte</span>${esc(r.fonte || e.fonte || 'por indicar')}</p>
    ${e.nota ? `<details class="conj-nota"><summary>Notas sobre os dados</summary><p>${esc(e.nota)}</p></details>` : ''}
    ${e.origem === 'ficheiro' ? `<form class="form-fonte" id="fFonte"><label for="inFonte">Indique a fonte dos dados</label>
      <div class="linha"><input id="inFonte" name="fonte" maxlength="300" placeholder="Instituição, publicação, quadro" value="${esc(r.fonte && !r.fonte.startsWith('Ficheiro «') ? r.fonte : '')}">
      <button type="submit" class="secundario">Guardar</button></div></form>` : ''}`;
  renderListaVariaveis();
  const series = variaveisSeries();
  const fc = $('#fCriar');
  const escolhida = fc.variavel.value;
  fc.variavel.innerHTML = series.map((c) => `<option${c.nome === escolhida ? ' selected' : ''}>${esc(c.nome)}</option>`).join('');
  const tipo = fc.tipo.value;
  fc.tipo.innerHTML = opcoesTransf(tipo, false);
  const rot = r.rotulos || [];
  $('#blocoDummy').hidden = !rot.length;
  $('#btJuntar').disabled = !S.motorPronto || !!r.local;
  $('#btTendencia').hidden = !r.tempo && !r.local;
  $('#btSazonais').hidden = !['trimestral', 'mensal'].includes(r.frequencia);
  const opc = (sel) => rot.map((x) => `<option${x === sel ? ' selected' : ''}>${esc(x)}</option>`).join('');
  const fd = $('#fDummy');
  fd.inicio.innerHTML = opc(fd.inicio.value || rot[Math.floor(rot.length / 2)]);
  fd.fim.innerHTML = opc(fd.fim.value || rot[rot.length - 1]);
  $$('#pDados .precisa-motor').forEach((b) => { b.disabled = !S.motorPronto || !!r.local; });
  renderSelecao();
}

// Lista de variáveis do painel de dados: cada série numérica pode ser marcada para a análise descritiva.
function partirRotulo(rot) {
  const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(rot || '');
  return m ? { nome: m[1], unidade: m[2] } : { nome: rot || '', unidade: '' };
}

const semAcentos = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

function renderListaVariaveis() {
  const r = S.resumo;
  if (!r) return;
  const marcadas = (S.sel.explorar && S.sel.explorar.vars) || [];
  const filtro = semAcentos(S.filtro);
  const itens = r.colunas.filter((c) => !filtro || semAcentos(`${c.nome} ${rotuloVariavel(c.nome)}`).includes(filtro));
  $('#listaVariaveis').innerHTML = itens.map((c) => {
    const rot = rotuloVariavel(c.nome);
    const { nome, unidade } = partirRotulo(rot);
    if (c.tipo !== 'numérica') {
      const etq = c.tipo === 'tempo' ? 'tempo' : c.identificador ? 'identificador' : `texto${c.categorias ? `, ${fmtInt(c.categorias)} categorias` : ''}`;
      const cod = nome && semAcentos(nome) !== semAcentos(c.nome) ? ` <span class="v-cod">${esc(c.nome)}</span>` : '';
      return `<li><div class="v-item fixa"><span class="v-nome">${esc(nome || c.nome)}${cod}</span><span class="etq">${esc(etq)}</span></div></li>`;
    }
    const on = marcadas.includes(c.nome);
    const detalhe = [c.nome, unidade, c.em_falta ? `${fmtInt(c.em_falta)} em falta` : ''].filter(Boolean).join(' · ');
    return `<li><label class="v-item${on ? ' on' : ''}"><input type="checkbox" value="${esc(c.nome)}"${on ? ' checked' : ''}>`
      + `<span class="v-nome">${esc(nome || c.nome)}${c.derivada ? ' <span class="etq nova">criada</span>' : ''}</span>`
      + `<span class="v-spark">${sparkline(c.spark || c.valores || [])}</span>`
      + `<span class="v-cod">${esc(detalhe)}</span></label></li>`;
  }).join('') || '<li class="vazio">Nenhuma variável corresponde à procura.</li>';
  renderSelecao();
}

function renderSelecao() {
  const vars = (S.sel.explorar && S.sel.explorar.vars) || [];
  const barra = $('#barraSel');
  barra.hidden = !vars.length || !S.resumo;
  const n = vars.length;
  $('#nSel').innerHTML = n === 1 ? '<strong>1 variável</strong> marcada' : `<strong>${n} variáveis</strong> marcadas`;
  $('#nSel').title = n === 1 ? 'Estatística descritiva, gráficos e leitura da amostra' : 'Estatística descritiva, matriz de correlação, gráficos e leitura da amostra';
  $('#btAnalisarSel').disabled = !S.motorPronto || !!(S.resumo && S.resumo.local);
}

function marcarVariavel(nome, on) {
  const s = S.sel.explorar || (S.sel.explorar = { vars: [], transf: {} });
  s.vars = on ? [...s.vars.filter((v) => v !== nome), nome] : s.vars.filter((v) => v !== nome);
  const li = $(`#listaVariaveis input[value="${CSS.escape(nome)}"]`);
  if (li) li.closest('.v-item').classList.toggle('on', on);
  renderSelecao();
  if (S.metodo === 'explorar') renderFormulario();
}

function opcoesTransf(atual, comNivel = true) {
  const freq = S.resumo && S.resumo.frequencia;
  return TRANSF.filter(([v]) => (comNivel || v !== 'nivel') && (v !== 'homologa' || freq === 'trimestral' || freq === 'mensal'))
    .map(([v, t]) => `<option value="${v}"${v === (atual || (comNivel ? 'nivel' : 'log')) ? ' selected' : ''}>${esc(t)}</option>`).join('');
}

function variaveisSeries() {
  return S.resumo ? S.resumo.colunas.filter((c) => c.tipo === 'numérica') : [];
}
function variaveisRegressao() {
  return S.resumo ? S.resumo.colunas.filter((c) => c.tipo === 'numérica' || (c.tipo === 'tempo' && c.numerica)) : [];
}

function mostrarPreviaLocal() {
  const r = S.resumo;
  if (!r || !r.local) return;
  const vars = (S.sel.explorar && S.sel.explorar.vars) || [];
  let spec = { tipo: 'linhas', titulo: 'Evolução das variáveis', x: r.rotulos, separar: vars.length > 1, fonte: S.entrada.fonte,
    series: vars.map((v) => ({ nome: v, valores: r.colunas.find((c) => c.nome === v).valores })) };
  const id = r.colunas.find((c) => c.tipo === 'texto');
  if (!r.tempo && vars.length && id) {
    const vals = r.colunas.find((c) => c.nome === vars[0]).valores;
    const pares = id.valores.map((n, i) => [String(n), vals[i]]).filter(([, v]) => Number.isFinite(v)).sort((a, b) => b[1] - a[1]).slice(0, 30);
    spec = { tipo: 'ranking', titulo: `${vars[0]}: valores por unidade`, categorias: pares.map((p) => p[0]), valores: pares.map((p) => p[1]),
      fonte: S.entrada.fonte, nota: id.valores.length > 30 ? 'Os 30 valores mais altos.' : null };
  }
  S.mostrado = null;
  $('#resultado').innerHTML = `<article class="cartao-res">
    <header class="res-topo"><div><p class="res-tipo">Pré-visualização</p><h2>${esc(S.entrada.titulo)}</h2>
    <p class="res-espec">O motor está a carregar no seu navegador. Os cálculos ficam disponíveis dentro de momentos; a primeira abertura é a mais demorada.</p></div></header>
    ${vars.length ? figuraHtml(spec, 0) : ''}</article>`;
  const fig = $('#resultado .figura');
  if (fig) desenhar(fig, spec);
}

function mostrarFalhaMotor(msg) {
  $('#resultado').innerHTML = `<article class="cartao-res falha"><header class="res-topo"><div><p class="res-tipo">Motor</p>
    <h2>O motor econométrico não carregou</h2><p class="res-espec">O motor corre no seu navegador e precisa de descarregar os seus componentes na primeira abertura. Verifique a ligação à internet e tente de novo.</p></div></header>
    <p class="detalhe-erro">${esc(msg || '')}</p><button type="button" class="primario" data-acao="repetir-motor">Tentar de novo</button></article>`;
}

function mostrarDadosBrutos() {
  const r = S.resumo;
  if (!r) return;
  const tipos = Object.fromEntries(r.colunas.map((c) => [c.nome, c.tipo]));
  const cel = (v, col) => {
    if (v === null || v === undefined || v === '') return '<td class="vazio">—</td>';
    if (typeof v !== 'number') return `<td>${esc(v)}</td>`;
    if (tipos[col] === 'tempo' || Number.isInteger(v)) return `<td class="num">${esc(tipos[col] === 'tempo' ? String(v) : fmtInt(v))}</td>`;
    return `<td class="num">${esc(fmtNum(v))}</td>`;
  };
  const cols = r.previa.colunas;
  S.mostrado = null;
  $('#resultado').innerHTML = `<article class="cartao-res"><header class="res-topo"><div><p class="res-tipo">Dados</p>
    <h2>${esc(S.entrada.titulo)}</h2><p class="res-espec">${r.linhas > 40 ? `Primeiras 40 de ${fmtInt(r.linhas)} linhas.` : `${fmtInt(r.linhas)} linhas.`} As variáveis criadas aparecem no fim.</p></div></header>
    <div class="scroll"><table class="quadro dados"><thead><tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
    <tbody>${r.previa.linhas.map((l) => `<tr>${l.map((v, j) => cel(v, cols[j])).join('')}</tr>`).join('')}</tbody></table></div>
    <p class="q-fonte">Fonte: ${esc(r.fonte || S.entrada.fonte || 'por indicar')}.</p></article>`;
  mostrarVista('analise');
}

// ------------------------------------------------------------ formulários
function opcoes(lista, escolhida) {
  return lista.map((c) => `<option value="${esc(c.nome)}"${c.nome === escolhida ? ' selected' : ''}>${esc(c.nome)}</option>`).join('');
}

function chips(nome, lista, marcadas, ordem = false) {
  return `<div class="chips" role="group">${lista.map((c) => {
    const i = marcadas.indexOf(c.nome);
    return `<label class="chip${i >= 0 ? ' on' : ''}" title="${esc(rotuloVariavel(c.nome))}"><input type="checkbox" name="${nome}" value="${esc(c.nome)}"${i >= 0 ? ' checked' : ''}>`
      + `<span>${esc(c.nome)}</span>${ordem && i >= 0 ? `<b class="ordem" aria-label="posição ${i + 1}">${i + 1}</b>` : ''}</label>`;
  }).join('')}</div>`;
}

function selTransf(v, atual) {
  return `<select class="transf" data-var="${esc(v)}">${opcoesTransf(atual)}</select>`;
}

function campoVar(rotulo, nome, lista, valor, transf) {
  return `<div class="campo-var"><label>${esc(rotulo)}<select name="${nome}">${opcoes(lista, valor)}</select></label>
    <label>Transformação${selTransf(valor, (transf || {})[valor])}</label></div>`;
}

function linhasTransf(vars, transf) {
  if (!vars.length) return '';
  return `<div class="transf-lista"><p class="transf-titulo">Transformações</p>${vars.map((v) => {
    const nome = partirRotulo(rotuloVariavel(v)).nome;
    return `<label class="transf-linha"><span>${nome ? `<span class="t-nome">${esc(nome)}</span><span class="t-cod">${esc(v)}</span>` : `<span class="t-nome">${esc(v)}</span>`}</span>${selTransf(v, (transf || {})[v])}</label>`;
  }).join('')}</div>`;
}

function campoAmostra() {
  const rot = S.resumo && S.resumo.rotulos;
  if (!rot || !rot.length) return '';
  const op = (sel, padrao) => rot.map((r) => `<option${r === (sel || padrao) ? ' selected' : ''}>${esc(r)}</option>`).join('');
  return `<div class="campos amostra"><label>Amostra: início<select name="amostra_inicio">${op(S.amostra.inicio, rot[0])}</select></label>
    <label>Amostra: fim<select name="amostra_fim">${op(S.amostra.fim, rot[rot.length - 1])}</select></label></div>`;
}

function testesDisponiveis() {
  const temTempo = !!(S.resumo && S.resumo.rotulos && S.resumo.rotulos.length);
  const nTexto = variaveisTexto().length, nCat = variaveisTexto(12).length;
  return Object.entries(TESTES).filter(([, t]) => (!t.tempo || temTempo) && (!t.categoricas || nCat >= 2) && (!t.grupos || temTempo || nTexto >= 1));
}

function formInferencia(s, series) {
  const testes = testesDisponiveis();
  if (!testes.some(([k]) => k === s.teste)) s.teste = 'media';
  const texto = variaveisTexto();
  const rot = (S.resumo && S.resumo.rotulos) || [];
  const alt = `<label>Hipótese alternativa<select name="alternativa">${[['bilateral', 'Diferente (bilateral)'], ['maior', 'Maior (unilateral)'], ['menor', 'Menor (unilateral)']]
    .map(([v, t]) => `<option value="${v}"${s.alternativa === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const alfa = `<label>Nível de significância<select name="alfa">${[['0.01', '1%'], ['0.05', '5%'], ['0.1', '10%']]
    .map(([v, t]) => `<option value="${v}"${s.alfa === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const corte = (i, rotulo) => `<label>${rotulo}<select name="corte${i}"><option value="">—</option>${rot.slice(1)
    .map((r) => `<option${s.cortes[i] === r ? ' selected' : ''}>${esc(r)}</option>`).join('')}</select></label>`;
  let campos = '';
  if (s.teste === 'media') {
    campos = campoVar('Variável', 'variavel', series, s.variavel, s.transf) +
      `<div class="campos"><label>Valor de referência (μ0)<input type="number" step="any" name="valor" value="${esc(s.valor)}" inputmode="decimal"></label>${alt}${alfa}</div>`;
  } else if (s.teste === 'periodos') {
    campos = campoVar('Variável', 'variavel', series, s.variavel, s.transf) + `<div class="campos">${corte(0, 'O 2.º período começa em')}${alt}${alfa}</div>`;
  } else if (s.teste === 'duas_variaveis') {
    campos = campoVar('Variável A', 'var_a', series, s.variaveis[0], s.transf) + campoVar('Variável B', 'var_b', series, s.variaveis[1], s.transf) +
      `<label class="caixa"><input type="checkbox" name="emparelhado"${s.emparelhado ? ' checked' : ''}> Emparelhar por período (as duas variáveis referem-se aos mesmos períodos)</label>
      <div class="campos">${alt}${alfa}</div>`;
  } else if (s.teste === 'anova') {
    const porPeriodos = !s.grupo && rot.length;
    campos = campoVar('Variável', 'variavel', series, s.variavel, s.transf) +
      (texto.length ? `<div class="campos"><label>Grupos<select name="grupo">${rot.length ? '<option value="">Períodos, definidos pelos cortes</option>' : ''}${texto
        .map((c) => `<option${s.grupo === c.nome ? ' selected' : ''}>${esc(c.nome)}</option>`).join('')}</select></label></div>` : '') +
      (porPeriodos ? `<div class="campos">${corte(0, 'O 2.º período começa em')}${corte(1, 'O 3.º período começa em')}${corte(2, 'O 4.º período começa em')}</div>` : '') +
      `<div class="campos">${alfa}</div>`;
  } else if (s.teste === 'correlacao') {
    campos = `<fieldset><legend>Variáveis (duas ou mais)</legend>${chips('variaveis', series, s.variaveis)}</fieldset>${linhasTransf(s.variaveis, s.transf)}<div class="campos">${alfa}</div>`;
  } else if (s.teste === 'normalidade') {
    campos = campoVar('Variável', 'variavel', series, s.variavel, s.transf);
  } else if (s.teste === 'quiquadrado') {
    const cat = variaveisTexto(12);
    campos = `<div class="campos"><label>Variável A<select name="cat_a">${opcoes(cat, s.categoricas[0])}</select></label>
      <label>Variável B<select name="cat_b">${opcoes(cat, s.categoricas[1])}</select></label>${alfa}</div>`;
  }
  return `<div class="campos"><label>Teste<select name="teste">${testes.map(([k, t]) => `<option value="${k}"${k === s.teste ? ' selected' : ''}>${esc(t.nome)}</option>`).join('')}</select></label></div>
    <p class="ajuda-metodo ajuda-teste">${esc(TESTES[s.teste].ajuda)}</p>${campos}`;
}

function renderFormulario() {
  const f = $('#fMetodo');
  if (!f) return;
  const indisp = semTempo();
  $$('#metodos [role=tab]').forEach((b) => {
    const on = b.dataset.metodo === S.metodo;
    b.setAttribute('aria-selected', String(on));
    b.tabIndex = on ? 0 : -1;
    const fora = indisp && SO_TEMPO.has(b.dataset.metodo);
    b.toggleAttribute('data-indisponivel', fora);
    if (fora) b.title = 'Só para séries temporais'; else b.removeAttribute('title');
  });
  marcarCiclo();
  if (!S.resumo || !S.sel.mqo) { f.innerHTML = ''; return; }
  if (S.metodo === 'relatorio') { f.innerHTML = formRelatorio(); return; }
  if (indisp && SO_TEMPO.has(S.metodo)) {
    f.innerHTML = `<p class="ajuda-metodo">${esc(METODOS[S.metodo].ajuda)}</p>
      <div class="aviso-metodo" role="note"><p><strong>Este passo não se aplica a este conjunto.</strong> ${esc(METODOS[S.metodo].nome)} trabalha com séries
      ordenadas no tempo, e «${esc(S.entrada ? S.entrada.titulo : '')}» é ${esc(estruturaTexto())}. Use a Descritiva, a Inferência e a Regressão, ou escolha
      um conjunto com uma coluna de tempo (ano, trimestre ou mês).</p></div>`;
    return;
  }
  const m = METODOS[S.metodo], sel = S.sel;
  const series = variaveisSeries(), regress = variaveisRegressao();
  let corpo = '';
  if (S.metodo === 'explorar') {
    const s = sel.explorar;
    if (S.chipsAbertos === undefined) S.chipsAbertos = series.length <= 12;
    corpo = `<details class="escolha-vars"${S.chipsAbertos ? ' open' : ''}><summary>Variáveis: <strong>${s.vars.length} de ${series.length}</strong> marcadas`
      + `<span class="oculto"> (também pode marcá-las na lista do painel de dados)</span></summary>${chips('variaveis', series, s.vars)}</details>${linhasTransf(s.vars, s.transf)}`;
  } else if (S.metodo === 'inferencia') {
    corpo = formInferencia(sel.inferencia, series);
  } else if (S.metodo === 'mqo') {
    const s = sel.mqo;
    corpo = `${campoVar('Variável dependente', 'y', series, s.y, s.transf)}
      <fieldset><legend>Variáveis explicativas</legend>${chips('xs', regress.filter((c) => c.nome !== s.y), s.xs)}</fieldset>
      ${linhasTransf(s.xs, s.transf)}
      <div class="campos"><label>Erros-padrão<select name="erros">
        <option value="HC1"${s.erros === 'HC1' ? ' selected' : ''}>Robustos à heterocedasticidade (HC1)</option>
        ${S.resumo.estrutura === 'painel' ? `<option value="cluster"${s.erros === 'cluster' ? ' selected' : ''}>Agrupados por unidade (painel)</option>` : ''}
        ${!S.resumo.estrutura || S.resumo.estrutura === 'temporal' ? `<option value="HAC"${s.erros === 'HAC' ? ' selected' : ''}>Robustos também à autocorrelação (HAC)</option>` : ''}
        <option value="nonrobust"${s.erros === 'nonrobust' ? ' selected' : ''}>Habituais</option></select></label></div>
      <label class="caixa"><input type="checkbox" name="constante"${s.constante ? ' checked' : ''}> Incluir constante</label>`;
  } else if (S.metodo === 'raiz') {
    const s = sel.raiz;
    corpo = `${campoVar('Série', 'variavel', series, s.variavel, s.transf)}
      <div class="campos"><label>Termos determinísticos<select name="regressao"><option value="c"${s.regressao === 'c' ? ' selected' : ''}>Constante</option>
      <option value="ct"${s.regressao === 'ct' ? ' selected' : ''}>Constante e tendência</option></select></label></div>`;
  } else if (S.metodo === 'arima') {
    const s = sel.arima;
    corpo = `${campoVar('Série', 'variavel', series, s.variavel, s.transf)}
      <div class="campos"><label>Períodos a prever<input type="number" name="passos" min="1" max="24" value="${esc(s.passos)}" inputmode="numeric"></label></div>
      <label class="caixa"><input type="checkbox" name="automatico"${s.automatico ? ' checked' : ''}> Escolher a ordem automaticamente (testes de raiz unitária e AIC)</label>
      <div class="campos ordem-arima"${s.automatico ? ' hidden' : ''}>
        <label>p (AR)<input type="number" name="p" min="0" max="4" value="${esc(s.p)}" inputmode="numeric"></label>
        <label>d (diferenças)<input type="number" name="d" min="0" max="2" value="${esc(s.d)}" placeholder="pelos testes" inputmode="numeric"></label>
        <label>q (MA)<input type="number" name="q" min="0" max="4" value="${esc(s.q)}" inputmode="numeric"></label></div>`;
  } else if (S.metodo === 'var') {
    const s = sel.var;
    corpo = `<fieldset><legend>Variáveis, pela ordem de entrada (a ordem define a identificação dos choques)</legend>${chips('variaveis', series, s.variaveis, true)}</fieldset>
      ${linhasTransf(s.variaveis, s.transf)}
      <div class="campos"><label>Critério para os desfasamentos<select name="criterio">
        ${['aic', 'bic', 'hqic'].map((c) => `<option value="${c}"${s.criterio === c ? ' selected' : ''}>${c.toUpperCase()}</option>`).join('')}</select></label>
      <label>Máximo de desfasamentos<input type="number" name="max_lags" min="1" max="12" value="${esc(s.max_lags)}" placeholder="automático" inputmode="numeric"></label>
      <label>Períodos a prever<input type="number" name="passos" min="1" max="24" value="${esc(s.passos)}" inputmode="numeric"></label></div>`;
  }
  const pronto = S.motorPronto;
  f.innerHTML = `${S.metodo !== 'inferencia' ? `<p class="ajuda-metodo">${esc(m.ajuda)}</p>` : `<p class="ajuda-metodo">${esc(m.ajuda)}</p>`}${corpo}${campoAmostra()}
    <div class="linha-accoes"><button type="submit" class="primario" ${pronto ? '' : 'disabled'}>${pronto ? esc(m.accao) : S.motorFalhou ? 'Motor indisponível' : 'A preparar o motor…'}</button></div>`;
}

function lerFormulario(alvo) {
  const f = $('#fMetodo'), sel = S.sel;
  if (S.metodo === 'relatorio') { lerRelatorio(); return; }
  const marcados = (n) => $$(`input[name="${n}"]:checked`, f).map((i) => i.value);
  const val = (n) => { const el = f.elements[n]; return el ? el.value : ''; };
  const transf = {};
  $$('select.transf', f).forEach((s) => { transf[s.dataset.var] = s.value; });
  if (f.elements.amostra_inicio && S.resumo && S.resumo.rotulos) {
    const rot = S.resumo.rotulos;
    const ini = val('amostra_inicio'), fim = val('amostra_fim');
    S.amostra = { inicio: ini === rot[0] ? '' : ini, fim: fim === rot[rot.length - 1] ? '' : fim };
  }
  if (S.metodo === 'explorar') {
    sel.explorar = { vars: ordenarPorClique(sel.explorar.vars, marcados('variaveis')), transf: { ...sel.explorar.transf, ...transf } };
    renderListaVariaveis();
  } else if (S.metodo === 'inferencia') {
    const s = sel.inferencia;
    const n = { ...s, teste: val('teste') || s.teste, transf: { ...s.transf, ...transf } };
    if (f.elements.variavel) n.variavel = val('variavel');
    if (f.elements.var_a) n.variaveis = [val('var_a'), val('var_b')];
    if (s.teste === 'correlacao' && f.querySelector('input[name="variaveis"]')) n.variaveis = ordenarPorClique(s.variaveis, marcados('variaveis'));
    if (f.elements.valor) n.valor = val('valor');
    if (f.elements.alternativa) n.alternativa = val('alternativa');
    if (f.elements.alfa) n.alfa = val('alfa');
    if (f.elements.emparelhado) n.emparelhado = f.elements.emparelhado.checked;
    if (f.elements.grupo) n.grupo = val('grupo');
    if (f.elements.corte0) n.cortes = [0, 1, 2].map((i) => (f.elements[`corte${i}`] ? val(`corte${i}`) : s.cortes[i] || ''));
    if (f.elements.cat_a) n.categoricas = [val('cat_a'), val('cat_b')];
    sel.inferencia = n;
  } else if (S.metodo === 'mqo') {
    const y = val('y');
    sel.mqo = { y, xs: ordenarPorClique(sel.mqo.xs, marcados('xs')).filter((v) => v !== y), constante: f.elements.constante.checked,
      erros: val('erros'), transf: { ...sel.mqo.transf, ...transf } };
  } else if (S.metodo === 'raiz') {
    sel.raiz = { variavel: val('variavel'), regressao: val('regressao'), transf: { ...sel.raiz.transf, ...transf } };
  } else if (S.metodo === 'arima') {
    sel.arima = { variavel: val('variavel'), automatico: f.elements.automatico.checked, p: val('p'), d: val('d'), q: val('q'),
      passos: val('passos'), transf: { ...sel.arima.transf, ...transf } };
  } else if (S.metodo === 'var') {
    sel.var = { variaveis: ordenarPorClique(sel.var.variaveis, marcados('variaveis')), criterio: val('criterio'), max_lags: val('max_lags'),
      passos: val('passos'), transf: { ...sel.var.transf, ...transf } };
  }
  const redesenhar = alvo && (alvo.type === 'checkbox' || ['y', 'variavel', 'var_a', 'var_b', 'teste', 'grupo', 'automatico'].includes(alvo.name));
  if (redesenhar) {
    const chave = alvo.name, valor = alvo.value;
    renderFormulario();
    const el = $(`#fMetodo input[name="${chave}"][value="${CSS.escape(valor)}"]`) || $(`#fMetodo [name="${chave}"]`);
    if (el) el.focus();
  }
}
function ordenarPorClique(antes, marcadas) {
  const fica = antes.filter((v) => marcadas.includes(v));
  return [...fica, ...marcadas.filter((v) => !fica.includes(v))];
}

const inteiro = (v, padrao) => { const n = parseInt(v, 10); return Number.isFinite(n) ? n : padrao; };

function argumentos(metodo) {
  const s = S.sel[metodo];
  const am = S.amostra.inicio || S.amostra.fim ? { amostra: { inicio: S.amostra.inicio || null, fim: S.amostra.fim || null } } : {};
  if (metodo === 'explorar') return { variaveis: s.vars, ...am };
  if (metodo === 'inferencia') {
    const base = { teste: s.teste, alternativa: s.alternativa, alfa: Number(s.alfa) || 0.05, ...am };
    const valor = Number(String(s.valor).replace(',', '.'));
    switch (s.teste) {
      case 'media': return { ...base, variavel: s.variavel, valor: Number.isFinite(valor) ? valor : 0 };
      case 'periodos': return { ...base, variavel: s.variavel, cortes: s.cortes.slice(0, 1).filter(Boolean) };
      case 'duas_variaveis': return { ...base, variaveis: s.variaveis.slice(0, 2), emparelhado: !!s.emparelhado };
      case 'anova': return { ...base, variavel: s.variavel, grupo: s.grupo || null, cortes: s.cortes.filter(Boolean) };
      case 'correlacao': return { ...base, variaveis: s.variaveis };
      case 'normalidade': return { ...base, variavel: s.variavel };
      default: return { ...base, variaveis: s.categoricas.slice(0, 2) };
    }
  }
  if (metodo === 'mqo') return { y: s.y, xs: s.xs, constante: s.constante, erros: s.erros, ...am };
  if (metodo === 'raiz') return { variavel: s.variavel, regressao: s.regressao, ...am };
  if (metodo === 'arima') {
    const passos = Math.min(24, Math.max(1, inteiro(s.passos, 8)));
    return s.automatico ? { variavel: s.variavel, automatico: true, passos, ...am }
      : { variavel: s.variavel, automatico: false, p: inteiro(s.p, 1), d: s.d === '' ? null : inteiro(s.d, null), q: inteiro(s.q, 0), passos, ...am };
  }
  return { variaveis: s.variaveis, criterio: s.criterio, max_lags: s.max_lags === '' ? null : inteiro(s.max_lags, null),
    passos: Math.min(24, Math.max(1, inteiro(s.passos, 8))), ...am };
}

function variaveisDe(metodo, a) {
  if (metodo === 'explorar' || metodo === 'var') return [...a.variaveis];
  if (metodo === 'mqo') return [a.y, ...a.xs];
  if (metodo === 'inferencia') return a.teste === 'quiquadrado' ? [] : [...(a.variavel ? [a.variavel] : []), ...(a.variaveis || [])];
  return [a.variavel];
}

function substituir(a, mapa) {
  const t = (v) => mapa[v] || v;
  const b = { ...a };
  if (b.variaveis && b.teste !== 'quiquadrado') b.variaveis = b.variaveis.map(t);
  if (b.variavel) b.variavel = t(b.variavel);
  if (b.y) b.y = t(b.y);
  if (b.xs) b.xs = b.xs.map(t);
  return b;
}

// Cria (ou reutiliza) as variáveis transformadas escolhidas no formulário e devolve os argumentos com os seus nomes.
async function prepararArgs(metodo, args) {
  const transf = (S.sel[metodo] && S.sel[metodo].transf) || {};
  const pedidos = [...new Set(variaveisDe(metodo, args))].filter((v) => transf[v] && transf[v] !== 'nivel')
    .map((v) => ({ variavel: v, transf: transf[v] }));
  if (!pedidos.length) return args;
  const r = await Motor.chamar('preparar', { nome: S.conjunto, pedidos });
  await aplicarResumo(r);
  return substituir(args, Object.fromEntries(pedidos.map((p, i) => [p.variavel, r.nomes[i]])));
}
function sincronizar(metodo, a) {
  S.metodo = metodo;
  const s = S.sel;
  if (metodo === 'explorar') s.explorar = { vars: [...a.variaveis], transf: {} };
  if (metodo === 'inferencia') {
    const i = s.inferencia;
    s.inferencia = { ...i, teste: a.teste, transf: {}, variavel: a.variavel || i.variavel,
      variaveis: a.teste === 'quiquadrado' ? i.variaveis : (a.variaveis || i.variaveis),
      categoricas: a.teste === 'quiquadrado' ? a.variaveis : i.categoricas, valor: a.valor ?? i.valor,
      cortes: [...(a.cortes || []), '', '', ''].slice(0, 3), grupo: a.grupo || '', emparelhado: !!a.emparelhado,
      alternativa: a.alternativa || 'bilateral', alfa: String(a.alfa || '0.05') };
  }
  if (metodo === 'mqo') s.mqo = { y: a.y, xs: [...a.xs], constante: a.constante !== false, erros: a.erros || 'HC1', transf: {} };
  if (metodo === 'raiz') s.raiz = { variavel: a.variavel, regressao: a.regressao || 'c', transf: {} };
  if (metodo === 'arima') s.arima = { variavel: a.variavel, automatico: a.automatico !== false, p: a.p ?? 1, d: a.d ?? '', q: a.q ?? 0, passos: a.passos ?? 8, transf: {} };
  if (metodo === 'var') s.var = { variaveis: [...a.variaveis], criterio: a.criterio || 'aic', max_lags: a.max_lags ?? '', passos: a.passos ?? 8, transf: {} };
  S.amostra = a.amostra ? { inicio: a.amostra.inicio || '', fim: a.amostra.fim || '' } : { inicio: '', fim: '' };
  renderFormulario();
}

// -------------------------------------------------------------- estimação
async function executarMetodo(metodo, args, { origem = 'utilizador', nota = '' } = {}) {
  const area = $('#resultado');
  area.setAttribute('aria-busy', 'true');
  const marca = document.createElement('div');
  marca.className = 'a-calcular';
  marca.textContent = 'A calcular…';
  area.prepend(marca);
  try {
    const manual = origem === 'utilizador' || origem === 'correccao';
    const a = manual ? await prepararArgs(metodo, args) : args;
    const r = await Motor.chamar(METODOS[metodo].fn, { nome: S.conjunto, ...a });
    S.resultado = r;
    mostrarResultado(r, manual, true);
    registar(r, metodo, a, origem, nota);
    return r;
  } catch (e) {
    if (origem === 'utilizador' || origem === 'correccao') aviso(e.message, 'erro');
    throw e;
  } finally {
    marca.remove();
    area.removeAttribute('aria-busy');
  }
}

function linhaEspec(r) {
  const e = r.especificacao || {};
  const n = e.n !== undefined ? ` · N = ${fmtInt(e.n)}` : '';
  const am = e.amostra && e.amostra[0] ? ` · amostra ${e.amostra[0]} a ${e.amostra[1]}` : '';
  switch (r.tipo) {
    case 'mqo': return `${e.y} = f(${(e.xs || []).join(', ')}) · ${e.constante ? 'com constante' : 'sem constante'} · erros-padrão ${({ HC1: 'robustos (HC1)', HAC: 'HAC', nonrobust: 'habituais' })[e.erros] || e.erros}${am}${n}`;
    case 'raiz': return `${e.variavel} · termos determinísticos: ${e.regressao === 'ct' ? 'constante e tendência' : 'constante'}${am}${n}`;
    case 'arima': return `${e.variavel} · ordem escolhida ${e.automatico ? 'pelos testes e pelo AIC' : 'pelo utilizador'} · previsão a ${e.passos} períodos${am}${n}`;
    case 'var': return `${(e.variaveis || []).join(', ')} · desfasamentos pelo ${String(e.criterio || '').toUpperCase()}${am}${n}`;
    case 'inferencia': return `${TESTES[e.teste] ? TESTES[e.teste].nome : e.teste} · nível de significância ${String((e.alfa || 0.05) * 100).replace('.', ',')}%${e.alternativa && e.alternativa !== 'bilateral' ? ` · alternativa unilateral (${e.alternativa})` : ''}${am}`;
    case 'descrever': return `${(e.variaveis || []).join(', ')}${am}`;
    default: return '';
  }
}
function casasColunas(q) {
  const f = q.formatos || [];
  return q.colunas.map((_, j) => {
    if (f[j] !== 'num') return null;
    const abs = q.linhas.filter((_, i) => !(q.formatos_linhas && q.formatos_linhas[i]))
      .map((l) => l[j]).filter((v) => typeof v === 'number' && Number.isFinite(v) && v !== 0).map(Math.abs);
    if (abs.length < 2) return null;
    const mx = Math.max(...abs), mn = Math.min(...abs);
    if (mx >= 100000 || mn < 0.001 || mx / mn > 10) return null;
    return casasPara(mn);
  });
}

function formatoCelula(q, i, j) {
  const fl = q.formatos_linhas && q.formatos_linhas[i];
  return j > 0 && fl ? fl : (q.formatos || [])[j] || 'txt';
}

function celula(v, f, casas) {
  if (typeof v === 'number' && f === 'num' && casas !== null && casas !== undefined) return fmtNum(v, casas);
  return fmtCel(v, f);
}

const ehVariavel = (t) => /_/.test(t) && !/\s/.test(t) || !!(S.resumo && S.resumo.colunas.some((c) => c.nome === t));

function htmlQuadro(q, i, fonte) {
  const f = q.formatos || [];
  const casas = casasColunas(q);
  const cab = q.colunas.map((c, j) => `<th scope="col"${f[j] && f[j] !== 'txt' ? ' class="num"' : ''}>${esc(c)}</th>`).join('');
  const linhas = q.linhas.map((l, li) => `<tr>${l.map((v, j) => {
    const fc = formatoCelula(q, li, j);
    const t = celula(v, fc, casas[j]);
    if (j === 0) return `<th scope="row"${ehVariavel(t) ? ' class="var"' : ''}>${esc(t)}</th>`;
    return `<td${fc !== 'txt' ? ' class="num"' : ''}>${esc(t)}</td>`;
  }).join('')}</tr>`).join('');
  const corpo = `<div class="scroll"><table class="quadro"><thead><tr>${cab}</tr></thead><tbody>${linhas}</tbody></table></div>
    ${q.notas ? `<p class="q-notas">${esc(q.notas)}</p>` : ''}
    <p class="q-fonte">${fonte ? `Fonte: ${esc(fonte)}. ` : ''}Cálculos Data Kapital.</p>`;
  const titulo = `<span>${esc(q.titulo)}</span><button type="button" class="mini" data-acao="copiar-quadro" data-q="${i}">Copiar quadro</button>`;
  if (q.recolhido) return `<details class="quadro-bloco"${S.detalhe ? ' open' : ''}><summary class="q-titulo">${titulo}</summary>${corpo}</details>`;
  return `<section class="quadro-bloco"><h3 class="q-titulo">${titulo}</h3>${corpo}</section>`;
}

function htmlSecao(s, i, fonte) {
  if (s.tipo === 'lista') {
    return `<section class="det-sec"><h4 class="det-sub">${esc(s.titulo)}</h4><dl class="lista-det">${(s.itens || [])
      .map(([a, b]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd></div>`).join('')}</dl></section>`;
  }
  if (s.tipo === 'quadro') return htmlQuadro({ titulo: s.titulo, ...s.quadro }, `d${i}`, fonte);
  if (s.tipo === 'texto') {
    return `<section class="det-sec"><h4 class="q-titulo"><span>${esc(s.titulo)}</span><button type="button" class="mini" data-acao="copiar-texto" data-i="${i}">Copiar</button></h4>
      <pre class="saida">${esc(s.texto)}</pre>${s.nota ? `<p class="q-notas">${esc(s.nota)}</p>` : ''}</section>`;
  }
  if (s.tipo === 'nota') return `<section class="det-sec nota-det"><h4 class="det-sub">${esc(s.titulo)}</h4>${(s.paragrafos || []).map((p) => `<p>${esc(p)}</p>`).join('')}</section>`;
  if (s.tipo === 'grafico' && s.grafico) return figuraHtml(s.grafico, `d${i}`);
  return '';
}

function htmlDetalhe(r, fonte) {
  if (!r.detalhe || !r.detalhe.length) return '';
  const figs = [], resto = [];
  r.detalhe.forEach((s, i) => (s.tipo === 'grafico' ? figs : resto).push(htmlSecao(s, i, fonte)));
  const diag = leituraValida(r) ? htmlDiagnosticos(r.diagnosticos) : '';
  return `<section class="detalhe" aria-label="Detalhe estatístico"><h3 class="det-titulo">Detalhe estatístico</h3>${diag}${resto.join('')}
    ${figs.length ? `<div class="figs-grade${figs.length > 1 ? ' duas' : ''}">${figs.join('')}</div>` : ''}</section>`;
}

function htmlDiagnosticos(lista) {
  if (!lista || !lista.length) return '';
  const ROT = { ok: 'Sem problema', atencao: 'Atenção', info: 'Nota' };
  return `<section class="diagnosticos"><h3 class="q-titulo"><span>Diagnósticos, teste a teste</span></h3><ul>${lista.map((d) => {
    const est = d.estatistica !== null && d.estatistica !== undefined ? `<span class="diag-num">${typeof d.estatistica === 'number' ? 'estatística ' : ''}${esc(fmtValor(d.estatistica))}</span>` : '';
    const p = d.p !== null && d.p !== undefined ? `<span class="diag-num">p ${d.p < 0.001 ? '&lt; 0,001' : '= ' + esc(fmtP(d.p))}</span>` : '';
    return `<li class="diag ${esc(d.estado)}"><span class="estado">${ROT[d.estado] || ''}</span><div><p class="diag-nome"><strong>${esc(d.nome)}</strong>${est}${p}</p><p>${esc(d.texto)}</p></div></li>`;
  }).join('')}</ul></section>`;
}

const NIVEL = { problema: 'Problema', atencao: 'Atenção', info: 'Nota', ok: 'Sem problema' };

const leituraValida = (r) => !!(r && r.leitura && !r.leitura.erro && (r.leitura.sintese || (r.leitura.seccoes || []).length));

// Interpretação em texto corrido, escrita pelo motor a partir dos números do resultado.
function htmlLeitura(L) {
  const secs = (L.seccoes || []).filter((x) => x && (x.paragrafos || []).length);
  if (!secs.length) return '';
  const sec = (x) => `<section class="l-sec"><h4>${esc(x.titulo)}</h4>${x.paragrafos.map((p) => `<p>${esc(p)}</p>`).join('')}</section>`;
  const visiveis = S.modo === 'profissional' ? 1 : 3;
  const prim = secs.slice(0, visiveis), resto = secs.slice(visiveis);
  const rotMais = resto.length === 1 ? `Continuar a leitura: ${resto[0].titulo}` : `Continuar a leitura (mais ${resto.length} secções)`;
  return `<section class="leitura" aria-labelledby="tLeitura"><h3 id="tLeitura" class="l-titulo">Leitura dos resultados</h3>
    ${prim.map(sec).join('')}
    ${resto.length ? `<details class="l-mais"><summary>${esc(rotMais)}</summary>${resto.map(sec).join('')}</details>` : ''}</section>`;
}

// Qualidade da amostra e dos pressupostos: causas, consequências e, quando possível, a correcção a um clique.
function htmlQualidade(L, r) {
  const itens = L.qualidade || [];
  if (!itens.length) return '';
  const sub = r.tipo === 'descrever'
    ? 'O que pode afectar as conclusões tiradas desta amostra, porque acontece e como corrigir.'
    : 'Os pressupostos do método, verificados nesta amostra: o que falha, porque falha e como corrigir.';
  return `<section class="qualidade" aria-labelledby="tQual"><h3 id="tQual" class="l-titulo">Qualidade da amostra e dos pressupostos</h3>
    <p class="qualidade-sub">${esc(sub)}</p>
    ${itens.map((q, i) => `<div class="q-item ${esc(q.nivel)}"><p><span class="q-nivel">${esc(NIVEL[q.nivel] || 'Nota')}</span><strong>${esc(q.titulo)}.</strong> ${esc(q.texto)}</p>
      ${q.accao && (q.accao.passos || []).length && r === S.resultado ? `<button type="button" class="secundario corrigir" data-acao="corrigir" data-q="${i}">${esc(q.accao.rotulo)}</button>` : ''}</div>`).join('')}
  </section>`;
}

function estudosDe(r) {
  if (!S.estudos.length || !S.resumo) return { escolhidos: [], temas: [] };
  const rotulos = {};
  for (const c of S.resumo.colunas) { const x = rotuloVariavel(c.nome); if (x) rotulos[c.nome] = x; }
  const temas = temasDe(variaveisDoResultado(r), S.resumo.colunas, rotulos);
  return { temas, escolhidos: escolherEstudos(S.estudos, { temas, metodo: r.tipo, pais: S.entrada && S.entrada.pais, maximo: 10 }) };
}

function htmlResultado(r, novo = false) {
  const fonte = (r.graficos && r.graficos[0] && r.graficos[0].fonte) || (S.resumo && S.resumo.fonte);
  const espec = linhaEspec(r);
  const metricas = (r.metricas || []).map((m) => `<div class="metrica${m.fmt === 'txt' ? ' txt' : ''}"><dt>${esc(m.nome)}</dt><dd>${esc(fmtCel(m.valor, m.fmt))}</dd></div>`).join('');
  const avisos = (r.avisos || []).map((a) => `<p class="aviso-res">${esc(a)}</p>`).join('');
  const [q0, ...qs] = r.quadros || [];
  const [g0, ...gs] = r.graficos || [];
  const temDetalhe = !!(r.detalhe && r.detalhe.length);
  const L = leituraValida(r) ? r.leitura : null;
  const { escolhidos, temas } = estudosDe(r);
  S.estudosMostrados = escolhidos;
  const vista = temDetalhe ? `<div class="vista-res" role="group" aria-label="Nível de detalhe">
      <button type="button" data-acao="vista" data-v="resumo" aria-pressed="${!S.detalhe}">Resumo</button>
      <button type="button" data-acao="vista" data-v="detalhe" aria-pressed="${S.detalhe}">Detalhe estatístico</button></div>` : '';
  const largas = gs.filter((g) => g.tipo === 'matriz' || (g.tipo === 'linhas' && g.separar));
  const outras = gs.filter((g) => !largas.includes(g));
  const idx = (g) => r.graficos.indexOf(g);
  return `<article class="cartao-res${novo ? ' novo' : ''}" data-tipo="${esc(r.tipo)}">
    <header class="res-topo"><div><p class="res-tipo">${esc(NOME_TIPO[r.tipo] || '')}</p><h2>${esc(r.titulo)}</h2>${espec ? `<p class="res-espec">${esc(espec)}</p>` : ''}</div>
      <div class="res-accoes">${vista}${IA.provedor ? '<button type="button" class="secundario" data-acao="interpretar">Pedir ao assistente Beta</button>' : ''}</div></header>
    ${metricas ? `<dl class="metricas">${metricas}</dl>` : ''}${avisos}
    ${L && L.sintese ? `<p class="sintese">${esc(L.sintese)}</p>` : ''}
    ${q0 ? htmlQuadro(q0, 0, fonte) : ''}
    ${g0 ? figuraHtml(g0, 0) : ''}
    ${L ? htmlLeitura(L) + htmlQualidade(L, r) : htmlDiagnosticos(r.diagnosticos)}
    ${largas.map((g) => figuraHtml(g, idx(g))).join('')}
    ${outras.length ? `<div class="figs-grade${outras.length > 1 ? ' duas' : ''}">${outras.map((g) => figuraHtml(g, idx(g))).join('')}</div>` : ''}
    ${qs.map((q, i) => htmlQuadro(q, i + 1, fonte)).join('')}
    ${htmlEstudos(escolhidos, temas)}
    ${S.detalhe ? htmlDetalhe(r, fonte) : temDetalhe ? `<button type="button" class="ver-detalhe" data-acao="vista" data-v="detalhe" data-rolar="1">Ver o detalhe estatístico: hipóteses, valores críticos, diagnósticos teste a teste, quadros completos e a saída do estimador</button>` : ''}
    ${r.codigo ? `<details class="codigo"><summary>Código para reproduzir (Python)</summary><pre><code>${esc(r.codigo)}</code></pre>
      <div class="linha-accoes"><button type="button" class="mini" data-acao="copiar-codigo">Copiar código</button>
      <button type="button" class="mini" data-acao="descarregar-codigo">Descarregar código</button></div>
      <p class="ajuda">O código lê o ficheiro obtido com «Descarregar CSV», no painel de dados, e recria as variáveis desta sessão.</p></details>` : ''}
  </article>`;
}

function specGrafico(r, id) {
  if (String(id).startsWith('d')) {
    const s = r.detalhe && r.detalhe[Number(String(id).slice(1))];
    return s && s.grafico;
  }
  return r.graficos && r.graficos[Number(id)];
}

function quadroPorId(r, id) {
  if (String(id).startsWith('d')) {
    const s = r.detalhe && r.detalhe[Number(String(id).slice(1))];
    return s && s.quadro ? { titulo: s.titulo, ...s.quadro } : null;
  }
  return r.quadros && r.quadros[Number(id)];
}

function mostrarResultado(r, rolar = false, novo = false) {
  const el = $('#resultado');
  S.mostrado = r;
  el.innerHTML = htmlResultado(r, novo);
  $$('.figura', el).forEach((f) => {
    const spec = specGrafico(r, f.dataset.graf);
    if (spec) desenhar(f, spec);
  });
  if (rolar) {
    const topo = el.getBoundingClientRect().top;
    if (topo < 0 || topo > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
}

function registar(r, metodo, args, origem, nota = '') {
  S.historico.unshift({ n: S.historico.length + 1, hora: hora(), metodo, args, origem, nota, conjunto: S.conjunto,
    conjuntoTitulo: S.entrada ? S.entrada.titulo : '', titulo: r.titulo, espec: linhaEspec(r), resultado: r });
  S.rel.feito = null;
  renderRegisto();
  marcarCiclo();
}

const ORIGEM = { copiloto: 'pedido pelo assistente Beta', arranque: 'análise inicial', correccao: 'correcção' };

function marcarCiclo() {
  const feitos = new Set(S.historico.filter((h) => h.conjunto === S.conjunto).map((h) => h.metodo));
  $$('#metodos [role=tab]').forEach((b) => {
    const m = b.dataset.metodo;
    const feito = m === 'relatorio' ? !!S.rel.feito : feitos.has(m);
    if (feito) b.dataset.feito = ''; else delete b.dataset.feito;
  });
}

function renderRegisto() {
  $('#nRegisto').textContent = String(S.historico.length);
  $('#listaRegisto').innerHTML = S.historico.map((h, i) => `<li><button type="button" data-acao="reabrir" data-i="${i}">
    <span class="h-hora">${esc(h.hora)}</span><span class="h-titulo">${esc(h.titulo)}</span>
    <span class="h-espec">${esc(h.espec)}${ORIGEM[h.origem] ? ` · ${ORIGEM[h.origem]}${h.nota ? `: ${esc(h.nota)}` : ''}` : ''}</span></button></li>`).join('')
    || '<li class="vazio">Ainda não há análises nesta sessão.</li>';
  $('#btExportarRegisto').disabled = !S.historico.length;
}

function registoCsv() {
  const q = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
  const linhas = [['N.º', 'Hora', 'Conjunto de dados', 'Análise', 'Especificação', 'Principais medidas', 'Origem'].map(q).join(';')];
  for (const h of [...S.historico].reverse()) {
    const medidas = (h.resultado.metricas || []).map((m) => `${m.nome}: ${numSemGrupo(m.valor, m.fmt)}`).join('; ');
    linhas.push([h.n, h.hora, h.conjuntoTitulo, h.titulo, h.espec, medidas, ORIGEM[h.origem] || 'utilizador'].map(q).join(';'));
  }
  return '﻿' + linhas.join('\r\n');
}

function quadroTsv(q) {
  const casas = casasColunas(q);
  return [q.colunas.join('\t'), ...q.linhas.map((l, i) => l.map((v, j) => {
    const fc = formatoCelula(q, i, j);
    if (typeof v === 'number' && fc === 'num' && casas[j] !== null) return v.toFixed(casas[j]).replace('.', ',');
    return numSemGrupo(v, fc);
  }).join('\t'))].join('\n');
}

// --------------------------------------------------------- correcções a um clique
// Cada ponto de qualidade pode trazer uma acção: passos simples que mudam a amostra, as transformações ou
// a especificação e voltam a correr a análise. «$dummy» e «$criada» referem-se às variáveis criadas nos passos anteriores.
function origemDireta(v) {
  const c = S.resumo && S.resumo.colunas.find((x) => x.nome === v);
  return c && c.origem && c.origem.de ? { de: c.origem.de, tipo: c.origem.tipo } : null;
}

function variaveisSel(metodo) {
  const s = S.sel[metodo];
  if (!s) return [];
  if (metodo === 'explorar') return s.vars;
  if (metodo === 'var') return s.variaveis;
  if (metodo === 'mqo') return [s.y, ...s.xs];
  if (metodo === 'inferencia') return [s.variavel, ...(s.variaveis || [])];
  return [s.variavel];
}

function trocarNaSel(metodo, antiga, nova) {
  const s = S.sel[metodo];
  const t = (v) => (v === antiga ? nova : v);
  if (metodo === 'explorar') s.vars = [...new Set(s.vars.map(t))];
  else if (metodo === 'var') s.variaveis = [...new Set(s.variaveis.map(t))];
  else if (metodo === 'mqo') { s.y = t(s.y); s.xs = [...new Set(s.xs.map(t))].filter((x) => x !== s.y); }
  else if (metodo === 'inferencia') { s.variavel = t(s.variavel); s.variaveis = (s.variaveis || []).map(t); }
  else s.variavel = t(s.variavel);
}

async function aplicarAccao(accao) {
  const passos = accao.passos || [];
  const criadas = {};
  const sub = (v) => (typeof v === 'string' && v.startsWith('$') ? criadas[v] || v : Array.isArray(v) ? v.map(sub) : v);
  let metodo = TIPO_METODO[(S.resultado || {}).tipo] || S.metodo;
  let correr = false;
  for (const p of passos) {
    if (p.tipo === 'amostra') {
      S.amostra = { inicio: p.inicio || '', fim: p.fim || '' };
      correr = true;
    } else if (p.tipo === 'criar_dummy') {
      const r = await Motor.chamar('criar_especial', { nome: S.conjunto, tipo: 'dummy', inicio: p.inicio, fim: p.fim });
      await aplicarResumo(r);
      criadas.$dummy = (r.criadas || [])[0];
    } else if (p.tipo === 'criar_transf') {
      const r = await Motor.chamar('preparar', { nome: S.conjunto, pedidos: [{ variavel: p.variavel, transf: p.transf }] });
      await aplicarResumo(r);
      criadas.$criada = (r.nomes || [])[0];
    } else if (p.tipo === 'metodo') {
      metodo = p.metodo;
    } else if (p.tipo === 'transf') {
      metodo = p.metodo;
      const s = S.sel[metodo];
      s.transf = { ...(s.transf || {}) };
      for (const [orig, tipo] of Object.entries(p.variaveis || {})) {
        // uma variável criada a partir de orig (por exemplo, log_pib) dá lugar à original, com a nova transformação
        for (const v of variaveisSel(metodo)) {
          const o = origemDireta(v);
          if (v !== orig && o && o.de === orig && o.tipo !== 'lag' && !variaveisSel(metodo).includes(orig)) trocarNaSel(metodo, v, orig);
        }
        s.transf[orig] = tipo;
      }
      correr = true;
    } else if (p.tipo === 'sel') {
      metodo = p.metodo;
      const v = Object.fromEntries(Object.entries(p.valores || {}).map(([k, x]) => [k, sub(x)]));
      const s = S.sel[metodo];
      Object.assign(s, v);
      if (metodo === 'mqo') {
        if (v.y) s.transf = Object.fromEntries(Object.entries(s.transf || {}).filter(([k]) => k !== v.y));
        s.xs = (s.xs || []).filter((x) => x && x !== s.y);
      }
      correr = true;
    } else if (p.tipo === 'add_x') {
      metodo = p.metodo;
      const x = sub(p.variavel);
      if (x && !S.sel.mqo.xs.includes(x) && x !== S.sel.mqo.y) S.sel.mqo.xs = [...S.sel.mqo.xs, x];
      correr = true;
    } else if (p.tipo === 'remover_x') {
      metodo = p.metodo;
      const x = p.variavel;
      const s = S.sel.mqo;
      // a variável tal como está no formulário ou, se o formulário tem a versão transformada, essa versão
      s.xs = s.xs.includes(x) ? s.xs.filter((v) => v !== x) : s.xs.filter((v) => (origemDireta(v) || {}).de !== x);
      if (s.transf) delete s.transf[x];
      correr = true;
    }
  }
  if (S.sel.explorar && metodo === 'explorar') renderListaVariaveis();
  S.metodo = metodo;
  renderFormulario();
  if (!correr) {
    const nova = criadas.$dummy || criadas.$criada;
    if (nova) aviso(`Criada a variável ${nova}. Pode usá-la na regressão ou noutros testes.`);
    return;
  }
  await executarMetodo(metodo, argumentos(metodo), { origem: 'correccao', nota: accao.rotulo });
}

// ------------------------------------------------------------------ relatório
function analisesRelatorio() {
  return [...S.historico].reverse().filter((h) => h.conjunto === S.conjunto);
}

function formRelatorio() {
  const R = S.rel;
  const todas = analisesRelatorio();
  const outras = S.historico.length - todas.length;
  const escolhidas = todas.filter((h) => !R.fora.has(h.n));
  const lista = todas.length
    ? `<fieldset><legend>Análises a incluir, pela ordem em que foram feitas</legend><ul class="rel-lista">${todas.map((h) => `<li><label>
        <input type="checkbox" name="rel_analise" value="${h.n}"${R.fora.has(h.n) ? '' : ' checked'}><strong>${esc(h.titulo)}</strong>
        <span>${esc(h.espec)} · ${esc(h.hora)}${ORIGEM[h.origem] ? ` · ${esc(ORIGEM[h.origem])}` : ''}</span></label></li>`).join('')}</ul></fieldset>`
    : '<p class="ajuda">Ainda não há análises deste conjunto de dados. Faça pelo menos uma análise nos passos 1 a 6; cada resultado entra no relatório.</p>';
  const caixa = (nome, on, texto) => `<label class="caixa"><input type="checkbox" name="${nome}"${on ? ' checked' : ''}> ${texto}</label>`;
  const feito = R.feito ? `<p class="rel-feito" role="status">${esc(R.feito.texto)}${R.feito.guardado ? '' : ' <button type="button" class="mini" data-acao="rel-descarregar">Descarregar de novo</button>'}</p>` : '';
  return `<p class="ajuda-metodo">${esc(METODOS.relatorio.ajuda)}</p>
    <div class="campos"><label>Título<input type="text" name="rel_titulo" maxlength="160" value="${esc(R.titulo)}" placeholder="${esc(`Relatório de análise: ${S.entrada ? S.entrada.titulo : ''}`)}"></label></div>
    <div class="campos"><label>Autor<input type="text" name="rel_autor" maxlength="120" value="${esc(R.autor)}" placeholder="Nome de quem assina"></label>
      <label>Instituição<input type="text" name="rel_instituicao" maxlength="160" value="${esc(R.instituicao)}" placeholder="Opcional"></label></div>
    ${lista}
    ${outras > 0 ? `<p class="ajuda">${outras === 1 ? 'Uma análise feita com outro conjunto de dados fica' : `${outras} análises feitas com outros conjuntos de dados ficam`} de fora; escolha esse conjunto no painel de dados para as incluir.</p>` : ''}
    <div class="rel-opcoes">
      ${caixa('rel_figuras', R.figuras, 'Incluir as figuras (Anexo B)')}
      ${caixa('rel_detalhe', R.detalhe, 'Incluir no Anexo A os quadros do detalhe estatístico')}
      ${caixa('rel_estudos', R.estudos, 'Incluir o enquadramento na literatura, com as referências dos estudos')}
    </div>
    <ol class="rel-plano">
      <li>Folha de rosto, com o logótipo da Data Kapital</li>
      <li>Dados e métodos, com as citações de cada teste e estimador</li>
      <li>Resultados: a leitura de cada análise e a qualidade da amostra</li>
      ${R.estudos ? '<li>Enquadramento na literatura</li>' : ''}
      <li>Referências, no formato da APA</li>
      <li>Anexo A: tabelas${R.figuras ? '; Anexo B: figuras' : ''}</li>
    </ol>
    ${feito}
    <p id="relEstado" class="ajuda" role="status" aria-live="polite">${R.aGerar ? 'A preparar o relatório…' : ''}</p>
    <div class="linha-accoes"><button type="submit" class="primario"${!escolhidas.length || R.aGerar ? ' disabled' : ''}>${R.aGerar ? 'A gerar o relatório…' : esc(METODOS.relatorio.accao)}</button></div>`;
}

function lerRelatorio() {
  const f = $('#fMetodo');
  const R = S.rel;
  const val = (n) => (f.elements[n] ? f.elements[n].value.trim() : '');
  const marcado = (n) => !!(f.elements[n] && f.elements[n].checked);
  if (!f.elements.rel_titulo) return;
  Object.assign(R, { titulo: val('rel_titulo'), autor: val('rel_autor'), instituicao: val('rel_instituicao'),
    figuras: marcado('rel_figuras'), detalhe: marcado('rel_detalhe'), estudos: marcado('rel_estudos') });
  for (const i of $$('input[name="rel_analise"]', f)) {
    const n = Number(i.value);
    if (i.checked) R.fora.delete(n); else R.fora.add(n);
  }
  const b = $('button[type=submit]', f);
  if (b && !R.aGerar) b.disabled = !analisesRelatorio().some((h) => !R.fora.has(h.n));
}

function rotulosConjunto() {
  const rot = {};
  if (S.resumo) for (const c of S.resumo.colunas) { const r = rotuloVariavel(c.nome); if (r) rot[c.nome] = r; }
  return rot;
}

const nomeRelatorio = () => `Relatório Beta ${new Date().toLocaleDateString('sv-SE')}.docx`;
const MIME_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function gerarRelatorioWord(botao) {
  lerRelatorio();
  const R = S.rel;
  const analises = analisesRelatorio().filter((h) => !R.fora.has(h.n));
  if (!analises.length) { aviso('Escolha pelo menos uma análise para o relatório.'); return; }
  R.aGerar = true;
  R.feito = null;
  renderFormulario();
  const progresso = (t) => { const el = $('#relEstado'); if (el) el.textContent = t; };
  try {
    const { gerarRelatorio } = await import('./relatorio.js');
    const logotipo = await fetch('assets/dk-logo-claro.png').then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? new Uint8Array(b) : null)).catch(() => null);
    const out = await gerarRelatorio({ analises, entrada: S.entrada, resumo: S.resumo, estudos: S.estudos, rotulos: rotulosConjunto(), logotipo, progresso,
      opcoes: { titulo: R.titulo, autor: R.autor, instituicao: R.instituicao, figuras: R.figuras, detalhe: R.detalhe, estudos: R.estudos } });
    R.ultimo = out;
    progresso('A guardar o ficheiro');
    const guardado = await descarregar({ nome: nomeRelatorio(), dados: out.blob, mime: MIME_DOCX, botao });
    const partes = [`${out.tabelas} ${out.tabelas === 1 ? 'tabela' : 'tabelas'} no Anexo A`];
    if (out.figuras) partes.push(`${out.figuras} ${out.figuras === 1 ? 'figura' : 'figuras'} no Anexo B`);
    partes.push(`${out.referencias} ${out.referencias === 1 ? 'referência' : 'referências'}`);
    R.feito = { guardado, texto: `Relatório gerado com ${analises.length === 1 ? 'uma análise' : `${analises.length} análises`}: ${partes.slice(0, -1).join(', ')} e ${partes[partes.length - 1]}.${guardado ? '' : ' O ficheiro ainda não foi guardado.'}` };
  } catch (e) {
    aviso(`Não foi possível gerar o relatório: ${(e && e.message) || e}`, 'erro');
  } finally {
    R.aGerar = false;
    if (S.metodo === 'relatorio') renderFormulario(); else marcarCiclo();
  }
}

function irParaRelatorio() {
  S.metodo = 'relatorio';
  renderFormulario();
  mostrarVista('analise');
  const f = $('#fMetodo');
  f.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $('#metodos [data-metodo="relatorio"]').focus({ preventScroll: true });
}

// ------------------------------------------------------------------ tema
// Em claude.ai, o tema vem do visualizador (data-theme na raiz) e o botão fica escondido; no site, o botão alterna e guarda a escolha.
function aplicarTema(tema) {
  const raiz = document.documentElement;
  if (tema === 'dark' || tema === 'light') raiz.dataset.theme = tema;
  const escuro = (raiz.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
  const b = $('#btTema');
  b.setAttribute('aria-label', escuro ? 'Mudar para o tema claro' : 'Mudar para o tema escuro');
  b.title = b.getAttribute('aria-label');
}

// ---------------------------------------------------------------- copiloto
function renderCopEstado() {
  const el = $('#copEstado');
  const activo = !!IA.provedor;
  $$('#pCopiloto [data-tarefa], #fChat textarea, #fChat button[type=submit]').forEach((b) => { b.disabled = !activo || S.aPedir; });
  $('#btParar').hidden = !S.aPedir;
  $('#copCorpo').hidden = !activo;
  if (IA.estado === 'a-ligar') el.textContent = 'A ligar o assistente Beta…';
  else if (activo) {
    el.textContent = IA.provedor === 'artefacto'
      ? `Activo. ${IA.ferramentas ? 'Pode correr o motor por si: cada análise que fizer aparece no painel de análise.' : 'Comenta os resultados que obtiver.'} O primeiro pedido pede-lhe autorização.`
      : 'Activo.';
  } else el.textContent = IA.motivo || 'O assistente Beta não está activo nesta instalação. O motor, as leituras dos resultados, os estudos e o relatório funcionam na íntegra.';
  $$('[data-acao="interpretar"]').forEach((b) => { b.hidden = !activo; });
}

function contextoIA() {
  const partes = [];
  const rot = {};
  if (S.resumo) for (const c of S.resumo.colunas) { const r = rotuloVariavel(c.nome); if (r) rot[c.nome] = r; }
  partes.push(`CONJUNTO DE DADOS ACTIVO: ${S.entrada ? S.entrada.titulo : 'nenhum'}${S.entrada && S.entrada.frequencia ? ` (frequência ${S.entrada.frequencia})` : ''}.`);
  if (semTempo()) partes.push(`ESTRUTURA: ${estruturaTexto()}. Não há coluna de tempo: a raiz unitária, o ARIMA e o VAR não se aplicam a este conjunto.`);
  if (S.resumoIA) partes.push('RESUMO DO CONJUNTO (sem valores individuais):\n' + JSON.stringify(arredondar(S.resumoIA)));
  if (Object.keys(rot).length) partes.push('SIGNIFICADO DAS VARIÁVEIS:\n' + JSON.stringify(rot));
  if (S.entrada && S.entrada.nota) partes.push('NOTA SOBRE OS DADOS: ' + S.entrada.nota);
  partes.push(S.resultado ? 'RESULTADOS DO MOTOR (resultado actual, com a leitura e a avaliação da qualidade escritas pelo motor):\n' + JSON.stringify(compacto(S.resultado, 40000)) : 'Ainda não há resultados nesta sessão.');
  const est = (S.estudosMostrados || []).slice(0, 8).map(({ e }) => ({ citacao: citacao(e, true), regiao: e.regiao, geografia: e.geografia, periodo: e.periodo,
    tipologia: e.tipologia, conclusao: e.conclusao }));
  partes.push(est.length
    ? 'ESTUDOS SOBRE O TEMA (base verificada do Beta, mostrada ao utilizador; são os únicos estudos que podes citar, no formato autor-data):\n' + JSON.stringify(est)
    : 'Não há estudos da base do Beta para o tema do resultado actual: não cites estudos.');
  partes.push(IA.ferramentas
    ? 'Tens ferramentas que correm o motor da DK no navegador do utilizador; cada análise aparece no ecrã dele. Usa-as quando precisares de números que não tens. Não repitas análises já feitas.'
    : 'Não tens ferramentas nesta vista: diz ao utilizador que análise fazer e com que opções, nos passos Descritiva, Inferência, Raiz unitária, Regressão, ARIMA e VAR, onde também pode transformar as variáveis e escolher a amostra.');
  return partes.join('\n\n');
}

function arredondar(o) {
  if (typeof o === 'number') return arred(o, 6);
  if (Array.isArray(o)) return o.map(arredondar);
  if (o && typeof o === 'object') return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, arredondar(v)]));
  return o;
}

// Resultado sem gráficos nem código, com números arredondados, abaixo de um limite de caracteres.
function compacto(r, limite = 28000) {
  const L = leituraValida(r) ? r.leitura : null;
  const base = {
    modelo: r.titulo, especificacao: r.especificacao,
    metricas: (r.metricas || []).map((m) => [m.nome, m.valor]),
    leitura: L ? { sintese: L.sintese, seccoes: L.seccoes, qualidade: (L.qualidade || []).map((q) => ({ nivel: q.nivel, titulo: q.titulo, texto: q.texto, correccao: q.accao ? q.accao.rotulo : null })) } : null,
    diagnosticos: (r.diagnosticos || []).map((d) => ({ nome: d.nome, estatistica: d.estatistica, p: d.p, estado: d.estado, leitura: d.texto })),
    avisos: r.avisos || [],
  };
  let quadros = (r.quadros || []).map((q) => ({ titulo: q.titulo, colunas: q.colunas, linhas: q.linhas, notas: q.notas, recolhido: !!q.recolhido }));
  const medir = () => JSON.stringify(arredondar({ ...base, quadros })).length;
  if (medir() > limite) quadros = quadros.map((q) => ({ ...q, linhas: q.linhas.slice(0, 24) }));
  while (medir() > limite && quadros.some((q) => q.recolhido)) quadros.splice(quadros.findLastIndex((q) => q.recolhido), 1);
  while (medir() > limite && quadros.length > 1) quadros.pop();
  return arredondar({ ...base, quadros: quadros.map(({ recolhido, ...q }) => q) });
}

function semGraficos(r) {
  if (!r || typeof r !== 'object') return r;
  const { graficos, codigo, ...resto } = r;
  return resto;
}

function coletar(o, conj) {
  if (o === null || o === undefined) return;
  if (typeof o === 'number') { if (Number.isFinite(o)) { conj.add(o); conj.add(arred(o, 6)); } return; }
  if (typeof o === 'string') { for (const m of o.matchAll(/\d+(?:[.,]\d+)?/g)) conj.add(Number(m[0].replace(',', '.'))); return; }
  if (Array.isArray(o)) { for (const v of o) coletar(v, conj); return; }
  if (typeof o === 'object') for (const v of Object.values(o)) coletar(v, conj);
}

function numerosPermitidos(pedido) {
  const conj = new Set();
  coletar(S.resumoIA, conj);
  coletar(semGraficos(S.resultado), conj);
  if (S.resumo) { coletar([S.resumo.inicio, S.resumo.fim, S.resumo.linhas], conj); coletar(S.resumo.colunas, conj); }
  if (S.entrada) coletar([S.entrada.titulo, S.entrada.fonte, S.entrada.nota], conj);
  coletar((S.estudosMostrados || []).map(({ e }) => [e.ano, e.periodo, e.titulo, e.conclusao, e.revista, e.volume, e.numero, e.paginas, e.nota]), conj);
  coletar(pedido, conj);
  return conj;
}

const lista = (v) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' ? v.split(/[,;]\s*/).filter(Boolean) : []);

function ferramentas(permitidos, bolha) {
  const corre = async (metodo, args) => {
    const r = await executarMetodo(metodo, args, { origem: 'copiloto' });
    sincronizar(metodo, args);
    coletar(semGraficos(r), permitidos);
    actividade(bolha, `Fez: ${r.titulo}`, true);
    return compacto(r);
  };
  const exec = {
    resumo_dados: async () => S.resumoIA || Motor.chamar('resumo_ia', { nome: S.conjunto }),
    criar_variavel: async (i) => {
      const r = await Motor.chamar('transformar', { nome: S.conjunto, variavel: String(i.variavel), tipo: String(i.tipo), lag: inteiro(i.lag, 1) });
      await aplicarResumo(r);
      renderFormulario();
      const nova = r.colunas.find((c) => c.nome === r.criada);
      actividade(bolha, `Criou a variável ${r.criada}`);
      return { criada: r.criada, observacoes: nova ? nova.n : null };
    },
    teste_inferencial: (i) => {
      const testes = ['media', 'periodos', 'duas_variaveis', 'anova', 'correlacao', 'normalidade'];
      const teste = testes.includes(i.teste) ? i.teste : 'media';
      return corre('inferencia', { teste, variavel: i.variavel ? String(i.variavel) : null, variaveis: lista(i.variaveis),
        valor: Number(i.valor) || 0, cortes: lista(i.cortes), emparelhado: !!i.emparelhado,
        alternativa: ['bilateral', 'maior', 'menor'].includes(i.alternativa) ? i.alternativa : 'bilateral', alfa: 0.05 });
    },
    estatisticas_descritivas: (i) => corre('explorar', { variaveis: lista(i.variaveis) }),
    estimar_mqo: (i) => corre('mqo', { y: String(i.y), xs: lista(i.xs), constante: true,
      erros: ['HC1', 'HAC', 'nonrobust', 'cluster'].includes(i.erros) ? i.erros : (S.resumo && S.resumo.estrutura === 'painel' ? 'cluster' : 'HC1') }),
    testar_raiz_unitaria: (i) => corre('raiz', { variavel: String(i.variavel), regressao: i.regressao === 'ct' ? 'ct' : 'c' }),
    estimar_arima: (i) => {
      const passos = Math.min(24, Math.max(1, inteiro(i.passos, 8)));
      const manual = i.automatico === false || (i.automatico === undefined && (i.p !== undefined || i.q !== undefined));
      return corre('arima', manual
        ? { variavel: String(i.variavel), automatico: false, p: inteiro(i.p, 1), d: i.d === undefined || i.d === null ? null : inteiro(i.d, null), q: inteiro(i.q, 0), passos }
        : { variavel: String(i.variavel), automatico: true, passos });
    },
    estudos_relacionados: async (i) => {
      const temas = lista(i.temas).filter((t) => TEMAS[t]);
      const escolhidos = temas.length
        ? escolherEstudos(S.estudos, { temas, metodo: (S.resultado || {}).tipo, pais: S.entrada && S.entrada.pais, maximo: 10 })
        : (S.estudosMostrados && S.estudosMostrados.length ? S.estudosMostrados : estudosDe(S.resultado || {}).escolhidos);
      for (const { e } of escolhidos) coletar([e.ano, e.periodo, e.titulo, e.conclusao, e.volume, e.numero, e.paginas], permitidos);
      return { estudos: escolhidos.map(({ e }) => ({ citacao: citacao(e, true), referencia_apa: referenciaApa(e).map((x) => x.t).join(''),
        regiao: e.regiao, geografia: e.geografia, periodo: e.periodo, frequencia: e.frequencia, metodo: e.metodo, tipologia: e.tipologia, conclusao: e.conclusao })) };
    },
    estimar_var: (i) => corre('var', { variaveis: lista(i.variaveis), criterio: ['aic', 'bic', 'hqic'].includes(i.criterio) ? i.criterio : 'aic', max_lags: null, passos: Math.min(24, Math.max(1, inteiro(i.passos, 8))) }),
  };
  return FERRAMENTAS.map((f) => ({
    ...f,
    execute: async (input, ctx) => {
      if (ctx && ctx.signal && ctx.signal.aborted) throw new Error('Pedido interrompido.');
      try {
        const out = await exec[f.name](input || {});
        const txt = JSON.stringify(out);
        return txt.length > 30000 ? JSON.stringify(compactoMinimo(out)) : out;
      } catch (e) {
        actividade(bolha, `O motor recusou: ${e.message}`);
        throw new Error(e.message);
      }
    },
  }));
}

function compactoMinimo(o) {
  return { ...o, quadros: (o.quadros || []).slice(0, 1).map((q) => ({ ...q, linhas: q.linhas.slice(0, 12) })) };
}

function adicionarMsg(quem, texto) {
  const div = document.createElement('div');
  div.className = `msg ${quem}`;
  if (quem === 'eu') div.textContent = texto;
  else div.innerHTML = '<ul class="msg-actividade" hidden></ul><div class="msg-corpo"><p class="a-pensar">A pensar…</p></div><div class="msg-rodape" hidden></div>';
  $('#conversa').append(div);
  $('#conversa').scrollTop = $('#conversa').scrollHeight;
  $('#btLimpar').hidden = false;
  return div;
}

function actividade(bolha, texto, verAnalise = false) {
  const ul = $('.msg-actividade', bolha);
  if (!ul) return;
  ul.hidden = false;
  const li = document.createElement('li');
  li.textContent = texto;
  if (verAnalise) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ligacao';
    b.textContent = 'Ver no painel de análise';
    b.onclick = () => mostrarVista('analise');
    li.append(' ', b);
  }
  ul.append(li);
}

function pintar(bolha, texto) {
  const corpo = $('.msg-corpo', bolha);
  corpo.innerHTML = textoParaHtml(texto, null).html;
  const c = $('#conversa');
  if (c.scrollHeight - c.scrollTop - c.clientHeight < 120) c.scrollTop = c.scrollHeight;
}

function textoLimpo(t) {
  return t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^#{1,6}\s+/gm, '').replace(/^[-*]\s+/gm, '• ');
}

function finalizar(bolha, texto, permitidos, nota) {
  const corpo = $('.msg-corpo', bolha);
  const rodape = $('.msg-rodape', bolha);
  if (!texto) {
    corpo.innerHTML = '';
  } else {
    const v = textoParaHtml(texto, [...permitidos]);
    corpo.innerHTML = v.html;
    const selo = v.total === 0 ? '<span class="selo neutro">Sem números a conferir</span>'
      : v.suspeitos === 0 ? `<span class="selo ok">${v.total === 1 ? 'O número citado consta' : `Os ${v.total} números citados constam`} dos resultados do motor</span>`
        : `<span class="selo atencao">${v.suspeitos} de ${v.total} números sem correspondência nos resultados: confirme-os</span>`;
    rodape.innerHTML = `${selo}<button type="button" class="mini" data-acao="copiar-msg">Copiar texto</button>`;
    rodape.hidden = false;
    bolha.dataset.texto = textoLimpo(texto);
  }
  if (nota) {
    const p = document.createElement('p');
    p.className = 'msg-nota';
    p.textContent = nota;
    corpo.append(p);
  }
}

const ERROS_IA = {
  rate_limited: 'Atingiu o limite de pedidos ao assistente Beta por agora. Tente de novo mais tarde.',
  session_expired: 'A sessão expirou. Volte a entrar na sua conta e repita o pedido.',
  prompt_too_large: 'O pedido ficou demasiado grande. Limpe a conversa e tente de novo.',
  empty_completion: 'O assistente Beta não produziu resposta. Reformule ou simplifique o pedido.',
  refused: 'O assistente Beta não respondeu a este pedido. Reformule-o.',
  limite: `Atingiu o limite de ${CONFIG.limitePedidosSessao} pedidos ao assistente Beta nesta sessão. Recarregue a página para continuar.`,
  tools_unavailable: 'Nesta vista o assistente Beta não pode correr o motor. Repita o pedido: a resposta usará os resultados já obtidos.',
};
const ERROS_FIM = ['not_granted', 'sampling_disabled', 'not_declared', 'capability_disabled', 'capability_removed', 'indisponivel'];

async function pedirCopiloto(tarefa, textoLivre) {
  if (S.aPedir || !IA.provedor) return;
  if ((tarefa === 'interpretar' || tarefa === 'redigir') && !S.resultado) {
    aviso('Faça primeiro uma análise; depois peça ao assistente Beta que a interprete.');
    return;
  }
  const pergunta = $('#inPergunta').value.trim();
  const pedido = tarefa === 'chat' ? textoLivre : PEDIDOS[tarefa](pergunta);
  const rotulo = tarefa === 'chat' ? textoLivre
    : { sugerir: 'Sugerir a próxima análise', interpretar: `Interpretar: ${S.resultado ? S.resultado.titulo : ''}`, redigir: `Redigir para o relatório: ${S.resultado ? S.resultado.titulo : ''}` }[tarefa]
      + (tarefa === 'sugerir' && pergunta ? ` para «${pergunta}»` : '');
  mostrarVista('copiloto');
  adicionarMsg('eu', rotulo);
  const bolha = adicionarMsg('ia', '');
  const permitidos = numerosPermitidos(pedido);
  const ctl = new AbortController();
  S.controlador = ctl;
  S.aPedir = true;
  renderCopEstado();
  const historico = S.conversa.slice(-8);
  while (historico.length && historico[0].role !== 'user') historico.shift();
  try {
    const { texto, cortado } = await perguntarIA({
      modo: S.modo, tarefa, contexto: contextoIA(), signal: ctl.signal,
      turnos: [...historico, { role: 'user', content: pedido }],
      ferramentas: IA.ferramentas ? ferramentas(permitidos, bolha) : [],
      onTexto: (t) => pintar(bolha, t),
    });
    S.conversa.push({ role: 'user', content: pedido }, { role: 'assistant', content: texto });
    finalizar(bolha, texto, permitidos, cortado ? 'A resposta ficou incompleta. Peça menos de cada vez.' : '');
  } catch (e) {
    const code = (e && e.code) || 'upstream_error';
    const parcial = e && e.text;
    if (ERROS_FIM.includes(code)) {
      bolha.remove();
      IA.provedor = null;
      IA.motivo = code === 'not_granted' ? 'O assistente Beta não foi autorizado nesta vista. O motor, as leituras e o relatório continuam a funcionar.'
        : 'O assistente Beta não está disponível nesta conta ou vista. O motor, as leituras e o relatório continuam a funcionar.';
    } else {
      if (code === 'tools_unavailable') IA.ferramentas = false;
      const nota = code === 'cancelled' ? 'Pedido interrompido.' : ERROS_IA[code] || 'A ligação ao assistente Beta falhou. Pode repetir o pedido.';
      finalizar(bolha, code === 'refused' ? '' : parcial || '', permitidos, nota);
      if (parcial && code !== 'refused') S.conversa.push({ role: 'user', content: pedido }, { role: 'assistant', content: parcial });
    }
  } finally {
    S.aPedir = false;
    S.controlador = null;
    renderCopEstado();
  }
}

// ------------------------------------------------------------ disposição
function mostrarVista(v) {
  document.body.dataset.vista = v;
  $$('#vistas button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vista === v)));
}

function aplicarModo(modo) {
  S.modo = modo === 'profissional' ? 'profissional' : 'aprender';
  document.body.dataset.modo = S.modo;
  $$('#modo button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.modo === S.modo)));
  try { localStorage.setItem('dk-lab-modo', S.modo); } catch { /* sem armazenamento */ }
  if (S.mostrado) mostrarResultado(S.mostrado);
}


// ---------------------------------------------------------------- juntar dados de vários conjuntos
const ESTRUTURA_TXT = { temporal: 'série temporal', seccional: 'corte transversal', painel: 'painel', simples: 'conjunto sem tempo nem identificador' };

function descreverEstrutura(r, ent) {
  if (!r) return '';
  const u = (ent && ent.unidade) || {};
  if (r.estrutura === 'temporal') return `série ${r.frequencia || 'temporal'}, de ${r.inicio} a ${r.fim}`;
  if (r.estrutura === 'painel' && r.painel) return `painel de ${fmtInt(r.painel.unidades)} ${u.entidades || 'unidades'}, de ${r.painel.inicio} a ${r.painel.fim}`;
  if (r.estrutura === 'seccional') return `corte transversal de ${fmtInt(r.linhas)} ${u.plural || 'observações'}`;
  return ESTRUTURA_TXT[r.estrutura] || 'conjunto';
}

async function textoConjunto(ent) {
  if (ent.texto) return ent.texto;
  return (await fetch(ent.ficheiro)).text();
}

function abrirJuntar() {
  if (!S.motorPronto || !S.resumo || !S.entrada) return;
  const grupos = new Map();
  for (const e of S.catalogo) {
    if (e.id === S.conjunto) continue;
    if (!grupos.has(e.grupo)) grupos.set(e.grupo, []);
    grupos.get(e.grupo).push(e);
  }
  $('#jConjunto').innerHTML = '<option value="">Escolha um conjunto…</option>' + [...grupos].map(([g, es]) =>
    `<optgroup label="${esc(g)}">${es.map((e) => `<option value="${esc(e.id)}">${esc(e.titulo)}</option>`).join('')}</optgroup>`).join('');
  $('#jBase').innerHTML = `Conjunto activo: <strong>${esc(S.entrada.titulo)}</strong> (${esc(descreverEstrutura(S.resumo, S.entrada))}).`;
  $('#jInfo').textContent = '';
  $('#jVars').innerHTML = '';
  $('#jVarsWrap').hidden = true;
  $('#jAgregWrap').hidden = true;
  $('#jErro').hidden = true;
  $('#jOk').disabled = true;
  $('#jFiltro').value = '';
  S.juntar = null;
  $('#dlgJuntar').showModal();
}

async function escolherParte(id) {
  $('#jErro').hidden = true;
  $('#jOk').disabled = true;
  $('#jVarsWrap').hidden = true;
  $('#jAgregWrap').hidden = true;
  S.juntar = null;
  if (!id) { $('#jInfo').textContent = ''; return; }
  const ent = S.catalogo.find((e) => e.id === id);
  $('#jInfo').textContent = 'A ler o conjunto…';
  try {
    const texto = await textoConjunto(ent);
    const nome = `parte__${id}`;
    const r = await Motor.chamar('carregar_csv', { nome, texto, fonte: ent.fonte || null, ficheiro: `${id}.csv` });
    if ($('#jConjunto').value !== id) return;
    S.juntar = { id, nome, ent, resumo: r };
    const a = S.resumo, b = r;
    let info = `<strong>${esc(ent.titulo)}</strong>: ${esc(descreverEstrutura(b, ent))}.`;
    const freqs = a.estrutura === 'temporal' && b.estrutura === 'temporal' && a.frequencia && b.frequencia && a.frequencia !== b.frequencia;
    const painelSerie = a.estrutura === 'painel' && b.estrutura === 'temporal' && b.frequencia && b.frequencia !== 'anual';
    if (freqs || painelSerie) {
      const ordem = { anual: 1, trimestral: 2, mensal: 3 };
      const alvo = painelSerie ? 'anual' : (ordem[a.frequencia] <= ordem[b.frequencia] ? a.frequencia : b.frequencia);
      info += ` As frequências são diferentes: o conjunto combinado fica com frequência ${alvo}.`;
      $('#jAgregWrap').hidden = false;
    }
    $('#jInfo').innerHTML = info;
    const vars = b.colunas.filter((c) => c.tipo === 'numérica');
    const rot = ent.variaveis || {};
    $('#jVars').innerHTML = vars.map((c) => {
      const { nome: n, unidade: u } = partirRotulo(rot[c.nome] || c.nome);
      return `<label data-procura="${esc(semAcentos(`${c.nome} ${n}`.toLowerCase()))}"><input type="checkbox" value="${esc(c.nome)}">
        <span>${esc(n)}</span><small>${esc(c.nome)}${u ? ` · ${esc(u)}` : ''}</small></label>`;
    }).join('');
    $('#jVarsWrap').hidden = false;
  } catch (e) {
    $('#jInfo').textContent = '';
    $('#jErro').textContent = e.message;
    $('#jErro').hidden = false;
  }
}

async function juntarConjuntos() {
  const J = S.juntar;
  if (!J) return;
  const variaveis = $$('#jVars input:checked').map((i) => i.value);
  if (!variaveis.length) return;
  const base = S.entrada;
  S.combinados += 1;
  const id = `combinado-${S.combinados}`;
  $('#jOk').disabled = true;
  $('#jErro').hidden = true;
  try {
    const res = await Motor.chamar('combinar', { nome: id, base: S.conjunto, parte: J.nome, variaveis, agregacao: $('#jAgreg').value,
      unidades: [(base.unidade || {}).singular || null, (J.ent.unidade || {}).singular || null] });
    const rotulos = { ...(base.variaveis || {}) };
    for (const v of variaveis) {
      const novo = res.renomeadas[v] || v;
      const r0 = (J.ent.variaveis || {})[v] || v;
      rotulos[novo] = res.renomeadas[v] ? r0.replace(/^(.*?)(\s*\([^()]*\))?$/, (m, n, u) => `${n}, de «${J.ent.titulo}»${u || ''}`) : r0;
    }
    const sb = base.sugestoes || {};
    const y = (sb.explorar || [])[0] || (sb.mqo && sb.mqo.y) || (S.resumo.colunas.find((c) => c.tipo === 'numérica') || {}).nome;
    const acr = res.acrescentadas;
    const titulo = `${base.titulo} + ${J.ent.titulo}`;
    const ent = {
      id, titulo, grupo: 'Conjuntos combinados', texto: res.texto, ficheiro: null, ficheiroBase: `${id}.csv`,
      fonte: [base.fonte, J.ent.fonte].filter(Boolean).join('; '), variaveis: rotulos, unidade: base.unidade || null,
      pais: base.pais || J.ent.pais || null, quebra: base.quebra || null, preliminar: null,
      nota: [`Combina «${base.titulo}» com ${variaveis.length === 1 ? 'uma variável' : `${variaveis.length} variáveis`} de «${J.ent.titulo}».`, ...res.notas].join(' '),
      partes: [...new Set([...(base.partes || [base.id]), ...(J.ent.partes || [J.ent.id])])],
      sugestoes: { explorar: [y, ...acr].filter(Boolean).slice(0, 4), mqo: { y, xs: acr.slice(0, 2) }, var: { variaveis: [y, acr[0]].filter(Boolean) },
        inferencia: { teste: 'correlacao', variaveis: [y, acr[0]].filter(Boolean) } },
    };
    S.catalogo.push(ent);
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = titulo;
    $('#grupoCombinados').append(opt);
    $('#dlgJuntar').close();
    S.conjunto = id;
    S.entrada = { ...ent, origem: 'combinação' };
    S.resultado = null;
    $('#selConjunto').value = id;
    S.csv = res.texto;
    await carregarNoMotor(id, { texto: res.texto, fonte: ent.fonte, ficheiro: `${id}.csv` });
    mostrarVista('analise');
  } catch (e) {
    S.combinados -= 1;
    $('#jErro').textContent = e.message;
    $('#jErro').hidden = false;
    $('#jOk').disabled = false;
  }
}

function ligarEventos() {
  $('#selConjunto').addEventListener('change', (e) => {
    const ent = S.catalogo.find((x) => x.id === e.target.value);
    if (ent && ent.texto) {
      S.conjunto = ent.id;
      S.entrada = { ...ent };
      S.resultado = null;
      carregarNoMotor(ent.id, { texto: ent.texto, fonte: ent.fonte, ficheiro: ent.ficheiroBase });
    } else escolherConjunto(e.target.value);
  });
  $('#inFicheiro').addEventListener('change', (e) => { carregarFicheiro(e.target.files[0]); e.target.value = ''; });
  $('#btJuntar').addEventListener('click', abrirJuntar);
  $('#jConjunto').addEventListener('change', (e) => escolherParte(e.target.value));
  $('#jVars').addEventListener('change', () => { $('#jOk').disabled = !$$('#jVars input:checked').length; });
  $('#jTodas').addEventListener('click', () => {
    const vis = $$('#jVars label').filter((l) => !l.hidden).map((l) => l.querySelector('input'));
    const todas = vis.every((i) => i.checked);
    vis.forEach((i) => { i.checked = !todas; });
    $('#jOk').disabled = !$$('#jVars input:checked').length;
  });
  $('#jFiltro').addEventListener('input', (e) => {
    const q = semAcentos(e.target.value.trim().toLowerCase());
    $$('#jVars label').forEach((l) => { l.hidden = !!q && !l.dataset.procura.includes(q); });
  });
  $('#jOk').addEventListener('click', juntarConjuntos);
  const zona = $('#pDados');
  zona.addEventListener('dragover', (e) => { e.preventDefault(); zona.classList.add('a-largar'); });
  zona.addEventListener('dragleave', () => zona.classList.remove('a-largar'));
  zona.addEventListener('drop', (e) => {
    e.preventDefault();
    zona.classList.remove('a-largar');
    if (e.dataTransfer.files[0]) carregarFicheiro(e.dataTransfer.files[0]);
  });
  $('#infoConjunto').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fonte = $('#inFonte').value.trim();
    try {
      const r = await Motor.chamar('definir_fonte', { nome: S.conjunto, fonte: fonte || S.entrada.fonte });
      if (fonte) S.entrada.fonte = fonte;
      await aplicarResumo(r);
      aviso('Fonte registada. Os gráficos e quadros seguintes passam a indicá-la.');
    } catch (err) { aviso(err.message, 'erro'); }
  });
  $('#fCriar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const [tipo, k] = f.tipo.value.split(':');
    try {
      const r = await Motor.chamar('transformar', { nome: S.conjunto, variavel: f.variavel.value, tipo, lag: inteiro(k, 1) });
      await aplicarResumo(r);
      renderFormulario();
      aviso(`Criada a variável ${r.criada}.`);
    } catch (err) { aviso(err.message, 'erro'); }
  });
  const especial = async (args, msg) => {
    try {
      const r = await Motor.chamar('criar_especial', { nome: S.conjunto, ...args });
      await aplicarResumo(r);
      renderFormulario();
      aviso(msg(r.criadas || []));
    } catch (err) { aviso(err.message, 'erro'); }
  };
  $('#btTendencia').addEventListener('click', () => especial({ tipo: 'tendencia' }, (c) => `Criada a variável ${c.join(', ')}.`));
  $('#btSazonais').addEventListener('click', () => especial({ tipo: 'sazonal' }, (c) => `Criadas as variáveis ${c.join(', ')}; o primeiro período do ano fica como base.`));
  $('#fDummy').addEventListener('submit', (e) => {
    e.preventDefault();
    especial({ tipo: 'dummy', inicio: e.target.inicio.value, fim: e.target.fim.value }, (c) => `Criada a variável ${c.join(', ')}.`);
  });
  $('#listaVariaveis').addEventListener('change', (e) => {
    const i = e.target.closest('input[type=checkbox]');
    if (i) marcarVariavel(i.value, i.checked);
  });
  $('#inFiltro').addEventListener('input', (e) => { S.filtro = e.target.value; renderListaVariaveis(); });
  $('#btAnalisarSel').addEventListener('click', () => {
    if (!S.sel.explorar || !S.sel.explorar.vars.length) return;
    S.metodo = 'explorar';
    renderFormulario();
    mostrarVista('analise');
    executarMetodo('explorar', argumentos('explorar')).catch(() => {});
  });
  $('#btLimparSel').addEventListener('click', () => {
    if (!S.sel.explorar) return;
    S.sel.explorar.vars = [];
    renderListaVariaveis();
    if (S.metodo === 'explorar') renderFormulario();
  });
  $('#btTema').addEventListener('click', () => {
    const atual = document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    const novo = atual === 'dark' ? 'light' : 'dark';
    aplicarTema(novo);
    try { localStorage.setItem('beta-tema', novo); } catch { /* sem armazenamento */ }
  });
  $('#btRelatorioTopo').addEventListener('click', irParaRelatorio);
  $('#btVerDados').addEventListener('click', mostrarDadosBrutos);
  $('#btExportarCsv').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    try {
      const { csv } = await Motor.chamar('exportar_csv', { nome: S.conjunto });
      const nome = /\.csv$/i.test(S.entrada.ficheiroBase || '') ? S.entrada.ficheiroBase : `${S.entrada.ficheiroBase || 'dados'}.csv`;
      await descarregar({ nome, dados: csv, mime: 'text/csv', botao: b });
    } catch (err) { aviso(err.message, 'erro'); }
  });

  const tabs = $('#metodos');
  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('[role=tab]');
    if (!b) return;
    S.metodo = b.dataset.metodo;
    renderFormulario();
  });
  tabs.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    const ids = Object.keys(METODOS);
    let i = ids.indexOf(S.metodo);
    i = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
    S.metodo = ids[i];
    renderFormulario();
    $(`#metodos [data-metodo="${S.metodo}"]`).focus();
    e.preventDefault();
  });
  const f = $('#fMetodo');
  f.addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('escolha-vars')) S.chipsAbertos = e.target.open; }, true);
  f.addEventListener('change', (e) => lerFormulario(e.target));
  f.addEventListener('submit', (e) => {
    e.preventDefault();
    lerFormulario();
    if (S.metodo === 'relatorio') { gerarRelatorioWord(e.submitter || $('button[type=submit]', f)); return; }
    executarMetodo(S.metodo, argumentos(S.metodo)).catch(() => {});
  });

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-acao]');
    if (!b) return;
    const acao = b.dataset.acao;
    if (acao === 'copiar-quadro') {
      e.preventDefault();
      const q = S.mostrado && quadroPorId(S.mostrado, b.dataset.q);
      if (q) copiar(quadroTsv(q), b);
    } else if (acao === 'copiar-texto' && S.mostrado) {
      const sec = S.mostrado.detalhe && S.mostrado.detalhe[Number(b.dataset.i)];
      if (sec) copiar(sec.texto, b);
    } else if (acao === 'vista' && S.mostrado) {
      S.detalhe = b.dataset.v === 'detalhe';
      try { localStorage.setItem('dk-lab-detalhe', S.detalhe ? '1' : '0'); } catch { /* sem armazenamento */ }
      const y = window.scrollY;
      mostrarResultado(S.mostrado);
      if (b.dataset.rolar && S.detalhe) $('#resultado .detalhe')?.scrollIntoView({ block: 'start' });
      else window.scrollTo(0, y);
      $(`#resultado [data-acao="vista"][data-v="${S.detalhe ? 'detalhe' : 'resumo'}"]`)?.focus();
    } else if (acao === 'copiar-codigo' && S.mostrado) copiar(S.mostrado.codigo, b);
    else if (acao === 'descarregar-codigo' && S.mostrado) {
      const base = `dk-${S.mostrado.tipo}-${(S.conjunto || 'dados').replace(/[^\w-]/g, '')}`;
      descarregar({ nome: `${base}.py`, alternativo: `${base}.txt`, dados: S.mostrado.codigo, mime: 'text/x-python', botao: b });
    } else if (acao === 'interpretar') pedirCopiloto('interpretar');
    else if (acao === 'reabrir') {
      const h = S.historico[Number(b.dataset.i)];
      if (!h) return;
      S.resultado = h.resultado;
      if (h.conjunto === S.conjunto) sincronizar(h.metodo, h.args);
      mostrarResultado(h.resultado, true);
      if (h.conjunto !== S.conjunto) aviso(`Este modelo foi estimado com outro conjunto de dados (${h.conjuntoTitulo}).`);
    } else if (acao === 'corrigir') {
      const q = S.resultado && S.resultado.leitura && (S.resultado.leitura.qualidade || [])[Number(b.dataset.q)];
      if (!q || !q.accao || b.disabled) return;
      b.disabled = true;
      b.textContent = 'A corrigir…';
      aplicarAccao(q.accao).catch((err) => { aviso(err.message, 'erro'); b.disabled = false; b.textContent = q.accao.rotulo; });
    } else if (acao === 'rel-descarregar' && S.rel.ultimo) {
      descarregar({ nome: nomeRelatorio(), dados: S.rel.ultimo.blob, mime: MIME_DOCX, botao: b }).then((ok) => {
        if (ok && S.rel.feito) { S.rel.feito = { ...S.rel.feito, guardado: true, texto: S.rel.feito.texto.replace(' O ficheiro ainda não foi guardado.', '') }; renderFormulario(); }
      });
    } else if (acao === 'copiar-msg') copiar(b.closest('.msg').dataset.texto || '', b);
    else if (acao === 'repetir-motor') repetirMotor();
  });
  $('#btRepetirMotor').addEventListener('click', repetirMotor);
  $('#btExportarRegisto').addEventListener('click', (e) => descarregar({ nome: 'registo-de-modelos-dk.csv', dados: registoCsv(), mime: 'text/csv', botao: e.currentTarget }));

  $$('#pCopiloto [data-tarefa]').forEach((b) => b.addEventListener('click', () => pedirCopiloto(b.dataset.tarefa)));
  $('#fChat').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = $('#inChat').value.trim();
    if (!t) return;
    $('#inChat').value = '';
    pedirCopiloto('chat', t);
  });
  $('#inChat').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#fChat').requestSubmit(); }
  });
  $('#btParar').addEventListener('click', () => S.controlador && S.controlador.abort());
  $('#btLimpar').addEventListener('click', () => {
    if (S.aPedir) return;
    S.conversa = [];
    $('#conversa').innerHTML = '';
    $('#btLimpar').hidden = true;
  });

  $$('#vistas button').forEach((b) => b.addEventListener('click', () => mostrarVista(b.dataset.vista)));
  $$('#modo button').forEach((b) => b.addEventListener('click', () => aplicarModo(b.dataset.modo)));
}

function repetirMotor() {
  Motor.reiniciar();
  S.motorFalhou = false;
  const ent = S.catalogo.find((x) => x.id === S.conjunto);
  if (ent && ent.texto) carregarNoMotor(ent.id, { texto: ent.texto, fonte: ent.fonte, ficheiro: ent.ficheiroBase });
  else escolherConjunto(S.conjunto || CONFIG.conjuntoInicial);
}

function medirTopo() {
  const topo = $('.topo');
  const fixar = () => document.documentElement.style.setProperty('--alto-topo', `${Math.ceil(topo.getBoundingClientRect().height)}px`);
  fixar();
  new ResizeObserver(fixar).observe(topo);
}

async function arrancar() {
  medirTopo();
  let modo = 'aprender', tema = null;
  try {
    modo = localStorage.getItem('dk-lab-modo') || modo;
    S.detalhe = localStorage.getItem('dk-lab-detalhe') === '1';
    tema = localStorage.getItem('beta-tema');
  } catch { /* sem armazenamento */ }
  if (window.claude) $('#btTema').hidden = true; else aplicarTema(tema);
  aplicarModo(modo);
  carregarEstudos().then((l) => {
    S.estudos = l || [];
    if (S.mostrado && S.estudos.length) mostrarResultado(S.mostrado);
  });
  mostrarVista('analise');
  ligarEventos();
  renderRegisto();
  IA.estado = 'a-ligar';
  renderCopEstado();
  Motor.iniciar().catch((e) => { if (!S.resumo || S.resumo.local) mostrarFalhaMotor(e.message); });
  obterDownloads();
  detectarIA().then(() => { IA.estado = 'pronto'; renderCopEstado(); }).catch(() => { IA.estado = 'pronto'; renderCopEstado(); });
  try {
    await carregarCatalogo();
  } catch {
    aviso('Não foi possível ler o catálogo de dados.', 'erro');
    return;
  }
  await escolherConjunto(CONFIG.conjuntoInicial);
}

arrancar();
