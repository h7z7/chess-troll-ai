/* Chess Troll AI — survival.js
 * Modo Sobrevivência: encontrar a continuação LEGAL que mais prolonga a partida,
 * sem escolher jogadas ruins de propósito.
 *
 * Como funciona:
 *  1. Stockfish analisa a posição atual com MultiPV (lances candidatos).
 *  2. Para cada candidato, o motor analisa a posição resultante (respostas do
 *     adversário) em profundidade reduzida.
 *  3. Cada candidato recebe três notas 0-100:
 *       - defensive: segurança imediata (avaliação, mate forçado, peças penduradas,
 *         casas atacadas ao redor do rei);
 *       - longest: duração estimada da partida (material restante + distância de mate);
 *       - natural: coerência com jogo humano (desenvolvimento, roque, recaptura,
 *         proximidade da melhor linha do motor, sem repetições).
 *  4. As três recomendações são os melhores de cada categoria (sem repetir lances).
 *
 * Nenhum lance é inventado: todos saem das linhas do Stockfish e são validados
 * pelo chess.js antes de entrar na análise.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var VAL = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };
  var FILES = 'abcdefgh';
  var PIECE_NAMES = { p: 'peão', n: 'cavalo', b: 'bispo', r: 'torre', q: 'dama', k: 'rei' };
  var PIECE_GLYPH = { wp: '♙', wn: '♘', wb: '♗', wr: '♖', wq: '♕', wk: '♔', bp: '♟', bn: '♞', bb: '♝', br: '♜', bq: '♛', bk: '♚' };

  /** Políticas de pontuação por modo: [kind, campo do score]. */
  var MODE_PAIRS = {
    survival: [['defensive', 'safety'], ['longest', 'length'], ['natural', 'natural']],
    win: [['best', 'bestScore'], ['attack', 'attackScore'], ['solid', 'solidScore']],
    fortress: [['shield', 'shieldScore'], ['lock', 'lockScore'], ['draw', 'holdScore']],
    lightning: [['mate', 'lightningMate'], ['storm', 'stormScore'], ['kill', 'killScore']],
    bait: [['poison', 'poisonScore'], ['fork', 'forkScore'], ['bluff', 'bluffScore']],
    mimic: [['mirror', 'mirrorScore'], ['style', 'styleScore'], ['mimic', 'tasteScore']],
    beauty: [['motif', 'motifScore'], ['combo', 'comboScore'], ['quiet', 'quietScore']],
    sacrifice: [['sacWin', 'sacWinScore'], ['sacMate', 'sacMateScore'], ['tal', 'talScore']],
    minimal: [['trade', 'tradeScore'], ['lean', 'leanScore'], ['convert', 'convertScore']],
    amateur: [['am600', 'am600Score'], ['am750', 'am750Score'], ['am900', 'am900Score']]
  };
  var SPECIAL_KINDS = ['shield', 'lock', 'draw', 'mate', 'storm', 'kill', 'poison', 'fork', 'bluff', 'mirror', 'style', 'mimic',
    'motif', 'combo', 'quiet', 'sacWin', 'sacMate', 'tal', 'trade', 'lean', 'convert', 'am600', 'am750', 'am900'];
  var MODE_KINDS = {};
  Object.keys(MODE_PAIRS).forEach(function (m) {
    MODE_KINDS[m] = MODE_PAIRS[m].map(function (p) { return p[0]; });
  });

  function ChessCtor() {
    var b = window.ChessBundle;
    return b && (b.default || b.Chess || b);
  }
  function newChess(fen) {
    var C = ChessCtor();
    return fen ? new C(fen) : new C();
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function opposite(c) { return c === 'w' ? 'b' : 'w'; }

  /* ---------------- pontuação ---------------- */

  /** score do motor (perspectiva de quem move) → perspectiva das brancas. */
  function toWhite(score, turn) {
    if (!score) return { type: 'cp', value: 0 };
    return { type: score.type, value: turn === 'w' ? score.value : -score.value };
  }
  /** score na perspectiva das brancas → perspectiva de `color`. */
  function povScore(whiteScore, color) {
    if (!whiteScore) return { type: 'cp', value: 0 };
    return { type: whiteScore.type, value: color === 'w' ? whiteScore.value : -whiteScore.value };
  }
  /** score → centipeões equivalentes (mate vale ~±100000 - n*100). */
  function scoreToCp(whiteScore, color) {
    var v = povScore(whiteScore, color).value;
    if (whiteScore.type === 'cp') return v;
    return v > 0 ? (100000 - v * 100) : -(100000 - (-v) * 100);
  }
  function cpText(cp) {
    if (cp > 90000) return '+M' + Math.max(1, Math.round((100000 - cp) / 100));
    if (cp < -90000) return '-M' + Math.max(1, Math.round((100000 + cp) / 100));
    var p = cp / 100;
    return (p >= 0 ? '+' : '') + p.toFixed(2);
  }
  function fmtScore(score) {
    if (!score) return '—';
    if (score.type === 'mate') {
      return score.value > 0 ? '+M' + score.value : '-M' + (-score.value);
    }
    var p = score.value / 100;
    return (p >= 0 ? '+' : '') + (Math.abs(p) >= 10 ? p.toFixed(0) : p.toFixed(2));
  }
  /** Probabilidade aproximada de vitória das brancas (fórmula estilo lichess). */
  function whiteWinProb(whiteScore) {
    if (!whiteScore) return 0.5;
    if (whiteScore.type === 'mate') return whiteScore.value > 0 ? 0.99 : 0.01;
    return 1 / (1 + Math.exp(-0.00368208 * whiteScore.value));
  }

  /* ---------------- utilidades de lance ---------------- */

  function sanFromUci(fen, uci) {
    if (!uci || uci.length < 4) return uci || '?';
    var c = newChess(fen);
    try {
      return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
    } catch (e) { return uci; }
  }
  function pvSan(fen, pv, maxPlies) {
    var c = newChess(fen), out = [], n = Math.min(pv.length, maxPlies || 8);
    for (var i = 0; i < n; i++) {
      var u = pv[i];
      try {
        out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
      } catch (e) { break; }
    }
    return out;
  }
  function placementKey(fen) { return fen.split(' ').slice(0, 4).join(' '); }

  /** Posições (colocação de peças) já vistas na partida — para detectar repetição. */
  function seenPositions(chess) {
    var set = new Set();
    var cc = newChess();
    set.add(placementKey(cc.fen()));
    var hist = [];
    try { hist = chess.history({ verbose: true }); } catch (e) { hist = []; }
    for (var i = 0; i < hist.length; i++) {
      var m = hist[i];
      try {
        cc.move({ from: m.from, to: m.to, promotion: m.promotion });
        set.add(placementKey(cc.fen()));
      } catch (e) { break; }
    }
    return set;
  }

  /* ---------------- ameaças ---------------- */

  /**
   * Ameaças contra as peças de `color` na posição atual.
   * @returns {{kingSq:string|null, kingAttacked:boolean, attackedAround:string[],
   *            hanging:{square:string,type:string}[], attackedCount:number}}
   */
  function threats(chess, color) {
    var opp = opposite(color);
    var hasIsAttacked = typeof chess.isAttacked === 'function';
    function attacked(sq) { return hasIsAttacked ? chess.isAttacked(sq, opp) : false; }
    function defended(sq) { return hasIsAttacked ? chess.isAttacked(sq, color) : false; }

    var board = chess.board();
    var kingSq = null, myPieces = [];
    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var cell = board[r][f];
        if (!cell || cell.color !== color) continue;
        if (cell.type === 'k') kingSq = cell.square;
        else myPieces.push(cell);
      }
    }
    var attackedAround = [];
    if (kingSq && hasIsAttacked) {
      var fi = FILES.indexOf(kingSq[0]), ri = parseInt(kingSq[1], 10);
      for (var df = -1; df <= 1; df++) {
        for (var dr = -1; dr <= 1; dr++) {
          if (!df && !dr) continue;
          var nf = fi + df, nr = ri + dr;
          if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
          var sq = FILES[nf] + nr;
          if (attacked(sq)) attackedAround.push(sq);
        }
      }
    }
    var hanging = [], attackedCount = 0;
    for (var i = 0; i < myPieces.length; i++) {
      var p = myPieces[i];
      if (attacked(p.square)) {
        attackedCount++;
        if (!defended(p.square)) hanging.push({ square: p.square, type: p.type });
      }
    }
    return {
      kingSq: kingSq,
      kingAttacked: !!(kingSq && hasIsAttacked && attacked(kingSq)),
      attackedAround: attackedAround,
      hanging: hanging,
      attackedCount: attackedCount
    };
  }

  /* ---------------- duração estimada ---------------- */

  /**
   * Peças inimigas atacadas pela peça movida a partir da casa de destino
   * (garfo real: a própria peça ataca 2+ alvos, ou 1 peça + xeque).
   * @returns {{hits:string[], squares:string[], king:boolean}}
   */
  function movedPieceAttacks(chess, to, piece, color) {
    var opp = opposite(color);
    var tf = FILES.indexOf(to[0]), tr = parseInt(to[1], 10);
    var hits = [], squares = [], king = false;
    function enemyAt(f, r) {
      if (f < 0 || f > 7 || r < 1 || r > 8) return undefined;
      return chess.get(FILES[f] + r);
    }
    function record(cell, f, r) {
      if (!cell || cell.color !== opp) return;
      if (cell.type === 'k') { king = true; return; }
      hits.push(cell.type);
      squares.push(FILES[f] + r);
    }
    var KN = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
    var KG = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]], ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    function rays(dirs) {
      dirs.forEach(function (d) {
        for (var step = 1; step < 8; step++) {
          var f = tf + d[0] * step, r = tr + d[1] * step;
          var cell = enemyAt(f, r);
          if (!cell) continue;
          record(cell, f, r);
          break;
        }
      });
    }
    if (piece === 'n') KN.forEach(function (d) { var c = enemyAt(tf + d[0], tr + d[1]); record(c, tf + d[0], tr + d[1]); });
    else if (piece === 'k') KG.forEach(function (d) { var c = enemyAt(tf + d[0], tr + d[1]); record(c, tf + d[0], tr + d[1]); });
    else if (piece === 'p') {
      var dr = color === 'w' ? 1 : -1;
      [1, -1].forEach(function (df) { var c = enemyAt(tf + df, tr + dr); record(c, tf + df, tr + dr); });
    } else if (piece === 'b') rays(DIAG);
    else if (piece === 'r') rays(ORTH);
    else if (piece === 'q') rays(DIAG.concat(ORTH));
    return { hits: hits, squares: squares, king: king };
  }

  /* ---------------- motivos táticos "com nome" (modo Bonito) ---------------- */

  /** Direção normalizada de a para b se estiverem na mesma linha/coluna/diagonal; senão null. */
  function lineDir(a, b) {
    var df = FILES.indexOf(b[0]) - FILES.indexOf(a[0]), dr = parseInt(b[1], 10) - parseInt(a[1], 10);
    if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return null;
    var n = Math.max(Math.abs(df), Math.abs(dr));
    return [Math.round(df / n), Math.round(dr / n)];
  }

  /** Peças encontradas ao longo de um raio a partir de sq (no máximo 2). */
  function rayPieces(chess, sq, dir) {
    var out = [];
    var f = FILES.indexOf(sq[0]) + dir[0], r = parseInt(sq[1], 10) + dir[1];
    while (f >= 0 && f <= 7 && r >= 1 && r <= 8 && out.length < 2) {
      var c = chess.get(FILES[f] + r);
      if (c) out.push({ square: FILES[f] + r, type: c.type, color: c.color });
      f += dir[0]; r += dir[1];
    }
    return out;
  }

  /**
   * Cravadas, espetos e raios-X das nossas peças deslizantes na posição.
   * @returns {{pins:string[], relPins:string[], skewers:string[], xrays:string[]}}
   */
  function sliderMotifs(chess, color) {
    var opp = opposite(color);
    var res = { pins: [], relPins: [], skewers: [], xrays: [] };
    var DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]], ORTH = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    var b = chess.board();
    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var c = b[r][f];
        if (!c || c.color !== color || (c.type !== 'b' && c.type !== 'r' && c.type !== 'q')) continue;
        var dirs = c.type === 'b' ? DIAG : c.type === 'r' ? ORTH : DIAG.concat(ORTH);
        dirs.forEach(function (d) {
          var found = rayPieces(chess, c.square, d);
          if (found.length < 2 || found[0].color !== opp || found[1].color !== opp) return;
          var front = found[0], back = found[1];
          if (back.type === 'k') res.pins.push(front.square);
          else if (back.type === 'q') res.relPins.push(front.square);
          // Espeto: rei na frente (obrigado a sair) ou peça mais valiosa na frente de peça ≥ torre.
          if (front.type === 'k' || (front.type !== 'p' && back.type !== 'p' && back.type !== 'k' && VAL[front.type] > VAL[back.type])) res.skewers.push(front.square + '>' + back.square);
          if ((front.type === 'r' || front.type === 'q') && (back.type === 'r' || back.type === 'q')) res.xrays.push(front.square);
        });
      }
    }
    return res;
  }

  /** Casas inimigas atacadas por `color` (qualquer peça). */
  function attackedEnemySquares(chess, color) {
    if (typeof chess.isAttacked !== 'function') return [];
    var opp = opposite(color), out = [], b = chess.board();
    for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
      var c = b[r][f];
      if (c && c.color === opp && chess.isAttacked(c.square, color)) out.push(c.square);
    }
    return out;
  }

  function kingSquare(chess, color) {
    var b = chess.board();
    for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
      var c = b[r][f];
      if (c && c.type === 'k' && c.color === color) return c.square;
    }
    return null;
  }

  /** Quantas das 8 casas ao redor do rei estão ocupadas por peças próprias dele ou fora do tabuleiro. */
  function kingSurrounded(chess, sq) {
    if (!sq) return 0;
    var fi = FILES.indexOf(sq[0]), ri = parseInt(sq[1], 10), n = 0;
    for (var df = -1; df <= 1; df++) for (var dr = -1; dr <= 1; dr++) {
      if (!df && !dr) continue;
      var nf = fi + df, nr = ri + dr;
      if (nf < 0 || nf > 7 || nr < 1 || nr > 8) { n++; continue; }
      var c = chess.get(FILES[nf] + nr);
      if (c && c.color === chess.get(sq).color) n++;
    }
    return n;
  }

  /** Peças (sem peões nem reis) das duas cores. */
  function countPieces(chess) {
    var n = 0, b = chess.board();
    for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
      var c = b[r][f];
      if (c && c.type !== 'p' && c.type !== 'k') n++;
    }
    return n;
  }

  function distCenter(sq) {
    var f = FILES.indexOf(sq[0]), r = parseInt(sq[1], 10) - 1;
    return Math.max(Math.abs(f - 3.5), Math.abs(r - 3.5));
  }

  function distToEdge(sq) {
    var f = FILES.indexOf(sq[0]), r = parseInt(sq[1], 10) - 1;
    return Math.min(f, 7 - f, r, 7 - r);
  }

  function chebyshev(a, b) {
    return Math.max(Math.abs(FILES.indexOf(a[0]) - FILES.indexOf(b[0])), Math.abs(parseInt(a[1], 10) - parseInt(b[1], 10)));
  }

  function isCorner(sq) {
    if (!sq) return false;
    var f = FILES.indexOf(sq[0]), r = parseInt(sq[1], 10);
    return (f === 0 || f === 7) && (r === 1 || r === 8);
  }

  /**
   * Motivos táticos que o lance cria (comparando antes/depois).
   * @returns {{names:string[], score:number, forkHeavy:boolean, smothered:boolean, discoveredCheck:boolean,
   *            discoveredAttacks:number, newPins:number, newRelPins:number, newSkewers:number, newXrays:number,
   *            threatsCreated:number}}
   */
  function motifInfo(before, after, mv, isCheck, fork, forkHits, forkNames) {
    var color = mv.color, opp = opposite(color);
    var motifsBefore = sliderMotifs(before, color), motifsAfter = sliderMotifs(after, color);
    function newCount(list, prev) { return list.filter(function (x) { return prev.indexOf(x) < 0; }).length; }
    var newPins = newCount(motifsAfter.pins, motifsBefore.pins);
    var newRelPins = newCount(motifsAfter.relPins, motifsBefore.relPins);
    var newSkewers = newCount(motifsAfter.skewers, motifsBefore.skewers);
    var newXrays = newCount(motifsAfter.xrays, motifsBefore.xrays);
    var enemyKingAfter = kingSquare(after, opp);
    var attackedBefore = attackedEnemySquares(before, color), attackedAfter = attackedEnemySquares(after, color);
    var movedAttacks = fork.squares.slice();
    if (fork.king && enemyKingAfter) movedAttacks.push(enemyKingAfter);
    var discovered = attackedAfter.filter(function (sq) { return attackedBefore.indexOf(sq) < 0 && movedAttacks.indexOf(sq) < 0; });
    var discoveredCheck = isCheck && !fork.king;
    var discoveredAttacks = discovered.filter(function (sq) { return sq !== enemyKingAfter; }).length;
    var forkHeavy = forkHits >= 2 && (fork.king || fork.hits.some(function (t) { return t !== 'p'; }));
    var smothered = fork.king && (mv.promotion || mv.piece) === 'n' && kingSurrounded(after, enemyKingAfter) >= 5;
    var names = [];
    if (forkHeavy) names.push('Garfo (fork)');
    if (smothered) names.push('Enfiadinha (smothered mate)');
    if (discoveredCheck) names.push('Xeque descoberto');
    else if (discoveredAttacks) names.push('Ataque descoberto');
    if (newPins) names.push('Cravada (pin)');
    if (newRelPins) names.push('Cravada relativa');
    if (newSkewers) names.push('Espeto (skewer)');
    if (newXrays) names.push('Raio-X');
    var score = (forkHeavy ? 100 : 0) + (smothered ? 150 : 0) + (discoveredCheck ? 120 : 0) +
      discoveredAttacks * 80 + newPins * 90 + newRelPins * 55 + newSkewers * 70 + newXrays * 40;
    var threatsCreated = attackedAfter.filter(function (sq) { return attackedBefore.indexOf(sq) < 0; }).length;
    return { names: names, score: score, forkHeavy: forkHeavy, smothered: smothered, discoveredCheck: discoveredCheck,
      discoveredAttacks: discoveredAttacks, newPins: newPins, newRelPins: newRelPins, newSkewers: newSkewers,
      newXrays: newXrays, threatsCreated: threatsCreated, forkNames: forkNames || [] };
  }

  /** Lance legal (de `chess`) que cria mais motivos táticos; null se nenhum cria nada. */
  function bestMotifMove(chess) {
    var best = null, bestScore = 0;
    chess.moves({ verbose: true }).forEach(function (m) {
      var clone = newChess(chess.fen());
      try { clone.move({ from: m.from, to: m.to, promotion: m.promotion }); } catch (e) { return; }
      if (gameStatus(clone).over) return;
      var fork = movedPieceAttacks(clone, m.to, m.promotion || m.piece, m.color);
      var isCheck = m.san.indexOf('+') >= 0 || m.san.indexOf('#') >= 0;
      var info = motifInfo(chess, clone, m, isCheck, fork, fork.hits.length + (fork.king ? 1 : 0), []);
      if (info.score > bestScore) { bestScore = info.score; best = m; }
    });
    return best;
  }

  /** Maior captura disponível (por valor da peça capturada), como lance verbose. */
  function biggestCapture(chess) {
    var caps = chess.moves({ verbose: true }).filter(function (m) { return !!m.captured; });
    caps.sort(function (a, b) { return VAL[b.captured] - VAL[a.captured]; });
    return caps[0] || null;
  }

  /** Peão passado: nenhum peão inimigo nas colunas vizinhas, à frente. */
  function isPassedPawn(chess, sq, color) {
    var fi = FILES.indexOf(sq[0]), ri = parseInt(sq[1], 10);
    var dr = color === 'w' ? 1 : -1;
    for (var df = -1; df <= 1; df++) {
      var nf = fi + df;
      if (nf < 0 || nf > 7) continue;
      for (var r = ri + dr; r >= 1 && r <= 8; r += dr) {
        var c = chess.get(FILES[nf] + r);
        if (c && c.type === 'p' && c.color !== color) return false;
      }
    }
    return true;
  }

  /** Estimativa grosseira de lances (movimentos completos) até o fim da partida. */
  function estimateRemaining(chess, evalCpUser) {
    var board = chess.board(), mat = 0, pawns = 0;
    for (var r = 0; r < 8; r++) {
      for (var f = 0; f < 8; f++) {
        var c = board[r][f];
        if (!c || c.type === 'k') continue;
        mat += VAL[c.type];
        if (c.type === 'p') pawns++;
      }
    }
    var est = 10 + mat / 150 + pawns * 1.5;
    if (evalCpUser < -400) est *= 0.85;
    else if (evalCpUser > 400) est *= 0.9;
    return clamp(Math.round(est), 8, 120);
  }

  /* ---------------- análise completa ---------------- */

  function gameStatus(chess) {
    var turn = chess.turn();
    if (chess.isCheckmate()) return { over: true, code: 'checkmate', winner: opposite(turn), text: 'Xeque-mate', result: opposite(turn) === 'w' ? '1-0' : '0-1' };
    if (chess.isStalemate()) return { over: true, code: 'stalemate', text: 'Empate — afogamento', result: '1/2-1/2' };
    if (typeof chess.isInsufficientMaterial === 'function' && chess.isInsufficientMaterial()) return { over: true, code: 'material', text: 'Empate — material insuficiente', result: '1/2-1/2' };
    if (typeof chess.isThreefoldRepetition === 'function' && chess.isThreefoldRepetition()) return { over: true, code: 'threefold', text: 'Empate — tripla repetição', result: '1/2-1/2' };
    if (typeof chess.isDraw === 'function' && chess.isDraw()) return { over: true, code: 'draw', text: 'Empate', result: '1/2-1/2' };
    return { over: false, code: 'ongoing', text: '', result: '*' };
  }

  function whyFor(kind, c, ctx) {
    var out = [];
    if (kind === 'defensive') {
      if (c.mateAgainstUs !== null) out.push('Risco: mate forçado do adversário em ' + c.mateAgainstUs + ' lances');
      else out.push('Nenhum mate forçado contra você até a profundidade analisada');
      if (c.hangAfter < c.hangBefore) out.push('Reduz peças suas atacadas e indefesas (' + c.hangBefore + ' → ' + c.hangAfter + ')');
      else if (c.hangAfter === 0) out.push('Nenhuma peça sua fica pendurada depois do lance');
      if (ctx.th.kingAttacked) out.push('Sai do xeque');
      else if (c.kingZoneAfter < ctx.th.attackedAround.length) out.push('Menos casas atacadas ao redor do seu rei (' + ctx.th.attackedAround.length + ' → ' + c.kingZoneAfter + ')');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'longest') {
      out.push('Duração estimada: ~' + c.remaining + ' lances');
      if (c.isCapture) out.push('Envolve troca — simplifica, mas ainda é a linha mais longa disponível');
      else out.push('Evita troca e mantém mais material em jogo');
      if (c.mateAgainstUs !== null) out.push('Atenção: mate forçado em ' + c.mateAgainstUs + ' lances');
      else out.push('Sem mate forçado do adversário na análise');
      if (c.evalCpUser < -300) out.push('Posição difícil, porém jogável (' + c.evalUserText + ')');
    } else if (kind === 'natural') {
      if (c.isCastle) out.push('Roque — o lance natural de segurança do rei');
      if (c.develops) out.push('Desenvolve peça menor, padrão humano de abertura');
      if (c.recaptures) out.push('Recaptura óbvia: mantém o material em jogo');
      if (c.isCheck) out.push('Xeque: ganha tempo sem gastar material');
      out.push(c.dropCp > 80
        ? 'Perde ' + (c.dropCp / 100).toFixed(2) + ' peão(s) em relação à melhor do motor, mas continua jogável'
        : 'Quase tão boa quanto a melhor do motor (perda de ' + (c.dropCp / 100).toFixed(2) + ')');
      out.push('Lance que um humano faria sem hesitar');
    } else if (kind === 'best') {
      if (c.mateForUs === 0) out.push('Dá xeque-mate — a partida acaba aqui, a seu favor');
      else if (c.mateForUs !== null) out.push('Mate forçado em ' + c.mateForUs + ' lances — é só seguir a linha');
      else out.push('Melhor avaliação depois da resposta do adversário: ' + c.evalUserText);
      if (c.mateAgainstUs === null) out.push('Nenhum mate contra você na continuação analisada');
      out.push('Lance preferido do Stockfish nesta posição');
    } else if (kind === 'attack') {
      if (c.mateForUs === 0) out.push('Xeque-mate imediato!');
      else if (c.mateForUs !== null) out.push('Mate forçado em ' + c.mateForUs + ' lances!');
      else if (c.oppHanging > 0) out.push('Deixa ' + c.oppHanging + ' peça(s) do adversário pendurada(s)');
      else out.push('Maior pressão: avaliação ' + c.evalUserText);
      if (c.isCheck) out.push('Xeque: ganha tempo e restringe as respostas');
      if (c.captured) out.push('Ganha material: captura ' + PIECE_NAMES[c.captured]);
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'solid') {
      out.push('Mantém a vantagem sem complicações: ' + c.evalUserText);
      if (c.evalCpUser > 150 && c.isCapture) out.push('Troca favorável na frente — simplifica convertendo material');
      if (c.mateAgainstUs !== null) out.push('Atenção: mate em ' + c.mateAgainstUs + ' lances');
      else out.push('Sem risco de mate forçado');
      if (c.mateForUs !== null) out.push('Mate em ' + c.mateForUs + ' lances disponível na sequência');
    } else if (kind === 'shield') {
      if (c.isCastle) out.push('Roque — rei protegido e torre ativada');
      else if (c.piece === 'k') out.push('Atenção: move o rei sem rocar — só porque não há opção melhor para a segurança');
      else out.push('Mantém o rei protegido: escudo de ' + c.shieldPawns + ' peão(s), ' + c.kingZoneAfter + ' casa(s) inimiga(s) ao redor');
      if (c.kingZoneAfter < ctx.th.attackedAround.length) out.push('Reduz as casas atacadas ao redor do seu rei (' + ctx.th.attackedAround.length + ' → ' + c.kingZoneAfter + ')');
      if (c.hangAfter === 0) out.push('Nenhuma peça sua fica pendurada');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'lock') {
      out.push('Deixa o adversário com ' + c.oppMobilityAfter + ' lances possíveis (a menor mobilidade entre as opções)');
      if (c.isCapture) out.push('Atenção: é troca — só fecha a posição se não estiver atrás no material');
      else out.push('Não troca: mantém o material em jogo e a posição fechada');
      if (c.mateAgainstUs !== null) out.push('Atenção: mate em ' + c.mateAgainstUs + ' lances');
      else out.push('Sem mate forçado contra você na análise');
    } else if (kind === 'draw') {
      if (c.repeatAfter) out.push('Repete uma posição já vista — caminho direto pro empate');
      else if (c.evalCpUser < -100) out.push('Sem repetição disponível e posição difícil: entre as opções restantes, é a que menos piora (' + c.evalUserText + ')');
      else out.push('Sem repetição disponível agora: segura a posição com o lance mais seguro (' + c.evalUserText + ')');
      if (c.evalCpUser > 150) out.push('Você está na frente: repetir joga a vitória fora — use só se quiser o empate');
      else if (c.mateAgainstUs !== null) out.push('Atenção: mate em ' + c.mateAgainstUs + ' lances');
      else out.push('Sem mate forçado contra você na análise');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'mate') {
      if (c.mateForUs === 0) out.push('Xeque-mate imediato!');
      else if (c.mateForUs !== null) out.push('Mate forçado em ' + c.mateForUs + ' lances — siga a linha');
      else out.push('Sem mate forçado no horizonte: maior pressão possível (' + c.evalUserText + ')');
      if (c.isCheck) out.push('Xeque: obriga a resposta e ganha tempo');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'storm') {
      if (c.enemyKingZone > 0) out.push(c.enemyKingZone + ' casa(s) atacada(s) ao redor do rei dele');
      else out.push('Nenhuma casa ao redor do rei dele atacada ainda — prepara a tempestade');
      if (c.isCheck) out.push('Xeque: as respostas dele ficam restritas');
      if (c.oppHanging > 0) out.push('Deixa ' + c.oppHanging + ' peça(s) dele pendurada(s)');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'kill') {
      if (c.captured) out.push('Ganha material: captura ' + PIECE_NAMES[c.captured]);
      if (c.oppHanging > 0) out.push('Deixa ' + c.oppHanging + ' peça(s) dele pendurada(s) depois do lance');
      if ((c.captured || c.oppHanging > 0) && c.evalCpUser >= 0) out.push('Ataque com lucro material (' + c.evalUserText + ')');
      else if (c.evalCpUser < -100) out.push('Posição difícil: entre as opções restantes, é a que menos piora (' + c.evalUserText + ')');
      else out.push('Nenhuma peça dele disponível agora: maior pressão (' + c.evalUserText + ')');
      if (c.mateForUs !== null) out.push('Bônus: mate em ' + c.mateForUs + ' na linha');
    } else if (kind === 'poison') {
      if (c.hangAfter > 0) {
        out.push(c.movedHanging
          ? 'Oferece a própria peça movida: ela fica atacada e indefesa em ' + c.to + ' — a isca'
          : c.baitNew
            ? 'Oferece uma peça nova: ' + c.hangAfter + ' peça(s) sua atacada(s) e indefesa(s) — a isca'
            : 'Mantém ' + c.hangAfter + ' peça(s) sua atacada(s) e indefesa(s) — a isca continua em jogo');
        if (c.evalCpUser > 30) out.push('Se ele capturar, continua pior (' + c.evalUserText + ')');
        else out.push('Mesmo que ele capture, não fica melhor (' + c.evalUserText + ')');
      } else {
        out.push('Nenhuma isca segura agora: não há peça sua que compense deixar pendurada');
        out.push('Mantém a posição (' + c.evalUserText + ') esperando a chance de oferecer material');
      }
      if (c.isCheck) out.push('Xeque junto: mais difícil dele recusar a isca');
      if (c.oppHanging > 0) out.push('Ainda deixa ' + c.oppHanging + ' peça(s) dele pendurada(s)');
    } else if (kind === 'fork') {
      if (c.forkHits >= 2) out.push('Garfo: a peça movida ataca ' + c.forkHits + ' alvos (' + c.forkNames.join(', ') + ')');
      else if (c.forkHits === 1) out.push('Ataca ' + c.forkNames.join(', ') + ' a partir da casa de destino');
      else out.push('Nenhum garfo disponível nesta posição — lance de maior pressão');
      if (c.isCheck) out.push('Xeque junto: ele precisa responder e as outras ameaças ficam');
      if (c.oppHanging > 0) out.push(c.oppHanging + ' peça(s) dele pendurada(s) depois do lance');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'bluff') {
      if (c.bluffSafe && c.dropCp >= 15) {
        out.push(c.dropCp > 100
          ? 'Lance fora do óbvio: abre mão de ' + (c.dropCp / 100).toFixed(2) + ' peão(s) de vantagem, mas a posição segue jogável (' + c.evalUserText + ')'
          : 'Parece ruim, mas não é: perde só ' + (c.dropCp / 100).toFixed(2) + ' peão(s) em relação à melhor do motor');
        out.push('Pode induzir o adversário ao erro');
      } else if (c.bluffSafe) {
        out.push('Nenhum lance "estranho" que continue seguro: a própria melhor do motor já surpreende');
      } else {
        out.push('Nenhum blefe seguro nesta posição: os lances alternativos perdem mais de 0.8 peão');
        out.push('Entre as opções restantes, é a que menos piora');
      }
      out.push('Avaliação real depois do lance: ' + c.evalUserText);
    } else if (kind === 'mirror') {
      var last = ctx.opp && ctx.opp.last;
      var mirrorSan = ctx.mirrorSan;
      if (last && c.mirrorMatch) out.push('Espelho exato do último lance dele (' + last.san + ' → ' + c.san + ')');
      else if (last && c.looseMirror) out.push('Espelho aproximado: mesma peça que ele moveu (' + PIECE_NAMES[last.piece] + ') na mesma coluna (' + last.to[0] + ')');
      else if (last && c.isMirrorMove) out.push('O espelho exato (' + c.san + ') perde material demais (' + c.evalUserText + ') — fica fora; segura no ritmo dele');
      else if (last && c.mirrorLegal) out.push('O espelho exato (' + mirrorSan + ') não é bom lance agora — segue no estilo dele');
      else if (last) out.push('Espelho exato de ' + last.san + ' não é possível nesta posição — segue no ritmo dele');
      else out.push('Sem histórico do adversário ainda — segue a avaliação');
      if (ctx.opp && ctx.opp.favoritePiece && c.piece === ctx.opp.favoritePiece) out.push('Usa a peça que ele mais move: ' + PIECE_NAMES[ctx.opp.favoritePiece]);
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'style') {
      var opp = ctx.opp || {};
      if (opp.captureRate > 0.3 && c.captured) out.push('Ele troca muito (' + Math.round(opp.captureRate * 100) + '% dos lances) — você também');
      if (opp.checkRate > 0.15 && c.isCheck) out.push('Ele dá xeque com frequência — você também');
      if (c.enemyKingZone > 0) out.push(c.enemyKingZone + ' casa(s) atacada(s) ao redor do rei dele');
      if (!(opp.captureRate > 0.3 && c.captured) && !(opp.checkRate > 0.15 && c.isCheck) && c.enemyKingZone === 0) {
        out.push(opp.count ? 'Ele joga sem trocar nem dar xeque — lance quieto, no ritmo dele' : 'Sem histórico do adversário ainda');
      }
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'mimic') {
      var op = ctx.opp || {};
      if (op.favoritePiece && c.piece === op.favoritePiece) out.push('Usa a peça favorita dele: ' + PIECE_NAMES[op.favoritePiece]);
      else if (op.favoritePiece) out.push('A peça favorita dele (' + PIECE_NAMES[op.favoritePiece] + ') não tem bom lance agora');
      if (op.wing && (op.wing === 'k' ? FILES.indexOf(c.to[0]) >= 4 : FILES.indexOf(c.to[0]) < 4)) out.push('Vai para a mesma ala que ele (' + (op.wing === 'k' ? 'ala do rei' : 'ala da dama') + ')');
      if (op.count && op.captureRate > 0.25) out.push('Ele captura em ' + Math.round(op.captureRate * 100) + '% dos lances');
      else if (op.count) out.push('Ele raramente captura (' + Math.round(op.captureRate * 100) + '% dos lances)');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'motif') {
      if (c.motifNames.length === 1 && c.motifNames[0] === 'Mate') out.push('Xeque-mate — o lance mais bonito de todos');
      else if (c.motifNames.length) {
        out.push('Lance com nome: ' + c.motifNames.join(' + '));
        if (c.motifNames.length > 1) out.push('Dupla tática — dois motivos no mesmo lance');
        else if (c.forkHeavy && c.forkNames.length) out.push('A peça movida ataca ' + c.forkHits + ' alvos (' + c.forkNames.join(', ') + ')');
      } else out.push('Nenhum lance "com nome" disponível agora — segue a avaliação');
      if (c.evalCpUser < 0) out.push('Atenção: custa ' + (c.evalCpUser / 100).toFixed(2) + ' — só vale se a tática realmente funcionar');
      else out.push('Bonito e bom: ' + c.evalUserText + ' depois da melhor resposta');
    } else if (kind === 'combo') {
      if (c.mateForUs !== null) out.push(c.mateForUs === 0 ? 'Xeque-mate!' : 'Mate forçado em ' + c.mateForUs + ' lances');
      if (c.isCheck) out.push('Xeque');
      if (c.captured) out.push('Captura ' + PIECE_NAMES[c.captured]);
      if (c.oppHanging > 0) out.push('Deixa ' + c.oppHanging + ' peça(s) dele pendurada(s)');
      if (c.motifNames.length) out.push('Motivo tático: ' + c.motifNames.join(', '));
      if (!c.isCheck && !c.captured && c.oppHanging === 0 && !c.motifNames.length) out.push('Sem jogada de efeito entre as opções restantes — melhor lance normal');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'quiet') {
      if (!c.isCheck && !c.captured) out.push('Lance silencioso: sem xeque nem captura');
      if (c.threatsCreated > 0) out.push('Cria ' + c.threatsCreated + ' ameaça(s) nova(s) — ele precisa reagir');
      if (c.oppHanging > 0) out.push(c.oppHanging + ' peça(s) dele pendurada(s) depois do lance');
      if (c.mateForUs !== null) out.push('Ameaça mate em ' + c.mateForUs + ' lances');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'sacWin') {
      if (c.isSac && c.sacSound) {
        out.push(c.movedHanging ? 'Oferece ' + PIECE_NAMES[c.piece] + ' de propósito — fica atacada e indefesa em ' + c.to : 'Troca desfavorável de propósito: dá ' + PIECE_NAMES[c.piece] + ' por ' + PIECE_NAMES[c.captured]);
        out.push('O motor confirma: mesmo capturando, você continua melhor (' + c.evalUserText + ')');
        if (c.mateForUs !== null) out.push('Na linha principal há mate em ' + c.mateForUs);
      } else if (c.isSac) out.push('Sacrifício disponível, mas o motor diz que perde (' + c.evalUserText + ') — evitado');
      else out.push('Nenhum sacrifício ganha nesta posição — segue o melhor lance');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'sacMate') {
      if (c.isSac && c.sacSound && c.mateForUs !== null) {
        out.push('Sacrifício de mate: entrega ' + PIECE_NAMES[c.piece] + ' e vem mate em ' + c.mateForUs);
        out.push('Siga a linha — cada lance dele é forçado');
      } else if (c.isSac && c.sacSound) {
        out.push('Sacrifício com ataque: a peça dada abre o rei dele');
        if (c.isCheck) out.push('Xeque junto: ele não tem tempo de defender tudo');
      } else out.push('Sem sacrifício de mate disponível — segue o melhor lance de ataque');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'tal') {
      if (c.isCheck) out.push('Xeque — estilo Tal: obriga ele a defender');
      if (c.isSac && c.sacSound) out.push('Complica com material: peça oferecida (' + PIECE_NAMES[c.piece] + ')');
      out.push('Ele fica com ' + c.oppMobilityAfter + ' lances possíveis (quanto menos, mais restrito)');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'trade') {
      if (c.captured) {
        out.push('Tira ' + PIECE_NAMES[c.captured] + ' do tabuleiro — ' + c.piecesAfter + ' peça(s) restante(s)');
        if (c.evalCpUser < -20) out.push('Atenção: a troca custa ' + (c.evalCpUser / 100).toFixed(2) + ' — feita porque o objetivo é simplificar');
      } else if (ctx.hasCapture) out.push('As capturas disponíveis pioram demais a avaliação — lance que prepara uma troca melhor');
      else out.push('Nenhuma captura disponível — lance que prepara a troca');
      if (c.evalCpUser > 150 && c.captured) out.push('Você está na frente: trocar aproxima a vitória');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'lean') {
      if (c.captured && c.captured !== 'p') out.push('Troca peça (' + PIECE_NAMES[c.captured] + ') — exército enxuto: ' + c.piecesAfter + ' peça(s) em jogo');
      else if (c.piecesAfter <= 8) out.push('Fase de finais: ' + c.piecesAfter + ' peça(s) em jogo');
      else if (ctx.hasCapture) out.push('Só sobra troca de peão ou troca que piora — lance que mantém o jogo simples');
      else out.push('Sem troca de peça disponível agora — lance que mantém o jogo simples');
      if (c.kingAct > 0) out.push('Rei caminhando para o centro — técnica de final');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'convert') {
      if (c.mateForUs !== null) out.push(c.mateForUs === 0 ? 'Xeque-mate!' : 'Mate forçado em ' + c.mateForUs + ' — com poucas peças');
      if (c.cornerPush > 0) out.push('Encurrala o rei dele no canto — técnica de mate com pouco material');
      else if (c.edgePush > 0) out.push('Empurra o rei dele para a borda — técnica de mate com pouco material');
      if (c.kingApproach > 0) out.push('Aproxima o seu rei do dele — o passo que decide o final');
      if (c.passedPush > 0) out.push('Peão passado avança — cada casa vale mais');
      if (c.mateForUs === null && !c.cornerPush && !c.edgePush && !c.kingApproach && !c.passedPush) out.push('Conversão: mantém a vantagem sem complicar');
      out.push('Avaliação depois do lance: ' + c.evalUserText);
    } else if (kind === 'am600' || kind === 'am750' || kind === 'am900') {
      var lvl = kind === 'am600' ? '600' : kind === 'am750' ? '750' : '900';
      var pct = kind === 'am600' ? '60' : kind === 'am750' ? '65' : '70';
      var alvo = kind === 'am600' ? '1.3' : kind === 'am750' ? '1.0' : '0.8';
      var attr = [];
      if (c.isCapture) attr.push('Captura ' + PIECE_NAMES[c.captured] + ' em ' + c.to);
      if (c.isCheck) attr.push('dá xeque');
      if (c.forkHits >= 2) attr.push('ataca duas peças de uma vez');
      else if (c.oppHanging === 1) attr.push('deixa uma peça dele atacada e sem defesa');
      else if (c.oppHanging > 1) attr.push('deixa ' + c.oppHanging + ' peças dele atacadas e sem defesa');
      if (c.isCastle) attr.push('faz o roque');
      else if (c.develops) attr.push('desenvolve ' + PIECE_NAMES[c.piece]);
      out.push(attr.length
        ? attr.join(', ') + ' — lance comum de quem tem ~' + lvl + ' (mira ≈' + pct + '% de precisão)'
        : 'Lance simples, sem tática — o tipo de lance que sai natural para um ' + lvl + ' (mira ≈' + pct + '% de precisão)');
      var cost;
      if (c.dropCp >= 30) cost = 'Custa ~' + (c.dropCp / 100).toFixed(1) + (c.dropCp >= 150 ? ' peões' : ' peão') + ' para o melhor lance do motor (alvo do nível: ~' + alvo + ')';
      else cost = 'O motor não listou lance que perca ' + alvo + ' peão aqui — este custa só ~' + (c.dropCp / 100).toFixed(1) + ', e a precisão desta jogada fica acima do alvo';
      if (c.hangAfter === 1) cost += '; uma peça sua fica atacada e sem defesa depois do lance';
      else if (c.hangAfter > 1) cost += '; ' + c.hangAfter + ' peças suas ficam atacadas e sem defesa depois do lance';
      out.push(cost, 'Avaliação depois do lance: ' + c.evalUserText);
    }
    return out.slice(0, 3);
  }

  /**
   * @param {{engine:object, chess:object, userColor:'w'|'b', settings:object, onProgress?:function}} ctx
   */
  function analyze(ctx) {
    var engine = ctx.engine, chess = ctx.chess, userColor = ctx.userColor, settings = ctx.settings;
    var onProgress = ctx.onProgress || function () {};
    var isCancelled = typeof ctx.isCancelled === 'function' ? ctx.isCancelled : function () { return false; };
    var mode = MODE_KINDS[ctx.mode] ? ctx.mode : 'survival';
    function cancelledError() {
      var e = new Error('análise cancelada');
      e.cancelled = true;
      return e;
    }
    var fen = chess.fen();
    var turn = chess.turn();
    var status = gameStatus(chess);
    var th = threats(chess, turn);
    var hist = [];

    // Partida encerrada: não há o que analisar.
    if (status.over) {
      return Promise.resolve({
        fen: fen, turn: turn, userColor: userColor, moveNumber: 1,
        status: status, depth: 0, evalWhite: null, evalUserText: '—',
        winProbWhite: 0.5, duration: { moves: 0, text: '—' },
        threats: th, baseLines: [], candidates: [],
        recs: { defensive: null, longest: null, natural: null },
        exchanges: []
      });
    }
    try { hist = chess.history({ verbose: true }); } catch (e) { hist = []; }
    var lastMove = hist.length ? hist[hist.length - 1] : null;
    var seen = seenPositions(chess);
    var moveNumber = chess.moveNumber ? chess.moveNumber() : Math.floor(hist.length / 2) + 1;

    // Perfil do adversário (para o modo Imitador): peça favorita, taxas de
    // captura/xeque, flanco preferido e último lance.
    var oppColor = opposite(userColor);
    var oppMoves = hist.filter(function (m) { return m.color === oppColor; });
    var oppProfile = { count: oppMoves.length, captures: 0, checks: 0, byPiece: {}, last: oppMoves.length ? oppMoves[oppMoves.length - 1] : null };
    var wingSum = 0;
    oppMoves.forEach(function (m) {
      if (m.captured) oppProfile.captures++;
      if (m.san.indexOf('+') >= 0 || m.san.indexOf('#') >= 0) oppProfile.checks++;
      oppProfile.byPiece[m.piece] = (oppProfile.byPiece[m.piece] || 0) + 1;
      wingSum += FILES.indexOf(m.to[0]);
    });
    var favPiece = null, favCount = 0;
    Object.keys(oppProfile.byPiece).forEach(function (p) {
      if (oppProfile.byPiece[p] > favCount) { favCount = oppProfile.byPiece[p]; favPiece = p; }
    });
    oppProfile.favoritePiece = favPiece;
    oppProfile.captureRate = oppProfile.count ? oppProfile.captures / oppProfile.count : 0;
    oppProfile.checkRate = oppProfile.count ? oppProfile.checks / oppProfile.count : 0;
    oppProfile.wing = oppProfile.count ? (wingSum / oppProfile.count < 3.5 ? 'q' : 'k') : null; // ala da dama vs ala do rei

    // Modo Amador precisa de uma lista larga de lances (inclui os medianos) para mirar a perda alvo.
    var basePromise = engine.analyze(fen, {
      depth: settings.depth,
      multipv: mode === 'amateur' ? Math.max(16, settings.candidates) : Math.max(3, settings.candidates),
      // mais linhas pedem mais tempo; no modo Amador não há reanálise por candidato, então compensa
      movetime: mode === 'amateur' ? Math.round(settings.movetime * 1.5) : settings.movetime
    });

    return basePromise.then(function (base) {
      if (!base.lines.length) {
        throw new Error('o motor não retornou linhas para esta posição');
      }
      var baseLines = base.lines.map(function (l, i) {
        var uci = l.pv[0];
        return {
          rank: i, multipv: l.multipv, depth: l.depth,
          scoreWhite: toWhite(l.score, turn),
          uci: uci, san: sanFromUci(fen, uci),
          lineText: pvSan(fen, l.pv, 8).join(' '),
          pv: l.pv
        };
      });
      var topCpUser = scoreToCp(baseLines[0].scoreWhite, userColor);

      var piecesBefore = countPieces(chess);
      var ourKingBefore = kingSquare(chess, userColor), enemyKingBefore = kingSquare(chess, opposite(userColor));

      // Duração estimada da posição atual.
      var durationMoves = estimateRemaining(chess, topCpUser);
      var bestScoreUser = povScore(baseLines[0].scoreWhite, userColor);
      if (bestScoreUser.type === 'mate') {
        durationMoves = Math.min(durationMoves, Math.max(1, Math.abs(bestScoreUser.value)));
      }

      var list = baseLines.slice(0, mode === 'amateur' ? 30 : settings.candidates);

      // Modo Imitador: o espelho vertical do último lance do adversário entra
      // como candidato mesmo quando o motor não o lista no MultiPV.
      var mirrorUci = null, mirrorLegal = false;
      if (oppProfile.last) {
        mirrorUci = oppProfile.last.from[0] + (9 - parseInt(oppProfile.last.from[1], 10)) +
          oppProfile.last.to[0] + (9 - parseInt(oppProfile.last.to[1], 10)) + (oppProfile.last.promotion || '');
        var mclone = newChess(fen);
        try { mclone.move({ from: mirrorUci.slice(0, 2), to: mirrorUci.slice(2, 4), promotion: mirrorUci[4] }); mirrorLegal = true; } catch (e) { mirrorLegal = false; }
        if (mirrorLegal && mode === 'mimic' && !list.some(function (l) { return l.uci === mirrorUci; })) {
          list.push({ rank: list.length, multipv: 0, depth: 0, scoreWhite: null, uci: mirrorUci, san: sanFromUci(fen, mirrorUci), lineText: sanFromUci(fen, mirrorUci), extra: true });
        }
      }
      // Modo Bonito: o lance que cria mais motivos táticos entra como candidato
      // mesmo quando o motor não o lista no MultiPV (a avaliação dele decide depois).
      if (mode === 'beauty') {
        var bm = bestMotifMove(chess);
        if (bm) {
          var bmUci = bm.from + bm.to + (bm.promotion || '');
          if (!list.some(function (l) { return l.uci === bmUci; })) {
            list.push({ rank: list.length, multipv: 0, depth: 0, scoreWhite: null, uci: bmUci, san: bm.san, lineText: bm.san, extra: true });
          }
        }
      }
      // Modo Enxuto (e o 600 do modo Amador, que é guloso): a maior captura disponível entra como candidato.
      if (mode === 'minimal' || mode === 'amateur') {
        var bc = biggestCapture(chess);
        if (bc) {
          var bcUci = bc.from + bc.to + (bc.promotion || '');
          if (!list.some(function (l) { return l.uci === bcUci; })) {
            list.push({ rank: list.length, multipv: 0, depth: 0, scoreWhite: null, uci: bcUci, san: bc.san, lineText: bc.san, extra: true });
          }
        }
      }
      // Modo Amador: o amador também considera lances "qualquer" que o motor nem lista (senão, em
      // posição tranquila, só existem lances bons e não há como mirar a perda alvo). Escolhe, com
      // sorteio fixo pela posição (mesma posição → mesmos lances), até 3 lances legais fora da lista
      // cuja casa de destino não esteja atacada (não pendura peça à toa). O motor os avalia depois.
      if (mode === 'amateur') {
        var legalAm = chess.moves({ verbose: true });
        var inList = {};
        list.forEach(function (l) { inList[l.uci] = true; });
        var safeAm = legalAm.filter(function (m) {
          var u = m.from + m.to + (m.promotion || '');
          if (inList[u]) return false;
          var cl = newChess(fen);
          try { cl.move({ from: m.from, to: m.to, promotion: m.promotion || 'q' }); } catch (e) { return false; }
          return typeof cl.isAttacked !== 'function' || !cl.isAttacked(m.to, opposite(turn));
        });
        var seedAm = 7;
        for (var si = 0; si < fen.length; si++) seedAm = (seedAm * 31 + fen.charCodeAt(si)) >>> 0;
        var rndAm = function () { seedAm = (seedAm * 1103515245 + 12345) >>> 0; return seedAm / 4294967296; };
        var extraAm = [];
        while (safeAm.length && extraAm.length < 3) extraAm.push(safeAm.splice(Math.floor(rndAm() * safeAm.length), 1)[0]);
        extraAm.forEach(function (m) {
          var u = m.from + m.to + (m.promotion || '');
          list.push({ rank: list.length, multipv: 0, depth: 0, scoreWhite: null, uci: u, san: m.san, lineText: m.san, extra: true, amateurPick: true });
        });
      }
      var candidates = [];
      var p = Promise.resolve();
      list.forEach(function (line, idx) {
        p = p.then(function () {
          if (isCancelled()) throw cancelledError();
          onProgress(idx + 1, list.length, line.san);
          var clone = newChess(fen);
          var mv;
          try {
            mv = clone.move({ from: line.uci.slice(0, 2), to: line.uci.slice(2, 4), promotion: line.uci[4] });
          } catch (e) { return; } // lance ilegal não entra

          var afterFen = clone.fen();
          var oppTurn = clone.turn();
          var enemyKingAfter0 = kingSquare(clone, opposite(userColor));

          // Posição terminal depois do nosso lance (mate, afogamento, empate):
          // o build wasm do motor trava com "go" em posição sem lances — trata direto.
          var afterStatus = gameStatus(clone);
          if (afterStatus.over) {
            var weMated = afterStatus.code === 'checkmate'; // quem move é quem levou o mate
            var evalCpT = weMated ? 100000 : 0;
            var remainingT = weMated ? 1 : 0;
            var safetyT = weMated ? 100 : 60;
            var lengthT = weMated ? 2 : 1;
            var dropCpT = Math.max(0, topCpUser - evalCpT);
            var naturalT = clamp(100 - dropCpT / 4, 0, 100) * 0.55 + [10, 6, 3][Math.min(idx, 2)];
            if (weMated) naturalT += 20;
            naturalT = clamp(Math.round(naturalT), 0, 100);
            candidates.push({
              rank: idx, san: mv.san, uci: line.uci, from: mv.from, to: mv.to,
              piece: mv.piece, captured: mv.captured || null, promotion: mv.promotion || null,
              isCapture: !!mv.captured,
              isCheck: weMated || mv.san.indexOf('+') >= 0,
              isCastle: mv.flags.indexOf('k') >= 0 || mv.flags.indexOf('q') >= 0,
              develops: false, recaptures: false,
              evalUserText: weMated ? 'mate' : 'empate',
              evalCpUser: evalCpT, dropCp: dropCpT,
              motifNames: weMated ? ['Mate'] : [], forkNames: [], forkHits: 0, forkHeavy: false, smothered: false,
              discoveredCheck: false, discoveredAttacks: 0, newPins: 0, newRelPins: 0, newSkewers: 0, newXrays: 0,
              threatsCreated: 0, isSac: false, sacValue: 0, sacSound: false, captureSac: false,
              piecesAfter: piecesBefore, kingAct: 0, cornerPush: 0, kingApproach: 0, passedPush: 0,
              oppMobilityAfter: 0, enemyKingZone: 0, repeatAfter: 0, shieldPawns: 0, mirrorMatch: false,
              isMirrorMove: false, looseMirror: false, baitNew: false, bluffSafe: false, movedHanging: false,
              mateForUs: weMated ? 0 : null, mateAgainstUs: null,
              remaining: remainingT,
              hangBefore: th.hanging.length, hangAfter: 0, kingZoneAfter: 0,
              safety: safetyT, length: lengthT, natural: naturalT,
              oppHanging: 0, bestScore: evalCpT, attackScore: evalCpT + 1000, solidScore: evalCpT,
              shieldScore: 0, lockScore: 0, holdScore: 0, lightningMate: 0, stormScore: 0, killScore: 0,
              poisonScore: 0, forkScore: 0, bluffScore: 0, mirrorScore: 0, styleScore: 0, tasteScore: 0,
              motifScore: 0, comboScore: 0, quietScore: 0, sacWinScore: 0, sacMateScore: 0, talScore: 0,
              tradeScore: 0, leanScore: 0, convertScore: 0, am600Score: 0, am750Score: 0, am900Score: 0,
              replies: [], lineText: mv.san + (weMated ? '#' : '')
            });
            if (weMated) {
              // Mate dado domina qualquer modo: todas as políticas pontuam no topo.
              var top = candidates[candidates.length - 1];
              ['shieldScore', 'lockScore', 'holdScore', 'lightningMate', 'stormScore', 'killScore', 'poisonScore', 'forkScore', 'bluffScore',
                'mirrorScore', 'styleScore', 'tasteScore', 'motifScore', 'comboScore', 'quietScore', 'sacWinScore', 'sacMateScore', 'talScore',
                'tradeScore', 'leanScore', 'convertScore', 'am600Score', 'am750Score', 'am900Score'].forEach(function (k) { top[k] = 1000000; });
            }
            return;
          }

          // Modo Amador: a avaliação da própria linha-base já basta (mesma busca do topo → perda consistente,
          // e rápido: sem reanálise por candidato). Candidatos injetados (extra) continuam sendo analisados.
          var fast = mode === 'amateur' && !line.extra;
          var afterPromise = fast
            ? Promise.resolve({ lines: [], fast: true })
            : engine.analyze(afterFen, {
              depth: Math.max(6, settings.depth - 4),
              multipv: 3,
              movetime: Math.max(150, Math.round(settings.movetime * 0.45))
            });
          return afterPromise.then(function (resp) {
            var rlines = (resp.lines && resp.lines.length ? resp.lines : []).map(function (l) {
              return { multipv: l.multipv, depth: l.depth, scoreWhite: toWhite(l.score, oppTurn), pv: l.pv };
            });
            var best = rlines[0];
            var evalAfterWhite = best ? best.scoreWhite : (line.scoreWhite || { type: 'cp', value: 0 });
            var evalAfterUser = povScore(evalAfterWhite, userColor);
            var evalCpUser = scoreToCp(evalAfterWhite, userColor);

            var mateForUs = null, mateAgainstUs = null;
            if (resp.fast && line.scoreWhite && line.scoreWhite.type === 'mate') {
              var uFast = povScore(line.scoreWhite, userColor).value;
              if (uFast > 0) mateForUs = uFast; else mateAgainstUs = -uFast;
            }
            rlines.forEach(function (l) {
              if (l.scoreWhite.type !== 'mate') return;
              var u = povScore(l.scoreWhite, userColor).value;
              if (u > 0) { if (mateForUs === null || u < mateForUs) mateForUs = u; }
              else { var n = -u; if (mateAgainstUs === null || n < mateAgainstUs) mateAgainstUs = n; }
            });

            var est = estimateRemaining(clone, evalCpUser);
            var remaining = est;
            if (mateAgainstUs !== null) remaining = Math.min(remaining, Math.max(1, mateAgainstUs));
            if (mateForUs !== null) remaining = Math.min(remaining, Math.max(1, mateForUs));

            var thAfter = threats(clone, userColor);
            var hangBefore = th.hanging.length, hangAfter = thAfter.hanging.length;

            // Nota defensiva
            var safety = clamp(evalCpUser / 12 + 50, 0, 100);
            if (mateAgainstUs !== null) safety = Math.min(safety, Math.max(0, 18 - mateAgainstUs * 2));
            else if (mateForUs !== null) safety = Math.max(safety, 88);
            safety += (hangBefore - hangAfter) * 7;
            safety = clamp(Math.round(safety), 0, 100);

            // Nota de duração
            var length = clamp(remaining * 0.85, 0, 100);
            if (mateAgainstUs !== null) length = Math.min(length, 14);
            if (evalCpUser < -350) length -= 10;
            if (evalCpUser < -800) length -= 10;
            length = clamp(Math.round(length), 0, 100);

            // Nota de naturalidade
            var dropCp = Math.max(0, topCpUser - evalCpUser);
            var natural = clamp(100 - dropCp / 4, 0, 100) * 0.55;
            natural += [10, 6, 3][Math.min(idx, 2)];
            var home = mv.color === 'w' ? '1' : '8';
            var isCastle = mv.flags.indexOf('k') >= 0 || mv.flags.indexOf('q') >= 0;
            var develops = (mv.piece === 'n' || mv.piece === 'b') && mv.from[1] === home && moveNumber <= 14;
            var recaptures = !!(mv.captured && lastMove && lastMove.to === mv.to);
            var isCheck = mv.san.indexOf('+') >= 0 || mv.san.indexOf('#') >= 0;
            if (develops) natural += 12;
            if (isCastle) natural += 14;
            if (recaptures) natural += 10;
            if (isCheck) natural += 5;
            if (mv.piece === 'k' && !isCastle && moveNumber <= 20) natural -= 14;
            if (mv.piece === 'p' && moveNumber <= 12 && 'de'.indexOf(mv.from[0]) >= 0 && 'de'.indexOf(mv.to[0]) >= 0) natural += 5;
            if (seen.has(placementKey(afterFen))) natural -= 18;
            if (mv.to[1] === home && (mv.piece === 'n' || mv.piece === 'b') && moveNumber > 8) natural -= 8;
            natural = clamp(Math.round(natural), 0, 100);

            // Notas do modo vitória
            var thOpp = threats(clone, opposite(userColor));
            var oppHanging = thOpp.hanging.length;
            var bestScore = evalCpUser;
            var attackScore = (mateForUs !== null ? 100000 - mateForUs * 1000 : 0) +
              evalCpUser + oppHanging * 60 + (isCheck ? 25 : 0) +
              (mv.captured ? VAL[mv.captured] * 0.3 : 0);
            var solidScore = evalCpUser +
              (mv.captured && evalCpUser > 150 ? 25 : 0) +
              (mateForUs !== null ? Math.max(0, 500 - mateForUs * 50) : 0);

            // ---- dados extras para os modos especiais ----
            var oppMobilityAfter = 0;
            try { oppMobilityAfter = clone.moves().length; } catch (e) { oppMobilityAfter = 0; }
            var enemyKingZone = thOpp.attackedAround.length;
            var repeatAfter = seen.has(placementKey(afterFen)) ? 1 : 0;
            var shieldPawns = 0;
            (function () {
              var b = clone.board(), kSq = null;
              for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
                var c = b[r][f];
                if (c && c.type === 'k' && c.color === userColor) kSq = c.square;
              }
              if (!kSq) return;
              var kf = FILES.indexOf(kSq[0]), kr = parseInt(kSq[1], 10);
              var dr = userColor === 'w' ? 1 : -1;
              for (var df = -1; df <= 1; df++) {
                for (var rr = 1; rr <= 2; rr++) {
                  var nf = kf + df, nr = kr + dr * rr;
                  if (nf < 0 || nf > 7 || nr < 1 || nr > 8) continue;
                  var pc = clone.get(FILES[nf] + nr);
                  if (pc && pc.type === 'p' && pc.color === userColor) shieldPawns++;
                }
              }
            })();

            // ---- Fortaleza ----
            var shieldScore = safety * 0.8 + shieldPawns * 12 - thAfter.attackedAround.length * 10 +
              (isCastle ? 25 : 0) - (mv.piece === 'k' && !isCastle ? 25 : 0) + evalCpUser * 0.05;
            var lockScore = safety * 0.6 + clamp(40 - oppMobilityAfter / 3, 0, 40) +
              (mv.captured && evalCpUser < 0 ? -20 : 0) + repeatAfter * 15 + evalCpUser * 0.05;
            var holdScore = repeatAfter * 500 +
              (evalCpUser > 150 ? -200 : clamp(-Math.abs(evalCpUser) * 0.6, -200, 0)) +
              safety * 0.3;

            // ---- Mate Relâmpago ----
            var matePriority = mateForUs !== null ? 100000 - mateForUs * 2000 : 0;
            var lightningMate = matePriority + attackScore * 0.5 + (isCheck ? 30 : 0);
            var stormScore = enemyKingZone * 55 + (isCheck ? 45 : 0) + oppHanging * 30 +
              evalCpUser * 0.3 + matePriority * 0.5;
            var killScore = attackScore + (mv.captured ? VAL[mv.captured] * 0.6 : 0) +
              oppHanging * 25 + matePriority * 0.3;

            // ---- Isca ----
            var fork = movedPieceAttacks(clone, mv.to, mv.promotion || mv.piece, userColor);
            var forkHits = fork.hits.length + (fork.king ? 1 : 0);
            var forkNames = fork.hits.map(function (t) { return PIECE_NAMES[t]; });
            if (fork.king) forkNames.push('rei (xeque)');
            var movedHanging = thAfter.hanging.some(function (h) { return h.square === mv.to; });
            var baitNew = movedHanging || hangAfter > hangBefore;
            var safeBait = evalCpUser < -150 ? -10000 : 0;
            var poisonScore = (hangAfter > 0 ? 60 : 0) + (baitNew ? 35 : 0) + hangAfter * 20 +
              clamp(evalCpUser + 60, 0, 160) + (isCheck ? 15 : 0) + safeBait;
            var forkValue = fork.hits.reduce(function (s, t) { return s + VAL[t] / 10; }, 0) + (fork.king ? 40 : 0);
            var forkScore = (forkHits >= 2 ? 220 : 0) + forkHits * 50 + forkValue + oppHanging * 55 +
              (isCheck ? 25 : 0) + (mv.captured ? 25 : 0) + evalCpUser * 0.25 + safeBait;
            var bluffSafe = evalCpUser > -80;
            var bluffScore = bluffSafe ? dropCp * 1.2 + (idx >= 2 ? 30 : 0) : -10000;

            // ---- Imitador ----
            var isMirrorMove = !!(mirrorUci && mv.from === mirrorUci.slice(0, 2) && mv.to === mirrorUci.slice(2, 4));
            var mirrorBonus = (isMirrorMove && evalCpUser >= -120) ? 100000 : 0;
            // Espelho aproximado: mesma peça que ele moveu, indo para a mesma coluna.
            var looseMirror = !!(oppProfile.last && !isMirrorMove && evalCpUser >= -120 &&
              (mv.promotion || mv.piece) === oppProfile.last.piece && mv.to[0] === oppProfile.last.to[0]);
            var tasteGuard = evalCpUser < -120 ? -5000 : 0;
            var mirrorScore = mirrorBonus + (looseMirror ? 500 : 0) + (oppProfile.favoritePiece === mv.piece ? 120 : 0) +
              evalCpUser * 0.4 + tasteGuard;
            var styleScore = (oppProfile.captureRate > 0.3 && mv.captured ? 70 : 0) +
              (oppProfile.checkRate > 0.15 && isCheck ? 70 : 0) +
              (enemyKingZone > 0 && (oppProfile.checkRate > 0.08 || oppProfile.captureRate > 0.3) ? 45 : 0) +
              evalCpUser * 0.4 + tasteGuard;
            var tasteScore = (oppProfile.favoritePiece === mv.piece ? 100 : 0) +
              (oppProfile.wing && (oppProfile.wing === 'k' ? FILES.indexOf(mv.to[0]) >= 4 : FILES.indexOf(mv.to[0]) < 4) ? 50 : 0) +
              (mv.captured && oppProfile.captureRate > 0.25 ? 40 : 0) +
              (oppProfile.last && !!oppProfile.last.captured === !!mv.captured ? 30 : 0) +
              evalCpUser * 0.35 + tasteGuard;

            // ---- Modo Bonito: lances "com nome" (garfo, cravada, espeto, descoberta, raio-X) ----
            var mi = motifInfo(chess, clone, mv, isCheck, fork, forkHits, forkNames);
            var motifNames = mi.names, forkHeavy = mi.forkHeavy, smothered = mi.smothered;
            var motifScore = mi.score + evalCpUser * 0.5 + (evalCpUser < -100 ? -5000 : 0);
            var comboOk = evalCpUser >= -60 && dropCp <= 150;
            var comboScore = (mateForUs !== null ? 100000 - mateForUs * 1000 : 0) + (isCheck ? 45 : 0) +
              oppHanging * 60 + (mv.captured ? VAL[mv.captured] * 0.4 : 0) + motifNames.length * 50 +
              evalCpUser * 0.5 + (comboOk ? 0 : -5000);
            var quietScore = (!isCheck && !mv.captured ? 80 : 0) + mi.threatsCreated * 50 + oppHanging * 60 +
              (mateForUs !== null ? 100000 - mateForUs * 1000 : 0) + evalCpUser * 0.5 + (evalCpUser < -80 ? -5000 : 0);

            // ---- Modo Sacrifício: dá a peça, mas só se o motor confirma que ganha ----
            var captureSac = !!(mv.captured && VAL[mv.piece] > VAL[mv.captured] &&
              typeof clone.isAttacked === 'function' && clone.isAttacked(mv.to, opposite(userColor)));
            var sacValue = movedHanging ? VAL[mv.promotion || mv.piece] : (captureSac ? VAL[mv.piece] - VAL[mv.captured] : 0);
            var isSac = sacValue > 0;
            var sacSound = isSac && (evalCpUser >= -50 || mateForUs !== null);
            var sacWinScore = (isSac ? (sacSound ? 400 + sacValue * 1.2 : -5000) : 0) + evalCpUser * 0.8 +
              (mateForUs !== null ? 500 - mateForUs * 50 : 0);
            var sacMateScore = (isSac && sacSound && mateForUs !== null ? 100000 - mateForUs * 2000 : 0) +
              (isSac && sacSound ? 300 + sacValue : (isSac ? -5000 : 0)) + attackScore * 0.3 + evalCpUser * 0.4;
            var talScore = (isCheck ? 80 : 0) + (isSac ? (sacSound ? sacValue * 0.8 : -5000) : 0) +
              clamp(40 - oppMobilityAfter, 0, 40) * 2 + (mv.captured ? VAL[mv.captured] * 0.3 : 0) +
              evalCpUser * 0.4 + (evalCpUser < -120 ? -5000 : 0);

            // ---- Modo Enxuto: ganhar com poucas peças ----
            var piecesAfter = countPieces(clone);
            var kingAct = (piecesAfter <= 8 && mv.piece === 'k') ? Math.round((distCenter(mv.from) - distCenter(mv.to)) * 25) : 0;
            // No modo Enxuto a troca é o objetivo: aceita até 0.8 peão de concessão, nunca mais.
            var tradeOk = evalCpUser >= -80;
            var tradeScore = (mv.captured ? VAL[mv.captured] : 0) +
              (mv.captured && mv.captured !== 'p' && mv.piece !== 'p' ? 40 : 0) +
              (evalCpUser > 150 && mv.captured ? 30 : 0) + evalCpUser * 0.6 + (tradeOk ? 0 : -5000);
            var leanScore = (mv.captured && mv.captured !== 'p' ? VAL[mv.captured] * 0.8 + 60 : 0) +
              (piecesAfter <= 8 ? 60 : 0) + (piecesAfter <= 4 ? 80 : 0) + (piecesAfter < piecesBefore ? 20 : 0) +
              kingAct + evalCpUser * 0.5 + (tradeOk ? 0 : -5000);
            // Só conta se o lance MUDA a situação do rei dele (senão qualquer lance "empurra" um rei parado na borda).
            var edgeBefore = enemyKingBefore ? distToEdge(enemyKingBefore) : 3, edgeAfter = enemyKingAfter0 ? distToEdge(enemyKingAfter0) : 3;
            var cornerBefore = isCorner(enemyKingBefore), cornerAfter = isCorner(enemyKingAfter0);
            var edgePush = edgeAfter < edgeBefore ? 30 : 0;
            var cornerPush = cornerAfter && !cornerBefore ? 80 : 0;
            var ourKingAfter = kingSquare(clone, userColor);
            var kingApproach = (piecesAfter <= 8 && ourKingAfter && enemyKingAfter0 && ourKingBefore && enemyKingBefore &&
              chebyshev(ourKingAfter, enemyKingAfter0) < chebyshev(ourKingBefore, enemyKingBefore)) ? 30 : 0;
            var pawnRank = mv.to[1] ? parseInt(mv.to[1], 10) : 0;
            var passedPush = (mv.piece === 'p' && isPassedPawn(clone, mv.to, userColor))
              ? 20 + (userColor === 'w' ? pawnRank - 2 : 9 - pawnRank) * 6 : 0;
            var convertScore = (mateForUs !== null ? 100000 - mateForUs * 2000 : 0) + edgePush + cornerPush + kingApproach +
              passedPush + evalCpUser * 0.5 + (evalCpUser < -50 ? -5000 : 0);

            // ---- Modo Amador: o lance que uma pessoa de ~600/750/900 Elo faria ----
            // Quanto mais fraco o nível, mais pesam captura, xeque e "ataque" e menos pesa a
            // avaliação do motor (a pessoa não calcula até o fim). Nunca recomenda lance que
            // perca mais do que a tolerância do nível nem que entre em mate contra você.
            // ---- Modo Amador: cada cartão MIRA uma perda fixa contra o melhor lance ----
            // Pela fórmula de win% da Chess.com, perder ~130 cp num lance ≈ 58% de precisão, ~105 ≈ 64%, ~80 ≈ 72%.
            // Escolhe o lance cuja perda (dropCp) fica mais perto do alvo; nunca acima de tol (não entrega peça)
            // nem em mate contra. Mate em 1 sempre aparece.
            var AM = { 600: { target: 130, tol: 320 }, 750: { target: 105, tol: 260 }, 900: { target: 80, tol: 200 } };
            var amAttract = (mv.captured ? 6 : 0) + (isCheck ? 4 : 0) + ((develops || isCastle) ? 2 : 0) + (forkHits >= 2 ? 3 : 0);
            var amScoreOf = function (p) {
              if (mateForUs === 0) return 1000000;
              var guard = (mateAgainstUs !== null || dropCp > p.tol) ? -5000 : 0;
              return guard - Math.abs(dropCp - p.target) * 10 + amAttract;
            };
            var am600Score = amScoreOf(AM[600]), am750Score = amScoreOf(AM[750]), am900Score = amScoreOf(AM[900]);

            var replies = rlines.slice(0, 3).map(function (l) {
              return {
                san: sanFromUci(afterFen, l.pv[0]),
                uci: l.pv[0],
                evalUserText: fmtScore(povScore(l.scoreWhite, userColor)),
                lineText: pvSan(afterFen, l.pv, 6).join(' ')
              };
            });
            if (!replies.length && line.pv && line.pv[1]) {
              // caminho rápido: a resposta dele vem da PV da linha-base
              replies = [{
                san: sanFromUci(afterFen, line.pv[1]), uci: line.pv[1],
                evalUserText: fmtScore(evalAfterUser), lineText: pvSan(fen, line.pv, 6).join(' ')
              }];
            }

            candidates.push({
              rank: idx, san: mv.san, uci: line.uci, from: mv.from, to: mv.to,
              piece: mv.piece, captured: mv.captured || null, promotion: mv.promotion || null,
              isCapture: !!mv.captured, isCheck: isCheck, isCastle: isCastle,
              develops: develops, recaptures: recaptures,
              evalUserText: fmtScore(evalAfterUser), evalCpUser: evalCpUser,
              dropCp: dropCp,
              mateForUs: mateForUs, mateAgainstUs: mateAgainstUs,
              remaining: remaining,
              hangBefore: hangBefore, hangAfter: hangAfter,
              kingZoneAfter: thAfter.attackedAround.length,
              safety: safety, length: length, natural: natural,
              oppHanging: oppHanging, bestScore: bestScore, attackScore: attackScore, solidScore: solidScore,
              oppMobilityAfter: oppMobilityAfter, enemyKingZone: enemyKingZone,
              repeatAfter: repeatAfter, shieldPawns: shieldPawns, mirrorMatch: mirrorBonus > 0,
              isMirrorMove: isMirrorMove, mirrorLegal: mirrorLegal, looseMirror: looseMirror,
              forkHits: forkHits, forkNames: forkNames, baitNew: baitNew, bluffSafe: bluffSafe, movedHanging: movedHanging,
              shieldScore: shieldScore, lockScore: lockScore, holdScore: holdScore,
              lightningMate: lightningMate, stormScore: stormScore, killScore: killScore,
              poisonScore: poisonScore, forkScore: forkScore, bluffScore: bluffScore,
              mirrorScore: mirrorScore, styleScore: styleScore, tasteScore: tasteScore,
              motifNames: motifNames, forkHeavy: forkHeavy, discoveredCheck: mi.discoveredCheck, discoveredAttacks: mi.discoveredAttacks,
              newPins: mi.newPins, newRelPins: mi.newRelPins, newSkewers: mi.newSkewers, newXrays: mi.newXrays, smothered: smothered,
              threatsCreated: mi.threatsCreated, isSac: isSac, sacValue: sacValue, sacSound: sacSound, captureSac: captureSac,
              piecesAfter: piecesAfter, kingAct: kingAct, edgePush: edgePush, cornerPush: cornerPush, kingApproach: kingApproach, passedPush: passedPush,
              motifScore: motifScore, comboScore: comboScore, quietScore: quietScore, sacWinScore: sacWinScore, sacMateScore: sacMateScore, talScore: talScore,
              tradeScore: tradeScore, leanScore: leanScore, convertScore: convertScore,
              am600Score: am600Score, am750Score: am750Score, am900Score: am900Score,
              replies: replies,
              lineText: best
                ? pvSan(fen, [line.uci].concat(best.pv.slice(0, 5)), 6).join(' ')
                : (line.pv ? pvSan(fen, line.pv, 6).join(' ') : mv.san)
            });
          });
        });
      });

      return p.then(function () {
        if (isCancelled()) throw cancelledError();
        if (!candidates.length) throw new Error('nenhum lance candidato válido');

        // Escolha das três recomendações (sem repetir lances), por modo.
        var used = new Set();
        var recs = {};
        var pairs = MODE_PAIRS[mode] || MODE_PAIRS.survival;
        pairs.forEach(function (pair) {
          var kind = pair[0], key = pair[1];
          var sorted = candidates.slice().sort(function (a, b) {
            return (b[key] - a[key]) || (b.evalCpUser - a.evalCpUser);
          });
          // No modo Amador cada cartão mostra o lance verdadeiro daquele nível (pode coincidir).
          var pick = mode === 'amateur' ? sorted[0] : (sorted.filter(function (c) { return !used.has(c); })[0] || sorted[0]);
          recs[kind] = pick;
          used.add(pick);
        });
        var amNote = {};
        if (mode === 'amateur') {
          var lvName = { am600: '60%', am750: '65%', am900: '70%' };
          pairs.forEach(function (pair) {
            var mine = recs[pair[0]];
            if (!mine) return;
            var same = pairs.filter(function (q) { return recs[q[0]] && recs[q[0]].uci === mine.uci; }).map(function (q) { return lvName[q[0]]; });
            if (same.length === 3) amNote[pair[0]] = 'Nesta posição os três níveis escolhem o mesmo lance';
            else if (same.length === 2) amNote[pair[0]] = 'Aqui os níveis ' + same.join(' e ') + ' escolhem o mesmo lance';
          });
        }

        // Trocas disponíveis (avaliadas pelo motor quando não estão entre os candidatos).
        var byUci = {};
        candidates.forEach(function (c) { byUci[c.uci] = c; });
        var captures = chess.moves({ verbose: true }).filter(function (m) { return !!m.captured; }).slice(0, 6);
        var exchanges = [];
        var q = Promise.resolve();
        captures.forEach(function (m) {
          var uci = m.from + m.to + (m.promotion || '');
          q = q.then(function () {
            if (isCancelled()) throw cancelledError();
            var known = byUci[uci];
            var evalCp;
            if (known) {
              evalCp = known.evalCpUser;
              return evalCp;
            }
            var clone = newChess(fen);
            try { clone.move({ from: m.from, to: m.to, promotion: m.promotion }); }
            catch (e) { return null; }
            var capStatus = gameStatus(clone);
            if (capStatus.over) return capStatus.code === 'checkmate' ? 100000 : 0;
            return engine.analyze(clone.fen(), {
              depth: Math.max(6, settings.depth - 5),
              multipv: 1,
              movetime: Math.max(120, Math.round(settings.movetime * 0.35))
            }).then(function (r) {
              if (!r.lines.length) return null;
              return scoreToCp(toWhite(r.lines[0].score, clone.turn()), userColor);
            });
          }).then(function (evalCp) {
            if (evalCp === null || evalCp === undefined) return;
            var delta = evalCp - topCpUser;
            exchanges.push({
              san: m.san, uci: uci, piece: m.piece, captured: m.captured,
              quality: delta >= 50 ? 'boa' : (delta <= -50 ? 'ruim' : 'neutra'),
              deltaCp: delta,
              evalUserText: cpText(evalCp)
            });
          });
        });

        return q.then(function () {
          // Risco global de mate (melhor defesa possível).
          var mateRisk = null;
          candidates.forEach(function (c) {
            if (c.mateAgainstUs !== null && (mateRisk === null || c.mateAgainstUs < mateRisk)) mateRisk = c.mateAgainstUs;
          });

          var recsOut = {};
          pairs.forEach(function (pair) {
            recsOut[pair[0]] = recs[pair[0]] ? attachWhy(recs[pair[0]], pair[0]) : null;
          });

          return {
            fen: fen,
            turn: turn,
            userColor: userColor,
            mode: mode,
            moveNumber: moveNumber,
            status: status,
            depth: base.depth,
            evalWhite: baseLines[0].scoreWhite,
            evalUserText: fmtScore(povScore(baseLines[0].scoreWhite, userColor)),
            winProbWhite: whiteWinProb(baseLines[0].scoreWhite),
            duration: { moves: durationMoves, text: '~' + durationMoves + ' lances' },
            threats: {
              inCheck: th.kingAttacked,
              kingSq: th.kingSq,
              attackedAround: th.attackedAround,
              hanging: th.hanging,
              attackedCount: th.attackedCount,
              mateRisk: mateRisk
            },
            baseLines: baseLines.slice(0, Math.max(6, settings.candidates)).map(function (l) {
              return {
                rank: l.rank, san: l.san, uci: l.uci,
                evalUserText: fmtScore(povScore(l.scoreWhite, userColor)),
                lineText: l.lineText, depth: l.depth
              };
            }),
            candidates: candidates,
            recs: recsOut,
            exchanges: exchanges.sort(function (a, b) { return b.deltaCp - a.deltaCp; })
          };

          function attachWhy(c, kind) {
            if (!c) return null;
            var copy = {};
            Object.keys(c).forEach(function (k) { copy[k] = c[k]; });
            copy.kind = kind;
            copy.why = whyFor(kind, c, { th: th, opp: oppProfile, mirrorSan: mirrorLegal ? sanFromUci(fen, mirrorUci) : null, hasCapture: chess.moves().some(function (m) { return !!m.captured; }) });
            // Mate dado: os cards dos modos especiais avisam em vez de dizer "não disponível".
            if (c.mateForUs === 0 && SPECIAL_KINDS.indexOf(kind) >= 0) copy.why = ['Xeque-mate — a partida acaba aqui, a seu favor'].concat(copy.why.slice(0, 2));
            if (amNote[kind]) copy.why.push(amNote[kind]);
            return copy;
          }
        });
      });
    });
  }

  /** Avaliação leve (quando não é a vez do usuário): só eval + ameaças estáticas. */
  function quickEval(engine, chess, userColor, settings) {
    var fen = chess.fen(), turn = chess.turn();
    var status = gameStatus(chess);
    var th = threats(chess, turn);
    if (status.over) {
      return Promise.resolve({
        fen: fen, turn: turn, status: status, threats: th,
        evalUserText: '—', evalWhite: null, winProbWhite: 0.5,
        duration: { moves: estimateRemaining(chess, 0), text: '—' },
        depth: 0
      });
    }
    return engine.analyze(fen, {
      depth: Math.min(10, settings.depth),
      multipv: 1,
      movetime: Math.min(500, settings.movetime)
    }).then(function (r) {
      var sw = r.lines.length ? toWhite(r.lines[0].score, turn) : null;
      var cpUser = sw ? scoreToCp(sw, userColor) : 0;
      var moves = estimateRemaining(chess, cpUser);
      return {
        fen: fen, turn: turn, status: status, threats: th,
        evalUserText: sw ? fmtScore(povScore(sw, userColor)) : '—',
        evalWhite: sw, winProbWhite: sw ? whiteWinProb(sw) : 0.5,
        duration: { moves: moves, text: '~' + moves + ' lances' },
        depth: r.depth
      };
    });
  }

  NS.Survival = {
    MODE_KINDS: MODE_KINDS,
    // expostos para testes unitários dos detectores táticos
    _internals: {
      sliderMotifs: sliderMotifs, movedPieceAttacks: movedPieceAttacks, attackedEnemySquares: attackedEnemySquares,
      isPassedPawn: isPassedPawn, kingSurrounded: kingSurrounded, countPieces: countPieces, kingSquare: kingSquare
    },
    analyze: analyze,
    quickEval: quickEval,
    threats: threats,
    gameStatus: gameStatus,
    estimateRemaining: estimateRemaining,
    pvSan: pvSan,
    sanFromUci: sanFromUci,
    fmtScore: fmtScore,
    povScore: povScore,
    toWhite: toWhite,
    scoreToCp: scoreToCp,
    cpText: cpText,
    whiteWinProb: whiteWinProb,
    PIECE_NAMES: PIECE_NAMES,
    PIECE_GLYPH: PIECE_GLYPH,
    opposite: opposite
  };
})(window.CTA);
