// Flags: --drop-labels=DEV,TEST
// Reference: bun build --compile
// Nothing that a dropped statement would have done is counted on.
DEV: require("./missing");
function leaves(): string {
  DEV: return "early";
}
function goesOn(n: number) {
  outer: TEST: throw new Error("thrown");
  return n + 1;
}
function stores(text: string | undefined) {
  let late: number;
  DEV: {
    var hoisted = 1;
    late = 2;
    if (!text) throw new Error("no text");
  }
  return [hoisted, late, typeof text];
}
class Fields {
  field: number;
  constructor() {
    DEV: this.field = 1;
  }
}
kept: for (const i of [1, 2]) {
  DEV: for (;;) continue kept;
  console.log(i);
}
console.log(leaves(), goesOn(1), stores(undefined), new Fields().field);
function shown(value: unknown) {
  DEV: return "dropped";
  DEV: {
    var first = "dropped";
  }
  DEV: if (value) {
    var second = "dropped";
  }
  return [first, second];
}
console.log(shown.toString().match(/dropped|var/)![0], shown.toString().includes("dropped"));
export {};
