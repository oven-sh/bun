const pad = " ".repeat(process.argv.length);
function show(
  text,
  make = () =>
    new Function("o", "n", text + pad)(
      {
        a: 1,
        list: [1, 2, 3],
        f() {
          return this.a;
        },
      },
      7,
    ),
) {
  try {
    console.log(text, "=>", JSON.stringify(make()));
  } catch (error) {
    console.log(text, "throws", String(error));
  }
}
const lines = text => text.trim().split(/\n\s*/);
for (const text of lines(String.raw`
  return [n + 1, n - .5, n * 1e+2, n / 0x10, -n % 4, n ** 2 ** 2, n << 30, -n >> 1, -n >>> 1, n & 3 | 8 ^ 1, ~n, +"3", !n, void n]
  return [n < 8, n <= "7", "a" > "B", n >= NaN, n == "7", null == undefined, null == 0, n !== 7, o != o, 0 === -0, "a" in o, o instanceof Object]
  return [undefined, null, true, n, "", Symbol.iterator, o, o.f].map(x => typeof x).concat(typeof missing)
  return 'a\n\x41\u0042\0\'' + n + [1] + {}
  return [n + (n = 1), n++ + n, n, --n, (n += n += 2), o.a++, ++o["a"], (o.list[n++] = n), o]
  var a = "x", b = a; for (var i = 0; i < 40; i++) a += i; a += a; return [a, b]
  n = 0 || n; o.b ??= 2; o.a &&= 5; n ||= 1; return [o, n, o.c?.d.e, o.g?.(), o.f?.(), o?.["a"], null ?? n]
  var all = []; for (let i = 0; i < 3; i++) all.push(() => i); for (const x of o.list) all.push(() => x); return all.map(f => f())
  var all = []; for (var k in o) { delete o.list; all.push(k) } for (o.k in "ab") all.push(o.k); return all
  var t = ""; x: for (var i = 0; i < 4; i++) { do { try { if (i == 1) continue x; if (i == 3) break x } finally { t += i } } while (0); t += "," } return t
  try { try { return n } finally { n++ } } finally { o.a = 2 }
  try { try { throw o } catch (e) { throw e.a } finally { n = 0 } } catch (e) { return [e, n] }
  var log = [], it = {}; it[Symbol.iterator] = () => ({ next: () => ({ value: 1 }), return() { log.push("closed"); return {} } }); for (var x of it) break; var [a] = it; try { for (x of it) throw 1 } catch {} return log
  var t = ""; for (n = 0; n < 4; n++) switch (n) { case 0: t += "a"; default: t += "d"; break; case 2: continue; case 3: t += "c" } return t
  switch (n) { case 1: let a = 1; case 7: return a }
  return f(); let a = 1; function f() { return a }
  function f(x, { a, b = a + x, list: [, c] } = o, ...rest) { return [a, b, c, rest] } return [f(1), f(2, o, ...o.list, 4), f.length, f.name, String(f)]
  function P(x) { this.x = x } P.prototype.get = function () { return this.x }; return [new P(n).get(), new P(...o.list), new P instanceof P]
  return (function f(k) { return k ? k * f(k - 1) : arguments.length })(n)
  return [this === globalThis, (function () { "use strict"; return this })(), typeof function () { return (() => this)() }.call(1)]
  with (o) { var a = 5, b = 6; n = [f(), () => a + list.length] } return [a, b, o.a, n[0], n[1]()]
  Object.freeze(o); o.a = o.z = 3; "".x = 1; return [o, delete o.a]
  "use strict"; Object.freeze(o).a = 3
  madeByText = n; return [madeByText, globalThis.madeByText]
  "use strict"; notMade = 1
  return { n, ...o, ["k" + n]: /[/]\/(a)/g.exec("//a")[1], 1: n / 2 / 1, if: 0 } /* comment */ // comment
  return o.b.c
  return o.b(1)
  return new n
  `))
  show(text);
show("var a = 1\nvar b = a\n++n\nreturn `${a}\\n${`${[b, n]}`}$`");
show("text", () => [String(Function("a", "b = 1", pad)), Function(pad).name, Function("a, b", pad).length]);
show("indirect", () => [
  (0, eval)(`({ a: [1, -2] })${pad}`),
  (0, eval)(`let x = 2; x * x;${pad}`),
  (0, eval)(pad),
  (0, eval)(1),
]);
show(
  "function f() { return [arguments.callee === f, Object.keys(arguments), (() => arguments.callee.name)()] } return f(n)",
);
show("a subclass", () => {
  class Callable extends Function {
    run = (...list) => list;
  }
  return new Callable("return arguments.callee.run.apply(null, arguments)" + pad)(1, 2);
});
show("direct", function () {
  let count = 1;
  const add = eval(`var own = 10; (function (k) { return count += k + own; })${pad}`);
  return [add(1), add(2), count];
});

if (process.argv[2]) {
  for (const text of lines(String.raw`
    let n
    let a; { var a }
    const a = 1; a = 2
    const a
    a: a: ;
    a: { continue a }
    break
    return -n ** 2
    return n || n ?? n
    n + 1 = 2
    o?.a = 1
    "use strict"; with (o);
    "use strict"; return 010
    return 3in o
    return /(/
    if (n) let a = 1
    }); (function () {
    arguments[1] = 2; return n
    n = 2; return arguments[1]
    { function f() { return 1 } } return f()
    return new (class { a = n })
    return [...function* () { yield n }()]
    return { get a() { return n } }
    return n <!-- 3
    function f() { return f() + 1 } return f()
  `))
    show(text);
  show("parameters", () => Function("/*", "*/) {" + pad));
  show("completion", () => (0, eval)(`if (true) 5;${pad}`));
}
