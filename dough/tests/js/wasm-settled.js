// Functions of modules that stay where a script finds them, until they do not.
const section = (id, all) => [id, all.length, ...all], body = code => [code.length + 2, 0, ...code, 0x0b];
const [I, L, D] = [0x7f, 0x7e, 0x7c], get = i => [0x20, i];
function make(k, isOther) {
  const types = [[0x60, 2, I, I, 1, I], [0x60, 1, D, 1, D], [0x60, 0, 0], [0x60, 1, L, 1, L], [0x60, 1, I, 1, I]];
  const funcs = [
    isOther ? [4, [...get(0), 0x41, k, 0x6c]] : [0, [...get(0), ...get(1), 0x6a, 0x41, k, 0x6a]],
    isOther ? [4, [...get(0), 0x41, k, 0x6b]] : [1, [...get(0), 0x41, k, 0xb7, 0xa0]],
    [2, [0x41, 0, 0x41, 0, 0x28, 2, 0, 0x41, k, 0x6a, 0x36, 2, 0]],
    [3, [...get(0), 0x42, k, 0x7c]],
    [4, [...get(0), 0x28, 2, 0]],
  ];
  const bytes = [0, 97, 115, 109, 1, 0, 0, 0, ...section(1, [types.length, ...types.flat()]), ...section(3, [funcs.length, ...funcs.map(f => f[0])]), ...section(5, [1, 0, 1]),
    ...section(7, [funcs.length, ...funcs.flatMap((_, i) => [1, 97 + i, 0, i])]), ...section(10, [funcs.length, ...funcs.flatMap(f => body(f[1]))])];
  return new WebAssembly.Instance(new WebAssembly.Module(new Uint8Array(bytes))).exports;
}

let exported = make(1, false);
const Module = {};
var add = (Module.add = (a, b) => (add = Module.add = exported.a)(a, b));
var half = (Module.half = x => (half = Module.half = exported.b)(x));
var bump = (Module.bump = () => (bump = Module.bump = exported.c)());
var seldom = (Module.seldom = x => (seldom = Module.seldom = exported.d)(x));
const peek = exported.e;

const byProperty = i => Module.add(i, 2) + Module.half(i);
const byVariable = i => add(i, 3) + half(0.5);
const withOtherCounts = i => add(i) + add(i, 1, 2) + "" + add("7", { valueOf: () => i }) + bump(i);
const nowAndThen = i => (i % 1000 === 999 ? Number(seldom(BigInt(i))) : add(i, i));
const asValue = f => [f === add, f === Module.half, add === Module.add, typeof add, add.length, add.name].join();
const outside = i => { try { return peek(i % 500 === 7 ? 65536 : 0); } catch (e) { return e.message.slice(0, 13); } };
function round(name) {
  let sum = 0, text = "", odd = "";
  for (let i = 0; i < 4000; i++) {
    sum += byProperty(i) + byVariable(i) + nowAndThen(i);
    text = withOtherCounts(i) + asValue(i & 1 ? add : half);
    const seen = outside(i);
    if (typeof seen === "string") odd = seen;
    else sum += seen;
  }
  console.log(name, sum, text, odd);
}

for (let i = 0; i < 3; i++) round("first");
exported = make(5, false);
add = exported.a;
round("another instance");
Module.add = exported.a;
Module.half = make(9, true).b;
round("another type");
add = (a, b) => a - b;
round("a closure");
[add, half] = [make(2, true).a, Math.sqrt];
round("others again");
Object.defineProperty(Module, "add", { get: () => exported.a });
round("a getter");
delete Module.half;
try { round("gone"); } catch (e) { console.log(e instanceof TypeError); }
