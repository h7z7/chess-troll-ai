/* Chess Troll AI — app.js
 * Controlador: estado da partida, entrada de lances (SAN/UCI/PGN/tabuleiro),
 * análise sobrevivência, painéis, configurações, IA e persistência.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var ChessNS = window.ChessBundle;
  var Chess = ChessNS.default || ChessNS;
  var $ = function (id) { return document.getElementById(id); };
  var esc = NS.UI.escapeHtml;

  var KIND_LABEL = {
    defensive: 'Mais defensiva', longest: 'Mais longa', natural: 'Mais natural',
    best: 'Melhor lance', attack: 'Mais agressiva', solid: 'Conversão sólida',
    shield: 'Escudo do rei', lock: 'Jogo travado', draw: 'Segurar o empate',
    mate: 'Mate mais rápido', storm: 'Tempestade no rei', kill: 'Ganho de material',
    poison: 'Peça envenenada', fork: 'Garfo', bluff: 'Parece erro',
    mirror: 'Espelho', style: 'Estilo dele', mimic: 'Mesmo gosto',
    motif: 'Lance com nome', combo: 'Jogada de efeito', quiet: 'Lance silencioso',
    sacWin: 'Sacrifício ganhador', sacMate: 'Sacrifício de mate', tal: 'Estilo Tal',
    trade: 'Troca geral', lean: 'Final enxuto', convert: 'Conversão mínima',
    am600: 'Precisão ~60%', am750: 'Precisão ~65%', am900: 'Precisão ~70%'
  };
  var KIND_SHORT = {
    defensive: 'Defensiva', longest: 'Longa', natural: 'Natural',
    best: 'Melhor', attack: 'Ataque', solid: 'Sólida',
    shield: 'Escudo', lock: 'Travar', draw: 'Empate',
    mate: 'Mate', storm: 'Tempestade', kill: 'Material',
    poison: 'Isca', fork: 'Garfo', bluff: 'Bluff',
    mirror: 'Espelho', style: 'Estilo', mimic: 'Gosto',
    motif: 'Nome', combo: 'Efeito', quiet: 'Silencioso',
    sacWin: 'Sac.', sacMate: 'Sac. mate', tal: 'Tal',
    trade: 'Troca', lean: 'Enxuto', convert: 'Conversão',
    am600: '60%', am750: '65%', am900: '70%'
  };
  var MODE_NAME = {
    survival: 'Sobrevivência', win: 'Vitória', fortress: 'Fortaleza',
    lightning: 'Mate Relâmpago', bait: 'Isca', mimic: 'Imitador',
    beauty: 'Bonito', sacrifice: 'Sacrifício', minimal: 'Enxuto', amateur: 'Amador'
  };

  var state = {
    chess: new Chess(),
    userColor: 'w',
    flipped: false,
    settings: null,
    engine: null,
    engineReady: false,
    analysis: null,
    lightEval: null,
    analysisToken: 0,
    activeRec: 'longest',
    replyKind: 'longest',
    pendingAnalyze: false,
    restored: false
  };
  var board = null;

  /* ============================ boot ============================ */

  function boot() {
    state.settings = NS.Store.loadSettings();
    state.userColor = state.settings.userColor === 'b' ? 'b' : 'w';
    if (!NS.Survival.MODE_KINDS[state.settings.mode]) state.settings.mode = 'survival';

    var saved = NS.Store.loadGame();
    if (saved && saved.pgn) {
      try {
        var c = new Chess();
        c.loadPgn(saved.pgn);
        state.chess = c;
        state.userColor = saved.userColor === 'b' ? 'b' : 'w';
        state.restored = c.history().length > 0;
      } catch (e) { /* partida salva inválida → começa do zero */ }
    }

    board = new NS.UI.BoardView($('board'), $('boardArrows'), {
      onMove: function (m) { applyMoveObj(m.from, m.to, m.promotion); },
      onPromotion: function (from, to, cb) { askPromotion(from, to, cb); }
    });

    bindUI();
    syncSettingsForm();
    updateColorButtons();
    updateModeUI();
    renderAll();
    initEngine();
    updateAiTag();
    renderAiHistory();
    if (state.restored) NS.UI.toast('Partida anterior restaurada');
  }

  /* ============================ motor ============================ */

  function initEngine() {
    state.engine = new NS.UciEngine();
    state.engine.onStatus = function (s, name) {
      updateEnginePill(s, name);
      if (s === 'ready' && !state.engineReady) {
        state.engineReady = true;
        if (state.pendingAnalyze) { state.pendingAnalyze = false; maybeAnalyze(); }
      }
    };
    state.engine.init().catch(function (e) {
      NS.UI.toast('Stockfish não iniciou: ' + (e.message || e));
    });
  }

  function updateEnginePill(status, name) {
    var pill = $('enginePill');
    pill.className = 'engine-pill ' + (status === 'ready' ? 'ready' : status === 'error' ? 'error' : '');
    var label = 'iniciando motor…';
    if (status === 'ready') label = 'motor pronto';
    if (status === 'error') label = 'motor falhou';
    $('engineText').textContent = label;
    $('enginePill').title = status === 'ready' && name ? name : label;
  }

  /* ============================ análise ============================ */

  function maybeAnalyze() {
    state.analysisToken++;
    var token = state.analysisToken;
    var status = NS.Survival.gameStatus(state.chess);

    if (status.over) {
      state.analysis = null; state.lightEval = null;
      hideProgress();
      renderPanelsForGameOver(status);
      renderStatus();
      renderBoard();
      return;
    }
    if (!state.engineReady) { state.pendingAnalyze = true; return; }

    if (state.chess.turn() === state.userColor) runFullAnalysis(token);
    else runLightEval(token);
  }

  function runFullAnalysis(token) {
    showProgress('analisando posição…', 0);
    $('recsSub').textContent = 'analisando…';
    $('btnAnalyze').disabled = true;

    NS.Survival.analyze({
      engine: state.engine,
      chess: state.chess,
      userColor: state.userColor,
      mode: state.settings.mode,
      settings: state.settings,
      isCancelled: function () { return token !== state.analysisToken; },
      onProgress: function (i, total, san) {
        if (token !== state.analysisToken) return;
        showProgress('analisando ' + i + ' de ' + total + ': ' + san, total ? i / total : 0);
      }
    }).then(function (a) {
      if (token !== state.analysisToken) return;
      state.analysis = a;
      state.lightEval = null;
      renderAnalysis();
      renderStatus();
      renderBoard();
    }).catch(function (err) {
      if (token !== state.analysisToken) return;
      if (err && err.cancelled) return; // análise substituída por outra mais nova
      hideProgress();
      $('recsSub').textContent = 'erro na análise';
      $('recList').innerHTML = '<div class="empty">Falha ao analisar: ' + esc(err.message || String(err)) + '</div>';
      NS.UI.toast('Erro do motor: ' + (err.message || err));
    }).finally(function () {
      if (token === state.analysisToken) { hideProgress(); $('btnAnalyze').disabled = false; }
    });
  }

  function runLightEval(token) {
    NS.Survival.quickEval(state.engine, state.chess, state.userColor, state.settings)
      .then(function (r) {
        if (token !== state.analysisToken) return;
        state.lightEval = r;
        state.analysis = null;
        renderStatus();
        renderThreats(r.threats);
        showRecsWaiting();
        renderBoard();
      })
      .catch(function () { /* silencioso: tenta de novo no próximo lance */ });
  }

  function showProgress(text, frac) {
    var p = $('analysisProgress');
    p.hidden = false;
    $('progressText').textContent = text;
    if (typeof frac === 'number') p.style.opacity = String(0.6 + 0.4 * Math.min(1, frac));
  }
  function hideProgress() { $('analysisProgress').hidden = true; }

  function renderPanelsForGameOver(status) {
    $('recsSub').textContent = 'partida encerrada';
    $('recList').innerHTML = '<div class="empty">' + esc(status.text) + '. Use “Reiniciar” ou importe um PGN para uma nova partida.</div>';
    $('repliesCard').hidden = true;
    $('threatsList').innerHTML = '<li class="muted">—</li>';
    $('exchangesList').innerHTML = '<li class="muted">—</li>';
    $('linesList').innerHTML = '<li class="muted">Partida encerrada.</li>';
    $('linesMeta').textContent = '—';
  }

  function showRecsWaiting() {
    $('recsSub').textContent = 'aguardando sua vez';
    $('recList').innerHTML = '<div class="empty">Vez do adversário. Informe o lance dele no campo acima para receber as três recomendações.</div>';
    $('repliesCard').hidden = true;
    $('exchangesList').innerHTML = '<li class="muted">—</li>';
    $('linesList').innerHTML = '<li class="muted">A análise completa roda quando for a sua vez.</li>';
    $('linesMeta').textContent = '—';
  }

  /* ============================ render ============================ */

  function renderAll() {
    renderBoard();
    renderHistory();
    renderStatus();
  }

  function currentKinds() {
    return NS.Survival.MODE_KINDS[state.settings.mode] || NS.Survival.MODE_KINDS.survival;
  }

  function setMode(mode) {
    if (!NS.Survival.MODE_KINDS[mode]) return;
    if (state.settings.mode === mode) return;
    state.settings.mode = mode;
    NS.Store.saveSettings(state.settings);
    var kinds = currentKinds();
    state.activeRec = kinds[0];
    state.replyKind = kinds[0];
    state.analysis = null;
    updateModeUI();
    renderAll();
    maybeAnalyze();
  }

  function updateModeUI() {
    var m = NS.Survival.MODE_KINDS[state.settings.mode] ? state.settings.mode : 'survival';
    state.settings.mode = m;
    Array.prototype.forEach.call(document.querySelectorAll('.mode-chip'), function (el) {
      el.classList.toggle('selected', el.getAttribute('data-mode') === m);
    });
    var sub = $('brandSub');
    if (sub) sub.textContent = 'copiloto · modo ' + (MODE_NAME[m] || 'sobrevivência').toLowerCase();
  }

  function kingSquare(color) {
    var b = state.chess.board();
    for (var r = 0; r < 8; r++) for (var f = 0; f < 8; f++) {
      var c = b[r][f];
      if (c && c.type === 'k' && c.color === color) return c.square;
    }
    return null;
  }

  function renderBoard() {
    var hist = state.chess.history({ verbose: true });
    var lastMove = hist.length ? hist[hist.length - 1] : null;
    var status = NS.Survival.gameStatus(state.chess);
    var checkSq = (!status.over && state.chess.inCheck()) ? kingSquare(state.chess.turn()) : null;
    board.setChess(state.chess, {
      userColor: state.userColor,
      flipped: state.flipped,
      lastMove: lastMove,
      checkSq: checkSq
    });
    updateArrows();
  }

  function updateArrows() {
    var a = state.analysis;
    if (!a || NS.Survival.gameStatus(state.chess).over) { board.setArrows([], null); return; }
    var arrows = [];
    currentKinds().forEach(function (k) {
      var r = a.recs[k];
      if (r) arrows.push({ from: r.from, to: r.to, kind: k });
    });
    board.setArrows(arrows, state.activeRec);
  }

  function renderStatus() {
    var status = NS.Survival.gameStatus(state.chess);
    var src = state.analysis || state.lightEval;
    var sw = src ? src.evalWhite : null;
    var prob = sw ? NS.Survival.whiteWinProb(sw) : 0.5;
    var turn = state.chess.turn();

    $('evalFill').style.width = (prob * 100).toFixed(1) + '%';
    $('evalText').textContent = src ? src.evalUserText : '—';
    $('evalWin').textContent = sw ? Math.round(prob * 100) + '% brancas' : '';

    var st = $('statusText');
    st.className = 'turn-badge';
    if (status.over) {
      st.textContent = status.text;
      st.classList.add('over');
    } else if (state.chess.inCheck()) {
      st.textContent = 'Xeque! ' + (turn === state.userColor ? 'Sua vez' : 'vez do adversário');
      st.classList.add('check');
    } else {
      st.textContent = turn === state.userColor
        ? 'Sua vez — escolha o lance'
        : 'Vez do adversário — informe o lance';
    }
    $('durationText').textContent = (src && src.duration && src.duration.moves)
      ? 'duração estimada: ' + src.duration.text : '';
    $('depthBadge').textContent = (src && src.depth) ? 'prof. ' + src.depth : 'prof. —';
  }

  function renderAnalysis() {
    var a = state.analysis;
    if (!a) return;
    var kinds = currentKinds();
    if (kinds.indexOf(state.replyKind) < 0) state.replyKind = kinds[0];
    if (kinds.indexOf(state.activeRec) < 0) state.activeRec = kinds[0];
    $('recsSub').textContent = a.candidates.length + ' candidatos · prof. ' + a.depth;
    renderRecs(a);
    renderReplies(a);
    renderThreats(a.threats);
    renderExchanges(a.exchanges);
    renderLines(a.baseLines, a.depth);
    updateArrows();
  }

  function renderRecs(a) {
    var html = '';
    currentKinds().forEach(function (k) {
      var r = a.recs[k];
      if (!r) return;
      var pills = [];
      if (r.remaining > 0) pills.push('<span class="pill">~' + r.remaining + ' lances</span>');
      if (r.mateAgainstUs !== null) pills.push('<span class="pill bad">mate em ' + r.mateAgainstUs + '</span>');
      if (r.mateForUs === 0) pills.push('<span class="pill good">xeque-mate!</span>');
      else if (r.mateForUs !== null) pills.push('<span class="pill good">mate em ' + r.mateForUs + '</span>');
      if (r.isCapture) pills.push('<span class="pill warn">troca</span>');
      if (r.isCheck) pills.push('<span class="pill">xeque</span>');
      if (r.isCastle) pills.push('<span class="pill good">roque</span>');
      if (r.forkHits >= 2) pills.push('<span class="pill good">garfo</span>');
      if (r.baitNew) pills.push('<span class="pill warn">oferece peça</span>');
      if (r.mirrorMatch) pills.push('<span class="pill good">espelho exato</span>');
      else if (r.looseMirror) pills.push('<span class="pill good">espelho</span>');
      var why = (r.why || []).map(function (w) { return '<li>' + esc(w) + '</li>'; }).join('');
      html += '<div class="rec-card' + (state.activeRec === k ? ' active' : '') + '" data-kind="' + k + '">' +
        '<div class="rec-top"><span class="rec-kind">' + KIND_LABEL[k] + '</span>' +
        '<span class="rec-eval">' + esc(r.evalUserText) + '</span></div>' +
        '<div class="rec-move"><span class="rec-san">' + esc(r.san) + '</span>' +
        '<button class="rec-copy" data-copy="' + k + '">copiar</button></div>' +
        '<div class="rec-meta">' + pills.join('') + '</div>' +
        (why ? '<ul class="rec-why">' + why + '</ul>' : '') +
        (r.lineText ? '<div class="rec-line">' + esc(r.lineText) + '</div>' : '') +
        '</div>';
    });
    $('recList').innerHTML = html || '<div class="empty">Sem recomendações para esta posição.</div>';
    var active = a.recs[state.activeRec];
    $('btnCopyRec').title = 'Copiar o lance recomendado (' + (KIND_LABEL[state.activeRec] || '').toLowerCase() +
      (active ? ': ' + active.san : '') + ')';
  }

  function renderReplies(a) {
    var r = a.recs[state.replyKind];
    $('repliesCard').hidden = false;
    $('replyChips').innerHTML = currentKinds().map(function (k) {
      return '<button class="chip' + (k === state.replyKind ? ' active' : '') + '" data-reply="' + k + '">' + KIND_SHORT[k] + '</button>';
    }).join('');
    var items = (r && r.replies && r.replies.length)
      ? r.replies.map(function (x) {
          return '<li><span class="mv">' + esc(x.san) + '</span>' +
            '<span class="pv">' + esc(x.lineText || '') + '</span>' +
            '<span class="ev">' + esc(x.evalUserText) + '</span></li>';
        }).join('')
      : '<li class="muted">Sem respostas calculadas.</li>';
    $('repliesList').innerHTML = items;
  }

  function renderThreats(th) {
    if (!th) { $('threatsList').innerHTML = '<li class="muted">—</li>'; return; }
    var items = [];
    var color = state.chess.turn();
    if (th.inCheck) items.push({ cls: 'bad', ico: '⚠', txt: 'Você está em xeque — sair do xeque é obrigatório' });
    if (th.mateRisk !== null && th.mateRisk !== undefined) {
      items.push({ cls: 'bad', ico: '☠', txt: 'Mate forçado do adversário em ' + th.mateRisk + ' lances, mesmo na melhor defesa' });
    }
    th.hanging.slice(0, 3).forEach(function (h) {
      items.push({
        cls: 'warn', ico: NS.Survival.PIECE_GLYPH[color + h.type] || '•',
        txt: cap(NS.Survival.PIECE_NAMES[h.type]) + ' em ' + h.square + ' pendurado (atacado e sem defesa)'
      });
    });
    if (th.hanging.length > 3) items.push({ cls: 'warn', ico: '+', txt: (th.hanging.length - 3) + ' outra(s) peça(s) pendurada(s)' });
    if (th.attackedAround.length >= 3) {
      items.push({ cls: 'warn', ico: '♚', txt: th.attackedAround.length + ' casas atacadas ao redor do seu rei' });
    }
    if (!items.length) items.push({ cls: 'ok', ico: '✓', txt: 'Nenhuma ameaça direta detectada' });
    $('threatsList').innerHTML = items.map(function (i) {
      return '<li class="' + i.cls + '"><span class="ico">' + i.ico + '</span><span>' + esc(i.txt) + '</span></li>';
    }).join('');
  }

  function renderExchanges(list) {
    if (!list || !list.length) {
      $('exchangesList').innerHTML = '<li class="muted">Nenhuma troca disponível agora.</li>';
      return;
    }
    var label = { boa: 'Troca boa', neutra: 'Troca neutra', ruim: 'Troca ruim' };
    var cls = { boa: 'good', neutra: '', ruim: 'bad' };
    $('exchangesList').innerHTML = list.map(function (x) {
      return '<li><span class="mv">' + esc(x.san) + '</span>' +
        '<span class="pill ' + cls[x.quality] + '">' + label[x.quality] + '</span>' +
        '<span class="ev">' + esc(x.evalUserText) + '</span></li>';
    }).join('');
  }

  function renderLines(lines, depth) {
    $('linesMeta').textContent = 'prof. ' + (depth || '—') + ' · ' + (lines ? lines.length : 0) + ' linhas';
    if (!lines || !lines.length) {
      $('linesList').innerHTML = '<li class="muted">Sem análise ainda.</li>';
      return;
    }
    $('linesList').innerHTML = lines.map(function (l) {
      return '<li><span class="mv">' + (l.rank + 1) + '. ' + esc(l.san) + '</span>' +
        '<span class="pv">' + esc(l.lineText || '') + '</span>' +
        '<span class="ev">' + esc(l.evalUserText) + '</span></li>';
    }).join('');
  }

  function renderHistory() {
    var hist = state.chess.history({ verbose: true });
    $('historyMeta').textContent = hist.length + (hist.length === 1 ? ' lance' : ' lances');
    if (!hist.length) {
      $('historyList').innerHTML = '<li class="muted">Nenhum lance ainda.</li>';
      return;
    }
    var html = '';
    for (var i = 0; i < hist.length; i += 2) {
      var n = (i / 2) + 1;
      html += '<li><span class="mv-num">' + n + '.</span>' +
        '<button class="mv-btn' + (i === hist.length - 1 ? ' current' : '') + '" data-ply="' + i + '">' + esc(hist[i].san) + '</button>';
      if (hist[i + 1] !== undefined) {
        html += '<button class="mv-btn' + (i + 1 === hist.length - 1 ? ' current' : '') + '" data-ply="' + (i + 1) + '">' + esc(hist[i + 1].san) + '</button>';
      } else {
        html += '<span></span>';
      }
      html += '</li>';
    }
    $('historyList').innerHTML = html;
  }

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }

  /* ============================ lances ============================ */

  function applyMoveObj(from, to, promotion) {
    try {
      state.chess.move({ from: from, to: to, promotion: promotion || 'q' });
      afterMove();
    } catch (e) {
      NS.UI.toast('Lance inválido: ' + (e.message || e));
    }
  }

  function afterMove() {
    state.analysis = null;
    state.lightEval = null;
    saveGame();
    renderAll();
    maybeAnalyze();
  }

  function normalizeToken(raw) {
    var s = String(raw).trim();
    if (!s) return '';
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(s)) return null; // resultado da partida
    s = s.replace(/^\d+\.+/, '');      // numeração: "12." ou "12..."
    s = s.replace(/[+#?!]+$/, '');     // sufixos de xeque/mate/anotação
    if (/^[o0]-[o0](-[o0])?$/.test(s)) s = s.toUpperCase().replace(/0/g, 'O');
    if (/^[a-h][1-8]-[a-h][1-8][qrbnQRBN]?$/.test(s)) s = s.replace('-', '').toLowerCase();
    return s;
  }

  function applyInput() {
    var errBox = $('inputError');
    errBox.hidden = true;
    var text = $('movesInput').value;
    if (!text.trim()) return;

    var clean = text.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');

    // PGN completo (com cabeçalhos) → importa direto.
    if (/\[\s*Event\b/i.test(clean) || /\[\s*Result\b/i.test(clean)) {
      var pc = new Chess();
      try { pc.loadPgn(clean); }
      catch (e) { showInputError('PGN inválido: ' + (e.message || e)); return; }
      state.chess = pc;
      $('movesInput').value = '';
      afterMove();
      NS.UI.toast('PGN importado (' + pc.history().length + ' lances)');
      return;
    }

    var tokens = clean.trim().split(/\s+/).filter(Boolean);
    var applied = 0, lastError = null;

    for (var i = 0; i < tokens.length; i++) {
      var raw = tokens[i];
      var t = normalizeToken(raw);
      if (t === null || t === '') continue;
      var mv = null;
      var amb = ambiguousSan(state.chess, t);
      if (amb) { lastError = { token: raw, amb: amb }; break; }
      try { mv = state.chess.move(t); } catch (e) { mv = null; }
      if (!mv && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(t)) {
        try { mv = state.chess.move({ from: t.slice(0, 2), to: t.slice(2, 4), promotion: t[4] }); }
        catch (e) { mv = null; }
      }
      if (!mv) { lastError = { token: raw }; break; }
      applied++;
    }

    if (lastError) {
      var side = state.chess.turn() === 'w' ? 'brancas' : 'pretas';
      showInputError(lastError.amb
        ? 'Lance ambíguo: “' + lastError.token + '” — mais de uma peça pode ir para essa casa. Use ' +
          lastError.amb.join(' ou ') + '.' + (applied ? ' ' + applied + ' lance(s) anterior(es) já foram aplicados.' : '')
        : 'Lance inválido: “' + lastError.token + '” (vez das ' + side + ').' +
          (applied ? ' ' + applied + ' lance(s) anterior(es) já foram aplicados.' : ''));
    } else {
      $('movesInput').value = '';
    }
    if (applied) {
      afterMove();
      NS.UI.toast(applied + (applied === 1 ? ' lance aplicado' : ' lances aplicados'));
    }
  }

  function showInputError(msg) {
    var b = $('inputError');
    b.textContent = msg;
    b.hidden = false;
  }

  /**
   * SAN sem desambiguação (ex.: "Nxd5" com dois cavalos podendo capturar):
   * a biblioteca escolheria um deles em silêncio — devolve as formas completas
   * para recusar o lance, ou null se não há ambiguidade.
   */
  function ambiguousSan(chess, t) {
    var m = /^([NBRQK])?([a-h])?([1-8])?(x)?([a-h][1-8])(=?[NBRQ])?([+#])?$/.exec(t);
    if (!m) return null;
    var piece = (m[1] || 'P').toLowerCase(), fromF = m[2], fromR = m[3], to = m[5];
    var promo = m[6] ? m[6].replace('=', '').toLowerCase() : null;
    var legal = chess.moves({ verbose: true }).filter(function (v) {
      if (v.piece !== piece || v.to !== to) return false;
      if (fromF && v.from[0] !== fromF) return false;
      if (fromR && v.from[1] !== fromR) return false;
      if (promo && v.promotion !== promo) return false;
      return true;
    });
    if (legal.length <= 1) return null;
    return legal.map(function (v) { return v.san.replace(/[+#]/g, ''); });
  }

  function undo() {
    if (!state.chess.undo()) { NS.UI.toast('Nada para desfazer'); return; }
    afterMove();
  }

  function rewindTo(ply) {
    var target = ply + 1;
    if (target >= state.chess.history().length) return;
    while (state.chess.history().length > target) state.chess.undo();
    afterMove();
    NS.UI.toast('Posição revertida');
  }

  function resetGame() {
    if (state.chess.history().length &&
        !window.confirm('Reiniciar a partida? O histórico atual será apagado.')) return;
    state.chess = new Chess();
    state.analysis = null;
    state.lightEval = null;
    if (state.engineReady) state.engine.newGame().catch(function () {});
    saveGame();
    renderAll();
    maybeAnalyze();
    NS.UI.toast('Nova partida');
  }

  function setColor(c) {
    state.userColor = c;
    state.settings.userColor = c;
    NS.Store.saveSettings(state.settings);
    state.analysis = null;
    state.lightEval = null;
    updateColorButtons();
    saveGame();
    renderAll();
    maybeAnalyze();
  }

  function updateColorButtons() {
    $('colorWhite').classList.toggle('selected', state.userColor === 'w');
    $('colorBlack').classList.toggle('selected', state.userColor === 'b');
    $('colorName').textContent = state.userColor === 'w' ? 'brancas' : 'pretas';
  }

  /* ============================ promoção ============================ */

  function askPromotion(from, to, cb) {
    var color = state.chess.turn();
    var row = $('promoRow');
    row.innerHTML = '';
    ['q', 'r', 'b', 'n'].forEach(function (p) {
      var b = document.createElement('button');
      b.innerHTML = window.PIECES_SVG[color + p.toUpperCase()] || '';
      b.addEventListener('click', function () {
        $('promoModal').hidden = true;
        cb(p);
      });
      row.appendChild(b);
    });
    var modal = $('promoModal');
    modal.hidden = false;
    modal.onclick = function (e) {
      if (e.target === modal) { modal.hidden = true; cb(null); }
    };
  }

  /* ============================ PGN ============================ */

  function buildPgn() {
    var hist = state.chess.history();
    var status = NS.Survival.gameStatus(state.chess);
    var d = new Date();
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    var date = d.getFullYear() + '.' + pad(d.getMonth() + 1) + '.' + pad(d.getDate());
    var body = '';
    for (var i = 0; i < hist.length; i += 2) {
      body += ((i / 2) + 1) + '. ' + hist[i];
      if (hist[i + 1] !== undefined) body += ' ' + hist[i + 1];
      body += ' ';
    }
    return '[Event "Chess Troll AI"]\n' +
      '[Site "Local"]\n' +
      '[Date "' + date + '"]\n' +
      '[Round "-"]\n' +
      '[White "' + (state.userColor === 'w' ? 'Você' : 'Adversário') + '"]\n' +
      '[Black "' + (state.userColor === 'b' ? 'Você' : 'Adversário') + '"]\n' +
      '[Result "' + status.result + '"]\n\n' +
      body + status.result + '\n';
  }

  function saveGame() {
    NS.Store.saveGame({ pgn: buildPgn(), userColor: state.userColor });
  }

  function exportPgn() {
    var d = new Date();
    var name = 'chess-troll-' + d.getFullYear() +
      ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '-' +
      ('0' + d.getHours()).slice(-2) + ('0' + d.getMinutes()).slice(-2) + '.pgn';
    NS.UI.download(name, buildPgn());
    NS.UI.toast('PGN exportado');
  }

  function copySequence() {
    var hist = state.chess.history();
    if (!hist.length) { NS.UI.toast('Nenhum lance para copiar'); return; }
    var s = '';
    for (var i = 0; i < hist.length; i += 2) {
      s += ((i / 2) + 1) + '. ' + hist[i];
      if (hist[i + 1] !== undefined) s += ' ' + hist[i + 1];
      s += ' ';
    }
    NS.UI.copyText(s.trim()).then(function (ok) {
      NS.UI.toast(ok ? 'Sequência copiada' : 'Falha ao copiar');
    });
  }

  function copyRecommended() {
    var a = state.analysis;
    var r = a && a.recs && a.recs[state.activeRec];
    if (!r) { NS.UI.toast('Nenhuma recomendação disponível ainda'); return; }
    NS.UI.copyText(r.san).then(function (ok) {
      NS.UI.toast(ok ? 'Lance copiado: ' + r.san : 'Falha ao copiar');
    });
  }

  /* ============================ IA ============================ */

  function threatTexts(th) {
    var out = [];
    if (!th) return out;
    if (th.inCheck) out.push('o jogador está em xeque');
    if (th.mateRisk !== null && th.mateRisk !== undefined) out.push('mate forçado contra o jogador em ' + th.mateRisk + ' lances');
    th.hanging.forEach(function (h) {
      out.push(NS.Survival.PIECE_NAMES[h.type] + ' em ' + h.square + ' pendurado');
    });
    if (th.attackedAround.length >= 3) out.push(th.attackedAround.length + ' casas atacadas ao redor do rei');
    return out;
  }

  function aiExplain() {
    var s = state.settings.ai;
    if (!NS.AI.isConfigured(s)) { openSettings(); NS.UI.toast('Configure a IA primeiro'); return; }
    if (!state.analysis) { NS.UI.toast('Aguardando a análise do motor terminar'); return; }

    var out = $('aiOutput');
    out.hidden = false;
    out.className = 'ai-output';
    out.textContent = 'consultando a IA…';
    $('btnAiExplain').disabled = true;

    var payload = {
      fen: state.chess.fen(),
      pgn: buildPgn(),
      userColor: state.userColor,
      turn: state.chess.turn(),
      mode: state.settings.mode,
      evalText: state.analysis.evalUserText,
      durationText: state.analysis.duration.text,
      threats: threatTexts(state.analysis.threats),
      lines: state.analysis.baseLines.slice(0, 5).map(function (l) {
        return { rank: l.rank, san: l.san, evalUserText: l.evalUserText, lineText: l.lineText };
      }),
      recommendations: currentKinds().map(function (k) {
        var r = state.analysis.recs[k];
        if (!r) return null;
        return {
          kind: KIND_LABEL[k], san: r.san, evalText: r.evalUserText,
          remainingText: '~' + r.remaining + ' lances', why: r.why, lineText: r.lineText
        };
      }).filter(Boolean)
    };

    NS.AI.explain(s, payload).then(function (text) {
      out.className = 'ai-output';
      out.textContent = text;
      NS.Store.pushAiHistory({
        ts: Date.now(),
        fen: payload.fen,
        moves: state.chess.history().length,
        model: s.model,
        text: text
      });
      renderAiHistory();
    }).catch(function (e) {
      out.className = 'ai-output error';
      out.textContent = 'Erro: ' + (e.message || e);
    }).finally(function () {
      $('btnAiExplain').disabled = false;
    });
  }

  function renderAiHistory() {
    var h = NS.Store.aiHistory();
    $('aiHistoryHead').hidden = h.length === 0;
    $('aiHistoryList').innerHTML = h.map(function (e, i) {
      var d = new Date(e.ts);
      var hh = ('0' + d.getHours()).slice(-2), mm = ('0' + d.getMinutes()).slice(-2);
      return '<li data-i="' + i + '"><b>' + e.moves + ' lances</b> · ' + esc(e.model) + ' · ' + hh + ':' + mm + '</li>';
    }).join('');
  }

  function updateAiTag() {
    var s = state.settings.ai;
    $('aiModelTag').textContent = NS.AI.isConfigured(s) ? s.model : 'IA não configurada';
  }

  /* ============================ configurações ============================ */

  function openSettings() {
    syncSettingsForm();
    $('settingsModal').hidden = false;
  }

  function syncSettingsForm() {
    var s = state.settings;
    $('depthRange').value = s.depth;
    $('depthVal').textContent = s.depth;
    $('movetimeRange').value = s.movetime;
    $('movetimeVal').textContent = s.movetime + ' ms';
    $('candRange').value = s.candidates;
    $('candVal').textContent = s.candidates;
    $('aiPreset').value = s.ai.preset || 'custom';
    $('aiUrl').value = s.ai.url || '';
    $('aiModel').value = s.ai.model || '';
    $('aiKey').value = s.ai.key || '';
    $('aiKey').type = 'password';
    $('btnToggleKey').textContent = 'mostrar';
    $('aiTestResult').hidden = true;
  }

  function readSettingsForm() {
    return {
      depth: parseInt($('depthRange').value, 10),
      movetime: parseInt($('movetimeRange').value, 10),
      candidates: parseInt($('candRange').value, 10),
      userColor: state.userColor,
      mode: NS.Survival.MODE_KINDS[state.settings.mode] ? state.settings.mode : 'survival',
      ai: {
        preset: $('aiPreset').value,
        url: $('aiUrl').value.trim(),
        model: $('aiModel').value.trim(),
        key: $('aiKey').value.trim()
      }
    };
  }

  function saveSettingsFromForm() {
    state.settings = readSettingsForm();
    NS.Store.saveSettings(state.settings);
    updateAiTag();
    return state.settings;
  }

  /* ============================ eventos ============================ */

  function bindUI() {
    $('btnApply').addEventListener('click', applyInput);
    $('movesInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); applyInput(); }
    });
    $('btnPasteClip').addEventListener('click', function () {
      if (navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (t) {
          $('movesInput').value += ($('movesInput').value ? ' ' : '') + t;
          $('movesInput').focus();
        }).catch(function () { NS.UI.toast('Sem acesso à área de transferência'); });
      } else {
        NS.UI.toast('Clipboard indisponível neste navegador');
      }
    });

    $('btnUndo').addEventListener('click', undo);
    $('btnReset').addEventListener('click', resetGame);
    $('btnNewGame').addEventListener('click', resetGame);
    $('btnAnalyze').addEventListener('click', function () { maybeAnalyze(); });
    $('btnFlip').addEventListener('click', function () {
      state.flipped = !state.flipped;
      renderBoard();
    });

    $('colorWhite').addEventListener('click', function () { setColor('w'); });
    $('colorBlack').addEventListener('click', function () { setColor('b'); });
    Array.prototype.forEach.call(document.querySelectorAll('.mode-chip'), function (el) {
      el.addEventListener('click', function () { setMode(el.getAttribute('data-mode')); });
    });

    $('btnCopyRec').addEventListener('click', copyRecommended);
    $('btnCopySeq').addEventListener('click', copySequence);
    $('btnExportPgn').addEventListener('click', exportPgn);
    $('btnImportPgn').addEventListener('click', function () {
      $('pgnText').value = '';
      $('pgnError').hidden = true;
      $('importModal').hidden = false;
    });

    // Cartões de recomendação: tocar = destacar seta; botão copiar = copiar SAN.
    $('recList').addEventListener('click', function (e) {
      var copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) {
        e.stopPropagation();
        var r = state.analysis && state.analysis.recs[copyBtn.getAttribute('data-copy')];
        if (r) NS.UI.copyText(r.san).then(function (ok) { NS.UI.toast(ok ? 'Lance copiado: ' + r.san : 'Falha ao copiar'); });
        return;
      }
      var card = e.target.closest('.rec-card');
      if (card) {
        state.activeRec = card.getAttribute('data-kind');
        updateArrows();
        Array.prototype.forEach.call($('recList').querySelectorAll('.rec-card'), function (el) {
          el.classList.toggle('active', el === card);
        });
      }
    });

    $('replyChips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-reply]');
      if (!chip) return;
      state.replyKind = chip.getAttribute('data-reply');
      if (state.analysis) renderReplies(state.analysis);
    });

    $('historyList').addEventListener('click', function (e) {
      var b = e.target.closest('[data-ply]');
      if (b) rewindTo(parseInt(b.getAttribute('data-ply'), 10));
    });

    // IA
    $('btnAiExplain').addEventListener('click', aiExplain);
    $('btnAiSettings').addEventListener('click', openSettings);
    $('btnClearAiHistory').addEventListener('click', function () {
      NS.Store.clearAiHistory();
      renderAiHistory();
      $('aiOutput').hidden = true;
      NS.UI.toast('Histórico de IA limpo');
    });
    $('aiHistoryList').addEventListener('click', function (e) {
      var li = e.target.closest('[data-i]');
      if (!li) return;
      var h = NS.Store.aiHistory();
      var entry = h[parseInt(li.getAttribute('data-i'), 10)];
      if (entry) {
        var out = $('aiOutput');
        out.hidden = false;
        out.className = 'ai-output';
        out.textContent = entry.text;
        out.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });

    // Configurações
    $('btnSettings').addEventListener('click', openSettings);
    $('btnCloseSettings').addEventListener('click', function () { $('settingsModal').hidden = true; });
    $('settingsModal').addEventListener('click', function (e) {
      if (e.target === this) this.hidden = true;
    });
    $('depthRange').addEventListener('input', function () { $('depthVal').textContent = this.value; });
    $('movetimeRange').addEventListener('input', function () { $('movetimeVal').textContent = this.value + ' ms'; });
    $('candRange').addEventListener('input', function () { $('candVal').textContent = this.value; });

    $('aiPreset').addEventListener('change', function () {
      var p = NS.AI.PRESETS[this.value];
      if (p && this.value !== 'custom') {
        $('aiUrl').value = p.url;
        $('aiModel').value = p.model;
      }
    });
    $('btnToggleKey').addEventListener('click', function () {
      var k = $('aiKey');
      var show = k.type === 'password';
      k.type = show ? 'text' : 'password';
      this.textContent = show ? 'ocultar' : 'mostrar';
    });
    $('btnTestAi').addEventListener('click', function () {
      var ai = readSettingsForm().ai;
      var res = $('aiTestResult');
      res.hidden = false;
      res.className = 'test-result';
      res.textContent = 'testando conexão…';
      $('btnTestAi').disabled = true;
      NS.AI.test(ai).then(function (r) {
        res.className = 'test-result ok';
        res.textContent = 'Conexão OK em ' + r.ms + ' ms — resposta: ' + r.reply;
      }).catch(function (e) {
        res.className = 'test-result err';
        res.textContent = 'Falha: ' + (e.message || e);
      }).finally(function () { $('btnTestAi').disabled = false; });
    });
    $('btnSaveAi').addEventListener('click', function () {
      saveSettingsFromForm();
      NS.UI.toast('Configuração de IA salva');
    });
    $('btnSaveSettings').addEventListener('click', function () {
      saveSettingsFromForm();
      $('settingsModal').hidden = true;
      NS.UI.toast('Configurações salvas');
      maybeAnalyze();
    });
    $('btnClearSavedGame').addEventListener('click', function () {
      NS.Store.clearGame();
      NS.UI.toast('Partida salva apagada');
    });
    $('btnClearAiHistory2').addEventListener('click', function () {
      NS.Store.clearAiHistory();
      renderAiHistory();
      $('aiOutput').hidden = true;
      NS.UI.toast('Histórico de IA limpo');
    });

    // Importar PGN
    $('btnCloseImport').addEventListener('click', function () { $('importModal').hidden = true; });
    $('btnCancelImport').addEventListener('click', function () { $('importModal').hidden = true; });
    $('importModal').addEventListener('click', function (e) { if (e.target === this) this.hidden = true; });
    $('pgnFile').addEventListener('change', function () {
      var f = this.files && this.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { $('pgnText').value = String(reader.result || ''); };
      reader.readAsText(f);
    });
    $('btnDoImport').addEventListener('click', function () {
      var text = $('pgnText').value.trim();
      var err = $('pgnError');
      err.hidden = true;
      if (!text) { err.textContent = 'Cole um PGN ou escolha um arquivo.'; err.hidden = false; return; }
      var c = new Chess();
      try { c.loadPgn(text); }
      catch (e) { err.textContent = 'PGN inválido: ' + (e.message || e); err.hidden = false; return; }
      state.chess = c;
      $('importModal').hidden = true;
      if (state.engineReady) state.engine.newGame().catch(function () {});
      afterMove();
      NS.UI.toast('PGN importado (' + c.history().length + ' lances)');
    });
  }

  /* ============================ start ============================ */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(window.CTA);
