// Instructions that few functions have, and arguments that are parameters.
const show = (name, f) => {
  let sum = 0;
  for (let i = 0; i < 3000; i++) sum = (sum * 31 + f(i)) | 0;
  console.log(name, sum);
};
{
  const log = [];
  class A { m(i) { return i + 1; } get g() { return this.k + 2; } set s(v) { this.v = v; } static t(i) { return i * 2; } }
  const keys = ["m", "g", "s", "t", { toString() { log.push(1); return "m"; } }];
  class B extends A {
    k = 5;
    call(i) { return super[keys[i % 100 === 7 ? 4 : 0]](i); }
    read(i) { return super[keys[1]] + i; }
    put(i) { super[keys[2]] = i; return this.v; }
    named(i) { super.w = i; super.s = i + 1; return this.w + this.v; }
    adds(i) { super.w += i; return this.w || 3; }
    missing(i) { try { return super[i % 50 ? "m" : "no"](i); } catch (e) { return e.message.length; } }
    static up(i) { return super[keys[3]](i); }
  }
  const b = new B(), frozen = Object.freeze(new B());
  show("super call", i => b.call(i) + log.length);
  show("super read", i => (i === 2000 && Object.defineProperty(A.prototype, "g", { value: 9 }), b.read(i)));
  show("super write", i => b.put(i) + b.named(i) + b.adds(i));
  show("super missing", i => b.missing(i) + B.up(i));
  show("super refused", i => { try { return (i % 40 ? b : frozen).named(i); } catch (e) { return e.constructor.name.length; } });
  show("super moved", i => (i === 1500 && Object.setPrototypeOf(B.prototype, { m: x => x - 1, g: 1 }), b.call(i) + b.read(i)));
}
{
  function counts(a, b) { if (arguments.length < 2) (b = a), (a = 1); return a + b * 2 + arguments.length; }
  function captured(a) { const n = arguments.length; return () => (a += n); }
  function reads(a, b) { a++; b = 7; return arguments[0] + (arguments[1] | 0) + arguments.length; }
  function writes(a, b) { arguments[0] = a + 1; arguments[1] = 4; arguments[2] = 6; return a + (b | 0) + arguments.length + arguments[2]; }
  function leaks(a, b) { const all = arguments; a = -a; return all; }
  function later(a) { const all = arguments; return [() => all[0], v => (a = v), v => (all[0] = v), () => a]; }
  function slices(a, b) { a = 9; return Array.prototype.slice.call(arguments, 0).join("").length + [...arguments][0]; }
  function passes(a, b) { b = a * 2; return Math.max.apply(null, arguments) + Reflect.construct(Array, arguments).length; }
  function unmaps(a, b) { Object.defineProperty(arguments, 0, { writable: false }); delete arguments[1]; a = b = 50; return arguments[0] + (arguments[1] | 0); }
  function redefines(a) { Object.defineProperty(arguments, 0, { enumerable: false }); a = 3; return arguments[0]; }
  function freezes(a) { Object.freeze(arguments); arguments[0] = 8; a = 9; return arguments[0]; }
  function six(a, b, c, d, e, f) { e = 50; arguments[5] = 60; delete arguments[4]; e = 51; return e + f + (arguments[4] | 0) + arguments[3]; }
  function twenty(a) { a = 2; return arguments[0] + arguments[19] + arguments.length; }
  function again(n) { return n & 3 ? arguments.callee(n - 1) + 1 : n; }
  function shortens(a, b) { arguments.length = 1; b = 2; return arguments.length + [].slice.call(arguments).length + arguments[1]; }
  function keys(a, b) { a = 1; return Reflect.ownKeys(arguments).map(String).join().length + JSON.stringify(arguments).length; }
  function walks(a, b) { let t = 0; for (const v of arguments) (t += v), (b = 100); for (const k in arguments) t += arguments[k]; return t; }
  function below(a) { const heir = Object.create(arguments); a = 4; arguments[0] += 1; return heir[0] + a; }
  function hidden(a) { function a() { return 1; } return typeof arguments[0] === "function" ? 1 : 2; }
  function strict(a) { "use strict"; arguments[0] = 5; const all = arguments; a++; return a + all[0]; }
  show("counts", i => counts(i) + counts(i, 2) + captured(i, 1)());
  show("reads", i => reads(i) + reads(i, 1) + reads(i, 1, 2));
  show("writes", i => writes(i) + writes(i, 1) + writes(i, 1, 2));
  show("leaks", i => leaks(i, 3)[0] + leaks(i, 3)[1] + leaks(i).length);
  show("later", i => { const [get, set, put, own] = later(i); set(i + 1); const x = get(); put(i + 2); return x + own() * 3 + get(); });
  show("slices", i => slices(i, i) + passes(i & 7, 1) + passes(i & 7));
  show("unmaps", i => unmaps(i, 1) + redefines(i) + freezes(i));
  show("many", i => six(1, 2, 3, i, 5, 6) + twenty(...new Array(20).fill(i)));
  show("callee", i => again(i) + shortens(i, 1));
  show("keys", i => keys(i, 2) + walks(i, 1) + below(i) + hidden(i) + strict(i));
}
{
  const seen = new Set(), tag = (s, v) => (seen.add(s), s[0].length + s.raw[1].length + (s[2] === undefined ? 1 : 2) + s.length + v);
  const fixed = Object.freeze([3, "x", null]);
  show("templates", i => tag`ab${i}\\n` + (i > 2000 ? tag`late${i}r${0}` : 0) + seen.size);
  show("frozen", i => fixed[0] + fixed[1].length + (fixed[2] ?? 4) + (fixed[3] ?? 5) + (fixed[-1] ?? i));
}
{
  "use strict";
  const list = (...all) => all.join("").length, odd = { apply: (self, all) => all.length * 7 }, cut = { slice: { call: (all, from) => all.length + (from | 0) } };
  function wraps(i, ...rest) { let t = 0; for (let k = 0; k < rest.length; k++) { if (typeof rest[k] === "string") rest[k] = [rest[k]]; t += rest[k] == null ? 1 : rest[k].length; } return t + i; }
  function kept() { "use strict"; const all = arguments; all[0]++; return arguments.length + arguments[0] + list.apply(null, arguments) + [].slice.call(arguments, 1).length; }
  function sometimes(i) { "use strict"; if (i % 7 === 0) Object.assign(arguments, { length: 1 }); return arguments.length + Array.prototype.slice.call(arguments).length + list.apply(null, arguments); }
  function named(k) { "use strict"; return (arguments[k] | 0) + arguments.length; }
  function byName(k, ...rest) { return (rest[k] | 0) + list(...rest) + list.apply(null, rest); }
  function others(f) { "use strict"; return f.apply(null, arguments) + cut.slice.call(arguments, 1) + cut.slice.call(arguments); }
  function othersOfRest(f, ...rest) { return f.apply(null, rest) + rest.length; }
  function far(k, ...rest) { return (rest[k] ?? 5) + (arguments[k - 1] ?? 6); }
  show("rest written", i => wraps(i, "ab", null, ["x", "y"]) + wraps(i) + wraps(i, [1]));
  show("arguments kept", i => kept(i, 2, 3) + sometimes(i, 1, 2));
  show("other keys", i => named(i % 5 ? 0 : "length", 2) + named(i % 9 ? 1 : 1.5, 4) + byName(i % 5 ? 0 : "length", 7, 8));
  show("other methods", i => others(i % 6 ? list : odd, 1) + othersOfRest(i % 6 ? list : odd, 1, 2));
  show("out of range", i => far((i % 5) - 2, 1, 2));
}
{
  function written() { "use strict"; const all = arguments; all[0]++; return arguments[0]; }
  function handed() { "use strict"; Object.keys(arguments); return arguments[1]; }
  show("arguments read after they are made", i => written(i) + handed(1, i));

  class A {} class B extends A {}
  const things = [new A(), new B(), {}, [], Object.create(null), A, 5, "s", new Proxy({}, { getPrototypeOf: () => B.prototype }), { __proto__: null, ["__proto__"]: 3 }];
  const protos = [A.prototype, B.prototype, Object.prototype, Array.prototype, undefined, Function.prototype, Number.prototype, String.prototype, 3];
  show("__proto__", i => protos.indexOf(things[i % (i < 300 ? 2 : things.length)].__proto__));

  const named = [1, 2, 3], other = Object.assign([4], { name: 7, 2: 9 });
  named.name = 5;
  show("names on arrays", i => { const a = i & 1 ? named : other; a.name++; return a.name + a.length + ("name" in a) + ("1" in a) + (a.nope === undefined); });

  const texts = [function a() { return 1; }, function a() { return 22; }, class C { m() {} }, () => 3, Math.max, new Function("x", "return x"), A, B];
  for (let k = 0; k < 40; k++) texts.push(new Function("return " + "1".repeat(k + 1)));
  show("texts of functions", i => texts[i % texts.length].toString().length);

  const hidden = Object.defineProperty({ a: 1, c: 3 }, "b", { value: 2 }), mark = Symbol("mark");
  const shapes = [{}, { a: 1 }, { b: 1, a: 2 }, { a: 1, b: 2, c: 3 }, { a: 1, b: 2, c: 3, d: 4 }, { a: 1, b: 2, c: 3, d: 4, e: 5 }, hidden, { 2: 1, 1: 2, z: 3 }, { [mark]: 1, y: 2 }];
  shapes.push({ get g() { return 6; }, h: 7 }, Object.freeze({ f: 1 }), new A(), Object.assign(Object.create({ up: 1 }), { own: 2 }), Object.assign(new B(), { p: 1, q: 2 }));
  const wide = {}; for (let k = 0; k < 70; k++) wide["k" + k] = k;
  const thinned = { a: 1, b: 2, c: 3 }; delete thinned.b;
  shapes.push(wide, thinned, [8, 9], "ab", new Proxy({ x: 1 }, {}));
  const at = i => shapes[i % (i < 200 ? 3 : i < 400 ? 14 : shapes.length)];
  show("keys of many shapes", i => { const all = Object.keys(at(i)); all.push("more", i); all[0] += "!"; return all.join().length + Object.keys(at(i)).join().length; });
  show("copies of many shapes", i => { const o = { ...at(i), i }; o.a = i; o.late = 1; return JSON.stringify(o).length + JSON.stringify(at(i)).length + (o[mark] | 0) + Object.isFrozen(o); });
  show("copies with nothing more", i => { const o = { ...at(i) }; for (let k = 0; k < i % 7; k++) o["n" + k] = k; return Object.keys(o).length + (Object.getPrototypeOf(o) === Object.prototype); });

  const setting = Array.from({ length: 24 }, (_, k) => new Function(`return class { set v(x) { this.got = x + ${k}; } }`)()).map(C => new C());
  const unusual = [{ v: 0 }, Object.freeze({ v: 1 }), new (class { get v() { return 2; } })(), [], new Proxy({}, {}), new (class { set v(x) { throw x; } })(), 5, { set v(x) { this.got = -x; } }];
  show("setters of many shapes", i => { const o = setting[i % 24]; o.v = i; return o.got; });
  const store = (o, i) => { "use strict"; try { o.v = i; return o.got ?? o.v; } catch (e) { return typeof e === "number" ? 7 : e.name.length; } };
  show("setters and others", i => store(i > 400 && i % 5 === 0 ? unusual[(i / 5) % unusual.length] : setting[i % 24], i));
  show("setters that change", i => { if (i === 450) Object.defineProperty(Object.getPrototypeOf(setting[3]), "v", { value: 1, writable: true }); return store(setting[i % 24], i); });

  const lengths = [(a, b) => a, function () {}, class { static length = "abc"; }, Math.max, ((a, b) => a).bind(null, 1), Object.defineProperty(a => a, "length", { get: () => 9 })];
  show("lengths of functions", i => parseInt((i < 200 ? lengths[0] : i % 8 > 5 ? (i & 1 ? (a, b, c) => i : [1]) : lengths[i % 8]).length, 16));
  show("lengths that go", i => { if (i === 300) delete lengths[0].length; return lengths[0].length; });

  const made = Array.from({ length: 20 }, (_, k) => new Function("Base", `return ${["class", "class extends Base"][k & 1]} { constructor(a, b) { ${k & 1 ? "super(a);" : ""} this.k${k} = a; this.t = new.target.name; if (b === ${k}) return { k: -1 }; } }`)(class { constructor(a) { this.base = a; } }));
  const makers = [...made, function (a) { this.f = a; return 5; }, function () { this.n = arguments.length; }, function (a, b, c, d, e) { this.e = e; }, Date, class extends Array {}, class { #p = 1; q = this.#p; }];
  show("new of many", i => JSON.stringify(new makers[i % (i < 300 ? 20 : makers.length)](i, i % 40)).length);
  show("new after the prototype has changed", i => { const f = makers[20]; if (i % 100 === 99) f.prototype = { v: i }; return new makers[i & 1 ? 20 : i % 20](i).v | 0; });
  show("new of what is no constructor", i => { try { return Object.keys(new (i % 50 ? makers[i % 20] : i % 100 ? () => 1 : 5)(i)).length; } catch (e) { return e.name.length; } });

  const sparse = [], heir = Object.setPrototypeOf([], Object.create(Array.prototype, { 5: { value: 50 } })), boxed = [new String("abc"), Object.assign(new String(""), { 3: "late" })];
  sparse[100000] = heir[100000] = 1;
  Object.defineProperty(sparse, 7, { get: () => 70 });
  show("sparse lists", i => { if (i === 2000) Array.prototype[6] = 60; return ((i & 8 ? sparse : heir)[i & 7 ? i & 7 : 100000] ?? -1) + ((i & 7) in sparse); });
  delete Array.prototype[6];
  show("boxed texts", i => boxed[i & 1].length + String(boxed[i & 1][(i >> 1) % 5]).length);

  const lists = [[], [1], [1, 2, 3, 4, 5, 6, 7, 8], [1, , 3], ["a", {}, 2.5]];
  show("short parts", i => { const a = lists[i % 5], part = a.slice((i % 9) - 3, (i % 11) - 2); part.push(i); return part.length * 3 + (1 in part) + a.length + String(part[0]).length; });
  show("parts to the end", i => { const part = lists[i % 5].slice(i % 10); part.length += 2; return part.length + (part.length - 1 in part) + part.join().length; });
}
(async () => {
  async function* two(i) { yield i; yield 2; }
  const each = async (all) => { let t = 0; for await (const v of all) t += v; return t; };
  let sum = 0;
  for (let i = 0; i < 600; i++) sum = (sum * 31 + (await each(i & 1 ? two(i) : [i, Promise.resolve(1)])) + (await each(i % 50 ? [] : 5).catch(e => e.message.length))) | 0;
  console.log("for await", sum);
})();
