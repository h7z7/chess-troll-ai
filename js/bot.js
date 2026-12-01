/**
 * Chess Troll AI — adversário "amador" (600–900 Elo).
 *
 * Escolhe lances como uma pessoa iniciante: usa o motor para listar os lances
 * possíveis com avaliação, mas decide com ruído — quanto menor o nível, maior a
 * temperatura (aceita lances piores), maior a chance de "escapar" um lance fraco
 * e menor a chance de enxergar um mate na hora.
 *
 * Nunca inventa lances: a escolha é sempre um lance legal da posição.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var LEVELS = {
    600: { elo: 600, label: 'Amador 600', desc: 'erra bastante', temp: 170, blunder: 0.12, seesMate: 0.70, noise: 60, depth: 10 },
    750: { elo: 750, label: 'Amador 750', desc: 'erra de vez em quando', temp: 120, blunder: 0.08, seesMate: 0.80, noise: 40, depth: 11 },
    900: { elo: 900, label: 'Amador 900', desc: 'erra pouco', temp: 80, blunder: 0.05, seesMate: 0.90, noise: 25, depth: 12 }
  };

  function level(key) {
    var n = parseInt(key, 10);
    return LEVELS[n] || null;
  }

  function uciOf(m) { return m.from + m.to + (m.promotion || ''); }

  /** Avaliação em centipeças do ponto de vista de quem joga (mate ≈ ±100000). */
  function cpOf(score) {
    if (!score) return 0;
    if (score.type === 'mate') return score.value > 0 ? 100000 - Math.abs(score.value) * 100 : -100000 + Math.abs(score.value) * 100;
    return score.value;
  }

  /** Ruído gaussiano aproximado (soma de uniformes). */
  function gauss(scale) {
    return (Math.random() + Math.random() + Math.random() - 1.5) * 2 * scale;
  }

  function fmtEval(cp) {
    if (cp >= 90000) return 'mate';
    if (cp <= -90000) return 'mate contra';
    var v = cp / 100;
    return (v > 0 ? '+' : '') + v.toFixed(2);
  }

  /**
   * Escolhe o lance do amador para a posição atual de `chess` (vez dele).
   * @param {{engine:object, chess:object, settings:object, levelKey:string|number, isCancelled?:function}} ctx
   * @returns {Promise<{from:string,to:string,promotion?:string,san:string,note:string,evalText:string,level:string}>}
   */
  function chooseMove(ctx) {
    var engine = ctx.engine, chess = ctx.chess, settings = ctx.settings;
    var lvl = level(ctx.levelKey) || LEVELS[750];
    var isCancelled = typeof ctx.isCancelled === 'function' ? ctx.isCancelled : function () { return false; };
    var legal = chess.moves({ verbose: true });
    if (!legal.length) return Promise.reject(new Error('sem lances legais'));

    // Único lance possível (xeque forçado): joga direto, sem pensar.
    if (legal.length === 1) {
      return Promise.resolve(result(legal[0], 'único lance legal', '—', lvl));
    }

    var moveNumber = Math.floor(chess.history().length / 2) + 1;
    var home = chess.turn() === 'w' ? '1' : '8';

    return engine.analyze(chess.fen(), {
      depth: Math.max(lvl.depth, Math.min(settings.depth, 14)),
      multipv: Math.min(legal.length, 10),
      movetime: Math.max(350, Math.min(settings.movetime, 1200))
    }).then(function (r) {
      if (isCancelled()) { var e = new Error('cancelado'); e.cancelled = true; throw e; }
      var byUci = {};
      legal.forEach(function (m) { byUci[uciOf(m)] = m; });
      var lines = [];
      (r.lines || []).forEach(function (l) {
        var mv = byUci[l.pv[0]];
        if (mv) lines.push({ mv: mv, cp: cpOf(l.score), isMate: l.score && l.score.type === 'mate' && l.score.value > 0 });
      });
      if (!lines.length) return result(pick(legal), 'sem análise do motor', '—', lvl);
      var topUcis = lines.map(function (x) { return uciOf(x.mv); });

      // 1) "Escapou" — como todo amador, de vez em quando joga um lance fora dos melhores.
      var others = legal.filter(function (m) { return topUcis.indexOf(uciOf(m)) < 0; });
      if (others.length && Math.random() < lvl.blunder) {
        return result(pick(others), 'escapou um lance fraco (como todo amador de ' + lvl.elo + ')', '?', lvl);
      }

      // 2) Mate na cara: às vezes vê, às vezes não.
      var mates = lines.filter(function (x) { return x.isMate; });
      if (mates.length) {
        if (Math.random() < lvl.seesMate) {
          var fastest = mates.slice().sort(function (a, b) { return b.cp - a.cp; })[0];
          return result(fastest.mv, 'viu o mate', 'mate', lvl);
        }
        lines = lines.filter(function (x) { return !x.isMate; });
        if (!lines.length) return result(pick(legal), 'não viu o mate', '—', lvl);
      }

      // 3) Sorteio ponderado pela avaliação (temperatura por nível) + gostos de iniciante:
      //    gosta de capturar e de desenvolver peças na abertura, e tem "humor" (ruído).
      var weights = lines.map(function (x) {
        var cp = x.cp + gauss(lvl.noise);
        if (x.mv.captured) cp += 12;
        if ((x.mv.piece === 'n' || x.mv.piece === 'b') && x.mv.from[1] === home && moveNumber <= 10) cp += 15;
        if (x.mv.san.indexOf('+') >= 0) cp += 8;
        return Math.exp(cp / lvl.temp);
      });
      var total = weights.reduce(function (a, b) { return a + b; }, 0);
      var roll = Math.random() * total, idx = 0;
      for (var i = 0; i < weights.length; i++) { roll -= weights[i]; if (roll <= 0) { idx = i; break; } }
      var chosen = lines[idx];
      var rank = lines.indexOf(chosen) + 1;
      var note = rank === 1
        ? 'o lance óbvio da posição'
        : (chosen.cp < -150 ? 'não viu o problema do lance' : 'lance razoável, ' + rank + 'ª opção');
      return result(chosen.mv, note, fmtEval(chosen.cp), lvl);
    });
  }

  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function result(mv, note, evalText, lvl) {
    return { from: mv.from, to: mv.to, promotion: mv.promotion || null, san: mv.san, note: note, evalText: evalText, level: lvl.label, elo: lvl.elo };
  }

  NS.Bot = { LEVELS: LEVELS, level: level, chooseMove: chooseMove };
})(window.CTA);
