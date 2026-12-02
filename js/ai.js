/* Chess Troll AI — ai.js
 * Cliente para APIs compatíveis com o formato OpenAI Chat Completions.
 * A URL, o modelo e a API Key são configuráveis na interface e ficam apenas
 * no localStorage do navegador — nunca dentro do código-fonte.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var PRESETS = {
    openai: {
      label: 'OpenAI',
      url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini'
    },
    groq: {
      label: 'Groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      model: 'llama-3.3-70b-versatile'
    },
    openrouter: {
      label: 'OpenRouter',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      model: 'openai/gpt-4o-mini'
    },
    ollama: {
      label: 'Ollama (local)',
      url: 'http://localhost:11434/v1/chat/completions',
      model: 'llama3.2'
    },
    custom: {
      label: 'Personalizado (compatível OpenAI)',
      url: '',
      model: ''
    }
  };

  var MODE_OBJECTIVES = {
    survival: 'MODO SOBREVIVÊNCIA — prolongar a partida o máximo possível, evitando mates rápidos, trocas ruins e simplificações que acelerem a derrota. Vencer é secundário.',
    win: 'MODO VITÓRIA — vencer a partida. Priorize as linhas de maior avaliação, mate forçado quando existir e a conversão sólida de vantagens de material.',
    fortress: 'MODO FORTALEZA — defesa extrema: rei sempre protegido, jogo travado (pouca mobilidade para o adversário) e busca de empate por repetição quando estiver pior. Não perder é o único objetivo.',
    lightning: 'MODO MATE RELÂMPAGO — caçar o mate mais rápido a qualquer custo; sem mate forçado, máxima pressão sobre o rei adversário (xeques, casas atacadas, peças penduradas).',
    bait: 'MODO ISCA — armadilhas: oferecer material "envenenado" cuja captura pelo adversário perde, criar garfos e lances que parecem erro mas não são. Swindle com segurança.',
    mimic: 'MODO IMITADOR — trollagem estilística: jogar no mesmo estilo do adversário (espelhar os lances dele, usar a peça favorita dele, atacar na ala preferida dele), mantendo a posição jogável.',
    beauty: 'MODO BONITO — jogar bonito e vencer: priorizar lances táticos "com nome" (garfo, cravada, espeto, ataque/xeque descoberto, raio-X, enfiadinha), jogadas de efeito e lances silenciosos que criam ameaças — mas somente quando o motor confirma que o lance é bom. Beleza nunca à custa da corretude.',
    sacrifice: 'MODO SACRIFÍCIO — sacrificar peças de propósito (oferecer peça, troca desfavorável) SOMENTE quando o motor confirma que o sacrifício é ganhador (avaliação mantida ou mate forçado). Se o sacrifício disponível perde, diga claramente para não fazê-lo e aponte a alternativa.',
    minimal: 'MODO ENXUTO — vencer com poucas peças: trocar o máximo possível (sobretudo peças pesadas), caminhar para um final enxuto e converter com técnica (rei ativo, peões passados, encurralar o rei adversário).',
    amateur: 'MODO AMADOR (precisão 60–70%, nível 600–900 Elo) — jogar como uma pessoa desse nível jogaria, não como um motor: os três cartões escolhem, entre os lances possíveis, o que perde um tanto fixo para o melhor lance do motor (≈60%, ≈65% e ≈70% de precisão), sem nunca entregar peça de graça nem entrar em mate. O resultado fica aberto — dá para ganhar ou perder. Explique os lances em português simples, dizendo quanto cada um custa e o que um jogador desse nível deixaria de ver, sem sugerir lances fora das linhas do motor.'
  };
  var MODE_TITLES = {
    survival: 'sobrevivência (prolongar a partida)',
    win: 'vitória (vencer a partida)',
    fortress: 'fortaleza (defesa extrema e empate)',
    lightning: 'mate relâmpago (mate o mais rápido possível)',
    bait: 'isca (armadilhas e peça envenenada)',
    mimic: 'imitador (jogar no estilo do adversário)',
    beauty: 'bonito (lances táticos com nome e jogadas de efeito, sem perder)',
    sacrifice: 'sacrifício (entregar material só quando o motor confirma que ganha)',
    minimal: 'enxuto (trocar tudo e vencer com poucas peças)',
    amateur: 'amador (precisão de 60 a 70%, como uma pessoa de 600 a 900 Elo)'
  };

  function systemPromptFor(mode) {
    var objective = 'Objetivo estratégico do jogador: ' + (MODE_OBJECTIVES[mode] || MODE_OBJECTIVES.survival);
    return [
      'Você é o Chess Troll AI, um copiloto de xadrez que ajuda um jogador amador.',
      objective,
      '',
      'Regras absolutas:',
      '1. NUNCA invente ou sugira lances que não estejam na lista "recommendations" ou "lines" recebida.',
      '2. Não corrija nem substitua a avaliação do Stockfish — comente a partir dela.',
      '3. Se nenhum lance da lista for bom, diga isso claramente e aponte o menos pior.',
      '4. Escreva em português do Brasil, simples e direto, como quem ensina um iniciante.',
      '5. Não use notação complexa sem explicar: ao citar um lance, diga o que ele faz em palavras.',
      '',
      'Estruture a resposta em tópicos curtos com títulos:',
      '• Leitura da posição (1-2 frases)',
      '• O que ameaça você agora',
      '• Por que cada recomendação serve ao objetivo do modo',
      '• Qual escolher e por quê (uma recomendação clara)',
      '• No que ficar de olho depois da resposta do adversário',
      '',
      'Máximo de ~280 palavras. Sem preâmbulos, sem desculpas, sem avisos genéricos.'
    ].join('\n');
  }

  function buildUserMessage(payload) {
    var recs = (payload.recommendations || []).map(function (r) {
      return [
        '- [' + r.kind + '] ' + r.san + ' (eval ' + r.evalText + ', ~' + r.remainingText + ' restantes)',
        '  por quê: ' + (r.why && r.why.length ? r.why.join(' | ') : '—'),
        '  linha: ' + (r.lineText || '—')
      ].join('\n');
    }).join('\n');

    var lines = (payload.lines || []).map(function (l) {
      return (l.rank + 1) + '. ' + l.san + ' (' + l.evalText + ') → ' + l.lineText;
    }).join('\n');

    var threats = (payload.threats && payload.threats.length)
      ? payload.threats.map(function (t) { return '- ' + t; }).join('\n')
      : '- nenhuma ameaça grave detectada';

    return [
      'Analise esta posição e explique as recomendações do modo ' +
        (MODE_TITLES[payload.mode] || MODE_TITLES.survival) + '.',
      '',
      'FEN: ' + payload.fen,
      'Você (jogador) joga de: ' + (payload.userColor === 'w' ? 'brancas' : 'pretas'),
      'Lado a mover: ' + (payload.turn === 'w' ? 'brancas' : 'pretas'),
      'Avaliação do Stockfish (na sua perspectiva): ' + payload.evalText,
      'Duração estimada da partida: ' + payload.durationText,
      '',
      'PGN até aqui:',
      payload.pgn,
      '',
      'Ameaças detectadas:',
      threats,
      '',
      'Lances candidatos avaliados pelo motor (ordem do Stockfish):',
      lines || '—',
      '',
      'As três recomendações do modo sobrevivência:',
      recs || '—',
      '',
      'Lembre-se: comente APENAS os lances listados acima. Não sugira lances novos.'
    ].join('\n');
  }

  function chat(settings, messages, options) {
    options = options || {};
    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, options.timeoutMs || 30000);

    var headers = { 'Content-Type': 'application/json' };
    if (settings.key) headers['Authorization'] = 'Bearer ' + settings.key;

    return fetch(settings.url, {
      method: 'POST',
      headers: headers,
      signal: controller.signal,
      body: JSON.stringify({
        model: settings.model,
        messages: messages,
        temperature: 0.4,
        max_tokens: options.maxTokens || 900
      })
    }).then(function (res) {
      if (!res.ok) {
        return res.text().then(function (txt) {
          var msg = 'HTTP ' + res.status;
          try {
            var j = JSON.parse(txt);
            if (j && j.error && j.error.message) msg = j.error.message;
            else if (j && j.message) msg = j.message;
          } catch (e) {
            if (txt && txt.length < 200) msg = txt;
          }
          throw new Error(msg);
        });
      }
      return res.json();
    }).then(function (data) {
      var text = data && data.choices && data.choices[0] && data.choices[0].message
        ? data.choices[0].message.content : null;
      if (typeof text !== 'string' || !text.trim()) {
        throw new Error('resposta vazia ou inválida da API');
      }
      return text.trim();
    }).catch(function (err) {
      if (err && err.name === 'AbortError') throw new Error('tempo esgotado ao consultar a IA');
      if (err instanceof TypeError) {
        throw new Error('falha de rede/CORS ao chamar a API — confira a URL e se o provedor permite navegador');
      }
      throw err;
    }).finally(function () { clearTimeout(timer); });
  }

  NS.AI = {
    PRESETS: PRESETS,

    isConfigured: function (s) {
      if (!s || !s.url || !s.model) return false;
      // Ollama/servidores locais dispensam chave; provedores em nuvem exigem.
      var local = s.preset === 'ollama' || /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(s.url);
      return local || !!s.key;
    },

    /** Teste rápido de conexão: devolve {ms, reply}. */
    test: function (settings) {
      var t0 = Date.now();
      return chat(settings, [{ role: 'user', content: 'Responda apenas com: ok' }], {
        maxTokens: 10, timeoutMs: 20000
      }).then(function (reply) {
        return { ms: Date.now() - t0, reply: reply };
      });
    },

    /** Pede à IA uma explicação didática das recomendações. */
    explain: function (settings, payload) {
      return chat(settings, [
        { role: 'system', content: systemPromptFor(payload.mode) },
        { role: 'user', content: buildUserMessage(payload) }
      ], { maxTokens: 1000, timeoutMs: 45000 });
    }
  };
})(window.CTA);
