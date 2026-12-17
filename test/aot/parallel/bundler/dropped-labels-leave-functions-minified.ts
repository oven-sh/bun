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
export {};
