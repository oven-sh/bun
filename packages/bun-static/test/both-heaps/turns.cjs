// Takes a case. Nearly all that it makes is garbage, or has been dropped before the next step.
function side() {
  const kept = [];
  const text = (megabytes, n = 0) => {
    const made = String.fromCharCode(97 + (n % 26)).repeat(megabytes << 20);
    return (made.indexOf("#"), made);
  };
  return {
    text,
    read: text => text.indexOf("#") + text.charCodeAt(text.length >> 1),
    measure: text => text.length,
    fill(count, megabytes) {
      for (let n = 0; n < count; n++) kept.push(text(megabytes, n));
      return kept.length;
    },
    keep: text => kept.push(text),
    at: n => kept[n],
    isUniform: () => !/[^a]/.test(kept[0]),
    drop: () => (kept.length = 0),
  };
}
// The comment leaves the text to the engine.
const [program, engine] = [side(), require("node:vm").runInThisContext("/* bun:jsc */ (" + side + ")()")];

const cases = {
  textFitsTwice: () => [program.read(engine.text(400))],
  // The engine needs its own pages back, and there are no addresses for a third copy.
  async textOutlivesTwin() {
    const results = [engine.fill(1, 400), program.read(engine.at(0))];
    for (let n = 0; n < 3; n++) (await new Promise(setImmediate), Bun.gc(true));
    const isShared = / rw-s .*\/dev\/zero/.test(require("node:fs").readFileSync("/proc/self/maps", "latin1"));
    return [...results, isShared, engine.isUniform()];
  },
  // The strings are shelved between two jobs. The last one has the others evicted, and may not fit all the same.
  async shelved() {
    try {
      for (let n = 0; n < 3; n++) await new Promise(resolve => setImmediate(resolve, program.fill(1, 300)));
    } catch {}
    return [program.drop(), program.fill(1, 10)];
  },
};
Promise.resolve(cases[process.argv[2]]()).then(results => console.log(results.join()));
