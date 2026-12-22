// A string is evaluated as it is written: nothing of it is printed anew or left out.
const say = (...a) => console.log(...a.map(x => (typeof x === "function" ? x.toString() : x)));
const attempt = f => {
  try {
    return f();
  } catch (e) {
    return e.name + ": " + e.message;
  }
};
let reads = 0;
const watched = {
  get seen() {
    reads++;
    return 1;
  },
};
say(attempt(eval("(function () { later; let later = 1; return 2; })")));
say(attempt(eval("(function () { missingName; return 2; })")));
eval(
  "(function () { watched.seen; watched['seen']; (watched).seen, 0; void watched.seen; !watched.seen; `${watched.seen}`; [watched.seen]; ({ a: watched.seen }); return 1; })",
)();
say(reads);
say(attempt(eval("(function () { watched.missing.deep; return 2; })")));
say(attempt(eval("(function () { const c = 1; c; typeof later2; return 3; })")));
say(attempt(eval("(function () { null.x; })")), attempt(eval("(function () { undefined?.x; return 'ok'; })")));
say(
  attempt(
    eval("(function () { if (false) { var hoisted = 1; function inner() {} } return typeof hoisted + typeof inner; })"),
  ),
);
say(
  attempt(eval("(function () { label: { break label; } outer: for (;;) { for (;;) break outer; } return 'done'; })")),
);
say(attempt(eval("(function f(n) { return n ? arguments.callee(n - 1) + 1 : 0; })").bind(null, 4)));
say(attempt(eval("(function (a, a) { return a; })").bind(null, 1, 2)), eval("(function (a, a) { return a; })").length);
say(
  attempt(
    eval(
      "(function () { var let = 1, static = 2, yield = 3, await = 4, async = 5, of = 6, get = 7; return let + static + yield + await + async + of + get; })",
    ),
  ),
);
say(attempt(eval("(function () { return [1_000, 0b11, 0o17, 0xff, 10n ** 3n, .5, 5., 1e3].join(); })")));
say(attempt(eval("(function () { return '\\u0061\\x62\\\n c' + \"\\'\" + `\\t${1}`; })")));
say(attempt(eval("(function () { try { return 1; } finally { reads = 100; } })")), reads);
say(
  attempt(eval("(function () { switch (2) { default: case 1: return 'one'; case 2: { let x = 'two'; return x; } } })")),
);
say(
  attempt(
    eval(
      "(function () { var o = { f() { return this === o; }, get g() { return 1; }, set g(v) {}, ['a' + 1]: 2, 'b c': 3, 4: 5, async *h() {} }; return [o.f(), o.g, o.a1, o['b c'], o[4], Object.keys(o).join()].join('|'); })",
    ),
  ),
);
say(attempt(eval("(function () { x: 1; y: { } ;;; return function () { return /* c */ 1 // d\n }; })"))());
say(
  attempt(
    eval("(function () { return (1, 2) + (function named() { return named.name; })() + (() => { return 'r'; })(); })"),
  ),
);
say(
  attempt(
    eval(
      "(function ({ a = 1, ...rest } = {}, [b, , c = 3] = [2], ...d) { return [a, JSON.stringify(rest), b, c, d.length].join(); })",
    ),
  ),
);
say(
  attempt(
    eval("(function () { for (var i = 0, fs = []; i < 3; i++) fs.push(() => i); return fs.map(f => f()).join(); })"),
  ),
);
say(
  attempt(
    eval(
      "(function () { let s = ''; for (const k in { a: 1, b: 2 }) s += k; for (const [k, v] of new Map([[1, 2]])) s += k + v; do { s += '!'; } while (s.length < 6); return s; })",
    ),
  ),
);
say(attempt(eval("(function () { return typeof process.env + typeof __filename + typeof __dirname + typeof Bun; })")));
say(
  attempt(eval("(function () { return (function () { return this; }).call(5) instanceof Number; })")),
  attempt(eval("(function () { 'use strict'; return (function () { return this; }).call(5) === 5; })")),
);
say(attempt(eval("(function () { this.added = 1; return Object.keys(this).join(); })").bind({})));
say(
  attempt(eval("(function () { return new.target; })")),
  typeof new (eval("(function () { this.t = new.target; })"))().t,
);
say(
  attempt(
    eval(
      "(function () { return [0 / 0, -0, 1 / -0, 2 ** 10, 7 % 3, -7 % 3, 1 << 33, -1 >>> 0, ~5, !0, +'3', -'4'].join(); })",
    ),
  ),
);
say(
  eval("(function   spaced ( a ,b ) { return a  +  b ; /* kept */ })"),
  eval("(async  (x) =>  { await x })"),
  eval("((a)=>a)"),
  eval("(function*(){})"),
  eval("( /* before */ function () {} /* after */ )"),
);
const order = [];
const step = n => (order.push(n), n);
eval("(function (a = step(1), { b = step(2) } = {}, c = step(3)) { step(4); })")();
say(order.join());
