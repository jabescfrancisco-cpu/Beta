// Formatação em português (vírgula decimal) e escape de texto para HTML.
const LOC = 'pt-PT';

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
}

export function casasPara(x) {
  const a = Math.abs(x);
  if (a === 0) return 0;
  if (a >= 100000) return 0;
  if (a >= 1000) return 1;
  if (a >= 10) return 2;
  if (a >= 0.1) return 3;
  if (a >= 0.001) return 4;
  return null;
}

export function fmtNum(x, casas) {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  if (typeof x !== 'number') return String(x);
  const d = casas ?? casasPara(x);
  if (d === null) return x.toExponential(2).replace('.', ',').replace(/^-/, '−');
  return x.toLocaleString(LOC, { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/^-/, '−');
}

export function fmtP(p) {
  if (p === null || p === undefined || Number.isNaN(p)) return '—';
  if (p < 0.001) return '< 0,001';
  return p.toLocaleString(LOC, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}

export function fmtInt(x) {
  if (x === null || x === undefined || Number.isNaN(x)) return '—';
  return Math.round(x).toLocaleString(LOC).replace(/^-/, '−');
}

export function fmtCel(v, f) {
  if (v === null || v === undefined) return '—';
  if (f === 'p') return typeof v === 'number' ? fmtP(v) : String(v);
  if (f === 'int') return typeof v === 'number' ? fmtInt(v) : String(v);
  if (f === 'num') return typeof v === 'number' ? fmtNum(v) : String(v);
  return String(v);
}

export function hora(d = new Date()) {
  return d.toLocaleTimeString(LOC, { hour: '2-digit', minute: '2-digit' });
}

// Arredonda para o copiloto: menos dígitos, mesma grandeza.
export function arred(x, sig = 6) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return x;
  if (Number.isInteger(x)) return x;
  return Number(x.toPrecision(sig));
}
