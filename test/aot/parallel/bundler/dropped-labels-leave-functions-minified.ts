// Flags: --minify --drop-labels=DEV --define=LEVEL=1
// Reference: bun build --compile
declare const LEVEL: number;
function labeled(value: unknown) {
  DEV: if (value) {
    console.log("dropped", LEVEL);
  }
  return value;
}
function other(n: number) {
  /* comment */
  return n + 1;
}
console.log(labeled.toString().includes("dropped"), other.toString().includes("comment"));
declare const Q: unknown;
// prettier-ignore
const live = [
  () => { kept: true && Q },
  (value: unknown) => { if (value) return value; else true && Q },
];
console.log(live.map(it => it.toString().includes("Q")).join());
export {};
