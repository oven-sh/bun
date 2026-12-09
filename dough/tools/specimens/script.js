/*!
 * stockroom 1.4.2 - helpers for keeping a ledger of stored goods.
 * Works as a plain script, as a CommonJS module and as an AMD module.
 * @license CC0-1.0
 */
/* global define, globalThis, Stockroom */
(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define([], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Stockroom = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = '1.4.' + 2;
  var DEBUG = false;
  var DAY = 24 * 60 * 60 * 1000;
  var hasOwn = Object.prototype.hasOwnProperty,
    slice = Array.prototype.slice,
    toString = Object.prototype.toString;
  var inspect;

  // The flags of an item share a single integer.
  var FRAGILE = 1 << 0,
    PERISHABLE = 1 << 1,
    HEAVY = 0x04,
    ALL = FRAGILE | PERISHABLE | HEAVY;

  var ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  var LIMITS = [0, 7, 3.25, .5, 5., 1e3, 1E-7, 2.5e+10, 0xff, 0XAB, -1, +1, 1 / 0, NaN];
  var BANNER = 'café \x41\tB\\C \'quoted\' "double" \0\b\f\v\r\n' + "it's \"fine\", naïve \
and continued";

  try {
    inspect = require('util').inspect;
  } catch (err) {
    // Not there in a browser, where plain JSON is good enough.
    inspect = function (value) {
      return JSON.stringify(value);
    };
  }

  /**
   * Names the kind of a value more precisely than `typeof` does.
   * @param {*} value anything at all
   * @returns {string} "array", "date", "null", "number" and so on
   */
  function kindOf(value) {
    if (value === null) return 'null';
    if (value === void 0) return 'undefined';
    return toString.call(value).slice(8, -1).toLowerCase();
  }

  function extend(target /* , source... */) {
    for (var i = 1, n = arguments.length; i < n; i++) {
      var source = arguments[i];
      if (source == null) continue;
      for (var key in source) {
        if (hasOwn.call(source, key)) {
          target[key] = source[key];
        }
      }
    }
    return target;
  }

  function inherits(Child, Parent) {
    Child.prototype = Object.create(Parent.prototype, {
      constructor: { value: Child, writable: true, configurable: true }
    });
    Child.parent = Parent;
  }

  function memoize(fn) {
    var cache = {};
    return function remembered(key) {
      return key in cache ? cache[key] : (cache[key] = fn.apply(this, arguments));
    };
  }

  var nextId = (function () {
    var count = 0;
    return function (prefix) {
      return (prefix || 'id') + '-' + ++count;
    };
  }());

  function pad(value, width, fill) {
    var text = '' + value;
    while (text.length < width) text = (fill || ' ') + text;
    return text;
  }

  function escapeText(text) {
    return String(text).replace(/[&<>"']/g, function (ch) {
      return ENTITIES[ch];
    });
  }

  /** Replaces every `{path.to.value}` of the text by what `data` holds there. */
  function fill(text, data) {
    return text.replace(/\{(\w+(?:\.\w+)*)\}/g, function (whole, path) {
      var parts = path.split('.'), value = data;
      do {
        value = value[parts.shift()];
      } while (parts.length && value != null);
      return value == null ? whole : escapeText(value);
    });
  }

  function checksum(text) {
    var hash = 0x1505, i = text.length;
    while (i--) {
      hash = ((hash << 5) - hash + text.charCodeAt(i)) | 0;
      hash ^= hash >>> 13;
    }
    hash &= 0x7fffffff;
    hash >>= 1;
    hash <<= 1;
    hash |= text.length & 1;
    hash >>>= 0;
    return pad(hash.toString(16), 8, '0');
  }

  function countBits(n) {
    for (var bits = 0; n; n &= n - 1, bits++);
    return bits;
  }

  function abs(n) {
    var sign = n >> 31; // -1 below zero, 0 otherwise
    return (n ^ sign) - sign;
  }

  /** "2d 4h 30m" in milliseconds. Every unit is a multiple of the one below it. */
  var parseSpan = memoize(function (text) {
    var pattern = /(\d+(?:\.\d+)?)\s*([dhms])/gi, total = 0, match, amount;
    while ((match = pattern.exec(text)) !== null) {
      amount = +match[1];
      switch (match[2].toLowerCase()) {
        case 'd':
          amount *= 24;
        /* falls through */
        case 'h':
          amount *= 60;
        /* falls through */
        case 'm':
          amount *= 60;
        /* falls through */
        default:
          total += amount * 1000;
      }
    }
    return total;
  });

  function LedgerError(message, code) {
    this.name = 'LedgerError';
    this.message = message;
    this.code = code || 'E_LEDGER';
    this.stack = new Error(message).stack;
  }
  inherits(LedgerError, Error);

  function Emitter() {
    this._listeners = {};
  }

  Emitter.prototype.on = function (type, listener) {
    (this._listeners[type] || (this._listeners[type] = [])).push(listener);
    return this;
  };

  Emitter.prototype.off = function (type, listener) {
    var list = this._listeners[type], index = list ? list.indexOf(listener) : -1;
    if (~index) list.splice(index, 1);
    if (list && !list.length) delete this._listeners[type];
    return this;
  };

  Emitter.prototype.emit = function (type) {
    var args = slice.call(arguments, 1), self = this;
    (this._listeners[type] || []).slice().forEach(function (listener) {
      listener.apply(self, args);
    });
  };

  /**
   * @constructor
   * @param {Object} [options]
   * @param {number} [options.capacity=100] how many units fit on the shelves
   */
  function Ledger(options) {
    if (!(this instanceof Ledger)) return new Ledger(options);
    Emitter.call(this);
    this.options = extend({ capacity: 100, currency: '€' }, options);
    this.items = [];
    this.used = 0;
  }
  inherits(Ledger, Emitter);

  extend(Ledger.prototype, {
    add: function (name, count, price, flags) {
      if (typeof name != 'string' || !/^[\w\s\-/]+$/.test(name)) {
        throw new LedgerError('Not a name: ' + inspect(name), 'E_NAME');
      } else if (count <= 0 || count % 1 !== 0) {
        throw new RangeError('Expected a whole number above zero, got ' + count);
      } else if (this.used + count > this.options.capacity) {
        throw new LedgerError('No room for ' + count + ' more', 'E_FULL');
      }
      var item = { id: nextId('item'), name: name, count: count, price: price, flags: flags & ALL };
      this.items.push(item);
      this.used += count;
      this.emit('add', item);
      return item;
    },

    take: function (name, count) {
      var items = this.items, taken = 0, step;
      for (var i = items.length - 1; i >= 0 && taken < count; --i) {
        if (items[i].name !== name) continue;
        step = Math.min(items[i].count, count - taken);
        items[i].count -= step;
        taken += step;
        if (items[i].count === 0) items.splice(i, 1);
      }
      this.used -= taken;
      return this.emit('take', name, taken), taken;
    },

    total: function (mask) {
      var sum = this.items.filter(function (item) {
        return !mask || (item.flags & mask) === mask;
      }).reduce(function (sum, item) {
        return sum + item.count * item.price;
      }, 0);
      return Math.round(sum * 100) / 100;
    },

    report: function () {
      var lines = [], currency = this.options.currency;
      this.items.slice().sort(function (a, b) {
        return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      }).forEach(function (item, index) {
        lines.push(pad(index + 1, 2) + '. ' + fill('{name} x{count}', item) + ' ' + currency + item.price.toFixed(2));
      });
      return lines.join('\n');
    }
  });

  /** Splits "a + 2 * (b - 1)" into numbers, names and punctuation. */
  function tokenize(source) {
    var tokens = [], rest = source, match;
    for (;;) {
      rest = rest.replace(/^\s+/, '');
      if (!rest) break;
      match = /^(?:(\d+\.?\d*)|([a-z_$][\w$]*)|([-+*\/%()]))/i.exec(rest);
      if (!match) throw new LedgerError('Unexpected "' + rest.charAt(0) + '"', 'E_SYNTAX');
      tokens.push({ type: match[1] ? 'number' : match[2] ? 'name' : 'mark', text: match[0] });
      rest = rest.substring(match[0].length);
    }
    return tokens;
  }

  function evaluate(source, scope) {
    var tokens = tokenize(source), at = 0;

    function atom() {
      var token = tokens[at++], value;
      if (!token) throw new LedgerError('Unexpected end', 'E_SYNTAX');
      switch (token.type) {
        case 'number': return parseFloat(token.text);
        case 'name': return scope[token.text];
      }
      if (token.text === '-') return -atom();
      value = binary(0);
      at++; // the closing parenthesis
      return value;
    }

    function binary(level) {
      var marks = level ? '*/%' : '+-', left = level ? atom() : binary(1), mark, right;
      while (tokens[at] && marks.indexOf(mark = tokens[at].text) > -1) {
        at++;
        right = level ? atom() : binary(1);
        switch (mark) {
          case '+': left += right; break;
          case '-': left -= right; break;
          case '*': left *= right; break;
          case '/': left /= right; break;
          default: left %= right;
        }
      }
      return left;
    }

    return binary(0);
  }

  function locate(shelves, wanted) {
    var found = null;
    search: for (var row = 0; row < shelves.length; row++) {
      for (var col = 0; col < shelves[row].length; col++) {
        if (!(col in shelves[row])) continue search; // a gap ends the shelf
        if (shelves[row][col] === wanted) {
          found = [row, col];
          break search;
        }
      }
    }
    return found;
  }

  function attempt(action, fallback) {
    var started = new Date;
    try {
      return action();
    } catch (error) {
      if (error instanceof LedgerError || error instanceof RangeError) return fallback + error.message;
      throw error;
    } finally {
      if (DEBUG) {
        debugger;
        console.log('took ' + (new Date().getTime() - started) / 1000 / 60 + ' min');
      }
    }
    return 'never reached';
  }

  var settings = {
    _days: 7,
    0: 'zero',
    1.5: 'one and a half',
    'shelf-size': [2, 3, , 5,],
    default: !0,
    class: typeof void 0,
    get shelfLife() {
      return this._days * DAY;
    },
    set shelfLife(ms) {
      this._days = ms / DAY | 0;
    },
  };

  !function (names) {
    var π = Math.PI
    names.forEach(function (name, i) { settings[name] = i ? π / 2 : 1..toFixed(1) })
    delete settings.scratch
  }(['scratch', 'quarterTurn']);

  return {
    version: VERSION, FRAGILE: FRAGILE, PERISHABLE: PERISHABLE, HEAVY: HEAVY,
    LIMITS: LIMITS, BANNER: BANNER, settings: settings,
    Ledger: Ledger, LedgerError: LedgerError, Emitter: Emitter,
    kindOf: kindOf, extend: extend, fill: fill, checksum: checksum, countBits: countBits, abs: abs,
    parseSpan: parseSpan, evaluate: evaluate, locate: locate, attempt: attempt
  };
});

function demo(lib, print) {
  'use strict';
  var ledger = lib.Ledger({ capacity: 40 }), log = [];
  ledger.on('take', function (name, count) { log.push(name + ':' + count); });
  ledger.add('clay pots', 12, 3.5, lib.FRAGILE | lib.HEAVY);
  ledger.add('onion sets', 20, 0.15, lib.PERISHABLE);
  ledger.take('onion sets', 5);
  lib.settings.shelfLife = lib.parseSpan('10d 4h 30m');
  print(ledger.report(), ledger.total(), ledger.total(lib.HEAVY), log.join());
  print(lib.attempt(function () { return ledger.add('sand', 99, 1, 0); }, 'refused: '));
  print(lib.evaluate('a + 2 * (b - 1) % 5', { a: 1, b: 9 }), lib.locate([[1, , 3], [4, 3]], 3), lib.settings._days);
  print(lib.checksum(lib.BANNER), lib.countBits(0xf0f1) + lib.abs(-2), lib.LIMITS.map(lib.kindOf).length, lib.settings['class']);
}

// The demo doubles as a self-check, and only prints when this file is the program.
if (typeof module === 'object' && typeof require === 'function' && require.main === module) {
  demo(module.exports, console.log);
} else if (typeof Stockroom === 'object') {
  demo(Stockroom, function () {});
}
