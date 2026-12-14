/* Motor econométrico da DK num Web Worker: carrega o Python (Pyodide) e o dk_engine.py
   sem bloquear a página. Os dados nunca saem deste navegador. */
let motor = null;
const enviar = (m) => self.postMessage(m);

// Cada origem: { base, stdlib? }. A cópia servida com a app guarda os arquivos com a extensão .wasm
// (ver ferramentas/preparar_pyodide.py); a CDN usa os nomes originais.
async function carregarPython(origens) {
  let ultimo = null;
  for (const { base, stdlib } of origens) {
    try {
      importScripts(base + 'pyodide.js');
      const opcoes = { indexURL: base };
      if (stdlib) opcoes.stdLibURL = base + stdlib;
      return { py: await self.loadPyodide(opcoes), base };
    } catch (e) {
      ultimo = e;
      enviar({ tipo: 'aviso', texto: 'Origem do Python indisponível (' + base + '): ' + String((e && e.message) || e) });
    }
  }
  throw ultimo || new Error('Sem origem para o Python.');
}

async function iniciar({ origens, codigo }) {
  try {
    enviar({ tipo: 'progresso', pct: 4, texto: 'A descarregar o Python' });
    const { py } = await carregarPython(origens);
    const etapas = [
      ['numpy', 'a álgebra linear', 30],
      ['scipy', 'a estatística', 48],
      ['pandas', 'as tabelas', 66],
      ['statsmodels', 'a econometria', 82],
    ];
    for (const [pacote, texto, pct] of etapas) {
      enviar({ tipo: 'progresso', pct, texto: 'A carregar ' + texto });
      await py.loadPackage(pacote, { messageCallback: () => {}, errorCallback: (m) => enviar({ tipo: 'aviso', texto: String(m) }) });
    }
    enviar({ tipo: 'progresso', pct: 94, texto: 'A preparar o motor DK' });
    py.FS.mkdirTree('/home/pyodide/dk');
    py.FS.writeFile('/home/pyodide/dk/dk_engine.py', codigo);
    py.runPython('import sys\nif "/home/pyodide/dk" not in sys.path: sys.path.insert(0, "/home/pyodide/dk")');
    motor = py.pyimport('dk_engine');
    enviar({ tipo: 'pronto', versao: String(motor.VERSAO) });
  } catch (e) {
    enviar({ tipo: 'falha', erro: String((e && e.message) || e) });
  }
}

self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.tipo === 'iniciar') {
    iniciar(m);
    return;
  }
  if (m.tipo === 'chamar') {
    let dados;
    try {
      dados = motor
        ? motor.chamar(JSON.stringify({ fn: m.fn, args: m.args || {} }))
        : JSON.stringify({ ok: false, erro: 'O motor ainda não está pronto.' });
    } catch (e) {
      dados = JSON.stringify({ ok: false, erro: 'Erro no motor: ' + ((e && e.message) || e) });
    }
    enviar({ tipo: 'resposta', id: m.id, dados });
  }
};
