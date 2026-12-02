# Chess Troll AI ♞

Copiloto de xadrez para celular com **Stockfish (WebAssembly)** rodando 100% no navegador e integração opcional com IA (OpenAI, Groq, OpenRouter, Ollama ou qualquer API compatível).

O foco é o **Modo Sobrevivência**: encontrar a continuação **legal** que mais **prolonga a partida** — evitando mate rápido, trocas ruins e simplificações — sem escolher jogadas ruins de propósito. Além dele há **Modo Vitória** (virar o jogo), quatro modos "troll" (**Fortaleza**, **Mate Relâmpago**, **Isca** e **Imitador**), três modos de estilo (**Bonito**, **Sacrifício** e **Enxuto**) e o **Modo Amador** (precisão de 60 a 70%, como uma pessoa de 600 a 900 Elo) — todos trocáveis com um toque no meio da partida.

## Dez modos, trocados na hora

No painel **Recomendações** há uma grade com dez chips: **🐢 Sobrevivência | ⚔️ Vitória | 🧱 Fortaleza | ⚡ Mate | 🎣 Isca | 🃏 Imitador | 🎨 Bonito | 🩸 Sacrifício | ♟️ Enxuto | 🧒 Amador**. A troca reanalisa a posição na hora com o novo objetivo. Cada modo mostra três cartas:

- **Sobrevivência** (prolongar): *Mais defensiva* (elimina ameaças imediatas), *Mais longa* (maior duração estimada) e *Mais natural* (coerente com jogo humano). Se existir mate seu disponível, a carta "Mais longa" tende a evitá-lo — afinal, dar mate encerra a partida.
- **Vitória** (vencer): *Melhor lance* (maior avaliação depois da melhor resposta do adversário; mate forçado tem prioridade e aparece como "xeque-mate!"), *Mais agressiva* (mate mais rápido, peças do adversário penduradas, xeques e ganho de material) e *Conversão sólida* (mantém a vantagem e simplifica com trocas favoráveis quando está na frente).
- **Fortaleza** (não perder de jeito nenhum): *Escudo do rei* (segurança do rei, escudo de peões, roque; evita andar com o rei), *Jogo travado* (o lance que deixa o adversário com **menos lances possíveis** e evita trocas) e *Segurar o empate* (repete a posição quando já foi vista — caminho direto para o empate por tripla repetição; avisa se você está na frente e repetir joga a vitória fora).
- **Mate Relâmpago** (mate o mais rápido possível): *Mate mais rápido* (mate forçado em N lances tem prioridade absoluta; sem mate, maior pressão + xeques), *Tempestade no rei* (mais casas atacadas ao redor do rei dele, xeques e peças dele penduradas) e *Ganho de material* (ataque que ainda lucra peça).
- **Isca** (armadilhas): *Peça envenenada* (oferece uma peça sua atacada e indefesa **de propósito**, só quando o motor confirma que a captura não dá vantagem a ele — nunca com avaliação abaixo de −1.5), *Garfo* (detecção real: a peça movida passa a atacar 2+ peças dele, ou peça + xeque) e *Parece erro* (o lance "estranho" que mais perde em relação ao melhor do motor sem sair de −0.8 — para induzir o adversário ao erro).
- **Imitador** (jogar no estilo dele, de propósito): *Espelho* (copia o último lance dele em espelho vertical — se ele jogou `c5`, você joga `c4`; o espelho exato entra como candidato mesmo quando o motor não o lista, mas é descartado se perder mais de 1.2 peão; sem espelho exato, usa a mesma peça na mesma coluna), *Estilo dele* (copia os hábitos dele: troca se ele troca muito, dá xeque se ele dá muito xeque, pressiona o rei) e *Mesmo gosto* (usa a peça favorita dele e vai para a ala preferida dele). O perfil do adversário é montado a partir dos lances que você digitou.

- **Bonito** (jogar bonito e vencer): *Lance com nome* — o lance que cria um motivo tático com nome: **garfo** (a peça movida passa a atacar 2+ peças), **cravada** (absoluta contra o rei ou relativa contra a dama), **espeto** (rei ou peça pesada na frente de outra), **ataque/xeque descoberto**, **raio-X** e **enfiadinha**; o lance com mais motivos entra como candidato mesmo se o motor não o listar, mas é descartado se custar mais de 1 peão. *Jogada de efeito* — xeques, capturas, peças penduradas e motivos táticos, só dentro de 1.5 peão do melhor lance. *Lance silencioso* — sem xeque nem captura, mas cria ameaça nova (o clássico "zugzwang").
- **Sacrifício** (dá a peça mas ganha): *Sacrifício ganhador* — oferece peça própria (fica atacada e indefesa) ou faz troca desfavorável **somente** quando o motor confirma que depois da captura você continua melhor (≥ −0.5) ou há mate; *Sacrifício de mate* — o sacrifício que leva a mate forçado (prioridade máxima); *Estilo Tal* — xeques e complicações que deixam o adversário com o mínimo de lances.
- **Amador** (precisão de 60 a 70%, como uma pessoa de 600 a 900 Elo — não como um motor): *Precisão ~60%*, *Precisão ~65%* e *Precisão ~70%*. A precisão da Chess.com depende de quanto cada lance perde para o melhor lance do motor (~1 peão de perda ≈ 65%). Então cada cartão **mira uma perda fixa**: ≈1,3 peão (60%), ≈1,0 (65%) e ≈0,8 (70%). Para haver lance "medíocre" disponível mesmo em posição tranquila, o modo pede 16 linhas ao Stockfish e ainda injeta até 3 lances legais comuns que o motor nem lista (sorteados de forma fixa pela posição, sem pendurar peça), avalia tudo e escolhe o lance cuja perda fica mais perto do alvo. Nunca sugere lance ilegal, lance que entre em mate, lance que perca mais que ~3 peões, e sempre mostra o mate em 1. O cartão diz quanto o lance custa ("Custa ~1.3 peão para o melhor lance do motor (alvo do nível: ~1.3)") e quando não há lance ruim o bastante ("a precisão desta jogada fica acima do alvo" — comum na abertura). O resultado fica aberto: dá para ganhar ou perder. **A precisão real varia com a posição e com o motor da Chess.com (mais forte que o do site); se sair acima ou abaixo do que quer, meça algumas partidas e ajuste os alvos em `AM` em `js/survival.js`.**
- **Enxuto** (ganhar com poucas peças): *Troca geral* — a maior captura disponível (entra como candidato mesmo se o motor não a listar; aceita até 0.8 peão de concessão porque simplificar é o objetivo e avisa quanto custa); *Final enxuto* — troca peças (não peões) para chegar a um final, com bônus para rei ativo; *Conversão mínima* — técnica com pouco material: encurralar o rei na borda/canto, aproximar o rei do rei dele, avançar peão passado, mate mais curto.

Em todos os modos vale a mesma regra: **só lances legais, validados pelo Stockfish** — os modos troll mudam a *prioridade* entre os lances, nunca inventam lances. O modo escolhido fica salvo no navegador e vale também para a explicação da IA (o prompt muda conforme o objetivo).

## Fluxo de uso (Chess.com no Chromebook + site no celular)

1. Abra o site no celular e escolha **brancas** ou **pretas**.
2. Jogue sua partida no Chess.com normalmente.
3. Depois de cada lance do adversário, digite-o no campo **Informar lances** (ex.: `e5`, `Nf3`, `e7e5`) — ou toque nas peças do tabuleiro.
4. O tabuleiro atualiza, o Stockfish analisa e o site mostra as **três recomendações** do modo ativo.
5. Toque em **copiar** no cartão da recomendação escolhida e faça o lance no Chromebook. Repete.

Dá para colar vários lances de uma vez: `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6` — a vez de cada jogador é detectada automaticamente.

## Como rodar

Requisitos: **Python 3** (ou qualquer servidor estático).

```bash
cd chess-troll-ai
python3 server.py          # porta 8080
```

- **Chromebook:** `http://localhost:8080`
- **Celular (mesma rede Wi-Fi):** `http://<IP-DO-CHROMEBOOK-OU-PC>:8080` — o servidor imprime o IP na tela.
- Alternativa: `npx serve .` ou `python3 -m http.server` (o `server.py` já configura CORS e MIME de `.wasm`).

> Não abra `index.html` direto via `file://`: o motor roda em um Web Worker e alguns browsers bloqueiam worker sem origem http/https.

## Estrutura

```
chess-troll-ai/
├── index.html              # interface (mobile-first)
├── css/style.css           # tema escuro, acentos roxo/azul/ciano
├── js/
│   ├── pieces.js           # peças SVG estilo Cburnett embutidas (offline)
│   ├── storage.js          # localStorage: configurações, partida, histórico de IA
│   ├── engine.js           # wrapper UCI do Stockfish (worker + fila de análises)
│   ├── survival.js         # modo sobrevivência: notas, ameaças, trocas, duração
│   ├── ai.js               # cliente de IA compatível com OpenAI Chat Completions
│   ├── ui.js               # tabuleiro interativo (toque/arrastar), setas, toast
│   └── app.js              # controlador: lances SAN/UCI/PGN, painéis, configurações
├── lib/
│   ├── chess.umd.js        # chess.js 1.4.0 (validação de lances, FEN/PGN)
│   └── stockfish/
│       ├── engine-worker.js   # Stockfish wasm com binário embutido em base64
│       ├── stockfish.wasm.js  # carregador original (patchado p/ wasmBinary)
│       ├── stockfish.wasm     # binário (referência)
│       └── stockfish.js       # build asm.js (fallback automático)
├── tools/chess-entry.js   # entrada usada para gerar lib/chess.umd.js
├── server.py              # servidor estático com CORS
├── tools/stamp_assets.py  # carimba ?v= nos assets antes de cada deploy (cache do Pages)
└── README.md
```

## Modo Sobrevivência — como funciona

1. O Stockfish analisa a posição com **MultiPV** (lances candidatos, padrão 6).
2. Para cada candidato, o motor analisa a posição resultante (melhores respostas do adversário) em profundidade reduzida.
3. Cada candidato recebe três notas de 0 a 100:
   - **defensiva**: avaliação após o lance, mate forçado, peças atacadas/indefesas antes e depois, casas atacadas ao redor do rei;
   - **longa**: duração estimada (material restante + distância de mate), penalizando trocas e posições sem saída;
   - **natural**: proximidade da melhor linha do motor + heurísticas humanas (desenvolvimento, roque, recaptura, sem repetição, sem passeios do rei).
4. As três recomendações são os melhores de cada categoria, **sem repetir lances**.

Nenhum lance é inventado: tudo sai das linhas do motor e é validado pelo chess.js. Trocas disponíveis são avaliadas individualmente (boa / neutra / ruim). A **duração estimada** (`~N lances`) é heurística — serve para comparar candidatas, não para prever o fim da partida.

## Entrada de lances

| Formato | Exemplos |
|---|---|
| SAN | `e4`, `Nf3`, `Bxc6`, `O-O`, `e8=Q+` |
| UCI | `e2e4`, `g1f3`, `e7e8q` |
| Vários de uma vez | `1. e4 e5 2. Nf3 Nc6` (numeração opcional, ignorada) |
| PGN completo | cabeçalhos `[Event …]` → importado direto; ou botão **Importar PGN** |
| Tabuleiro | toque na peça e no destino, ou arraste |

Sufixos `+`, `#`, `!`, `?` e resultados `1-0`/`0-1`/`1/2-1/2` são aceitos e ignorados na entrada. SAN **ambíguo é recusado** com a lista das formas completas (ex.: `Rd1` com torres em a1 e f1 → "use Rad1 ou Rfd1") — o site nunca escolhe uma peça por você.

## Inteligência artificial (opcional)

Em **⚙ Configurações → Inteligência artificial**:

- **Provedor**: OpenAI, Groq, OpenRouter, Ollama (local) ou Personalizado (qualquer API compatível com `chat/completions`).
- **URL da API**, **nome do modelo**, **API Key** (campo oculto, com botão mostrar/ocultar).
- **Testar conexão** faz um ping real e mostra a latência ou o erro.
- **Salvar configuração** persiste tudo no `localStorage` **deste navegador** — a chave nunca entra no código-fonte.

A IA recebe FEN, PGN, avaliação do Stockfish, as linhas calculadas, as três recomendações com justificativas e as ameaças detectadas. O prompt de sistema a instrui a explicar em português simples e a **não inventar lances** — a validação é sempre do motor. O histórico das análises fica salvo localmente (últimas 30).

- **Ollama (local):** rode `OLLAMA_ORIGINS=* ollama serve` para permitir chamadas pelo navegador.
- **Deploy público:** como a chave vive no navegador de quem usa, o ideal é um proxy no servidor (ex.: uma rota `/api/ia` que injete a chave). Para uso pessoal no celular, configurar direto é suficiente.

## Configurações de análise

- **Profundidade** (8–22, padrão 14), **tempo por posição** (300–3000 ms, padrão 900) e **lances candidatos** (3–10, padrão 6) ficam em ⚙ Configurações.
- No celular, valores altos deixam cada análise mais lenta; 12–14 de profundidade costuma ser um bom equilíbrio.
- A análise completa roda **quando é a sua vez**; na vez do adversário o site mostra só avaliação rápida e ameaças estáticas (economiza bateria).

## Limitações conhecidas

- O motor é o build wasm do Stockfish 2019 (multi-variante, ~nível SF 10) — forte o bastante para este uso, mas não é o SF 17.
- A estimativa de duração da partida é heurística.
- Nos modos troll (Isca, Imitador) o site aceita perder um pouco de avaliação de propósito, mas nunca mais que os limites descritos acima; se o limite estourar, a carta mostra que a "trollada" não está disponível e cai para o lance mais seguro.
- No modo **Amador** isso é intenção: os cartões sugerem lances que perdem de propósito ~0,8 a ~1,3 peão para o melhor lance do motor (nunca mais que ~3, nunca em mate). O cartão sempre diz quanto o lance custa — se quiser o lance certo, use **Vitória → Melhor lance**. A precisão estimada usa a fórmula de win% da Chess.com sobre a avaliação *do Stockfish do site* (2019, menos profundo que o deles), então na abertura a precisão real tende a ficar acima do alvo e no meio-jogo perto dele.
- Peças em SVG embutidas: o visual é o mesmo em qualquer aparelho, sem depender de fontes.

## Publicar (GitHub Pages)

Cada `git push` em `main` reconstrói o site em ~30 s. **Antes de cada commit que mude `js/` ou `css/`, rode `python3 tools/stamp_assets.py`**: ele carimba `?v=AAAAMMDD-HHMM` nos assets locais do `index.html`. O Pages manda `Cache-Control: max-age=600` para tudo — sem a versão na URL, o celular pode carregar o HTML novo com o JS antigo do cache (um chip novo aparece mas não reage ao toque).

## Reconstruir os assets (opcional)

```bash
# chess.js → lib/chess.umd.js
npm i -D esbuild chess.js@1.4.0
npx esbuild tools/chess-entry.js --bundle --format=iife \
  --global-name=ChessBundle --outfile=lib/chess.umd.js --minify

# engine-worker.js = prelude(base64 do .wasm) + stockfish.wasm.js
python3 tools/build_worker.py
```

## Licenças

- **Stockfish** — GPLv3 (binário wasm/asm de `niklasf/stockfish.js`).
- **chess.js** — BSD-2-Clause.
- **Peças** — estilo Cburnett, Wikimedia Commons, CC BY-SA 3.0.
- **Código deste projeto** — use e modifique à vontade.
