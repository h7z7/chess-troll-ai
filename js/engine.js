/* Chess Troll AI — engine.js
 * Wrapper UCI sobre o Stockfish compilado para WebAssembly (niklasf/stockfish.js).
 *
 * - O motor roda em um Web Worker dedicado, fora da thread da interface.
 * - O binário .wasm está embutido em base64 em lib/stockfish/engine-worker.js,
 *   então funciona em qualquer origem (inclusive iframes sandbox) sem fetch.
 * - Fallback automático para o build asm.js (lib/stockfish/stockfish.js) caso
 *   o WebAssembly não esteja disponível.
 *
 * Protocolo: comandos UCI de texto, respostas linha a linha.
 * analyze(fen, {depth, multipv, movetime}) devolve as linhas MultiPV + bestmove.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var HAS_WASM = typeof WebAssembly !== 'undefined';

  function createWorker(url) {
    // 1) Worker same-origin (caso normal, servido pelo server.py).
    try {
      return new Worker(url);
    } catch (e) { /* origem opaca (preview sandbox) → tenta importScripts */ }
    // 2) Worker bootstrap via blob + importScripts (script clássico, sem CORS).
    var abs = new URL(url, window.location.href).href;
    var boot = 'importScripts(' + JSON.stringify(abs) + ');';
    return new Worker(URL.createObjectURL(new Blob([boot], { type: 'application/javascript' })));
  }

  function UciEngine() {
    this.worker = null;
    this.status = 'off';           // off | booting | ready | error
    this.name = '';
    this._buf = '';
    this._bootDfd = null;
    this._bootTimer = null;
    this._waiters = [];
    this._current = null;          // busca ativa {id, fen, lines, resolve, reject}
    this._currentPromise = null;
    this._seq = 0;
    this._queue = Promise.resolve();
    this.onStatus = null;
    this._workerUrl = null;
  }

  UciEngine.prototype._setStatus = function (s, extra) {
    this.status = s;
    if (typeof this.onStatus === 'function') this.onStatus(s, extra || this.name);
  };

  UciEngine.prototype.send = function (cmd) {
    if (!this.worker) return;
    this.worker.postMessage(cmd);
  };

  UciEngine.prototype.init = function () {
    var self = this;
    var candidates = HAS_WASM
      ? ['lib/stockfish/engine-worker.js', 'lib/stockfish/stockfish.js']
      : ['lib/stockfish/stockfish.js'];

    self._setStatus('booting');
    var lastErr = null;

    function attempt(i) {
      if (i >= candidates.length) {
        self._setStatus('error', 'falha ao iniciar');
        return Promise.reject(lastErr || new Error('não foi possível iniciar o Stockfish'));
      }
      return self._boot(candidates[i]).catch(function (e) {
        lastErr = e;
        self._destroyWorker();
        return attempt(i + 1);
      });
    }
    return attempt(0).then(function () {
      self._setStatus('ready');
      return true;
    });
  };

  UciEngine.prototype._destroyWorker = function () {
    if (this._bootTimer) { clearTimeout(this._bootTimer); this._bootTimer = null; }
    if (this._bootDfd) { this._bootDfd = null; }
    this._waiters.forEach(function (w) { clearTimeout(w.timer); try { w.reject(new Error('motor encerrado')); } catch (e) {} });
    this._waiters = [];
    if (this._current) { try { this._current.reject(new Error('motor encerrado')); } catch (e) {} this._current = null; this._currentPromise = null; }
    if (this.worker) {
      try { this.worker.terminate(); } catch (e) { /* noop */ }
      this.worker = null;
    }
  };

  UciEngine.prototype._boot = function (url) {
    var self = this;
    this._workerUrl = url;
    this.worker = createWorker(url);
    this.worker.onmessage = function (ev) { self._onMessage(ev.data); };
    this.worker.onerror = function (ev) {
      var msg = (ev && ev.message) ? ev.message : 'erro no worker do motor';
      if (self._bootDfd) {
        var d = self._bootDfd; self._bootDfd = null;
        clearTimeout(self._bootTimer);
        d.reject(new Error(msg));
      } else if (self._current) {
        var c = self._current; self._current = null; self._currentPromise = null;
        c.reject(new Error(msg));
      }
      self._setStatus('error', msg);
    };

    return new Promise(function (resolve, reject) {
      self._bootDfd = { resolve: resolve, reject: reject };
      self._bootTimer = setTimeout(function () {
        if (self._bootDfd) {
          var d = self._bootDfd; self._bootDfd = null;
          d.reject(new Error('timeout ao iniciar o motor (uciok)'));
        }
      }, 30000);
      self.send('uci');
    }).then(function () {
      // Obs: este build wasm tem Threads fixo em 1 (min=max=1) e trava se
      // receber "setoption name Threads" — por isso não configuramos Threads.
      self.send('setoption name Hash value 16');
      self.send('setoption name MultiPV value 5');
      self.send('isready');
      return self.waitFor(function (l) { return l.indexOf('readyok') === 0; }, 20000);
    });
  };

  UciEngine.prototype.waitFor = function (pred, timeoutMs) {
    var self = this;
    return new Promise(function (resolve, reject) {
      var w = { pred: pred, resolve: resolve, reject: reject, timer: null };
      w.timer = setTimeout(function () {
        var i = self._waiters.indexOf(w);
        if (i >= 0) self._waiters.splice(i, 1);
        reject(new Error('timeout aguardando o motor'));
      }, timeoutMs || 10000);
      self._waiters.push(w);
    });
  };

  UciEngine.prototype._onMessage = function (data) {
    if (typeof data !== 'string') return;
    this._buf += data;
    var idx;
    // Cada postMessage do stockfish.js é uma linha completa; processa todas as
    // linhas do buffer imediatamente (não espera a próxima mensagem).
    while ((idx = this._buf.indexOf('\n')) >= 0) {
      var line = this._buf.slice(0, idx).trim();
      this._buf = this._buf.slice(idx + 1);
      if (line) this._onLine(line);
    }
    if (this._buf) {
      var rest = this._buf.trim();
      this._buf = '';
      if (rest) this._onLine(rest);
    }
  };

  UciEngine.prototype._onLine = function (line) {
    if (!line) return;

    // Handshake inicial: esperando uciok.
    if (this._bootDfd) {
      if (line === 'uciok') {
        var d = this._bootDfd; this._bootDfd = null;
        clearTimeout(this._bootTimer); this._bootTimer = null;
        d.resolve();
        return;
      }
      if (line.indexOf('id name ') === 0) {
        this.name = line.slice(8).trim();
        if (typeof this.onStatus === 'function') this.onStatus(this.status, this.name);
        return;
      }
      if (line.indexOf('option ') === 0 || line.indexOf('id ') === 0) return;
      return;
    }

    // Esperas pontuais (readyok etc.).
    for (var i = 0; i < this._waiters.length; i++) {
      var w = this._waiters[i];
      if (w.pred(line)) {
        this._waiters.splice(i, 1);
        clearTimeout(w.timer);
        w.resolve(line);
        return;
      }
    }

    if (!this._current) return;

    if (line.indexOf('info ') === 0) { this._parseInfo(line); return; }
    if (line.indexOf('bestmove') === 0) { this._finishSearch(line); return; }
  };

  UciEngine.prototype._parseInfo = function (line) {
    var cur = this._current;
    if (!cur) return;
    if (/\b(upperbound|lowerbound)\b/.test(line)) return; // ignora cotas intermediárias

    var mpMatch = line.match(/\bmultipv (\d+)/);
    var multipv = mpMatch ? parseInt(mpMatch[1], 10) : 1;
    var dMatch = line.match(/\bdepth (\d+)/);
    var depth = dMatch ? parseInt(dMatch[1], 10) : 0;
    var sMatch = line.match(/\bscore (cp|mate) (-?\d+)/);
    if (!sMatch) return;
    var pvIdx = line.indexOf(' pv ');
    if (pvIdx < 0) return;
    var pv = line.slice(pvIdx + 4).trim().split(/\s+/).filter(Boolean);
    if (!pv.length) return;

    var score = { type: sMatch[1], value: parseInt(sMatch[2], 10) };
    var prev = cur.lines.get(multipv);
    // Mantém a linha mais profunda de cada MultiPV.
    if (!prev || depth >= prev.depth) {
      cur.lines.set(multipv, { multipv: multipv, depth: depth, score: score, pv: pv });
    }
  };

  UciEngine.prototype._finishSearch = function (line) {
    var cur = this._current;
    if (!cur) return;
    this._current = null;
    this._currentPromise = null;
    var bestmove = (line.split(/\s+/)[1]) || null;
    var lines = Array.from(cur.lines.values())
      .filter(function (l) { return l.pv && l.pv.length; })
      .sort(function (a, b) { return a.multipv - b.multipv; });
    cur.resolve({
      fen: cur.fen,
      bestmove: bestmove,
      lines: lines,
      depth: lines.length ? lines[0].depth : 0
    });
  };

  /** Espera a busca atual terminar (envia stop se necessário). */
  UciEngine.prototype._idle = function () {
    var self = this;
    if (!this._current) return Promise.resolve();
    this.send('stop');
    var p = this._currentPromise;
    return Promise.race([
      p ? p.catch(function () {}) : Promise.resolve(),
      new Promise(function (res) { setTimeout(res, 6000); })
    ]);
  };

  /**
   * Analisa uma posição. As chamadas são serializadas em uma fila interna:
   * duas análises nunca disputam o motor ao mesmo tempo (evita comandos
   * "stop"/"go" cruzados quando a interface troca de posição no meio).
   * @param {string} fen
   * @param {{depth?:number, multipv?:number, movetime?:number}} opts
   * @returns {Promise<{fen:string,bestmove:string|null,lines:Array,depth:number}>}
   *          lines: [{multipv, depth, score:{type:'cp'|'mate',value}, pv:[uci...]}]
   *          score é sempre na perspectiva de quem joga (lado a mover no FEN).
   */
  UciEngine.prototype.analyze = function (fen, opts) {
    var self = this;
    var run = this._queue.then(function () { return self._analyzeNow(fen, opts); });
    this._queue = run.then(function () {}, function () {});
    return run;
  };

  UciEngine.prototype._analyzeNow = function (fen, opts) {
    var self = this;
    opts = opts || {};
    if (this.status !== 'ready') return Promise.reject(new Error('motor ainda não está pronto'));

    return this._idle().then(function () {
      var id = ++self._seq;
      self.send('setoption name MultiPV value ' + (opts.multipv || 1));
      self.send('position fen ' + fen);

      var limits = [];
      if (opts.depth) limits.push('depth ' + opts.depth);
      if (opts.movetime) limits.push('movetime ' + opts.movetime);
      if (!limits.length) limits.push('depth 12');
      self.send('go ' + limits.join(' '));

      var guardMs = (opts.movetime || 1500) * 4 + 20000;
      var promise = new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          if (self._current && self._current.id === id) {
            self._current = null; self._currentPromise = null;
            self.send('stop');
            reject(new Error('a análise demorou demais'));
          }
        }, guardMs);
        self._current = {
          id: id, fen: fen, lines: new Map(),
          resolve: function (v) { clearTimeout(timer); resolve(v); },
          reject: function (e) { clearTimeout(timer); reject(e); }
        };
      });
      self._currentPromise = promise;
      return promise;
    });
  };

  /** Limpa a tabela de transposição (nova partida). Também passa pela fila. */
  UciEngine.prototype.newGame = function () {
    var self = this;
    var run = this._queue.then(function () {
      return self._idle().then(function () {
        self.send('ucinewgame');
        self.send('isready');
        return self.waitFor(function (l) { return l.indexOf('readyok') === 0; }, 10000);
      });
    });
    this._queue = run.then(function () {}, function () {});
    return run;
  };

  UciEngine.prototype.destroy = function () {
    try { this.send('quit'); } catch (e) { /* noop */ }
    this._destroyWorker();
    this._setStatus('off');
  };

  NS.UciEngine = UciEngine;
})(window.CTA);
