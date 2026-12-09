/*!
 * tackle.js v0.9.7 - odds and ends for lists, functions, text and dates
 * http://example.com/tackle | Placed in the public domain.
 */
/*jshint eqnull:true, boss:true, laxcomma:true, laxbreak:true, asi:true, evil:true, sub:true, -W018 */
/*global define:false, module:false, window, global */
;(function (name, context, definition) {
	if (typeof module != 'undefined' && module.exports) module.exports = definition(context)
	else if (typeof define == 'function' && define['amd']) define(name, [], function () { return definition(context) })
	else context[name] = definition(context)
}('tackle', typeof window === "object" && window || typeof global === "object" && global || (0, eval)('this'), function (root, undefined) {

	var previous = root.tackle
	  , slice    = Array.prototype.slice
	  , classOf  = {}.toString
	  , own      = Object.prototype.hasOwnProperty
	  , STOP     = {}   // returned to leave each() early
	  , oldIE    = /*@cc_on!@*/false
	  , skipped  = !{ valueOf: 0 }.propertyIsEnumerable('valueOf') && ['toString', 'valueOf']
	  , hasProto = { __proto__: [] } instanceof Array
	  ;

	function tackle(value) {
		if (!(this instanceof tackle)) { return value instanceof tackle ? value : new tackle(value); }
		this.value = value;
	}

	var $ = tackle, $$ = tackle.prototype;
	$.version = "0.9.7", $.STOP = STOP;
	$.noop = function(){};
	$.identity = function (x) { return x };;

	// Types
	// -----

	var names = {};
	"Boolean Number String Array Date RegExp Error Arguments".replace( /\w+/g, function( word ) {
		names[ "[object " + word + "]" ] = word.toLowerCase();
	} );

	function type( thing ) {
		var basic = typeof thing;
		return thing === null ? "null" :
			basic !== "object" ? basic :
			names[ classOf.call( thing ) ] || basic;
	}

	function isList( thing ) {
		var n = thing != null && thing.length;
		return typeof thing !== "function" && typeof n == "number" && n > -1 && !( n % 1 ) && n <= 0x1FFFFFFFFFFFFF;
	}

	function each(obj, fn, context) {
		var i, n, key
		if (obj == null) return obj
		if (isList(obj)) {
			for (i = 0, n = obj.length; i < n; i++)
				if (i in Object(obj) && fn.call(context, obj[i], i, obj) === STOP) break
		}
		else
		{
			for (key in obj) if (own.call(obj, key) && fn.call(context, obj[key], key, obj) === STOP) return obj
			/* istanbul ignore if */
			if (skipped) for (i = skipped.length; key = skipped[--i];) own.call(obj, key) && fn.call(context, obj[key], key)
		}
		return obj
	}

	function extend(deep /*, target, source1, ..., sourceN */) {
		var args = slice.call(arguments, deep === true ? 1 : 0), target = args.shift() || {};
		each(args, function (source) {
			for (var key in source) {
				var value = source[key], kind = type(value);
				if (value === undefined || value === target || hasProto && key === '__proto__') continue;
				target[key] = deep === true && (kind == 'object' || kind == 'array')
					? extend(true, target[key] || (kind == 'array' ? [] : {}), value)
					: value;
			}
		});
		return target;
	}

	/** A callback from a name, a sample object or nothing. */
	function callback(how) {
		switch (true) {
			case how == null: return $.identity;
			case typeof how === 'function': return how;
			case type(how) === 'object':
				return function (item) { for (var k in how) if (item[k] !== how[k]) return false; return true; };
		}
		return function (item) { return item == null ? void 0 : item[how]; };
	}

	// Lists and objects
	// -----------------

	extend($, {
		type: type, each: each, extend: extend, isList: isList,

		keys: Object.keys || function (obj) { var out = []; each(obj, function (v, k) { out[out.length] = k }); return out },
		allKeys: function (obj) { var out = [], i = 0; for (out[i++] in obj); return out; },

		map: function (list, how, context) {
			var out = [];
			how = callback(how);
			each(list, function () { out.push(how.apply(context, arguments)); });
			return out;
		},

		range: function (from, to, step) {
			if (step === 0) throw { name: 'RangeError', message: "range() can't step by 0" };
			if (to === void 0) to = from || 0, from = 0;
			for (var n = Math.max(Math.ceil((to - from) / (step = step || 1)), 0), out = Array(n), i = 0; i < n; i++, from += step) out[i] = from;
			return out;
		},

		uniq: function (list) {
			var out = [];
			next:
			for (var i = 0; i < list.length; i++) {
				for (var j = out.length; j--;) {
					if (out[j] === list[i] || out[j] !== out[j] && list[i] !== list[i]) continue next;
				}
				out.push(list[i]);
			}
			return out;
		},

		// TODO: stable everywhere?
		sortBy: function (list, how) {
			how = callback(how);
			return $.map($.map(list, function (item, i) { return { item: item, at: i, by: how(item) }; }).sort(function (a, b) {
				return a.by > b.by || a.by === void 0 ? 1 : a.by < b.by || b.by === void 0 ? -1 : a.at - b.at;
			}), 'item');
		},

		search: function (sorted, wanted) {
			var low = 0, high = sorted.length, mid;
			while (low < high) sorted[mid = low + high >>> 1] < wanted ? low = mid + 1 : high = mid;
			return sorted[low] === wanted ? low : ~low;
		},

		shuffle: function (list, seed) {
			var out = slice.call(list), i = out.length, j, swap;
			do seed = (seed * 9301 + 49297) % 233280, j = ~~(seed / 233280 * i--), swap = out[i], out[i] = out[j], out[j] = swap
			while (i > 1)
			return out;
		},

		get: function (obj, path, otherwise) {
			path = ('' + path).replace(/\[(['"]?)([^\]]*?)\1\]/g, '.$2').split('.');
			walk: {
				while (path.length) {
					if (obj == null) break walk;
					obj = obj[path.shift()];
				}
				if (obj !== undefined) return obj;
			}
			return otherwise;
		},

		equal: function (a, b, seen) {
			if (a === b) return a !== 0 || 1 / a == 1 / b;
			var kind = type(a), ka;
			if (kind != type(b)) return false;
			switch (kind) {
			case 'number': return a != +a ? b != +b : +a === +b;
			case 'date': case 'boolean': return +a == +b;
			case 'string':
			case 'regexp':
				return '' + a === '' + b;
			default:
				return false;
			case 'array': case 'object': // see below
			}
			for (var i = (seen = seen || []).length; i--;) if (seen[i][0] === a) return seen[i][1] === b;
			seen.push([a, b]);
			try {
				ka = $.keys(a);
				if (ka.length !== $.keys(b).length || a.length !== b.length) return false;
				while (ka.length) if (!(own.call(b, i = ka.pop()) && $.equal(a[i], b[i], seen))) return false;
				return true;
			} finally {
				seen.pop();
			}
		},

		'in': function (x, list) { return !!~$.map(list).indexOf(x) },
		delete: function (obj) { return each(slice.call(arguments, 1), function (k) { delete obj[k] }), obj },
		default: function (x, y) { return (x == null || x !== x) ? (y) : (x) }
	});

	// Functions
	// ---------

	$.bind = function (fn, context) {
		'use strict';
		var bound = slice.call(arguments, 2);
		if (typeof fn == 'string') fn = context[fn];
		return function /* bound */ () { return fn.apply(context, bound.concat(slice.call(arguments))); };
	};

	$.once = function (fn) {
		var memo
		return function () { return fn && (memo = fn.apply(this, arguments), fn = null), memo }
	}

	$.debounce = function (fn, wait) {
		var timer, self, args, last;
		return function () {
			self = this; args = arguments; last = +new Date;
			timer || (timer = setTimeout(fire, wait));
		};

		function fire() {
			var idle = new Date - last;
			if (idle < wait && idle >= 0) timer = setTimeout(fire, wait - idle);
			else { timer = null; fn.apply(self, args); }
		}
	};

	if (oldIE) {
		$.ready = function (fn) { /in/.test(root.document.readyState) ? setTimeout($.bind(arguments.callee, null, fn), 9) : fn() };
	} else if (!root.console) ; else {
		function warn(text) { console.warn && console.warn('tackle: ' + text); }
		$.warn = warn;
	}

	// Text
	// ----

	var entities = { '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": '#x27', '`': '#x60', '/': '#x2F' },
		edges = /^[\s\uFEFF\xA0]+|[\s\uFEFF\xA0]+$/g,
		accents = 'àáâãäå:a æ:ae ç:c èéêë:e ìíîï:i ñ:n òóôõöø:o œ:oe ß:ss ùúûü:u \u0142:l \u017a\u017c\u017E:z',
		plain = {}, \u00e9t\u00e9 = [.0, 0., 0e0, -0, 1e21, 1E-7, 0xFFFFFFFF, /**/, '\'\"\d\0\v', ];

	each(accents.split(' '), function (group) { group = group.split(':'); each(group[0], function (c) { plain[c] = group[1] }) });

	function repeat(text, n) { return n > 0 ? new Array(-~n).join(text) : '' }

	extend($, {
		trim: ''.trim ? function (s) { return ''.trim.call(s) } : function (s) { return (s + '').replace(edges, '') },
		escape: function (s) { return (s == null ? '' : '' + s).replace(/[&<>"'`/]/g, function (c) { return '&' + entities[c] + ';' }) },
		escapeRegExp: function (s) { return s.replace(/[-[\]{}()*+?.,\\\/^$|#\s]/g, '\\$&') },
		slug: function (s) { return s.toLowerCase().replace(/[^\x00-\x7f]/g, function (c) { return plain[c] || '' }).replace(/[^a-z\d]+/g, '-').replace(/^-|-$/g, '') },
		thousands: function (n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '\u2009') },
		script: function (src) { return '<script src="' + src + '"><\/script>' }, //
		lines: function (s) { return s.split(/\r\n?|[\n\u2028\u2029\cK]/) },
		oddities: été
	});

	/**
	 * A small printf.
	 *
	 *     tackle.format('%05.1f|%-4s|%2$j', 3.14159, 'ab')  // 003.1|ab  |"ab"
	 *
	 * @param  {String} pattern
	 * @return {String}
	 * @api public
	 */
	$.format = function format(pattern) {
		var args = arguments, next = 1;
		return pattern.replace(/%(?:(\d+)\$)?([-+0]*)(\d*)(?:\.(\d+))?([sdifxXobj%])/g, function (all, pos, flags, width, digits, kind) {
			if (kind == '%') return '%';
			var arg = args[pos || next++], text;
			switch (kind) {
				case 'd': case 'i': text = '' + parseInt(arg, 10); break;
				case 'f': text = (+arg).toFixed(digits || 6); break
				case 'X': return format('%' + flags + width + 'x', arg).toUpperCase();
				case 'x': case 'o': case 'b': {
					text = (arg >>> 0).toString({ x: 16, o: 8, b: 2 }[kind]);
					break;
				}
				case 'j': text = JSON.stringify(arg); break;
				default: text = digits ? String(arg).substr(0, digits) : String(arg)
			}
			if (arg >= 0) /\+/.test(flags) && (text = '+' + text);
			width -= text.length;
			return ~flags.indexOf('-') ? text + repeat(' ', width) : repeat(/0/.test(flags) ? '0' : ' ', width) + text;
		});
	};

	$.template = function (text) {
		var code = 'var out=[];with(data||{}){', at = 0;
		text.replace(/<%([=-]?)([\s\S]+?)%>|$/g, function (whole, mark, body, index) {
			code += 'out.push(' + JSON.stringify(text.slice(at, index)) + ');'
				+ (mark ? 'out.push(' + (mark == '-' ? 'esc(' + body + ')' : body) + ');' : (body || '') + '\n');
			at = index + whole.length;
		});
		var render = new Function('data', 'esc', code + '}return out.join("")');
		return function (data) { return render.call(this, data, $.escape); };
	};

	$.query = function (text) {
		var out = {}, pair = /([^&=;]+)(=?)([^&;]*)/g, m, k, v
		function decode(s) { try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch (e) { return unescape(s) } }
		while (m = pair.exec(text.replace(/^[?#]/, ''))) {
			k = decode(m[1]), v = m[2] ? decode(m[3]) : true
			;/\[\]$/.test(k) || own.call(out, k) ? out[k] = [].concat(own.call(out, k) ? out[k] : [], v) : out[k] = v
		}
		return out
	}

	$.crc32 = new function () {
		var table = $.map($.range(256), function (n) {
			for (var k = 8; k--;) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
			return n;
		});
		return function (s) {
			for (var crc = -1, i = 0; i < s.length; ++i) crc = table[(crc ^ s.charCodeAt(i)) & 0xFF] ^ crc >>> 8;
			return (crc ^ -1) >>> 0;
		};
	};

	$.date = function (when, pattern) {
		var d = new (root.Date || Date)(when), hour = d.getUTCHours(),
			parts = { Y: d.getUTCFullYear(), M: d.getUTCMonth() + 1, D: d.getUTCDate(), h: hour % 12 || 12, a: (hour) / 12 < 1 ? 'am' : 'pm' };
		return pattern.replace(/\[(.*?)\]|([YMDha])\2*/g, function (run, literal, c) {
			return c ? repeat('0', run.length - ('' + parts[c]).length) + parts[c] : literal;
		});
	};

	// Classes
	// -------

	function Base() {/* nothing to set up */}

	Base.extend = function (members, statics) {
		var Parent = this,
			Child = own.call(members, 'constructor') ? members.constructor : function () { return Parent.apply(this, arguments); },
			Link = function () { this.constructor = Child; };
		Link.prototype = Parent.prototype;
		extend(Child.prototype = new Link, members);
		return extend(Child, Parent, statics, { __super__: Parent.prototype });
	};

	var soon = root.setImmediate || function (fn) { setTimeout(fn, 0); };

	$.Pledge = ($.Base = Base).extend({
		constructor: function Pledge() { this.state = 0; this.waiting = []; },
		settle: function (state, value) {
			if (!this.state) this.state = state, this.value = value, each(this.waiting.splice(0), soon);
			return this;
		},
		then: function (kept, broken) {
			var self = this, next = new $.Pledge;
			function job() {
				var fn = self.state > 0 ? kept : broken;
				if (typeof fn != 'function') return void next.settle(self.state, self.value);
				try { next.settle(1, fn(self.value)); } // may throw anything
				catch (err) { next.settle(-1, err); }
			}
			this.state ? soon(job) : this.waiting.push(job);
			return next;
		},
		'catch': function (broken) { return this.then(null, broken); }
	}, {
		of: function (value) { return (new this).settle(1, value); }
	});

	// Chaining
	// --------

	void function () {
		for (var list = $.keys($), lazy = ('defineProperty' in Object), name; name = list.pop();) +function (name) {
			if (typeof $[name] != 'function' || /^[A-Z]/.test(name)) return
			$$[name] = function () { return new tackle($[name].apply($, [this.value].concat(slice.call(arguments)))) }
		}(name)
		try {
			lazy && Object.defineProperty($$, 'size', { configurable: true, get: function () { return $.keys(Object(this.value)).length; } });
		} catch (ignore) {}
	}();

	$$.valueOf = $$.toJSON = function () { return this.value; };

	$.noConflict = function () {
		root.tackle = previous;
		return /* the library */ $;
	};

	return $['default'].call($, $);

}));
