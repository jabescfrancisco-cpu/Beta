// Gráficos em SVG no padrão Data Kapital: série em foco em verde-petróleo, contraste a laranja,
// grelha discreta, rótulos directos e fonte sempre à vista.
import { esc, fmtNum } from './formato.js';

const COR = ['var(--c-foco)', 'var(--c-contraste)', 'var(--c-azul)', 'var(--c-ref)'];
const LARG_DIGITO = 6.4; // largura média de um carácter a 11 px, em píxeis

function escala(d0, d1, r0, r1) {
  const k = (r1 - r0) / ((d1 - d0) || 1);
  return (v) => r0 + (v - d0) * k;
}

const valido = (v) => v !== null && v !== undefined && Number.isFinite(v);

function limites(listas) {
  let lo = Infinity, hi = -Infinity;
  for (const a of listas) for (const v of a) if (valido(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  if (!Number.isFinite(lo)) return [0, 1];
  if (lo === hi) return [lo - 1, hi + 1];
  return [lo, hi];
}

function marcas(lo, hi, n = 5) {
  const span = hi - lo;
  const base = Math.pow(10, Math.floor(Math.log10(span / n)));
  const err = span / n / base;
  const passo = base * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1);
  const a = Math.floor(lo / passo) * passo, b = Math.ceil(hi / passo) * passo;
  const out = [];
  for (let v = a; v <= b + passo / 2; v += passo) out.push(Number(v.toPrecision(12)));
  return { valores: out, casas: Math.max(0, Math.min(4, -Math.floor(Math.log10(passo)))) };
}

function fmtEixo(v, casas) {
  if (Math.abs(v) >= 1e10) return v.toExponential(1).replace('.', ',');
  return fmtNum(v, Math.abs(v) >= 1000 ? 0 : casas);
}

// Valor no fim de uma linha: as casas habituais, sem exagerar nas grandes grandezas.
function fmtRotulo(v) {
  if (Math.abs(v) >= 1e10) return v.toExponential(2).replace('.', ',');
  return fmtNum(v);
}

function margemEsq(tk, minimo = 34) {
  const maior = Math.max(...tk.valores.map((v) => fmtEixo(v, tk.casas).length));
  return Math.max(minimo, Math.round(maior * LARG_DIGITO) + 14);
}

function cortar(texto, max) {
  return texto.length > max ? texto.slice(0, Math.max(1, max - 1)) + '…' : texto;
}

function caminho(px, py, valores) {
  let d = '', ligado = false;
  valores.forEach((v, i) => {
    if (!valido(v)) { ligado = false; return; }
    d += (ligado ? 'L' : 'M') + px(i).toFixed(1) + ' ' + py(v).toFixed(1);
    ligado = true;
  });
  return d;
}

function eixoX(rotulos, px, y, larguraUtil) {
  const n = rotulos.length;
  if (!n) return '';
  const maior = Math.max(...rotulos.map((r) => String(r).length));
  const cabe = Math.max(2, Math.floor(larguraUtil / (maior * LARG_DIGITO + 18)));
  const passo = Math.max(1, Math.ceil(n / cabe));
  let s = '';
  for (let i = 0; i < n - 1; i += passo) {
    if (n - 1 - i < passo * 0.6 && i !== 0) continue;
    s += `<text x="${px(i).toFixed(1)}" y="${y}" text-anchor="middle" class="g-eixo">${esc(rotulos[i])}</text>`;
  }
  s += `<text x="${px(n - 1).toFixed(1)}" y="${y}" text-anchor="middle" class="g-eixo">${esc(rotulos[n - 1])}</text>`;
  return s;
}

function grelhaY(tk, py, x0, x1, classe = 'g-eixo') {
  return tk.valores.map((v) => `<line x1="${x0}" x2="${x1}" y1="${py(v).toFixed(1)}" y2="${py(v).toFixed(1)}" class="${v === 0 ? 'g-zero' : 'g-grelha'}"/>`
    + `<text x="${x0 - 7}" y="${(py(v) + 4).toFixed(1)}" text-anchor="end" class="${classe}">${esc(fmtEixo(v, tk.casas))}</text>`).join('');
}

function afastar(itens, minimo = 15) {
  itens.sort((a, b) => a.y - b.y);
  for (let i = 1; i < itens.length; i++) if (itens[i].y - itens[i - 1].y < minimo) itens[i].y = itens[i - 1].y + minimo;
  return itens;
}

function linhas(spec, W) {
  const series = spec.series.filter((s) => s.valores.some(valido));
  const estreito = W < 520;
  const H = estreito ? 240 : 290;
  const [lo, hi] = limites(series.map((s) => s.valores));
  const tk = marcas(lo, hi);
  const ultimos = series.map((se) => {
    let u = se.valores.length - 1;
    while (u > 0 && !valido(se.valores[u])) u--;
    return u;
  });
  const textos = series.map((se, k) => (estreito ? fmtRotulo(se.valores[ultimos[k]]) : se.nome));
  const larguraRot = Math.max(...textos.map((t) => t.length), ...series.map((se, k) => fmtRotulo(se.valores[ultimos[k]]).length));
  const mr = Math.min(W * 0.34, Math.max(56, Math.round(larguraRot * 6.9) + 14));
  const maxCar = Math.floor((mr - 12) / 6.9);
  const m = { t: 14, r: mr, b: 30, l: margemEsq(tk) };
  const n = spec.x.length;
  const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], H - m.b, m.t);
  const px = escala(0, Math.max(1, n - 1), m.l, W - m.r);
  let s = grelhaY(tk, py, m.l, W - m.r) + eixoX(spec.x, px, H - 8, W - m.l - m.r);
  const rot = [];
  series.forEach((se, k) => {
    const cor = COR[k % COR.length];
    s += `<path d="${caminho(px, py, se.valores)}" fill="none" style="stroke:${cor}" stroke-width="${k === 0 ? 2.6 : 2}"${se.tracejado ? ' stroke-dasharray="6 4"' : ''} stroke-linejoin="round"/>`;
    const v = se.valores[ultimos[k]];
    if (valido(v)) rot.push({ y: py(v), x: px(ultimos[k]), texto: cortar(textos[k], maxCar), valor: cortar(fmtRotulo(v), maxCar), cor });
  });
  for (const r of afastar(rot, estreito ? 15 : 30)) {
    s += `<circle cx="${r.x.toFixed(1)}" cy="${r.y.toFixed(1)}" r="3" style="fill:${r.cor}"/>`;
    s += `<text x="${(W - m.r + 8).toFixed(1)}" y="${(r.y + 4).toFixed(1)}" class="g-rotulo" style="fill:${r.cor}">${esc(r.texto)}</text>`;
    if (!estreito) s += `<text x="${(W - m.r + 8).toFixed(1)}" y="${(r.y + 17).toFixed(1)}" class="g-eixo">${esc(r.valor)}</text>`;
  }
  return { svg: s, H };
}

function multiplos(spec, W) {
  const hp = 150, gap = 18;
  let s = '', y0 = 0;
  for (const se of spec.series) {
    const tk = marcas(...limites([se.valores]), 3);
    const m = { t: 22, r: 20, b: 26, l: margemEsq(tk) };
    const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], y0 + hp - m.b, y0 + m.t);
    const px = escala(0, Math.max(1, spec.x.length - 1), m.l, W - m.r);
    s += `<text x="${m.l}" y="${y0 + 13}" class="g-titulo-painel">${esc(se.nome)}</text>`;
    s += grelhaY(tk, py, m.l, W - m.r) + eixoX(spec.x, px, y0 + hp - 6, W - m.l - m.r);
    s += `<path d="${caminho(px, py, se.valores)}" fill="none" style="stroke:${COR[0]}" stroke-width="2.2" stroke-linejoin="round"/>`;
    y0 += hp + gap;
  }
  return { svg: s, H: y0 - gap + 4 };
}

function barras(spec, W) {
  const H = 220;
  const n = spec.valores.length;
  const faixa = valido(spec.faixa) ? [spec.faixa, -spec.faixa] : [];
  const tk = marcas(...limites([spec.valores, [0], faixa]), 4);
  const m = { t: 12, r: 20, b: 30, l: margemEsq(tk) };
  const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], H - m.b, m.t);
  const larg = (W - m.l - m.r) / Math.max(1, n);
  const px = (i) => m.l + larg * (i + 0.5);
  let s = grelhaY(tk, py, m.l, W - m.r) + eixoX(spec.x, px, H - 8, W - m.l - m.r);
  const zero = py(0);
  spec.valores.forEach((v, i) => {
    if (!valido(v)) return;
    const y = Math.min(py(v), zero), h = Math.abs(py(v) - zero);
    s += `<rect x="${(px(i) - larg * 0.35).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, larg * 0.7).toFixed(1)}" height="${Math.max(0.5, h).toFixed(1)}" style="fill:${v >= 0 ? COR[0] : COR[1]}" opacity="0.8"/>`;
  });
  if (valido(spec.faixa)) {
    for (const b of [spec.faixa, -spec.faixa]) {
      if (b < tk.valores[0] || b > tk.valores[tk.valores.length - 1]) continue;
      s += `<line x1="${m.l}" x2="${W - m.r}" y1="${py(b).toFixed(1)}" y2="${py(b).toFixed(1)}" style="stroke:var(--c-contraste)" stroke-dasharray="5 4" stroke-width="1.3"/>`;
    }
  }
  return { svg: s, H };
}

function leque(spec, W) {
  const H = spec.pequeno ? 210 : 280;
  const nh = spec.historico.length, nf = spec.previsao.length, n = nh + nf;
  const rot = [...spec.x, ...spec.x_prev];
  const tk = marcas(...limites([spec.historico, spec.inf, spec.sup]), spec.pequeno ? 4 : 5);
  const vf = spec.previsao[nf - 1];
  const m = { t: 18, r: Math.max(48, Math.round(fmtRotulo(vf).length * 6.9) + 16), b: 30, l: margemEsq(tk) };
  const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], H - m.b, m.t);
  const px = escala(0, Math.max(1, n - 1), m.l, W - m.r);
  let s = grelhaY(tk, py, m.l, W - m.r) + eixoX(rot, px, H - 8, W - m.l - m.r);
  const ini = nh - 1;
  const ultH = spec.historico[ini];
  const sup = [ultH, ...spec.sup], inf = [ultH, ...spec.inf];
  let banda = '';
  sup.forEach((v, j) => { banda += (j ? 'L' : 'M') + px(ini + j).toFixed(1) + ' ' + py(v).toFixed(1); });
  for (let j = inf.length - 1; j >= 0; j--) banda += 'L' + px(ini + j).toFixed(1) + ' ' + py(inf[j]).toFixed(1);
  s += `<path d="${banda}Z" style="fill:var(--c-foco)" opacity="0.16"/>`;
  s += `<line x1="${px(ini).toFixed(1)}" x2="${px(ini).toFixed(1)}" y1="${m.t}" y2="${H - m.b}" class="g-divisoria"/>`;
  s += `<text x="${(px(ini) + 6).toFixed(1)}" y="${m.t + 10}" class="g-eixo">Previsão</text>`;
  s += `<path d="${caminho(px, py, spec.historico)}" fill="none" style="stroke:var(--c-foco)" stroke-width="2.4" stroke-linejoin="round"/>`;
  const prev = [ultH, ...spec.previsao];
  s += `<path d="${prev.map((v, j) => (j ? 'L' : 'M') + px(ini + j).toFixed(1) + ' ' + py(v).toFixed(1)).join('')}" fill="none" style="stroke:var(--c-foco)" stroke-width="2.4" stroke-dasharray="6 4"/>`;
  s += `<circle cx="${px(n - 1).toFixed(1)}" cy="${py(vf).toFixed(1)}" r="3.5" style="fill:var(--c-foco)"/>`;
  s += `<text x="${(W - m.r + 8).toFixed(1)}" y="${(py(vf) + 4).toFixed(1)}" class="g-rotulo" style="fill:var(--c-foco)">${esc(fmtRotulo(vf))}</text>`;
  return { svg: s, H };
}

function irf(spec, W) {
  const k = spec.variaveis.length;
  const esq = 4, topo = 26;
  const cw = (W - esq) / k;
  const ch = k <= 3 ? 132 : 108;
  let s = '';
  spec.variaveis.forEach((v, j) => {
    s += `<text x="${(esq + cw * j + cw / 2).toFixed(1)}" y="14" text-anchor="middle" class="g-titulo-painel">${esc(cortar('Choque em ' + v, Math.floor(cw / 7)))}</text>`;
  });
  spec.respostas.forEach((r) => {
    const i = spec.variaveis.indexOf(r.resposta), j = spec.variaveis.indexOf(r.choque);
    const x0 = esq + cw * j, y0 = topo + ch * i;
    const tk = marcas(...limites([r.inf, r.sup, [0]]), 3);
    const maior = Math.max(...tk.valores.map((v) => fmtEixo(v, tk.casas).length));
    const m = { t: 22, r: 8, b: 14, l: Math.max(30, Math.round(maior * 5.8) + 10) };
    const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], y0 + ch - m.b, y0 + m.t);
    const px = escala(0, r.valores.length - 1, x0 + m.l, x0 + cw - m.r);
    s += `<text x="${(x0 + m.l).toFixed(1)}" y="${(y0 + 13).toFixed(1)}" class="g-eixo">${esc(cortar('Resposta de ' + r.resposta, Math.floor((cw - m.l) / 6)))}</text>`;
    s += grelhaY(tk, py, x0 + m.l, x0 + cw - m.r, 'g-eixo g-mini');
    let banda = '';
    r.sup.forEach((v, h) => { banda += (h ? 'L' : 'M') + px(h).toFixed(1) + ' ' + py(v).toFixed(1); });
    for (let h = r.inf.length - 1; h >= 0; h--) banda += 'L' + px(h).toFixed(1) + ' ' + py(r.inf[h]).toFixed(1);
    s += `<path d="${banda}Z" style="fill:var(--c-foco)" opacity="0.16"/>`;
    s += `<path d="${caminho(px, py, r.valores)}" fill="none" style="stroke:var(--c-foco)" stroke-width="2"/>`;
  });
  return { svg: s, H: topo + ch * k + 6 };
}

// Rótulos do eixo horizontal numérico, um em cada k quando os números são longos e não cabem lado a lado.
function eixoNumX(tk, px, y) {
  const rot = tk.valores.map((v) => fmtEixo(v, tk.casas));
  const larg = Math.max(...rot.map((t) => t.length)) * LARG_DIGITO + 14;
  const passo = tk.valores.length > 1 ? Math.abs(px(tk.valores[1]) - px(tk.valores[0])) : Infinity;
  const k = Math.max(1, Math.ceil(larg / passo));
  return tk.valores.map((v, i) => (i % k ? '' : `<text x="${px(v).toFixed(1)}" y="${y}" text-anchor="middle" class="g-eixo">${esc(rot[i])}</text>`)).join('');
}

function histograma(spec, W) {
  const H = 230;
  const cl = spec.classes || [];
  if (!cl.length) return { svg: '', H: 40 };
  const lo = cl[0].de, hi = cl[cl.length - 1].ate;
  const tkx = marcas(lo, hi, W < 520 ? 4 : 6);
  const tky = marcas(0, Math.max(...cl.map((c) => c.n), 1), 4);
  const ultimoX = fmtEixo(tkx.valores[tkx.valores.length - 1], tkx.casas);
  const m = { t: 22, r: Math.max(16, Math.round(ultimoX.length * LARG_DIGITO / 2) + 6), b: 30, l: margemEsq(tky) };
  const px = escala(tkx.valores[0], tkx.valores[tkx.valores.length - 1], m.l, W - m.r);
  const py = escala(0, tky.valores[tky.valores.length - 1], H - m.b, m.t);
  let s = grelhaY(tky, py, m.l, W - m.r) + eixoNumX(tkx, px, H - 8);
  for (const c of cl) {
    const x0 = px(c.de), x1 = px(c.ate);
    s += `<rect x="${(x0 + 0.5).toFixed(1)}" y="${py(c.n).toFixed(1)}" width="${Math.max(0.5, x1 - x0 - 1).toFixed(1)}" height="${(py(0) - py(c.n)).toFixed(1)}" style="fill:var(--c-foco)" opacity="0.75"/>`;
  }
  (spec.referencias || []).forEach((r, i) => {
    if (!valido(r.valor)) return;
    const x = px(r.valor);
    if (x < m.l - 1 || x > W - m.r + 1) return;
    const cor = i === 0 ? 'var(--c-contraste)' : 'var(--c-azul)';
    s += `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${m.t - 6}" y2="${H - m.b}" style="stroke:${cor}" stroke-width="1.6" stroke-dasharray="4 3"/>`;
    s += `<text x="${(x + 4).toFixed(1)}" y="${m.t - 9 + i * 12}" class="g-rotulo" style="fill:${cor}">${esc(r.rotulo)} ${esc(fmtRotulo(r.valor))}</text>`;
  });
  return { svg: s, H };
}

// Grelha vertical com os valores no eixo de baixo, para os gráficos horizontais.
function grelhaX(tk, px, y0, y1) {
  return tk.valores.map((v) => `<line x1="${px(v).toFixed(1)}" x2="${px(v).toFixed(1)}" y1="${y0}" y2="${y1}" class="${v === 0 ? 'g-zero' : 'g-grelha'}"/>`).join('')
    + eixoNumX(tk, px, y1 + 16);
}

// Ordenação das unidades (províncias, municípios): uma barra horizontal por unidade, do valor mais alto para o mais baixo,
// com o valor numa coluna à direita. Uma categoria sem valor («…») separa os mais altos dos mais baixos.
function ranking(spec, W) {
  const cats = (spec.categorias || []).map(String), vals = spec.valores || [];
  const linha = 21;
  const tk = marcas(...limites([vals, [0]]), W < 520 ? 3 : 5);
  const lo = tk.valores[0], hi = tk.valores[tk.valores.length - 1];
  const txtV = vals.map((v) => (valido(v) ? fmtRotulo(v) : ''));
  const maiorRot = Math.min(26, Math.max(4, ...cats.map((c) => c.length)));
  const m = { t: 6, b: 30, l: Math.min(Math.round(W * 0.36), Math.round(maiorRot * LARG_DIGITO) + 14),
    r: Math.max(48, Math.round(Math.max(...txtV.map((t) => t.length)) * LARG_DIGITO) + 16) };
  const H = m.t + cats.length * linha + m.b;
  const px = escala(lo, hi, m.l, W - m.r);
  const zero = px(Math.min(Math.max(0, lo), hi));
  let s = grelhaX(tk, px, m.t, H - m.b);
  cats.forEach((c, i) => {
    const y = m.t + i * linha, v = vals[i];
    s += `<text x="${m.l - 8}" y="${(y + linha * 0.7).toFixed(1)}" text-anchor="end" class="g-eixo" style="fill:var(--tinta)">${esc(cortar(c, 26))}</text>`;
    if (!valido(v)) return;
    const x0 = Math.min(px(v), zero), w = Math.abs(px(v) - zero);
    s += `<rect x="${x0.toFixed(1)}" y="${(y + 4).toFixed(1)}" width="${Math.max(1, w).toFixed(1)}" height="${linha - 8}" style="fill:${v >= 0 ? COR[0] : COR[1]}" opacity="0.85"/>`;
    s += `<text x="${W - m.r + 8}" y="${(y + linha * 0.7).toFixed(1)}" class="g-eixo">${esc(txtV[i])}</text>`;
  });
  return { svg: s, H };
}

// Caixas na horizontal, quando há muitos grupos (por exemplo, as províncias): o nome à esquerda e o N à direita.
function caixasH(spec, W) {
  const gs = spec.grupos || [];
  const linha = 24;
  const tk = marcas(...limites([gs.flatMap((g) => [g.min, g.max, ...g.atipicos])]), W < 520 ? 3 : 5);
  const maiorRot = Math.min(24, Math.max(4, ...gs.map((g) => String(g.nome).length)));
  const m = { t: 6, b: 30, r: 60, l: Math.min(Math.round(W * 0.34), Math.round(maiorRot * LARG_DIGITO) + 14) };
  const H = m.t + gs.length * linha + m.b;
  const px = escala(tk.valores[0], tk.valores[tk.valores.length - 1], m.l, W - m.r);
  let s = grelhaX(tk, px, m.t, H - m.b);
  gs.forEach((g, i) => {
    const cy = m.t + i * linha + linha / 2, bh = linha * 0.56;
    s += `<text x="${m.l - 8}" y="${(cy + 4).toFixed(1)}" text-anchor="end" class="g-eixo" style="fill:var(--tinta)">${esc(cortar(String(g.nome), 24))}</text>`;
    s += `<line x1="${px(g.min).toFixed(1)}" x2="${px(g.max).toFixed(1)}" y1="${cy.toFixed(1)}" y2="${cy.toFixed(1)}" style="stroke:var(--tinta2)"/>`;
    for (const v of [g.min, g.max]) s += `<line x1="${px(v).toFixed(1)}" x2="${px(v).toFixed(1)}" y1="${(cy - bh / 4).toFixed(1)}" y2="${(cy + bh / 4).toFixed(1)}" style="stroke:var(--tinta2)"/>`;
    s += `<rect x="${px(g.q1).toFixed(1)}" y="${(cy - bh / 2).toFixed(1)}" width="${Math.max(1, px(g.q3) - px(g.q1)).toFixed(1)}" height="${bh.toFixed(1)}" style="fill:var(--c-foco);stroke:var(--c-foco)" fill-opacity="0.18" stroke-width="1.5"/>`;
    s += `<line x1="${px(g.mediana).toFixed(1)}" x2="${px(g.mediana).toFixed(1)}" y1="${(cy - bh / 2).toFixed(1)}" y2="${(cy + bh / 2).toFixed(1)}" style="stroke:var(--c-foco)" stroke-width="2.6"/>`;
    s += `<path d="M${(px(g.media) - 5).toFixed(1)} ${cy.toFixed(1)}l5 -5 5 5-5 5z" style="fill:var(--c-contraste)"/>`;
    for (const v of g.atipicos) s += `<circle cx="${px(v).toFixed(1)}" cy="${cy.toFixed(1)}" r="3" fill="none" style="stroke:var(--c-contraste)" stroke-width="1.4"/>`;
    s += `<text x="${W - m.r + 8}" y="${(cy + 4).toFixed(1)}" class="g-eixo">N = ${esc(String(g.n))}</text>`;
  });
  return { svg: s, H };
}

function caixas(spec, W) {
  if ((spec.grupos || []).length > 8) return caixasH(spec, W);
  const H = 260;
  const gs = spec.grupos || [];
  const vals = gs.flatMap((g) => [g.min, g.max, ...g.atipicos]);
  const tk = marcas(...limites([vals]), 5);
  const m = { t: 14, r: 16, b: 44, l: margemEsq(tk) };
  const py = escala(tk.valores[0], tk.valores[tk.valores.length - 1], H - m.b, m.t);
  const larg = (W - m.l - m.r) / Math.max(1, gs.length);
  const bw = Math.min(70, larg * 0.45);
  let s = grelhaY(tk, py, m.l, W - m.r);
  gs.forEach((g, i) => {
    const cx = m.l + larg * (i + 0.5);
    s += `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${py(g.max).toFixed(1)}" y2="${py(g.min).toFixed(1)}" style="stroke:var(--tinta2)"/>`;
    for (const v of [g.min, g.max]) s += `<line x1="${(cx - bw / 4).toFixed(1)}" x2="${(cx + bw / 4).toFixed(1)}" y1="${py(v).toFixed(1)}" y2="${py(v).toFixed(1)}" style="stroke:var(--tinta2)"/>`;
    s += `<rect x="${(cx - bw / 2).toFixed(1)}" y="${py(g.q3).toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, py(g.q1) - py(g.q3)).toFixed(1)}" style="fill:var(--c-foco);stroke:var(--c-foco)" fill-opacity="0.18" stroke-width="1.5"/>`;
    s += `<line x1="${(cx - bw / 2).toFixed(1)}" x2="${(cx + bw / 2).toFixed(1)}" y1="${py(g.mediana).toFixed(1)}" y2="${py(g.mediana).toFixed(1)}" style="stroke:var(--c-foco)" stroke-width="2.6"/>`;
    s += `<path d="M${cx.toFixed(1)} ${(py(g.media) - 5).toFixed(1)}l5 5-5 5-5-5z" style="fill:var(--c-contraste)"/>`;
    for (const v of g.atipicos) s += `<circle cx="${cx.toFixed(1)}" cy="${py(v).toFixed(1)}" r="3" fill="none" style="stroke:var(--c-contraste)" stroke-width="1.4"/>`;
    s += `<text x="${cx.toFixed(1)}" y="${H - 24}" text-anchor="middle" class="g-rotulo" style="fill:var(--tinta)">${esc(cortar(g.nome, Math.floor(larg / 7)))}</text>`;
    s += `<text x="${cx.toFixed(1)}" y="${H - 9}" text-anchor="middle" class="g-eixo">N = ${esc(String(g.n))}</text>`;
  });
  return { svg: s, H };
}

function dispersao(spec, W) {
  const H = W < 520 ? 260 : 300;
  const pts = (spec.pontos || []).filter((p) => valido(p[0]) && valido(p[1]));
  const tkx = marcas(...limites([pts.map((p) => p[0])]), W < 520 ? 4 : 6);
  const tky = marcas(...limites([pts.map((p) => p[1])]), 5);
  // margem direita com espaço para metade do último rótulo do eixo horizontal, que fica centrado na marca
  const ultimoX = fmtEixo(tkx.valores[tkx.valores.length - 1], tkx.casas);
  const m = { t: 22, r: Math.max(18, Math.round(ultimoX.length * LARG_DIGITO / 2) + 6), b: 42, l: margemEsq(tky) };
  const x0 = tkx.valores[0], x1 = tkx.valores[tkx.valores.length - 1];
  const y0 = tky.valores[0], y1 = tky.valores[tky.valores.length - 1];
  const px = escala(x0, x1, m.l, W - m.r);
  const py = escala(y0, y1, H - m.b, m.t);
  let s = grelhaY(tky, py, m.l, W - m.r) + eixoNumX(tkx, px, H - 24);
  s += `<text x="${((m.l + W - m.r) / 2).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="g-eixo">${esc(spec.x_nome || '')}</text>`;
  s += `<text x="${m.l}" y="12" class="g-eixo">${esc(spec.y_nome || '')}</text>`;
  if (spec.reta && valido(spec.reta.a) && valido(spec.reta.b)) {
    const f = (x) => spec.reta.a + spec.reta.b * x;
    const clip = (x) => Math.min(Math.max(x, x0), x1);
    const xa = clip(x0), xb = clip(x1);
    s += `<clipPath id="cp${spec._id || 0}"><rect x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}"/></clipPath>`;
    s += `<line clip-path="url(#cp${spec._id || 0})" x1="${px(xa).toFixed(1)}" x2="${px(xb).toFixed(1)}" y1="${py(f(xa)).toFixed(1)}" y2="${py(f(xb)).toFixed(1)}" style="stroke:var(--c-contraste)" stroke-width="2"/>`;
  }
  const rot = Array.isArray(spec.rotulos) ? spec.rotulos : null;
  const idx = (spec.pontos || []).map((p, i) => [p, i]).filter(([p]) => valido(p[0]) && valido(p[1]));
  for (const [p, i] of idx) {
    const dica = `${rot && rot[i] !== undefined ? `${rot[i]}: ` : ''}${fmtNum(p[0])}; ${fmtNum(p[1])}`;
    s += `<circle cx="${px(p[0]).toFixed(1)}" cy="${py(p[1]).toFixed(1)}" r="3.6" style="fill:var(--c-foco)" fill-opacity="0.65"><title>${esc(dica)}</title></circle>`;
  }
  // Num corte transversal, o nome das três unidades mais afastadas da recta fica escrito junto do ponto.
  if (spec.rotular && rot && spec.reta && valido(spec.reta.a) && valido(spec.reta.b)) {
    const longe = idx.map(([p, i]) => [Math.abs(p[1] - (spec.reta.a + spec.reta.b * p[0])), p, i]).sort((a, b) => b[0] - a[0]).slice(0, 3);
    for (const [, p, i] of longe) {
      const x = px(p[0]), dir = x > (m.l + W - m.r) / 2;
      s += `<text x="${(x + (dir ? -7 : 7)).toFixed(1)}" y="${(py(p[1]) - 6).toFixed(1)}" text-anchor="${dir ? 'end' : 'start'}" class="g-eixo" style="fill:var(--tinta)">${esc(cortar(String(rot[i]), 22))}</text>`;
    }
  }
  return { svg: s, H };
}


function estrelas(p) { return !valido(p) ? '' : p < 0.01 ? '***' : p < 0.05 ? '**' : p < 0.1 ? '*' : ''; }

// Mapa de calor da matriz de correlações: verde-petróleo para as positivas, laranja para as negativas.
function matriz(spec, W) {
  const vs = spec.variaveis || [];
  const k = vs.length;
  if (!k) return { svg: '', H: 40 };
  const nomes = (spec.nomes || vs).map((n, i) => `${i + 1}. ${n}`);
  const estreito = W < 560;
  const maxEsq = Math.round(W * (estreito ? 0.44 : 0.38));
  const ml = Math.min(maxEsq, Math.round(Math.max(...nomes.map((t) => t.length)) * 6.7) + 16);
  const cel = Math.max(30, Math.min(78, Math.floor((W - ml - 6) / k)));
  const mt = 24;
  const H = mt + cel * k + 58;
  let s = '';
  vs.forEach((_, j) => { s += `<text x="${(ml + cel * j + cel / 2).toFixed(1)}" y="${mt - 8}" text-anchor="middle" class="g-eixo">${j + 1}</text>`; });
  vs.forEach((_, i) => {
    s += `<text x="${ml - 8}" y="${(mt + cel * i + cel / 2 + 4).toFixed(1)}" text-anchor="end" class="g-nome">${esc(cortar(nomes[i], Math.floor((ml - 12) / 6.6)))}</text>`;
    vs.forEach((__, j) => {
      const x = ml + cel * j, y = mt + cel * i;
      const r = spec.r[i][j];
      if (i === j) {
        s += `<rect x="${x + 1}" y="${y + 1}" width="${cel - 2}" height="${cel - 2}" rx="3" style="fill:var(--faixa)"/>`;
        s += `<text x="${(x + cel / 2).toFixed(1)}" y="${(y + cel / 2 + 4).toFixed(1)}" text-anchor="middle" class="g-eixo">1</text>`;
        return;
      }
      if (!valido(r)) return;
      const forte = Math.abs(r) >= 0.55;
      const cor = r >= 0 ? 'var(--c-foco)' : 'var(--c-contraste)';
      s += `<rect x="${x + 1}" y="${y + 1}" width="${cel - 2}" height="${cel - 2}" rx="3" style="fill:${cor}" fill-opacity="${(0.1 + 0.85 * Math.abs(r)).toFixed(2)}"/>`;
      const p = spec.p && spec.p[i] ? spec.p[i][j] : null;
      const txt = fmtNum(r, 2) + (cel >= 46 ? estrelas(p) : '');
      s += `<text x="${(x + cel / 2).toFixed(1)}" y="${(y + cel / 2 + 4).toFixed(1)}" text-anchor="middle" class="g-cel" style="fill:${forte ? '#10201F' : 'var(--tinta)'}">${esc(txt)}</text>`;
    });
  });
  // legenda: de −1 a +1
  const ly = mt + cel * k + 18, lw = Math.min(260, W - ml - 10), lx = ml;
  const passos = 20;
  for (let q = 0; q < passos; q++) {
    const v = -1 + (2 * (q + 0.5)) / passos;
    s += `<rect x="${(lx + (lw * q) / passos).toFixed(1)}" y="${ly}" width="${(lw / passos + 0.5).toFixed(1)}" height="9" style="fill:${v >= 0 ? 'var(--c-foco)' : 'var(--c-contraste)'}" fill-opacity="${(0.1 + 0.85 * Math.abs(v)).toFixed(2)}"/>`;
  }
  s += `<text x="${lx}" y="${ly + 24}" class="g-eixo">−1</text><text x="${(lx + lw / 2).toFixed(1)}" y="${ly + 24}" text-anchor="middle" class="g-eixo">0</text>`
    + `<text x="${lx + lw}" y="${ly + 24}" text-anchor="end" class="g-eixo">+1</text>`;
  if (lw + 20 < W - ml - 10) s += `<text x="${lx + lw + 14}" y="${ly + 9}" class="g-eixo">N = ${esc(String(spec.n || ''))}; *** p &lt; 0,01; ** p &lt; 0,05; * p &lt; 0,1</text>`;
  return { svg: s, H };
}

// Mini-gráfico de uma série (lista de variáveis).
export function sparkline(valores, w = 76, h = 24) {
  const pts = (valores || []).map((v, i) => [i, v]).filter(([, v]) => valido(v));
  if (pts.length < 2) return '';
  const [lo, hi] = limites([pts.map((p) => p[1])]);
  const px = escala(0, Math.max(1, valores.length - 1), 1.5, w - 3.5);
  const py = escala(lo, hi, h - 2.5, 2.5);
  const d = pts.map(([i, v]) => `${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(' ');
  const [li, lv] = pts[pts.length - 1];
  return `<svg viewBox="0 0 ${w} ${h}" aria-hidden="true" focusable="false"><polyline points="${d}"/><circle cx="${px(li).toFixed(1)}" cy="${py(lv).toFixed(1)}" r="2"/></svg>`;
}

const TIPOS = { linhas: (sp, W) => (sp.separar && sp.series.length > 1 ? multiplos(sp, W) : linhas(sp, W)), barras, leque, irf, histograma, caixas, dispersao, matriz, ranking };

let contadorGraficos = 0;

export function desenhar(el, spec) {
  if (spec._id === undefined) spec._id = ++contadorGraficos;
  const alvo = el.querySelector('.fig-svg');
  const fn = TIPOS[spec.tipo];
  if (!fn || !alvo) return;
  const pintar = () => {
    const W = Math.max(280, Math.round(alvo.clientWidth || 640));
    try {
      const { svg, H } = fn(spec, W);
      alvo.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(spec.titulo || 'Gráfico')}">${svg}</svg>`;
    } catch {
      alvo.textContent = 'Não foi possível desenhar este gráfico.';
    }
  };
  pintar();
  if (el._ro) el._ro.disconnect();
  let ultimaLargura = alvo.clientWidth;
  el._ro = new ResizeObserver(() => {
    if (Math.abs(alvo.clientWidth - ultimaLargura) > 4) { ultimaLargura = alvo.clientWidth; pintar(); }
  });
  el._ro.observe(alvo);
}

export function figuraHtml(spec, i, larga = false) {
  const fonte = spec.fonte ? `Fonte: ${esc(spec.fonte)}. Cálculos Data Kapital.` : 'Cálculos Data Kapital.';
  return `<figure class="figura${larga ? ' larga' : ''}" data-graf="${i}">
    <figcaption class="fig-titulo">${esc(spec.titulo || '')}</figcaption>
    <div class="fig-svg"></div>
    <div class="fig-rodape"><span>${spec.nota ? esc(spec.nota) + ' ' : ''}${fonte}</span><em>We measure it!</em></div>
  </figure>`;
}


// --------------------------------------------- imagem PNG para o relatório em Word
const PROPS = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-opacity', 'opacity', 'font-size', 'font-weight', 'font-style'];

function carregarImagem(url) {
  return new Promise((ok, falha) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => falha(new Error('imagem'));
    img.src = url;
  });
}

export async function graficoPng(spec, largura = 900) {
  const fn = TIPOS[spec.tipo];
  if (!fn) return null;
  const host = document.createElement('div');
  host.className = 'export-grafico';
  host.style.width = `${largura}px`;
  document.body.append(host);
  try {
    const { svg, H } = fn({ ...spec, _id: `x${++contadorGraficos}` }, largura);
    host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${H}" viewBox="0 0 ${largura} ${H}" font-family="Calibri, Carlito, Arial, sans-serif">${svg}</svg>`;
    const raiz = host.firstElementChild;
    for (const el of raiz.querySelectorAll('*')) {
      const cs = getComputedStyle(el);
      for (const p of PROPS) { const v = cs.getPropertyValue(p); if (v) el.style.setProperty(p, v); }
    }
    const xml = new XMLSerializer().serializeToString(raiz);
    let img = null;
    const blobUrl = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml' }));
    try { img = await carregarImagem(blobUrl); } catch { img = null; }
    if (!img) { try { img = await carregarImagem(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`); } catch { img = null; } }
    URL.revokeObjectURL(blobUrl);
    if (!img) return null;
    const esc2 = 2;
    const c = document.createElement('canvas');
    c.width = largura * esc2;
    c.height = H * esc2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.scale(esc2, esc2);
    ctx.drawImage(img, 0, 0, largura, H);
    const blob = await new Promise((ok) => c.toBlob(ok, 'image/png'));
    if (!blob) return null;
    return { dados: new Uint8Array(await blob.arrayBuffer()), largura, altura: H };
  } catch {
    return null;
  } finally {
    host.remove();
  }
}
