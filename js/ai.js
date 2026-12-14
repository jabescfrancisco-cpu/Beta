// Assistente Beta: escolhe o caminho (Claude do artefacto ou servidor da DK), conversa e confere os números.
import { CONFIG } from './config.js';
import { regras } from './copiloto-regras.js';
import { esc } from './formato.js';

export const IA = { provedor: null, sample: null, ferramentas: false, maxFerramentas: 0, pedidos: 0 };

export async function detectarIA() {
  if (CONFIG.copilotoEndpoint) {
    Object.assign(IA, { provedor: 'servidor', ferramentas: true, maxFerramentas: 16 });
    return IA;
  }
  const c = window.claude;
  if (c && typeof c.use === 'function') {
    try {
      const s = await c.use('sample');
      if (s) {
        IA.sample = s;
        IA.provedor = 'artefacto';
        try {
          const lim = await s.limits();
          IA.ferramentas = !!(lim && lim.tools);
          IA.maxFerramentas = (lim && lim.tools && lim.tools.maxCount) || 0;
        } catch { IA.ferramentas = false; }
      }
    } catch { /* sem copiloto nesta vista */ }
  }
  return IA;
}

// turnos: [{role, content}] a terminar num turno do utilizador.
export async function perguntarIA({ modo, contexto, turnos, ferramentas, onTexto, signal, tarefa }) {
  if (!IA.provedor) throw { code: 'indisponivel', message: 'Assistente indisponível.' };
  if (IA.pedidos >= CONFIG.limitePedidosSessao) throw { code: 'limite', message: 'Limite de pedidos da sessão atingido.' };
  IA.pedidos += 1;
  const instrucoes = `${regras(modo)}\n\n${contexto}`;
  if (IA.provedor === 'artefacto') {
    const entrada = [{ role: 'user', content: instrucoes }, ...turnos];
    const opcoes = { onText: ({ text }) => onTexto && onTexto(text), signal, cache: false, modelTier: tarefa === 'redigir' ? 'complex' : 'default' };
    if (ferramentas && ferramentas.length && IA.ferramentas) opcoes.tools = ferramentas.slice(0, IA.maxFerramentas || ferramentas.length);
    const r = await IA.sample(entrada, opcoes);
    return { texto: r.text, cortado: !!r.truncated };
  }
  return perguntarServidor({ modo, contexto, turnos, ferramentas, onTexto, signal, tarefa });
}

async function perguntarServidor({ modo, contexto, turnos, ferramentas, onTexto, signal, tarefa }) {
  const mensagens = turnos.map((t) => ({ role: t.role, content: t.content }));
  let acumulado = '';
  for (let ronda = 0; ronda < 5; ronda++) {
    let resp;
    try {
      resp = await fetch(CONFIG.copilotoEndpoint, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal,
        body: JSON.stringify({ modo, tarefa, contexto, messages: mensagens, ferramentas: !!(ferramentas && ferramentas.length) }),
      });
    } catch (e) {
      if (signal && signal.aborted) throw { code: 'cancelled', message: 'Cancelado.', text: acumulado };
      throw { code: 'upstream_error', message: 'Sem ligação ao servidor do assistente.', text: acumulado };
    }
    const dados = await resp.json().catch(() => ({}));
    if (!resp.ok) throw { code: resp.status === 429 ? 'rate_limited' : 'upstream_error', message: dados.erro || 'O servidor do assistente falhou.', text: acumulado };
    const blocos = dados.content || [];
    const texto = blocos.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (texto) { acumulado += (acumulado ? '\n\n' : '') + texto; onTexto && onTexto(acumulado); }
    const usos = blocos.filter((b) => b.type === 'tool_use');
    if (dados.stop_reason !== 'tool_use' || !usos.length) return { texto: acumulado, cortado: dados.stop_reason === 'max_tokens' };
    mensagens.push({ role: 'assistant', content: blocos });
    const resultados = [];
    for (const u of usos) {
      const f = (ferramentas || []).find((x) => x.name === u.name);
      let saida;
      try { saida = f ? await f.execute(u.input || {}, { signal }) : 'Error: ferramenta desconhecida'; } catch (e) { saida = 'Error: ' + ((e && e.message) || e); }
      resultados.push({ type: 'tool_result', tool_use_id: u.id, content: (typeof saida === 'string' ? saida : JSON.stringify(saida)).slice(0, 30000) });
    }
    mensagens.push({ role: 'user', content: resultados });
  }
  return { texto: acumulado, cortado: true };
}

// ------------------------------------------------------------ verificação
const IGNORAR = [
  /\b(?:S?ARIMA|ARMA|VARMA|VAR|VECM|GARCH|AR|MA|I)\s*\(\s*\d+(?:\s*,\s*\d+)*\s*\)/g,
  /\(?\bt\s*[−–-]\s*\d+\)?/g,
  /\b(?:HC[0-3]|H[01]|R2|L\d+)\b/g,
  /\b(?:Quadro|Figura|Gráfico|Tabela|Passo|Fase|Anexo)\s+[A-B]?\d+\b/gi,
  /\b\d+\.?[ºª]/g,
  /\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)/g,
  /\(\s*\d+\s*,\s+\d+\s*\)/g,
  /[\p{L}_][\p{L}\p{N}_]*\d[\p{L}\p{N}_]*/gu,
];
const NUMERO = /(?<![\p{L}\p{N}_,.])[-−]?\d{1,3}(?:[   .]\d{3})+(?:,\d+)?(?![\p{N}])|(?<![\p{L}\p{N}_,.])[-−]?\d+(?:,\d+)?(?![\p{N}])/gu;
const ESCALA = /^\s*(mil milhões|milhões|milhão|mil)\b/i;
const CONSTANTES = [1, 2, 3, 4, 5, 10, 20, 25, 30, 50, 90, 95, 99, 100, 0.001, 0.01, 0.05, 0.1, 0.5, 1.5, 2.5, 1.96];

function interpretar(token) {
  let t = token.replace(/[−]/g, '-').replace(/[   ]/g, '');
  if (/\.\d{3}/.test(t) && !/\.\d{1,2}$/.test(t)) t = t.replace(/\./g, '');
  const partes = t.split(',');
  return { x: Number(partes.join('.')), casas: partes[1] ? partes[1].length : 0 };
}

function confere(x, casas, fator, permitidos) {
  const tol = (casas > 0 ? 0.5 * Math.pow(10, -casas) : 0.5) * fator * 1.0001;
  for (const v of permitidos) {
    const cands = [v, v * 100, -v, -v * 100];
    for (const w of cands) {
      if (Math.abs(x - w) <= tol) return true;
      if (casas === 0 && fator === 1 && Math.abs(w) >= 1000 && Math.abs(x - w) / Math.abs(w) < 5e-4) return true;
    }
  }
  return false;
}

export function analisarNumeros(texto, permitidos) {
  const mascara = new Uint8Array(texto.length);
  for (const re of IGNORAR) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(texto))) for (let i = m.index; i < m.index + m[0].length; i++) mascara[i] = 1;
  }
  const lista = [];
  NUMERO.lastIndex = 0;
  let m;
  while ((m = NUMERO.exec(texto))) {
    const ini = m.index, fim = ini + m[0].length;
    if (mascara[ini] || mascara[fim - 1]) continue;
    const { x, casas } = interpretar(m[0]);
    if (!Number.isFinite(x)) continue;
    const resto = texto.slice(fim, fim + 14);
    const esc = ESCALA.exec(resto);
    const fator = esc ? ({ 'mil milhões': 1e9, 'milhões': 1e6, 'milhão': 1e6, 'mil': 1e3 })[esc[1].toLowerCase()] : 1;
    const valor = x * fator;
    const trivial = fator === 1 && casas === 0 && Number.isInteger(x) && Math.abs(x) <= 12;
    const ok = trivial || (fator === 1 && CONSTANTES.includes(Math.abs(x))) || confere(valor, casas, fator, permitidos)
      || (fator !== 1 && confere(x, casas, 1, permitidos));
    lista.push({ ini, fim, ok, token: m[0] });
  }
  return lista;
}

function inline(s) {
  return s.replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
}

// Converte o texto da IA (markdown simples) em HTML seguro, marcando os números que o motor não confirma.
// Com permitidos = null (durante a escrita), não marca nada.
export function textoParaHtml(texto, permitidos) {
  const numeros = permitidos ? analisarNumeros(texto, permitidos) : [];
  let html = '', pos = 0;
  for (const n of numeros) {
    html += esc(texto.slice(pos, n.ini));
    html += n.ok ? esc(n.token) : `<mark class="nverif" title="Número não encontrado nos resultados do motor">${esc(n.token)}</mark>`;
    pos = n.fim;
  }
  html += esc(texto.slice(pos));
  const blocos = [];
  let lista = null;
  const fechar = () => { if (lista) { blocos.push(`<${lista.tag}>${lista.itens.map((i) => `<li>${inline(i)}</li>`).join('')}</${lista.tag}>`); lista = null; } };
  for (const linha of html.split('\n')) {
    const l = linha.trim();
    let mm;
    if (!l) { fechar(); continue; }
    if ((mm = /^#{1,6}\s+(.*)$/.exec(l))) { fechar(); blocos.push(`<h4>${inline(mm[1])}</h4>`); continue; }
    if ((mm = /^(?:[-*•])\s+(.*)$/.exec(l))) { if (!lista || lista.tag !== 'ul') { fechar(); lista = { tag: 'ul', itens: [] }; } lista.itens.push(mm[1]); continue; }
    if ((mm = /^\d+[.)]\s+(.*)$/.exec(l))) { if (!lista || lista.tag !== 'ol') { fechar(); lista = { tag: 'ol', itens: [] }; } lista.itens.push(mm[1]); continue; }
    fechar();
    const ult = blocos[blocos.length - 1];
    if (ult && ult.startsWith('<p>') && !linha.startsWith(' ') && !/[.:!?]$/.test(ult.replace(/<\/p>$/, ''))) blocos[blocos.length - 1] = ult.replace(/<\/p>$/, ' ' + inline(l) + '</p>');
    else blocos.push(`<p>${inline(l)}</p>`);
  }
  fechar();
  const suspeitos = numeros.filter((n) => !n.ok).length;
  return { html: blocos.join(''), total: numeros.length, suspeitos };
}
