# Beta · Data Kapital — site para o GitHub Pages

Esta pasta é o site completo do Beta 0.4.1: a página (`index.html`), os estilos, os dados de Angola,
o motor de cálculo e uma cópia própria do ambiente de cálculo (pasta `pyodide/`), para o site não depender
de servidores externos. Os cálculos correm no navegador de quem visita; os dados não saem dele.

## Publicar

1. Crie um repositório no GitHub (por exemplo, `beta`).
2. Carregue **o conteúdo desta pasta** para a raiz do repositório, incluindo o ficheiro `.nojekyll`
   (se usar o carregamento pelo navegador, arraste os ficheiros e pastas em vários lotes de até 100 ficheiros).
3. Em *Settings → Pages*, escolha *Deploy from a branch*, o ramo `main` e a pasta `/ (root)`.
4. Ao fim de um ou dois minutos o site fica em `https://<utilizador>.github.io/beta/`.

O `index.html` sozinho não funciona: precisa das pastas ao lado dele. Abrir o ficheiro com um duplo clique
também não funciona, porque o navegador bloqueia a leitura de ficheiros locais; use o endereço do GitHub Pages
(ou um servidor local).

## Assistente Beta

No GitHub Pages o assistente fica inactivo até ligar o servidor da DK: publique `server/copiloto-worker.js`
(no ficheiro do código completo) como Worker da Cloudflare, com a chave guardada só no Worker, e indique o
endereço em `js/config.js`, no campo `copilotoEndpoint`. Todo o resto (motor, leituras, estudos, relatório em
Word e junção de conjuntos) funciona sem servidor.
