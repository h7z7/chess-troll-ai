/* Chess Troll AI — storage.js
 * Persistência local (localStorage): configurações, partida em andamento e
 * histórico de análises da IA. Nada sai do navegador.
 */
window.CTA = window.CTA || {};
(function (NS) {
  'use strict';

  var KEY_SETTINGS = 'cta.settings.v1';
  var KEY_GAME = 'cta.game.v1';
  var KEY_AI_HIST = 'cta.aiHistory.v1';

  var DEFAULT_SETTINGS = {
    depth: 14,          // profundidade do Stockfish na análise principal
    movetime: 900,      // ms por posição na análise principal
    candidates: 6,      // quantos lances candidatos o modo sobrevivência avalia
    userColor: 'w',
    mode: 'survival',   // 'survival' | 'win' | 'fortress' | 'lightning' | 'bait' | 'mimic' | 'beauty' | 'sacrifice' | 'minimal' | 'amateur' (ver js/survival.js MODE_PAIRS)
    ai: {
      preset: 'openai',
      url: 'https://api.openai.com/v1/chat/completions',
      model: 'gpt-4o-mini',
      key: ''
    }
  };

  function read(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }
  function remove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { /* sem storage */ }
  }

  function merge(base, over) {
    var out = {};
    Object.keys(base).forEach(function (k) {
      var bv = base[k], ov = over ? over[k] : undefined;
      if (bv && typeof bv === 'object' && !Array.isArray(bv)) {
        out[k] = merge(bv, ov && typeof ov === 'object' ? ov : {});
      } else {
        out[k] = (ov === undefined || ov === null) ? bv : ov;
      }
    });
    return out;
  }

  NS.Store = {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,

    loadSettings: function () {
      return merge(DEFAULT_SETTINGS, read(KEY_SETTINGS, {}));
    },
    saveSettings: function (s) {
      return write(KEY_SETTINGS, s);
    },

    saveGame: function (game) {
      return write(KEY_GAME, {
        pgn: game.pgn,
        userColor: game.userColor,
        ts: Date.now()
      });
    },
    loadGame: function () {
      return read(KEY_GAME, null);
    },
    clearGame: function () {
      remove(KEY_GAME);
    },

    aiHistory: function () {
      var h = read(KEY_AI_HIST, []);
      return Array.isArray(h) ? h : [];
    },
    pushAiHistory: function (entry) {
      var h = NS.Store.aiHistory();
      h.unshift(entry);
      if (h.length > 30) h.length = 30;
      write(KEY_AI_HIST, h);
      return h;
    },
    clearAiHistory: function () {
      remove(KEY_AI_HIST);
    }
  };
})(window.CTA);
