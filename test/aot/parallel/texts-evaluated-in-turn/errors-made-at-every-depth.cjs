// Errors that text evaluated at run time makes and throws: by constructors, by call, by native functions, by classes of text and of compiled code that extend Error, at the top of a callback that compiled code or a host function has called, deep in text, through compiled frames and back, with limits of every size.
const hidden = t => [t, "0"][process.argv.length > 90 ? 1 : 0];
const F = (...a) => new Function(...a.slice(0, -1), hidden(a[a.length - 1]));
const lines = [],
  names = e =>
    e && typeof e.stack === "string"
      ? e.name +
        ":" +
        String(e.message).slice(0, 30) +
        "|" +
        e.stack
          .split("\n")
          .filter(l => /^\s*at /.test(l))
          .map(l =>
            l
              .trim()
              .replace(/^at /, "")
              .replace(/ ?\(.*$/, "")
              .replace(/^.*[/\\:].*$/, "<place>"),
          )
          .join(">")
      : String(e);
globalThis.CompiledError = class CompiledError extends TypeError {
  constructor(m) {
    super(m);
    this.kind = "compiled";
  }
};
globalThis.compiledCall = function compiledCall(f, x) {
  const v = f(x);
  return v;
};
globalThis.names = names;
globalThis.compiledMake = function compiledMake(m) {
  return new RangeError(m);
};
const texts = [
  "return new Error('e' + x);",
  "return Error('called' + x);",
  "return new TypeError('t', { cause: x });",
  "return new AggregateError([x], 'all');",
  "try { throw new Error('thrown'); } catch (e) { return e; }",
  "try { null.x; } catch (e) { return e; }",
  "try { missing; } catch (e) { return e; }",
  "try { x(); } catch (e) { return e; }",
  "try { JSON.parse('{' + x); } catch (e) { return e; }",
  "try { new Array(-1); } catch (e) { return e; }",
  "return new CompiledError('c' + x);",
  "class Own extends Error { constructor(m) { super(m); this.extra = m; } } return new Own('o' + x);",
  "class Deep extends (class extends CompiledError { constructor(m) { super(m + '!'); } }) {} return new Deep('d');",
  "return compiledMake('m' + x);",
  "return Reflect.construct(Error, ['r'], CompiledError);",
  "const o = {}; Error.captureStackTrace(o); o.name = 'captured'; o.message = ''; return o;",
  "const o = { name: 'below', message: '' }; Error.captureStackTrace(o, compiledCall); return o;",
  "const e = new Error('two'); Error.captureStackTrace(e); return e;",
  "return Promise.reject && new DOMException('dom', 'AbortError');",
  "return (function inner(n) { return n ? inner(n - 1) : new Error('deep'); })(x + 3);",
  "return compiledCall(y => new Error('in a callback' + y), x);",
  "return [x].map(y => new Error('in map'))[0];",
  "return 'a'.replace(/a/, () => names(new Error('in replace')));",
  "return (function* () { yield new Error('generator'); })().next().value;",
  "const f = () => new Error('bound'); return f.bind(null)();",
  "return new Proxy(function target() { return new Error('target'); }, {})();",
  "return new (class { constructor() { this.e = new Error('in a constructor'); } })().e;",
  "return { get e() { return new Error('getter'); } }.e;",
  "return { valueOf() { throw new Error('valueOf'); } } * 1;",
  "'use strict'; return compiledCall(makesInTail, x);",
];
globalThis.makesInTail = F("x", "'use strict'; return (z => new Error('tail' + z))(x);");
const made = texts.map(t => F("x", t)),
  attempt = f => {
    try {
      return names(f());
    } catch (e) {
      return "!" + names(e);
    }
  };
for (const limit of [10, 3, 1, 0, 2, 100]) {
  Error.stackTraceLimit = limit;
  for (let k = 0; k < made.length; k++) {
    const t = [];
    for (let turn = 0; turn < 3; turn++) t.push(attempt(() => made[k](turn)));
    t.push(
      attempt(() => compiledCall(made[k], 1)),
      attempt(() => [1].map(made[k])[0]),
      attempt(() =>
        (function depth(n) {
          return n ? depth(n - 1) : made[k](2);
        })(12),
      ),
    );
    lines.push(limit + " " + k + " " + [...new Set(t)].join(" ## "));
  }
}
Error.stackTraceLimit = 10;
let h = 0;
const often = F(
  "n",
  "let s = 0; for (let i = 0; i < n; i++) { try { throw new Error('x' + (i & 3)); } catch (e) { s += e.message.length; if (i % 500 === 0) s += names(e).length; } } return s;",
);
lines.push("often " + often(4000));
for (let i = 0; i < 300; i++) {
  const s = attempt(() => made[i % made.length](i));
  for (let j = 0; j < s.length; j += 2) h = (h * 31 + s.charCodeAt(j)) | 0;
  if (i % 60 === 30 && typeof Bun !== "undefined") Bun.gc(true);
}
setTimeout(() => {
  lines.push("timer " + attempt(() => made[0](1)) + " " + attempt(() => made[4](1)) + " " + attempt(() => made[10](1)));
  queueMicrotask(() => {
    lines.push("microtask " + attempt(() => made[0](2)));
    Promise.resolve(1)
      .then(made[0])
      .then(e => {
        lines.push("then " + names(e), "hash " + h);
        console.log(lines.join("\n"));
        console.log(lines.length);
      });
  });
}, 1);
