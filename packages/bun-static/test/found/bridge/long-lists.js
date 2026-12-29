import vm from "node:vm";

// With assertions, the engine wants each of its lists of values checked for overflow once that has grown.
const inEngine = text => vm.runInThisContext(text + " ".repeat(process.argv.length));
const cases = {
  changes() {
    const all = Array.from({ length: 20 }, (_, n) => [new URL("http://a/" + n), new Headers(), new Blob(["a"])]).flat();
    inEngine("all => { for (const o of [...all]) o.mark = 1; }")(all);
    console.log(all.filter(o => o.mark).length);
  },
  timer() {
    inEngine("{ const start = setTimeout; globalThis.setTimeout = (...args) => start(...args); }");
    setTimeout((...args) => console.log(args.length), 1, ...Array(20).fill(0));
  },
};
for (const name in cases) if (name === (process.argv[2] ?? name)) cases[name]();
