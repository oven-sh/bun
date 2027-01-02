// Long texts go to the engine and come back, while the program keeps few of them. See "sweep_long_strings" in static_tier/tracing.h.
let state = +process.argv[2];
const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) | 0) >>> 10) % n;
function hash(text) {
  let sum = text.length;
  for (let n = 0; n < text.length; n += n < 40 || n > text.length - 400 ? 1 : 97)
    sum = (Math.imul(sum, 31) + text.charCodeAt(n)) | 0;
  return sum;
}

// The source is not known until now, and its comment leaves it to the engine.
const inEngine = source => new Function("s", "/* bun:jsc " + process.pid + " */" + source);
const echo = inEngine("return s");
// Each takes a text, and returns a function that gives it back.
const holders = [
  inEngine("return () => s"),
  inEngine("const o = { [s]: 1 }; return () => Object.keys(o)[0]"),
  inEngine("s += 'x', s.charCodeAt(9); return () => s.slice(0, -1)"),
  inEngine("const a = s.slice(0, 9), b = s.slice(9); return () => a + b"),
  inEngine("return () => new Promise(resolve => setImmediate(resolve, s))"),
  text => ((text = echo(text)), () => echo(text)),
];

const kept = ["", "", "", "", "", ""];
// A repetition takes no room until it is read.
const written = text => (text.includes("\0") ? "" : text);
function make() {
  const size = [1024, 1100, 1100, 1100, 3000, 9000, 9000, 40_000, 70_000, 300_000][below(10)];
  const unit = (below(4) ? "a" : "\u3042") + (1e8 + below(1e6));
  const [way, old] = [below(8), kept[below(kept.length)]];
  if (way === 0) return unit.repeat(size / 10 + 99).slice(7, 7 + size);
  if (way === 1) return written(unit.repeat(size / 20)) + "-" + written(unit.repeat(size / 20 + 3));
  if (way === 2) {
    let text = "";
    while (text.length < Math.min(size, 9000)) text += unit;
    return text;
  }
  if (way > 5 || old.length < 1100) return written(unit.repeat(size / 10 + 1));
  return way === 3 ? old : way === 4 ? old + unit : old.slice(below(50));
}
const junk = [];
function churn(count) {
  while (count--) junk[below(20)] = written(("j" + count).repeat(below(3) ? 3 : 400));
}

const held = [];
for (let step = 0; step < 1500; step++) {
  const [way, at] = [below(10), below(8)];
  let text = "";
  if (way < 4) held[at] = { sum: hash((text = make())), read: holders[below(holders.length)](text) };
  else if (way === 4) churn(below(300));
  else if (way === 5) (echo(kept[below(kept.length)]), await new Promise(resolve => setImmediate(resolve)));
  else if (held[at]) {
    text = await held[at].read();
    churn(below(20));
    if (hash(text) !== held[at].sum) throw new Error("a text has changed in step " + step);
  }
  if (!below(4)) kept[below(kept.length)] = text;
}
console.log(junk.length);
