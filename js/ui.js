/* Chess Troll AI — ui.js
 * Tabuleiro interativo (toque e arrastar), setas das recomendações e
 * utilidades de interface (toast, clipboard, download).
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var FILES = 'abcdefgh';
  var ARROW_COLORS = {
    defensive: '#22d3ee', longest: '#a78bfa', natural: '#60a5fa',
    best: '#34d399', attack: '#fbbf24', solid: '#60a5fa',
    shield: '#38bdf8', lock: '#818cf8', draw: '#94a3b8',
    mate: '#f87171', storm: '#fb923c', kill: '#facc15',
    poison: '#a3e635', fork: '#2dd4bf', bluff: '#e879f9',
    mirror: '#f472b6', style: '#c084fc', mimic: '#fda4af',
    motif: '#f5d0fe', combo: '#fde68a', quiet: '#a5b4fc',
    sacWin: '#f43f5e', sacMate: '#ef4444', tal: '#fb7185',
    trade: '#5eead4', lean: '#a7f3d0', convert: '#c4b5fd',
    am600: '#f97316', am750: '#fbbf24', am900: '#eab308'
  };

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById('toast');
    if (!t) return;
    t.textContent = msg;
    t.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 2400);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }).catch(function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }
  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch (e) { return false; }
  }

  function download(filename, text, mime) {
    var blob = new Blob([text], { type: mime || 'application/x-chess-pgn' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  /* ============================ Tabuleiro ============================ */

  function BoardView(container, arrowsSvg, callbacks) {
    this.el = container;
    this.svg = arrowsSvg;
    this.onMove = callbacks.onMove;
    this.onPromotion = callbacks.onPromotion;
    this.chess = null;
    this.userColor = 'w';
    this.flipped = false;
    this.selected = null;
    this._legal = [];
    this.arrows = [];
    this.activeArrowKind = null;
    this.lastMove = null;
    this.checkSq = null;
    this._drag = null;
    this._bindPointer();
  }

  BoardView.prototype.orientation = function () {
    var files = this.userColor === 'w' ? FILES.split('') : FILES.split('').reverse();
    var ranks = this.userColor === 'w' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];
    if (this.flipped) { files = files.slice().reverse(); ranks = ranks.slice().reverse(); }
    return { files: files, ranks: ranks };
  };

  BoardView.prototype.viewRC = function (sq) {
    var o = this.orientation();
    return [o.ranks.indexOf(parseInt(sq[1], 10)), o.files.indexOf(sq[0])];
  };

  BoardView.prototype.setChess = function (chess, opts) {
    opts = opts || {};
    this.chess = chess;
    if (opts.userColor) this.userColor = opts.userColor;
    if (typeof opts.flipped === 'boolean') this.flipped = opts.flipped;
    this.lastMove = opts.lastMove || null;
    this.checkSq = opts.checkSq || null;
    this._legal = chess ? chess.moves({ verbose: true }) : [];
    if (this.selected && !this._legal.some(function (m) { return m.from === this.selected; }.bind(this))) {
      this.selected = null;
    }
    this.render();
  };

  BoardView.prototype.setArrows = function (arrows, activeKind) {
    this.arrows = arrows || [];
    this.activeArrowKind = activeKind || null;
    this.renderArrows();
  };

  BoardView.prototype.render = function () {
    var chess = this.chess;
    if (!chess) { this.el.innerHTML = ''; return; }
    var o = this.orientation();
    var board = chess.board();
    var self = this;
    function at(sq) {
      var f = FILES.indexOf(sq[0]);
      var r = 8 - parseInt(sq[1], 10);
      return board[r][f];
    }
    var targets = new Map();
    if (this.selected) {
      this._legal.filter(function (m) { return m.from === self.selected; })
        .forEach(function (m) { targets.set(m.to, m); });
    }
    var html = '';
    for (var row = 0; row < 8; row++) {
      for (var col = 0; col < 8; col++) {
        var sq = o.files[col] + o.ranks[row];
        var piece = at(sq);
        var isLight = ((FILES.indexOf(sq[0]) + parseInt(sq[1], 10)) % 2 === 0);
        var cls = 'sq ' + (isLight ? 'light' : 'dark');
        if (this.lastMove && (this.lastMove.from === sq || this.lastMove.to === sq)) cls += ' last';
        if (this.selected === sq) cls += ' sel';
        if (this.checkSq === sq) cls += ' check';
        var inner = '';
        if (piece) {
          var key = piece.color + piece.type.toUpperCase();
          inner += '<span class="piece">' + (window.PIECES_SVG[key] || '') + '</span>';
        }
        if (targets.has(sq)) {
          inner += targets.get(sq).captured ? '<span class="ring-capture"></span>' : '<span class="dot-move"></span>';
        }
        if (row === 7) inner += '<span class="coord file">' + sq[0] + '</span>';
        if (col === 0) inner += '<span class="coord rank">' + sq[1] + '</span>';
        html += '<div class="' + cls + '" data-square="' + sq + '">' + inner + '</div>';
      }
    }
    this.el.innerHTML = html;
    this.renderArrows();
  };

  BoardView.prototype.renderArrows = function () {
    var svg = this.svg;
    if (!svg) return;
    var out = '';
    var self = this;
    this.arrows.forEach(function (a) {
      var rc1 = self.viewRC(a.from), rc2 = self.viewRC(a.to);
      if (rc1[0] < 0 || rc2[0] < 0) return;
      var x1 = rc1[1] + 0.5, y1 = rc1[0] + 0.5, x2 = rc2[1] + 0.5, y2 = rc2[0] + 0.5;
      var dx = x2 - x1, dy = y2 - y1, len = Math.sqrt(dx * dx + dy * dy) || 1;
      var ux = dx / len, uy = dy / len;
      var sx = x1 + ux * 0.32, sy = y1 + uy * 0.32;
      var ex = x2 - ux * 0.38, ey = y2 - uy * 0.38;
      var color = ARROW_COLORS[a.kind] || '#ffffff';
      var active = self.activeArrowKind === a.kind;
      var dim = self.activeArrowKind && !active;
      var cls = (active ? 'arrow-active' : 'arrow-def') + (dim ? ' arrow-dim' : '');
      var hx = ex + ux * 0.30, hy = ey + uy * 0.30;
      var px = -uy, py = ux, hw = 0.20;
      out += '<line class="' + cls + '" x1="' + sx.toFixed(3) + '" y1="' + sy.toFixed(3) +
        '" x2="' + ex.toFixed(3) + '" y2="' + ey.toFixed(3) + '" stroke="' + color + '" />';
      out += '<polygon class="' + cls + '" points="' +
        hx.toFixed(3) + ',' + hy.toFixed(3) + ' ' +
        (ex + px * hw).toFixed(3) + ',' + (ey + py * hw).toFixed(3) + ' ' +
        (ex - px * hw).toFixed(3) + ',' + (ey - py * hw).toFixed(3) +
        '" fill="' + color + '" />';
    });
    svg.innerHTML = out;
  };

  BoardView.prototype.clearSelection = function () {
    this.selected = null;
    this.render();
  };

  BoardView.prototype._squareFromPoint = function (x, y) {
    var rect = this.el.getBoundingClientRect();
    if (!rect.width) return null;
    var col = Math.floor((x - rect.left) / rect.width * 8);
    var row = Math.floor((y - rect.top) / rect.height * 8);
    if (row < 0 || row > 7 || col < 0 || col > 7) return null;
    var o = this.orientation();
    return o.files[col] + o.ranks[row];
  };

  BoardView.prototype._tryMove = function (from, to) {
    var chess = this.chess;
    if (!chess) return;
    var moves = this._legal.filter(function (m) { return m.from === from && m.to === to; });
    if (!moves.length) { this.selected = null; this.render(); return; }
    var promo = moves.find(function (m) { return !!m.promotion; });
    this.selected = null;
    var self = this;
    if (promo && typeof this.onPromotion === 'function') {
      this.onPromotion(from, to, function (piece) {
        if (!piece) { self.render(); return; } // cancelado
        self.onMove({ from: from, to: to, promotion: piece });
        self.render();
      });
    } else {
      this.onMove({ from: from, to: to });
      this.render();
    }
  };

  BoardView.prototype._handleTap = function (sq) {
    var chess = this.chess;
    if (!chess) return;
    var piece = chess.get(sq);
    if (this.selected) {
      if (sq === this.selected) { this.selected = null; this.render(); return; }
      var mv = this._legal.find(function (m) { return m.from === this.selected && m.to === sq; }.bind(this));
      if (mv) { this._tryMove(this.selected, sq); return; }
    }
    if (piece && piece.color === chess.turn()) {
      this.selected = (this.selected === sq) ? null : sq;
    } else {
      this.selected = null;
    }
    this.render();
  };

  BoardView.prototype._bindPointer = function () {
    var self = this;

    this.el.addEventListener('pointerdown', function (e) {
      var sqEl = e.target.closest ? e.target.closest('.sq') : null;
      if (!sqEl || !self.chess) return;
      var sq = sqEl.getAttribute('data-square');
      var piece = self.chess.get(sq);
      e.preventDefault();
      self._drag = { from: sq, x0: e.clientX, y0: e.clientY, moved: false, piece: piece, ghost: null };
      try { self.el.setPointerCapture(e.pointerId); } catch (err) { /* alguns browsers */ }
    });

    this.el.addEventListener('pointermove', function (e) {
      var d = self._drag;
      if (!d || !d.piece) return;
      var dist = Math.abs(e.clientX - d.x0) + Math.abs(e.clientY - d.y0);
      if (!d.moved && dist > 10) {
        d.moved = true;
        var key = d.piece.color + d.piece.type.toUpperCase();
        var ghost = document.createElement('span');
        ghost.className = 'piece dragging';
        ghost.innerHTML = window.PIECES_SVG[key] || '';
        document.body.appendChild(ghost);
        d.ghost = ghost;
      }
      if (d.moved && d.ghost) {
        d.ghost.style.left = e.clientX + 'px';
        d.ghost.style.top = e.clientY + 'px';
      }
    });

    function endDrag(e) {
      var d = self._drag;
      if (!d) return;
      self._drag = null;
      if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
      if (!d.moved) { self._handleTap(d.from); return; }
      var sq = self._squareFromPoint(e.clientX, e.clientY);
      if (sq && sq !== d.from) self._tryMove(d.from, sq);
      else self.render();
    }
    this.el.addEventListener('pointerup', endDrag);
    this.el.addEventListener('pointercancel', function () {
      var d = self._drag;
      if (!d) return;
      self._drag = null;
      if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
      self.render();
    });
  };

  NS.UI = {
    BoardView: BoardView,
    toast: toast,
    copyText: copyText,
    download: download,
    escapeHtml: escapeHtml,
    ARROW_COLORS: ARROW_COLORS
  };
})(window.CTA);
