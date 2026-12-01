# Chess Troll AI ♞

Copiloto de xadrez para celular com **Stockfish (WebAssembly)** rodando 100% no navegador e integração opcional com IA (OpenAI, Groq, OpenRouter, Ollama ou qualquer API compatível).

O foco é o **Modo Sobrevivência**: encontrar a continuação **legal** que mais **prolonga a partida** — evitando mate rápido, trocas ruins e simplificações — sem escolher jogadas ruins de propósito. Além dele há **Modo Vitória** (virar o jogo), quatro modos "troll" (**Fortaleza**, **Mate Relâmpago**, **Isca** e **Imitador**) e três modos de estilo (**Bonito**, **Sacrifício** e **Enxuto**) — todos trocáveis com um toque no meio da partida. E há um modo diferente de todos esses: **🎮 Jogar contra o site**, em que o próprio site faz o papel do adversário como um **amador de 600 a 900 Elo** — você joga no tabuleiro e a partida termina de verdade, com vitória, derrota ou empate.

## Nove modos de copiloto, trocados na hora

No painel **Recomendações** há uma grade com nove chips de copiloto (e, abaixo deles, o chip largo **🎮 Jogar contra o site** — veja a seção própria mais abaixo): **🐢 Sobrevivência | ⚔️ Vitória | 🧱 Fortaleza | ⚡ Mate | 🎣 Isca | 🃏 Imitador | 🎨 Bonito | 🩸 Sacrifício | ♟️ Enxuto**. A troca reanalisa a posição na hora com o novo objetivo. Cada modo mostra três cartas:

- **Sobrevivência** (prolongar): *Mais defensiva* (elimina ameaças imediatas), *Mais longa* (maior duração estimada) e *Mais natural* (coerente com jogo humano). Se existir mate seu disponível, a carta "Mais longa" tende a evitá-lo — afinal, dar mate encerra a partida.
- **Vitória** (vencer): *Melhor lance* (maior avaliação depois da melhor resposta do adversário; mate forçado tem prioridade e aparece como "xeque-mate!"), *Mais agressiva* (mate mais rápido, peças do adversário penduradas, xeques e ganho de material) e *Conversão sólida* (mantém a vantagem e simplifica com trocas favoráveis quando está na frente).
- **Fortaleza** (não perder de jeito nenhum): *Escudo do rei* (segurança do rei, escudo de peões, roque; evita andar com o rei), *Jogo travado* (o lance que deixa o adversário com **menos lances possíveis** e evita trocas) e *Segurar o empate* (repete a posição quando já foi vista — caminho direto para o empate por tripla repetição; avisa se você está na frente e repetir joga a vitória fora).
- **Mate Relâmpago** (mate o mais rápido possível): *Mate mais rápido* (mate forçado em N lances tem prioridade absoluta; sem mate, maior pressão + xeques), *Tempestade no rei* (mais casas atacadas ao redor do rei dele, xeques e peças dele penduradas) e *Ganho de material* (ataque que ainda lucra peça).
- **Isca** (armadilhas): *Peça envenenada* (oferece uma peça sua atacada e indefesa **de propósito**, só quando o motor confirma que a captura não dá vantagem a ele — nunca com avaliação abaixo de −1.5), *Garfo* (detecção real: a peça movida passa a atacar 2+ peças dele, ou peça + xeque) e *Parece erro* (o lance "estranho" que mais perde em relação ao melhor do motor sem sair de −0.8 — para induzir o adversário ao erro).
- **Imitador** (jogar no estilo dele, de propósito): *Espelho* (copia o último lance dele em espelho vertical — se ele jogou `c5`, você joga `c4`; o espelho exato entra como candidato mesmo quando o motor não o lista, mas é descartado se perder mais de 1.2 peão; sem espelho exato, usa a mesma peça na mesma coluna), *Estilo dele* (copia os hábitos dele: troca se ele troca muito, dá xeque se ele dá muito xeque, pressiona o rei) e *Mesmo gosto* (usa a peça favorita dele e vai para a ala preferida dele). O perfil do adversário é montado a partir dos lances que você digitou.

- **Bonito** (jogar bonito e vencer): *Lance com nome* — o lance que cria um motivo tático com nome: **garfo** (a peça movida passa a atacar 2+ peças), **cravada** (absoluta contra o rei ou relativa contra a dama), **espeto** (rei ou peça pesada na frente de outra), **ataque/xeque descoberto**, **raio-X** e **enfiadinha**; o lance com mais motivos entra como candidato mesmo se o motor não o listar, mas é descartado se custar mais de 1 peão. *Jogada de efeito* — xeques, capturas, peças penduradas e motivos táticos, só dentro de 1.5 peão do melhor lance. *Lance silencioso* — sem xeque nem captura, mas cria ameaça nova (o clássico "zugzwang").
- **Sacrifício** (dá a peça mas ganha): *Sacrifício ganhador* — oferece peça própria (fica atacada e indefesa) ou faz troca desfavorável **somente** quando o motor confirma que depois da captura você continua melhor (≥ −0.5) ou há mate; *Sacrifício de mate* — o sacrifício que leva a mate forçado (prioridade máxima); *Estilo Tal* — xeques e complicações que deixam o adversário com o mínimo de lances.
- **Enxuto** (ganhar com poucas peças): *Troca geral* — a maior captura disponível (entra como candidato mesmo se o motor não a listar; aceita até 0.8 peão de concessão porque simplificar é o objetivo e avisa quanto custa); *Final enxuto* — troca peças (não peões) para chegar a um final, com bônus para rei ativo; *Conversão mínima* — técnica com pouco material: encurralar o rei na borda/canto, aproximar o rei do rei dele, avançar peão passado, mate mais curto.

Em todos os modos vale a mesma regra: **só lances legais, validados pelo Stockfish** — os modos troll mudam a *prioridade* entre os lances, nunca inventam lances. O modo escolhido fica salvo no navegador e vale também para a explicação da IA (o prompt muda conforme o objetivo).

## Jogar contra o site (amador 600–900)

O chip largo **🎮 Jogar contra o site** liga um modo diferente dos outros: em vez de copiloto, o site é o seu **adversário**. Você joga no tabuleiro (ou digita os seus lances) e ele responde sozinho, como uma pessoa iniciante faria.

- **Três níveis**, escolhidos nos cartões do painel **Adversário**: **🧒 600** (erra bastante), **🧒 750** (erra de vez em quando) e **🧒 900** (erra pouco). O nível fica salvo e pode ser trocado no meio da partida (vale para os próximos lances dele).
- **Como ele "erra":** o site pede ao Stockfish a lista de lances possíveis com avaliação e escolhe com ruído — quanto menor o nível, mais ele aceita lances piores, maior a chance de "escapar" um lance fraco de vez em quando e menor a chance de enxergar um mate na hora. Ele também tem gostos de iniciante (gosta de capturar, de desenvolver cavalos e bispos, de dar xeque). Nunca joga lance ilegal.
- **Sem dicas:** no modo Jogar ficam escondidas as recomendações, as linhas do motor, a avaliação e a explicação com IA — você joga por conta própria. A barra de avaliação mostra só "sem dicas".
- **Fim de partida de verdade:** xeque-mate, afogamento, empate por material insuficiente/tripla repetição ou **Desistir** abrem o resultado (**🏆 Você venceu! / 💀 Você perdeu / 🤝 Empate**) e entram no **placar contra o site** (vitórias · derrotas · empates), salvo no navegador. **Jogar de novo** começa outra partida na hora.
- **Desfazer** volta dois lances (o dele e o seu) e **Reiniciar** zera a partida sem contar nada no placar. Se você desfizer depois do fim da partida, o resultado é tirado do placar.
- Jogando de **pretas**, o site (brancas) faz o primeiro lance sozinho. A partida em andamento é salva e restaurada ao recarregar a página; o PGN exportado traz `Site (amador 750)` no cabeçalho e o resultado real.
- O nível de Elo é uma **calibragem aproximada** de estilo (ruído sobre a avaliação do motor), não um motor com rating certificado — serve para ter um adversário que erra como gente, do iniciante ao intermediário.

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
│   ├── bot.js              # adversário amador (600–900) do modo Jogar: escolha com ruído sobre a avaliação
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
- Peças em SVG embutidas: o visual é o mesmo em qualquer aparelho, sem depender de fontes.
- No modo **Jogar contra o site**, o "Elo" do adversário é uma calibragem de ruído sobre o Stockfish, não um rating medido — os 600/750/900 indicam "erra muito / médio / pouco".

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
