// Estudos sobre o tema: base verificada (data/estudos.json), escolha automática pelos temas e pelo método
// de cada análise, e referências no formato da APA (7.ª edição) para o ecrã e para o relatório em Word.
import { esc } from './formato.js';

let BASE = null;
export function carregarEstudos() {
  if (!BASE) BASE = fetch('data/estudos.json').then((r) => r.json()).then((d) => d.estudos || []).catch(() => []);
  return BASE;
}

export const TEMAS = {
  petroleo: 'petróleo', crescimento: 'crescimento económico', diversificacao: 'diversificação (doença holandesa)', inflacao: 'inflação',
  cambio: 'taxa de câmbio', moeda: 'moeda', divida: 'dívida', orcamento: 'política orçamental', consumo: 'consumo', investimento: 'investimento',
  poupanca: 'poupança', comercio: 'comércio externo', externo: 'contas externas', energia: 'energia e electricidade', banca: 'banca e crédito',
  juros: 'taxas de juro', emprego: 'emprego', salarios: 'salários e repartição do rendimento', populacao: 'população',
};

const SECTORES = ['agropecuaria', 'pescas', 'diamantes_minerais', 'industria', 'construcao', 'comercio', 'alojamento', 'transportes', 'comunicacoes',
  'financas', 'adm_publica', 'imobiliario', 'outros_servicos', 'classe_agropecuaria', 'classe_industria', 'classe_servicos'];
const MAPA = {
  pib: ['crescimento'], pib_pc: ['crescimento', 'populacao'], cresc_pib_real: ['crescimento'], cresc_pib: ['crescimento'], cresc_pib_pc_real: ['crescimento', 'populacao'],
  pib_usd: ['crescimento'], vab_total: ['crescimento'], realgdp: ['crescimento'], GNP: ['crescimento'],
  pib_petrolifero: ['petroleo', 'crescimento'], cresc_petrolifero: ['petroleo', 'crescimento'], petroleo: ['petroleo', 'diversificacao'],
  brent: ['petroleo'], wti: ['petroleo'], producao_petroleo: ['petroleo'],
  pib_nao_petrolifero: ['diversificacao', 'crescimento'], cresc_nao_petrolifero: ['diversificacao', 'crescimento'],
  consumo_familias: ['consumo'], realcons: ['consumo'], realdpi: ['consumo'],
  consumo_publico: ['orcamento'], realgovt: ['orcamento'], despesa_publica: ['orcamento'], receita_publica: ['orcamento'], saldo_orcamental: ['orcamento'],
  impostos: ['orcamento'], subsidios: ['orcamento'],
  fbcf: ['investimento'], taxa_investimento: ['investimento'], realinv: ['investimento'], poupanca_pib: ['poupanca', 'investimento'],
  exportacoes: ['comercio'], importacoes: ['comercio'], conta_corrente: ['externo'], necessidade_financiamento: ['externo'],
  inflacao: ['inflacao'], inflacao_deflator: ['inflacao'], deflator_var: ['inflacao'], cpi: ['inflacao'], infl: ['inflacao'], GNPDEFL: ['inflacao'],
  cambio: ['cambio'], massa_monetaria: ['moeda'], m1: ['moeda'], divida_publica: ['divida'],
  electricidade: ['energia'], electricidade_agua: ['energia', 'diversificacao'],
  remuneracoes: ['salarios'], remuneracoes_pib: ['salarios'], excedente_exploracao: ['salarios'],
  populacao: ['populacao'], pop: ['populacao'], POP: ['populacao'],
  activo_total: ['banca'], caixa_pct: ['banca'], credito_pct: ['banca'], titulos_pct: ['banca', 'divida'], outros_remunerados_pct: ['banca'], outros_valores_pct: ['banca'],
  tbilrate: ['juros'], realint: ['juros'], unemp: ['emprego'], UNEMP: ['emprego'], TOTEMP: ['emprego'],
  reservas_usd: ['externo', 'cambio'], cambio_kz_usd: ['cambio'], taxa_bna: ['juros', 'moeda'], base_monetaria: ['moeda'], m2: ['moeda'], m3: ['moeda'],
  inflacao_mensal: ['inflacao'], inflacao_homologa: ['inflacao'], ipc: ['inflacao'], credito_privado: ['banca'], cred_privado: ['banca'],
};
for (const s of SECTORES) MAPA[s] = MAPA[s] || ['diversificacao'];

// Ficheiros do utilizador: palavras no nome ou no rótulo.
const REGRAS = [
  [/brent|wti|petr[oó]le|\boil\b|crude/, 'petroleo'], [/infla|\bipc\b|\bcpi\b|pre[cç]os/, 'inflacao'], [/c[aâ]mbio|exchange|\bfx\b|kwanza|kz por usd|divisas/, 'cambio'],
  [/\bpib\b|pib_|gdp|produto|\bvab\b/, 'crescimento'], [/cr[eé]dito|credit|banc|dep[oó]sito|\bnpl\b|malparad/, 'banca'], [/d[ií]vida|debt/, 'divida'],
  [/despesa|receita|or[cç]ament|fiscal|imposto|\btax(es|ation)?\b|govern/, 'orcamento'], [/export|import|comerc|trade/, 'comercio'], [/consum/, 'consumo'],
  [/invest|fbcf|capital/, 'investimento'], [/poupan|saving/, 'poupanca'], [/\bm1\b|\bm2\b|\bm3\b|moeda|money|monet/, 'moeda'],
  [/juro|interest|\btaxa_bna\b|tbill|luibor/, 'juros'], [/desempreg|unemp|empreg|employ/, 'emprego'], [/sal[aá]ri|remunera|wage/, 'salarios'],
  [/electric|energia|energy|kwh/, 'energia'], [/popula/, 'populacao'], [/conta_corrente|current.?account|balan[cç]a|extern|estrangeir|reservas internacionais/, 'externo'],
];

const TIPOLOGIAS = {
  mqo: ['Regressão (MQO)', 'ARDL / NARDL', 'VECM / cointegração', 'Painel', 'Variáveis instrumentais', 'Limiar / não linear'],
  var: ['VAR / SVAR', 'VECM / cointegração', 'Causalidade'],
  raiz: ['VECM / cointegração', 'ARDL / NARDL', 'Limiar / não linear'],
  arima: ['VAR / SVAR'], inferencia: ['Análise descritiva', 'Regressão (MQO)'], descrever: ['Análise descritiva'],
};

// Variáveis de um resultado, já na origem (sem as transformações).
export function variaveisDoResultado(r) {
  const e = (r && r.especificacao) || {};
  const v = [...(e.variaveis || []), ...(e.xs || [])];
  if (e.y) v.unshift(e.y);
  if (e.variavel) v.unshift(e.variavel);
  return [...new Set(v.filter(Boolean))];
}

export function origemDe(nome, colunas) {
  let atual = nome;
  for (let i = 0; i < 6; i++) {
    const c = (colunas || []).find((x) => x.nome === atual);
    if (!c || !c.origem) return atual;
    if (!c.origem.de) return null; // tendência, dummies e variáveis sazonais
    atual = c.origem.de;
  }
  return atual;
}

export function temasDe(variaveis, colunas, rotulos = {}) {
  const temas = new Set();
  for (const v of variaveis) {
    const base = origemDe(v, colunas);
    if (!base) continue;
    if (MAPA[base]) { MAPA[base].forEach((t) => temas.add(t)); continue; }
    const txt = `${base} ${rotulos[base] || ''}`.toLowerCase();
    for (const [re, t] of REGRAS) if (re.test(txt)) temas.add(t);
  }
  return [...temas];
}

export function escolherEstudos(lista, { temas, metodo, pais, maximo = 12 }) {
  if (!temas.length) return [];
  const pref = TIPOLOGIAS[metodo] || [];
  const out = [];
  for (const e of lista) {
    const comuns = e.temas.filter((t) => temas.includes(t));
    if (!comuns.length) continue;
    let pontos = comuns.length * 3 + (comuns.length >= 2 ? 3 : 0);
    if (comuns.length === temas.length && temas.length >= 2) pontos += 2;
    if (pais === 'Angola') pontos += e.regiao === 'Angola' ? 4 : ['África Subsariana', 'Exportadores de petróleo', 'África'].includes(e.regiao) ? 2 : 0;
    const i = pref.indexOf(e.tipologia);
    if (i === 0) pontos += 2; else if (i > 0) pontos += 1;
    pontos += Math.min(1, Math.max(0, (e.ano - 1960) / 66));
    out.push({ e, pontos, comuns, mesmoMetodo: i >= 0 });
  }
  out.sort((a, b) => b.pontos - a.pontos || b.e.ano - a.e.ano);
  return out.slice(0, maximo);
}

// ------------------------------------------------------------------ APA 7
// Partes de texto: {t: texto, i: itálico, u: ligação}. Servem o ecrã (HTML) e o Word (TextRun).
export function autoresApa(autores) {
  const a = autores || [];
  if (a.length <= 1) return a.join('');
  if (a.length === 2) return `${a[0]}, & ${a[1]}`;
  if (a.length <= 20) return `${a.slice(0, -1).join(', ')}, & ${a[a.length - 1]}`;
  return `${a.slice(0, 19).join(', ')}, … ${a[a.length - 1]}`;
}

const ponto = (t) => (/[.?!]$/.test(t) ? t : `${t}.`);
const ligacao = (e) => (e.doi ? `https://doi.org/${e.doi}` : e.url || '');

export function referenciaApa(e) {
  const P = [];
  const ano = e.ano === null || e.ano === undefined ? 's.d.' : e.ano;
  const aut = autoresApa(e.autores);
  P.push({ t: `${/\.$/.test(aut) ? aut : `${aut}.`} (${ano}). ` });
  if (e.tipo === 'artigo') {
    P.push({ t: `${ponto(e.titulo)} ` });
    P.push({ t: e.revista, i: true });
    if (e.volume) { P.push({ t: ', ' }); P.push({ t: String(e.volume), i: true }); }
    if (e.numero) P.push({ t: `(${e.numero})` });
    if (e.paginas) P.push({ t: `, ${e.paginas}` });
    else if (e.artigo) P.push({ t: `, Artigo ${e.artigo}` });
    P.push({ t: '.' });
  } else if (e.tipo === 'documento') {
    P.push({ t: e.titulo, i: true });
    P.push({ t: `${e.serie ? ` (${e.serie})` : ''}. ${e.editora ? ponto(e.editora) : ''}` });
  } else if (e.tipo === 'dissertacao') {
    P.push({ t: e.titulo, i: true });
    P.push({ t: ` [${e.grau || 'Dissertação'}, ${e.instituicao}].` });
  } else if (e.tipo === 'capitulo') {
    P.push({ t: `${ponto(e.titulo)} In ${e.editores ? `${e.editores} (Eds.), ` : ''}` });
    P.push({ t: e.livro, i: true });
    const extra = [e.volume ? `Vol. ${e.volume}` : '', e.paginas ? `pp. ${e.paginas}` : ''].filter(Boolean).join(', ');
    P.push({ t: `${extra ? ` (${extra})` : ''}. ${e.editora ? ponto(e.editora) : ''}` });
  } else if (e.tipo === 'livro') {
    P.push({ t: e.titulo, i: true });
    P.push({ t: `${e.edicao ? ` (${e.edicao})` : ''}. ${e.editora ? ponto(e.editora) : ''}` });
  } else if (e.tipo === 'dados') {
    P.push({ t: e.titulo, i: true });
    P.push({ t: `${e.descricao ? ` [${e.descricao}]` : ''}.${e.editora ? ` ${ponto(e.editora)}` : ''}${e.obtido ? ` ${e.obtido}` : ''}` });
  }
  const u = ligacao(e);
  if (u) P.push({ t: ` ${u}`, u });
  return P.map((p) => ({ ...p, t: p.t.replace(/\s+\./g, '.').replace(/\.\./g, '.') }));
}

export function referenciaHtml(e, comLigacaoNoTitulo = true) {
  const u = ligacao(e);
  return referenciaApa(e).map((p) => {
    if (p.u) return '';
    const txt = esc(p.t);
    if (p.i && comLigacaoNoTitulo && u && (e.tipo === 'documento' || e.tipo === 'dissertacao' || e.tipo === 'livro')) return `<a href="${esc(u)}" target="_blank" rel="noopener"><em>${txt}</em></a>`;
    return p.i ? `<em>${txt}</em>` : txt;
  }).join('') + (u && e.tipo !== 'documento' && e.tipo !== 'dissertacao' && e.tipo !== 'livro' ? ` <a href="${esc(u)}" target="_blank" rel="noopener">${esc(u.replace(/^https?:\/\//, ''))}</a>` : '');
}

// Citação no texto: narrativa («Hamilton (1983)») ou entre parênteses («(Hamilton, 1983)»).
export function citacao(e, narrativa = true) {
  const a = (e.autores || []).map((x) => x.split(',')[0].trim());
  const ano = e.ano ?? 's.d.';
  let nomes;
  if (a.length === 1) nomes = a[0];
  else if (a.length === 2) nomes = narrativa ? `${a[0]} e ${a[1]}` : `${a[0]} & ${a[1]}`;
  else nomes = `${a[0]} et al.`;
  return narrativa ? `${nomes} (${ano})` : `(${nomes}, ${ano})`;
}

export function ordenarReferencias(lista) {
  const chave = (e) => `${(e.autores || [''])[0]} ${e.ano}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return [...lista].sort((a, b) => chave(a).localeCompare(chave(b), 'pt'));
}

// ----------------------------------------------------------------- ecrã
function contagem(n, sing, plur) { return `${n} ${n === 1 ? sing : plur}`; }
const lista = (x) => (x.length <= 1 ? x.join('') : `${x.slice(0, -1).join(', ')} e ${x[x.length - 1]}`);

export function sinteseEstudos(escolhidos, temas) {
  if (!escolhidos.length) return '';
  const reg = {};
  for (const { e } of escolhidos) reg[e.regiao] = (reg[e.regiao] || 0) + 1;
  const ordem = ['Angola', 'África Subsariana', 'África', 'Exportadores de petróleo', 'Países em desenvolvimento', 'Economias avançadas', 'Global', 'Teoria'];
  const nomesReg = { Angola: 'sobre Angola', 'África Subsariana': 'sobre a África Subsariana', 'África': 'sobre países africanos',
    'Exportadores de petróleo': 'sobre outros exportadores de petróleo', 'Países em desenvolvimento': 'sobre países em desenvolvimento',
    'Economias avançadas': 'sobre economias avançadas', Global: 'com amostras internacionais', Teoria: 'teórico' };
  const partes = ordem.filter((r) => reg[r]).map((r) => `${reg[r]} ${nomesReg[r]}`);
  const tip = {};
  for (const { e } of escolhidos) tip[e.tipologia] = (tip[e.tipologia] || 0) + 1;
  const topo = Object.entries(tip).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t);
  const nomesTemas = temas.map((t) => TEMAS[t]).filter(Boolean);
  // «VAR / SVAR» e «ARDL / NARDL» ficam em maiúsculas; «Painel» passa a «painel»
  const tipologia = (t) => (/^[A-ZÁÉÍÓÚ]{2,}/.test(t) ? t : t[0].toLowerCase() + t.slice(1));
  return `Para ${lista(nomesTemas.slice(0, 4))}, a base do Beta tem ${contagem(escolhidos.length, 'estudo relacionado', 'estudos relacionados')}: ${lista(partes)}. `
    + `${topo.length > 1 ? `Os tipos de modelo mais usados são ${lista(topo.map(tipologia))}` : `O tipo de modelo mais usado é ${tipologia(topo[0])}`}. `
    + 'Compare os sinais e as magnitudes que obteve com os destes estudos e veja se as diferenças se explicam pelo período, pela frequência dos dados ou pelo tipo de modelo.';
}

export function htmlEstudos(escolhidos, temas, { mostrar = 4 } = {}) {
  if (!escolhidos.length) return '';
  const item = ({ e, comuns, mesmoMetodo }) => {
    const porque = `Partilha ${comuns.length === 1 ? 'o tema' : 'os temas'} ${lista(comuns.map((t) => TEMAS[t]))}${mesmoMetodo ? ' e usa um tipo de modelo semelhante ao desta análise' : ''}.`;
    return `<li class="estudo">
      <div class="e-meta"><span class="e-ano">${esc(String(e.ano))}</span><span class="e-geo">${esc(e.geografia)}</span><span class="e-met">${esc(e.tipologia)}</span></div>
      <div><p class="e-ref">${referenciaHtml(e)}</p><p class="e-concl">${esc(e.conclusao)}</p>
      ${e.nota ? `<p class="e-nota">Nota do Beta: ${esc(e.nota)}</p>` : ''}
      <p class="e-porque">${esc(porque)} Método: ${esc(e.metodo)}${e.periodo ? `; período ${esc(e.periodo)}` : ''}${e.frequencia ? `, dados ${esc(e.frequencia === 'mensal' ? 'mensais' : e.frequencia === 'trimestral' ? 'trimestrais' : 'anuais')}` : ''}.</p></div>
    </li>`;
  };
  const primeiros = escolhidos.slice(0, mostrar).map(item).join('');
  const resto = escolhidos.slice(mostrar);
  return `<section class="estudos" aria-labelledby="tEstudos">
    <h3 id="tEstudos" class="l-titulo">Estudos sobre o tema</h3>
    <p class="estudos-sintese">${esc(sinteseEstudos(escolhidos, temas))}</p>
    <ul class="estudos-lista">${primeiros}</ul>
    ${resto.length ? `<details class="e-mais"><summary>Ver os outros ${resto.length} estudos</summary><ul class="estudos-lista">${resto.map(item).join('')}</ul></details>` : ''}
  </section>`;
}
