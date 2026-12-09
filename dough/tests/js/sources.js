// The text of a file that has not been read: é is narrow, 世界 and 😀 are wide.
function before(a, b) {
  return a + b;
}
function narrow() {
  return "é\xff?";
}
function wide(名前 = "世界") {
  return `😀${名前}😀`; // ?？?
}
class After {
  static #count = 0;
  get π() {
    return ++After.#count;
  }
  static fail(how) {
    if (how === 0) throw new Error("plain");
    if (how === 1) return null.世界;
    if (how === 2) return new After().missing();
    return new (function Made() {
      throw new RangeError("made");
    })();
  }
}
const places = e => e.stack.match(/:\d+:\d+/g).slice(0, 2).join();
let sum = 0;
for (let i = 0; i < 400; i++) {
  sum += before(i, 1) + narrow().length + wide().length + new After().π + [i].map(x => x + 1)[0] + [i, 1].reduce((a, b) => a + b);
  if (i % 100 !== 99) continue;
  for (const f of [before, narrow, wide, After, After.fail, Object.getOwnPropertyDescriptor(After.prototype, "π").get, places, [].map]) console.log(String(f));
  for (let how = 0; how < 4; how++) {
    try {
      After.fail(how);
    } catch (e) {
      console.log(e.name, e.message, places(e), e.stack.includes("new Made"));
    }
  }
  try {
    [1].map(() => wide.nothing.世界);
  } catch (e) {
    console.log(e.message, places(e));
  }
}
console.log(sum, new Function("return " + wide)()("x"));
