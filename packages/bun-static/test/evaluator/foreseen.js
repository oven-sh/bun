// Each text has the argument in it, so that only a run with the same one finds it compiled.
const mark = process.argv[2];
// The texts must not see these.
var secret = 1;
let Unknown = 2;
globalThis.keep = () => [secret++, Unknown++];

const [AsyncFunction, Generator, AsyncGenerator] = [async function () {}, function* () {}, async function* () {}].map(
  f => f.constructor,
);
const make = (body, params = "", C = Function) => new C(params, body + " // " + mark);
function show(action) {
  try {
    console.log(action());
  } catch (error) {
    const frames = error.stack.split("\n").filter(line => line.includes("file:") && error.name !== "ReferenceError");
    console.log(error.name, error.message, frames.map(line => line.replace(/file:[^:]*/, "")).join());
  }
}

const twins = [0, 1].map(() => make("return  a+b /* é あ */", "a,b"));
show(() => [twins[0] === twins[1], twins[0].prototype === twins[1].prototype, twins[0](1, 2), twins[1]("a", 2)]);
show(() => [twins[0].name, twins[0].length, Reflect.ownKeys(twins[0]), twins[0].caller, twins[0].arguments]);
show(() => twins[0].toString());
show(() => make("return function  inner2(x){ return x }")().toString());
show(() => make("return { m( ) {}, a: x=>x, c: class  { static s() {} } }")().c.s.toString());
show(() => make("return function(){}")().caller);
show(() => make("'use strict'").caller);
show(() => make("return { m() {} }")().m.caller);
show(() => [make("return this")() === globalThis, make("'use strict'; return this")(), make("return this").call(1)]);
show(() => new (make("this.a = new.target.name"))());
show(() => make("return [typeof secret, typeof Unknown, typeof mark, typeof show]")());
show(() => make("return secret")());
globalThis.secret = 5;
show(() => make("return secret")());
show(() => make("\n  return o . a.b", "o")({}));
show(() => make("function f(o) { return 1 + o.x( 1 ) }\nreturn 1 + f({})")());
show(() => make("throw new RangeError('no')")());
show(() => make("return late; let late")());
show(() => make("return [new URL('a:b').href, Buffer.from('a').length, new Response('').status, btoa('a')]")());
show(() => [...make("yield 1; yield* x", "x", Generator)([2])]);
console.log(await make("return await x + 1", "x", AsyncFunction)(1));
console.log(await Array.fromAsync(make("yield await 1", "", AsyncGenerator)()));

for (const comment of [
  "//# sourceURL=a.js",
  "//@ sourceURL=/a/é.js ",
  "//# sourceURL=a\n//# sourceURL=https://b/c[0]",
  "//# sourceURL=a\n//# sourceURL=b c",
  '//# sourceURL="a"',
  "/* //# sourceURL=a\n*/",
  "`//# sourceURL=a\n`",
])
  show(() =>
    make(`const { stack } = new Error(); return stack.split("\\n")[1];\n${comment}\n`)().replace(/file:[^:]*/, ""),
  );

// These have the same checksum.
show(() => ["Aa", "BB"].map(word => make("return '" + word + "'")()));

const floor = make("return Math.floor(x) + [x].join()", "x");
show(() => floor(1.5));
if (!process.env.IS_SEALED) make("Math.floor = Array.prototype.join = () => 'changed'")();
show(() => floor(1.5));

// The evaluator keeps the rest.
show(() => make("return typeof anonymous")());
show(() => make("var f; (f) = function () {}; return f.name")());
show(() => make("return typeof arguments[k]", "k")("callee"));
show(() => make("delete arguments.callee; return typeof arguments.callee")());
show(() => make("return o.apply(this, arguments)", "o")({ apply: (_, list) => Array.isArray(list) }));
show(() => make("return this instanceof C", "C").call(1, Number));
show(() => make("class A { [o.x = 1]() {} }", "o")(Object.freeze({})));
show(() => new Set([0, 1].map(make("function* g() {} return Object.getPrototypeOf(g())"))).size);
show(() => make("return { --slot_bytes: 1 }".replace("--", "__"))());
show(() => make("with (o) return a", "o")({ a: 1 }));
show(() => make("{ function f() {} } return typeof f")());
show(() => (make("undeclared = 3")(), globalThis.undeclared));
show(() => make("return [typeof require, typeof module, typeof __dirname]")());
show(() => new Set([0, 1].map(() => make("return (x => x)`a`")())).size);
