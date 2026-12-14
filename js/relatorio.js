// Relatório em Word (.docx), gerado no navegador: texto com as leituras, enquadramento na literatura,
// referências e, em anexo, todas as tabelas e figuras no formato da APA (7.ª edição).
// A biblioteca docx (licença MIT) só é carregada quando o utilizador pede o relatório.
import { fmtNum, fmtInt, fmtP } from './formato.js';
import { graficoPng } from './charts.js';
import { referenciaApa, citacao, ordenarReferencias, escolherEstudos, temasDe, variaveisDoResultado, TEMAS } from './estudos.js';
import { METODOS, DADOS, SUJEITO, metodosDoResultado, aArtigo } from './referencias.js';

const LARGURA_TEXTO = 9026; // A4 (11 906 DXA) menos margens de 2,54 cm
const PX_TEXTO = 600; // largura útil em píxeis, para as figuras
let docx = null;

async function biblioteca() {
  if (!docx) docx = await import('./vendor/docx.js');
  return docx;
}

// ------------------------------------------------------------- números APA
const semZero = (t) => t.replace(/^([−-]?)0,/, '$1,');
function pApa(p) {
  if (p === null || p === undefined || Number.isNaN(p)) return '—';
  if (p < 0.001) return '< ,001';
  return semZero(fmtP(p));
}
const estrelasApa = (p) => (p === null || p === undefined ? '' : p < 0.001 ? '***' : p < 0.01 ? '**' : p < 0.05 ? '*' : '');

function casasColuna(linhas, j) {
  const abs = linhas.map((l) => l[j]).filter((v) => typeof v === 'number' && Number.isFinite(v) && v !== 0).map(Math.abs);
  if (abs.length < 2) return null;
  const mx = Math.max(...abs), mn = Math.min(...abs);
  if (mx >= 100000 || mn < 0.001 || mx / mn > 10) return null;
  return mn >= 1000 ? 1 : mn >= 10 ? 2 : mn >= 0.1 ? 3 : 4;
}

function celulaTexto(v, f, casas, rotuloLinha) {
  if (v === null || v === undefined || v === '') return '';
  if (typeof v !== 'number') return String(v);
  if (f === 'p') return pApa(v);
  if (f === 'int') return fmtInt(v);
  if (f === 'num' || f === undefined) {
    const t = casas !== null && casas !== undefined ? fmtNum(v, casas) : fmtNum(v);
    return /^R²/.test(rotuloLinha || '') ? semZero(t) : t;
  }
  return String(v);
}

// ---------------------------------------------------------------- blocos
function construtores(D) {
  const { Paragraph, TextRun, Table, TableRow, TableCell, WidthType, BorderStyle, AlignmentType, ImageRun, VerticalAlign, ExternalHyperlink } = D;
  const nenhum = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const fino = { style: BorderStyle.SINGLE, size: 6, color: '000000' };
  const run = (t, o = {}) => new TextRun({ text: t, font: 'Calibri', ...o });

  const corpo = (partes, o = {}) => new Paragraph({
    spacing: { line: 480, lineRule: 'auto', before: 0, after: 0 }, indent: o.semRecuo ? undefined : { firstLine: 720 }, alignment: o.alinhamento,
    keepNext: o.keepNext, children: (Array.isArray(partes) ? partes : [partes]).map((p) => (typeof p === 'string' ? run(p) : p)),
  });
  const titulo = (texto, nivel) => new Paragraph({ heading: [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3][nivel - 1], children: [run(texto)] });
  const quebra = () => new Paragraph({ children: [new D.PageBreak()] });

  // Referência APA com recuo francês; o DOI ou o endereço ficam como ligação.
  const referencia = (e) => new Paragraph({
    spacing: { line: 480, lineRule: 'auto', before: 0, after: 0 }, indent: { left: 720, hanging: 720 },
    children: referenciaApa(e).flatMap((p) => (p.u
      ? [run(' '), new ExternalHyperlink({ link: p.u, children: [run(p.t.trim(), { style: 'Hyperlink' })] })]
      : [run(p.t, { italics: !!p.i })])),
  });

  // Tabela no formato APA: número a negrito, título em itálico, filetes só horizontais, nota por baixo.
  function tabela(numero, tituloT, colunas, linhas, { formatos = [], nota = '', alinharEsq = [0] } = {}) {
    const out = [];
    out.push(new Paragraph({ keepNext: true, spacing: { before: 360, after: 0, line: 240, lineRule: 'auto' }, children: [run(`Tabela ${numero}`, { bold: true })] }));
    out.push(new Paragraph({ keepNext: true, spacing: { before: 120, after: 120, line: 240, lineRule: 'auto' }, children: [run(tituloT, { italics: true })] }));
    const textos = linhas.map((l) => l.map((v) => String(v ?? '')));
    let { larguras, letra } = largurasColunas(colunas, textos, formatos, alinharEsq, 100);
    if (!larguras) ({ larguras, letra } = largurasColunas(colunas, textos, formatos, alinharEsq, 90, true));
    const celula = (texto, j, { cab = false, ultima = false } = {}) => new TableCell({
      width: { size: larguras[j], type: WidthType.DXA },
      borders: { top: cab ? fino : nenhum, bottom: cab || ultima ? fino : nenhum, left: nenhum, right: nenhum },
      margins: { top: 50, bottom: 50, left: 90, right: 90 },
      verticalAlign: cab ? VerticalAlign.BOTTOM : VerticalAlign.CENTER,
      children: [new Paragraph({
        spacing: { line: 240, lineRule: 'auto', before: 0, after: 0 },
        alignment: cab ? (alinharEsq.includes(j) ? AlignmentType.LEFT : AlignmentType.CENTER)
          : alinharEsq.includes(j) || formatos[j] === 'txt' ? AlignmentType.LEFT : AlignmentType.RIGHT,
        children: [run(texto, { size: letra })],
      })],
    });
    const linhasT = [new TableRow({ tableHeader: true, cantSplit: true, children: colunas.map((c, j) => celula(String(c), j, { cab: true })) })];
    textos.forEach((l, i) => linhasT.push(new TableRow({ cantSplit: true, children: l.map((t, j) => celula(t, j, { ultima: i === textos.length - 1 })) })));
    out.push(new Table({
      width: { size: LARGURA_TEXTO, type: WidthType.DXA }, columnWidths: larguras, rows: linhasT,
      borders: { top: nenhum, bottom: nenhum, left: nenhum, right: nenhum, insideHorizontal: nenhum, insideVertical: nenhum },
    }));
    if (nota) {
      out.push(new Paragraph({ spacing: { before: 120, after: 240, line: 240, lineRule: 'auto' }, children: [run('Nota. ', { italics: true, size: 20 }), run(nota, { size: 20 })] }));
    } else out.push(new Paragraph({ spacing: { before: 0, after: 240 }, children: [] }));
    return out;
  }

  function figura(numero, tituloF, png, nota) {
    const altura = Math.round((png.altura / png.largura) * PX_TEXTO);
    return [
      new Paragraph({ keepNext: true, spacing: { before: 360, after: 0, line: 240, lineRule: 'auto' }, children: [run(`Figura ${numero}`, { bold: true })] }),
      new Paragraph({ keepNext: true, spacing: { before: 120, after: 120, line: 240, lineRule: 'auto' }, children: [run(tituloF, { italics: true })] }),
      new Paragraph({ keepNext: true, spacing: { before: 0, after: 0, line: 240, lineRule: 'atLeast' }, children: [new ImageRun({ type: 'png', data: png.dados, transformation: { width: PX_TEXTO, height: altura } })] }),
      new Paragraph({ spacing: { before: 120, after: 240, line: 240, lineRule: 'auto' }, children: [run('Nota. ', { italics: true, size: 20 }), run(nota, { size: 20 })] }),
    ];
  }

  return { run, corpo, titulo, quebra, referencia, tabela, figura };
}

// Larguras das colunas (em DXA): os números e as palavras do cabeçalho nunca se partem; o texto parte-se nos espaços.
// ch: largura média de um carácter em DXA (100 a 10 pt, 90 a 9 pt). Devolve {larguras: null} se o mínimo não couber.
function largurasColunas(colunas, textos, formatos, alinharEsq, ch, forcar = false) {
  const PAD = 230;
  const cab = ch * 1.2; // as letras do cabeçalho (M, D, C) são mais largas do que os algarismos
  const soma = (a) => a.reduce((x, y) => x + y, 0);
  const palavra = (t) => Math.max(1, ...String(t).split(/\s+/).map((w) => w.length));
  const minimo = [], desejado = [];
  colunas.forEach((c, j) => {
    const cel = textos.map((l) => l[j] || '');
    const numerica = j > 0 && (formatos[j] || 'txt') !== 'txt' && !alinharEsq.includes(j);
    const maxCel = Math.max(0, ...cel.map((t) => t.length));
    const minCab = palavra(c) * cab;
    minimo[j] = Math.max(minCab, (numerica ? maxCel : Math.min(18, Math.max(...cel.map(palavra), 1))) * ch) + PAD;
    desejado[j] = Math.max(maxCel * ch, String(c).length * cab) + PAD;
  });
  if (soma(minimo) > LARGURA_TEXTO && !forcar) return { larguras: null };
  let w = soma(minimo) > LARGURA_TEXTO ? minimo.map((x) => (x * LARGURA_TEXTO) / soma(minimo)) : minimo.slice();
  let resto = LARGURA_TEXTO - soma(w);
  const falta = desejado.map((d, j) => Math.max(0, d - w[j]));
  if (resto > 0 && soma(falta) > 0) {
    const k = Math.min(1, resto / soma(falta));
    w = w.map((x, j) => x + falta[j] * k);
    resto = LARGURA_TEXTO - soma(w);
  }
  // o espaço que sobra vai para as colunas de texto; os números ficam juntos e legíveis
  const texto = colunas.map((_, j) => j === 0 || (formatos[j] || 'txt') === 'txt' || alinharEsq.includes(j));
  if (resto > 0) {
    const base = texto.some(Boolean) ? w.map((x, j) => (texto[j] ? x : 0)) : w;
    const t = soma(base);
    w = w.map((x, j) => x + (resto * base[j]) / t);
  }
  const larguras = w.map(Math.floor);
  larguras[larguras.length - 1] += LARGURA_TEXTO - soma(larguras);
  return { larguras, letra: ch >= 100 ? 20 : 18 };
}

// ------------------------------------------------------- tabelas de um resultado
function tabelasDoResultado(r, comDetalhe) {
  const out = [];
  const empurra = (q, origem) => {
    if (!q || !q.colunas || !q.linhas || !q.linhas.length) return;
    if (/^Matriz de correlações/.test(q.titulo || '')) {
      // substituída pela versão APA, construída a partir dos valores de r e de p
      if (r.matriz) out.push({ matrizApa: r.matriz, titulo: 'Matriz de correlações de Pearson' });
      return;
    }
    out.push({ ...q, origem });
  };
  (r.quadros || []).forEach((q) => empurra(q, 'resumo'));
  if (comDetalhe) (r.detalhe || []).forEach((s) => { if (s.tipo === 'quadro' && s.quadro) empurra({ titulo: s.titulo, ...s.quadro }, 'detalhe'); });
  return out;
}

function prepararTabela(q, fonte) {
  if (q.matrizApa) {
    const m = q.matrizApa;
    const k = m.variaveis.length;
    const colunas = ['Variável', ...m.variaveis.map((_, j) => String(j + 1))];
    const linhas = m.variaveis.map((v, i) => [`${i + 1}. ${v}`, ...m.variaveis.map((_, j) => {
      if (j > i) return '';
      if (j === i) return '—';
      const r = m.r[i][j];
      return r === null || r === undefined ? '' : semZero(fmtNum(r, 2)) + estrelasApa(m.p[i][j]);
    })]);
    return { colunas, linhas, formatos: ['txt', ...Array(k).fill('num')],
      nota: `Correlações de Pearson com N = ${m.n} observações completas.${fonte ? ` Fonte: ${fonte}. Cálculos Data Kapital.` : ''} *p < ,05. **p < ,01. ***p < ,001.` };
  }
  const f = q.formatos || [];
  const casas = q.colunas.map((_, j) => (f[j] === 'num' ? casasColuna(q.linhas, j) : null));
  const iP = q.colunas.findIndex((c) => /^p-valor$/i.test(String(c)));
  const iEstrela = q.colunas.length - 1;
  const temEstrelas = iP >= 0 && q.colunas[iEstrela] === '';
  const linhas = q.linhas.map((l, i) => l.map((v, j) => {
    if (temEstrelas && j === iEstrela) return estrelasApa(l[iP]);
    const fl = q.formatos_linhas && q.formatos_linhas[i];
    const fc = j > 0 && fl ? fl : f[j] || 'txt';
    return celulaTexto(v, fc, casas[j], String(l[0] ?? ''));
  }));
  const colunas = q.colunas.map((c, j) => (temEstrelas && j === iEstrela ? 'Sig.' : String(c).replace(/^p-valor$/i, 'p')));
  let nota = q.notas ? String(q.notas).replace(/\*\*\* p < 0,01; \*\* p < 0,05; \* p < 0,1\.?/g, '').trim() : '';
  if (temEstrelas && linhas.some((l) => l[iEstrela])) nota = `${nota ? `${nota} ` : ''}*p < ,05. **p < ,01. ***p < ,001.`;
  if (fonte) nota = `${nota ? `${nota} ` : ''}Fonte: ${fonte}. Cálculos Data Kapital.`;
  return { colunas, linhas, formatos: f, nota };
}

const capitalizar = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);
// Primeira letra em minúscula, excepto em siglas e nomes próprios no início (VAR, ARDL, Johansen).
const minuscula = (t) => {
  if (!t || t.length < 2) return t;
  const w = t.split(/[\s,(]/)[0];
  if (w.length > 1 && w === w.toUpperCase()) return t;
  if (/^(Johansen|Granger|Engle|Toda|Solow|Hodrick|Chenery|Kalman|Bayes|Newey|Cholesky|Pooled)/.test(t)) return t;
  return t[1] === t[1].toLowerCase() ? t[0].toLowerCase() + t.slice(1) : t;
};

function sequencia(numeros) {
  if (!numeros.length) return '';
  if (numeros.length === 1) return numeros[0];
  return `${numeros[0]} a ${numeros[numeros.length - 1]}`;
}

// ------------------------------------------------------------------ relatório
/**
 * @param {object} o
 * @param {Array} o.analises entradas do registo da sessão (com .resultado e .espec), pela ordem em que foram feitas
 * @param {object} o.entrada conjunto de dados activo (catálogo ou ficheiro)
 * @param {object} o.resumo resumo do motor (colunas, período, frequência)
 * @param {Array} o.estudos base de estudos
 * @param {object} o.opcoes {titulo, autor, instituicao, figuras, detalhe, estudos}
 * @param {function} o.progresso (texto) => void
 */
export async function gerarRelatorio({ analises, entrada, resumo, estudos, opcoes, rotulos = {}, logotipo, progresso = () => {} }) {
  const D = await biblioteca();
  const B = construtores(D);
  const { Paragraph, AlignmentType, ImageRun, Header, PageNumber, Document, Packer } = D;
  const hoje = new Date();
  // Mês com maiúscula inicial, segundo a ortografia anterior ao Acordo de 1990 («10 de Dezembro de 2026»).
  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const dataTexto = `${hoje.getDate()} de ${MESES[hoje.getMonth()]} de ${hoje.getFullYear()}`;
  const fonte = (resumo && resumo.fonte) || (entrada && entrada.fonte) || '';
  const tituloRel = opcoes.titulo || `Relatório de análise: ${entrada ? entrada.titulo : 'dados'}`;
  const referencias = new Map();
  const juntaRef = (e) => { if (e) referencias.set(`${(e.autores || []).join(';')}|${e.ano}|${e.titulo}`, e); };
  for (const id of (entrada && (entrada.partes || [entrada.id])) || []) for (const e of DADOS[id] || []) juntaRef(e);

  // Títulos: maiúscula inicial, excepto quando começam pelo código de uma variável (log_pib, fbcf).
  const codigos = new Set(((resumo && resumo.colunas) || []).map((c) => c.nome));
  const capTitulo = (t) => (codigos.has(String(t || '').split(/[\s:,]/)[0]) ? t : capitalizar(t));

  // ---- tabelas e figuras de cada análise (anexos A e B)
  const anexoA = [], anexoB = [];
  let nTab = 0, nFig = 0;
  const porAnalise = [];
  for (let a = 0; a < analises.length; a++) {
    const h = analises[a];
    const r = h.resultado;
    progresso(`A preparar a análise ${a + 1} de ${analises.length}`);
    const tabs = [], figs = [];
    for (const q of tabelasDoResultado(r, opcoes.detalhe)) {
      nTab += 1;
      const t = prepararTabela(q, fonte);
      anexoA.push(...B.tabela(`A${nTab}`, capTitulo(q.titulo), t.colunas, t.linhas, { formatos: t.formatos, nota: t.nota }));
      tabs.push(`A${nTab}`);
    }
    if (opcoes.figuras) {
      const graficos = [...(r.graficos || []).slice(0, 5), ...(opcoes.detalhe ? (r.detalhe || []).filter((s) => s.tipo === 'grafico').map((s) => s.grafico).slice(0, 4) : [])];
      for (const g of graficos) {
        const png = await graficoPng(g, 900);
        if (!png) continue;
        nFig += 1;
        const notaF = `${g.nota ? `${g.nota} ` : ''}${g.fonte || fonte ? `Fonte: ${g.fonte || fonte}. ` : ''}Cálculos Data Kapital.`;
        anexoB.push(...B.figura(`B${nFig}`, capTitulo(g.titulo || 'Gráfico'), png, notaF));
        figs.push(`B${nFig}`);
      }
    }
    porAnalise.push({ h, r, tabs, figs });
  }

  // ---- folha de rosto
  const rosto = [];
  for (let i = 0; i < 5; i++) rosto.push(new Paragraph({ children: [] }));
  rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto' }, children: [B.run(tituloRel, { bold: true, size: 28 })] }));
  rosto.push(new Paragraph({ children: [] }));
  if (opcoes.autor) rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto' }, children: [B.run(opcoes.autor)] }));
  if (opcoes.instituicao) rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto' }, children: [B.run(opcoes.instituicao)] }));
  rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto' }, children: [B.run(dataTexto)] }));
  for (let i = 0; i < 6; i++) rosto.push(new Paragraph({ children: [] }));
  if (logotipo) {
    rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 240, lineRule: 'atLeast', before: 0, after: 0 }, children: [new ImageRun({ type: 'png', data: logotipo, transformation: { width: 150, height: 72 } })] }));
  }
  rosto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, line: 360, lineRule: 'auto' }, children: [B.run('Relatório preparado com o Beta, da Data Kapital. ', { size: 20 }), B.run('We measure it!', { italics: true, size: 20 })] }));
  rosto.push(B.quebra());

  // ---- texto
  const texto = [];
  texto.push(new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto' }, children: [B.run(tituloRel, { bold: true })] }));
  const nA = analises.length;
  texto.push(B.corpo(`Este relatório reúne ${nA === 1 ? 'uma análise' : `${nA} análises`} do conjunto de dados «${entrada ? entrada.titulo : ''}», feitas com o Beta, a aplicação de estimação econométrica da Data Kapital. `
    + 'Para cada análise, apresenta-se a especificação, a interpretação dos resultados e a avaliação da qualidade da amostra e dos pressupostos, com as causas prováveis de cada problema e a forma de o corrigir. '
    + `Todas as tabelas estão no Anexo A${anexoB.length ? ' e as figuras no Anexo B' : ''}, no formato da APA (7.ª edição).`));

  // Dados
  texto.push(B.titulo('Dados', 1));
  const r0 = resumo || {};
  const freq = (entrada && entrada.frequencia) || r0.frequencia;
  const usadas = [...new Set(analises.flatMap((h) => variaveisDoResultado(h.resultado)))];
  const descrVar = (v) => {
    const col = (r0.colunas || []).find((c) => c.nome === v);
    const rot = rotulos[v];
    if (!rot) return v;
    const m = /^(.*?)\s*\(([^()]*)\)\s*$/.exec(rot);
    if (col && col.derivada) {
      const n = m ? m[1] : rot;
      return `${n.includes('«') ? n.charAt(0).toLowerCase() + n.slice(1) : `«${n}»`} (${v})`;
    }
    return m ? `«${m[1]}» (${v}; ${m[2]})` : `«${rot}» (${v})`;
  };
  const descr = usadas.slice(0, 14).map(descrVar);
  const u = (entrada && entrada.unidade) || {};
  let abertura;
  if (r0.estrutura === 'painel' && r0.painel) {
    abertura = `Os dados formam um painel de ${fmtInt(r0.painel.unidades)} ${u.entidades || 'unidades'}, observadas de ${r0.painel.inicio} a ${r0.painel.fim}, `
      + `num total de ${fmtInt(r0.linhas || 0)} observações.`;
  } else if (r0.estrutura === 'seccional') {
    abertura = `Os dados são um corte transversal de ${fmtInt(r0.linhas || 0)} ${u.plural || 'observações'}.`;
  } else {
    abertura = `Os dados${r0.inicio ? ` cobrem o período de ${r0.inicio} a ${r0.fim}` : ''}${freq ? `, com frequência ${freq}` : ''}, `
      + `num total de ${fmtInt(r0.linhas || 0)} observações.`;
  }
  if (entrada && entrada.partes && entrada.nota) abertura += ` ${entrada.nota}`;
  texto.push(B.corpo(`${abertura} ${fonte ? `Fonte: ${fonte}.` : 'Fonte: dados fornecidos pelo autor do relatório.'} `
    + (descr.length ? `As análises usam ${descr.length === 1 ? 'a variável' : 'as variáveis'} ${descr.length > 1 ? `${descr.slice(0, -1).join(', ')} e ${descr[descr.length - 1]}` : descr[0]}${usadas.length > 14 ? ', entre outras' : ''}.` : '')));
  if (entrada && entrada.nota) texto.push(B.corpo(entrada.nota));

  // Métodos
  texto.push(B.titulo('Métodos', 1));
  const porTipo = new Map();
  for (const { r } of porAnalise) {
    if (!porTipo.has(r.tipo)) porTipo.set(r.tipo, []);
    const lista = porTipo.get(r.tipo);
    for (const [frase, chaves] of metodosDoResultado(r)) if (!lista.some((x) => x[0] === frase)) lista.push([frase, chaves]);
  }
  const frasesMetodo = [];
  for (const tipo of ['descrever', 'inferencia', 'raiz', 'mqo', 'arima', 'var']) {
    const itens = (porTipo.get(tipo) || []).map(([frase, chaves]) => {
      const refs = chaves.map((k) => METODOS[k]).filter(Boolean);
      refs.forEach(juntaRef);
      return `${aArtigo(frase)}${refs.length ? ` (${refs.map((e) => citacao(e, false).slice(1, -1)).join('; ')})` : ''}`;
    });
    if (!itens.length) continue;
    const sep = itens.some((i) => i.includes(',')) ? '; ' : ', ';
    frasesMetodo.push(`${SUJEITO[tipo]} ${itens.length > 1 ? `${itens.slice(0, -1).join(sep)}${sep.trim() === ';' ? '; e' : ' e'} ${itens[itens.length - 1]}` : itens[0]}.`);
  }
  if (frasesMetodo.length) {
    texto.push(B.corpo(frasesMetodo.join(' ')));
    texto.push(B.corpo('As interpretações e a avaliação da qualidade da amostra resultam de regras explícitas aplicadas aos resultados de cada teste, '
      + 'e todos os números citados foram calculados pelo motor da aplicação. Os níveis de significância seguem a convenção de 5%, salvo indicação em contrário.'));
  }

  // Resultados
  texto.push(B.titulo('Resultados', 1));
  for (const { h, r, tabs, figs } of porAnalise) {
    texto.push(B.titulo(capTitulo(r.titulo), 2));
    if (h.espec) texto.push(B.corpo(`Especificação: ${h.espec.replace(/ · /g, '; ')}.`.replace(/\.\.$/, '.')));
    const L = r.leitura || {};
    if (L.sintese) texto.push(B.corpo(L.sintese));
    for (const s of L.seccoes || []) {
      if (/^Como ler$/.test(s.titulo)) continue;
      texto.push(B.titulo(s.titulo, 3));
      for (const p of s.paragrafos || []) texto.push(B.corpo(p));
    }
    if ((L.qualidade || []).length) {
      texto.push(B.titulo('Qualidade da amostra e dos pressupostos', 3));
      for (const q of L.qualidade) texto.push(B.corpo([B.run(`${q.titulo}${/[.?!]$/.test(q.titulo) ? '' : '.'} `, { bold: true }), B.run(q.texto)]));
    }
    const remissao = [];
    if (tabs.length) remissao.push(`${tabs.length === 1 ? 'na Tabela' : 'nas Tabelas'} ${sequencia(tabs)}, no Anexo A`);
    if (figs.length) remissao.push(`${figs.length === 1 ? 'na Figura' : 'nas Figuras'} ${sequencia(figs)}, no Anexo B`);
    if (remissao.length) texto.push(B.corpo(`Os resultados completos estão ${remissao.join(', e ')}.`));
  }

  // Enquadramento na literatura
  if (opcoes.estudos && estudos && estudos.length) {
    const escolhidos = new Map();
    for (const { r } of porAnalise) {
      const temas = temasDe(variaveisDoResultado(r), r0.colunas || [], rotulos);
      for (const x of escolherEstudos(estudos, { temas, metodo: r.tipo, pais: entrada && entrada.pais, maximo: 6 })) {
        if (!escolhidos.has(x.e.id)) escolhidos.set(x.e.id, x);
      }
    }
    if (escolhidos.size) {
      texto.push(B.titulo('Enquadramento na literatura', 1));
      const lista = [...escolhidos.values()];
      const temasTodos = [...new Set(lista.flatMap((x) => x.comuns))].map((t) => TEMAS[t]);
      const t4 = temasTodos.slice(0, 4);
      texto.push(B.corpo(`A literatura empírica sobre ${t4.length > 1 ? `${t4.slice(0, -1).join(', ')} e ${t4[t4.length - 1]}` : t4[0]} oferece pontos de comparação para os resultados deste relatório. `
        + 'Os estudos seguintes foram escolhidos na base verificada do Beta por partilharem os temas e, quando possível, o tipo de modelo das análises feitas; '
        + 'as diferenças de período, de frequência dos dados e de método devem ser tidas em conta na comparação.'));
      const grupos = [['Angola', (e) => e.regiao === 'Angola'],
        ['África Subsariana e outros exportadores de petróleo', (e) => ['África Subsariana', 'África', 'Exportadores de petróleo'].includes(e.regiao)],
        ['Outras geografias', () => true]];
      const usados = new Set();
      for (const [nome, filtro] of grupos) {
        const sel = lista.filter((x) => !usados.has(x.e.id) && filtro(x.e));
        if (!sel.length) continue;
        texto.push(B.titulo(nome, 3));
        for (const { e } of sel) {
          usados.add(e.id);
          juntaRef(e);
          const periodo = /^\d{4}–\d{4}$/.test(e.periodo || '') ? `, de ${e.periodo.replace('–', ' a ')}` : e.periodo ? `, ${minuscula(e.periodo)}` : '';
          texto.push(B.corpo(`Segundo ${citacao(e, true)}, ${minuscula(e.conclusao)} Âmbito: ${e.geografia}${periodo}. Método: ${minuscula(e.metodo)}.`));
        }
      }
    }
  }

  // Referências
  const refs = ordenarReferencias([...referencias.values()]);
  const final = [B.quebra(), B.titulo('Referências', 1), ...refs.map(B.referencia)];

  // Anexos
  const anexos = [];
  if (anexoA.length) {
    anexos.push(B.quebra(), B.titulo('Anexo A', 1),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto', after: 120 }, children: [B.run('Tabelas', { bold: true })] }), ...anexoA);
  }
  if (anexoB.length) {
    anexos.push(B.quebra(), B.titulo('Anexo B', 1),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { line: 480, lineRule: 'auto', after: 120 }, children: [B.run('Figuras', { bold: true })] }), ...anexoB);
  }

  progresso('A montar o documento Word');
  const doc = new Document({
    creator: opcoes.autor || 'Beta, Data Kapital', title: tituloRel, description: 'Relatório gerado pelo Beta, da Data Kapital.',
    styles: {
      default: {
        document: { run: { font: 'Calibri', size: 22 }, paragraph: { spacing: { line: 480, lineRule: 'auto' } } },
        heading1: { run: { font: 'Calibri', size: 22, bold: true, color: '000000' }, paragraph: { alignment: AlignmentType.CENTER, spacing: { before: 240, after: 0, line: 480, lineRule: 'auto' }, keepNext: true } },
        heading2: { run: { font: 'Calibri', size: 22, bold: true, color: '000000' }, paragraph: { spacing: { before: 240, after: 0, line: 480, lineRule: 'auto' }, keepNext: true } },
        heading3: { run: { font: 'Calibri', size: 22, bold: true, italics: true, color: '000000' }, paragraph: { spacing: { before: 120, after: 0, line: 480, lineRule: 'auto' }, keepNext: true } },
      },
    },
    sections: [{
      properties: { page: { margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [B.run('', { children: [PageNumber.CURRENT] })] })] }) },
      children: [...rosto, ...texto, ...final, ...anexos],
    }],
  });
  const blob = await Packer.toBlob(doc);
  return { blob, tabelas: nTab, figuras: nFig, referencias: refs.length };
}
