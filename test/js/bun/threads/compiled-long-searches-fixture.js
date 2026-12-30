// While a Thread is in a search that does not end, another collects. Prints the name of the case.
import { releaseWeakRefs } from "bun:jsc";

const held = /(a*)a*a*\1[^a]|x/y;
const unknown = [/(a*)a*a*\1[^a]/, /(a*)a*a*\1[^a]/g];
// The first character of a text is a match of its own.
const searches = {
  test: text => /(a*)a*a*\1[^ax]/.test(text),
  exec: text => /(a*)a*a*\1[^ax]/.exec(text),
  group: text => /(a*)a*a*\1[^ax]/.exec(text)?.[1],
  search: text => text.search(/(a*)a*a*\1[^ax]/),
  wide: text => /(a*)a*a*\1[^ax\u4e16]/.test(text + "\u4e16"),
  interpreted: text => /^x(a*)a*a*\1b$/.test(text + "\u4e16b"),
  unknown: text => unknown[text.length & 1].test(text.slice(1)),
  sticky: text => ((held.lastIndex = 1), held.exec(text)),
  stickyBehindDenseOnes(text) {
    const words = "word ".repeat(20000);
    for (const word = /(\w)\1?|\s/y; word.exec(words););
    return searches.sticky(text);
  },
  match: text => text.match(/(a*)a*a*\1[^a]/g),
  matchAll: text => [...text.matchAll(/(a*)a*a*\1[^a]/g)],
  replace: text => text.replace(/(a*)a*a*\1[^a]/g, "-"),
  replaceFirst: text => text.replace(/(a*)a*a*\1[^ax]/, "-"),
  replaceByFunction: text => text.replace(/(a*)a*a*\1[^a]/g, (_, group) => group),
  split: text => text.split(/(a*)a*a*\1[^a]/),
};

const name = process.argv[2];
const state = { searches: 0, result: undefined };
new Thread(() => {
  state.result = searches[name]("xa");
  for (const text = "x" + "a".repeat(100_000); ; state.result = searches[name](text)) Atomics.add(state, "searches", 1);
});
while (!Atomics.load(state, "searches"));

for (let i = 0; i < 10; i++) {
  const references = Array.from({ length: 100 }, () => new WeakRef({}));
  releaseWeakRefs();
  Bun.gc(true);
  if (references.every(reference => reference.deref())) end("nothing was collected");
}
end(Atomics.load(state, "searches") === 1 ? name : "the search has ended");

function end(message) {
  console.log(message);
  process.exit();
}
