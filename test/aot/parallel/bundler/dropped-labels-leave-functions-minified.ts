// Flags: --minify --drop-labels=DEV --define=LEVEL=1
// Reference: bun build --compile
declare const LEVEL: number;
// prettier-ignore
const cases: ((log: unknown[]) => void)[] = [
  log => { DEV: if (log) { var hoisted = log.push("dropped", LEVEL) } log.push(hoisted!) },
  log => { if (!log.length) DEV: log.push("dropped"); else log.push("else") },
  log => { log.push(LEVEL); DEV: LEVEL; },
  log => { log.push(LEVEL); DEV: LEVEL },
  log => { kept: log.push(LEVEL) },
  // Without a semicolon, the branch that is left is one byte long.
  log => { if (!log) return; else true && Q },
];
declare const Q: unknown;
for (const f of cases) {
  const log: unknown[] = [];
  Object.defineProperty(globalThis, "Q", { get: () => log.push("Q"), configurable: true });
  new Function(`return ${f}`)()(log);
  console.log(log);
}
// One function that cannot be printed leaves every function of its file as it is written.
function other(n: number) {
  /* comment */
  return n + 1;
}
console.log(other.toString().includes("comment"));
export {};
