// The parenthesis that closes behind a function or a class is not part of its text.
// @ts-nocheck
const asserted = <any>function (x: number) { return x + 1; };
const AssertedClass = <any>class { x = 1; };
let statement: any;
function run() {
  true && function named() { statement = named; }();
  true && class { static { globalThis.StatementClass = this; } };
}
const arrow = () => false ? 0 : { x: 1 };
const assertedArrow = () => <any>{ x: 1 };
run();
for (const f of [asserted, AssertedClass, statement, globalThis.StatementClass, arrow, assertedArrow]) {
  console.log(typeof new Function("return (" + f + ")")(), String(f).endsWith("}") || String(f).endsWith("})"));
}
console.log(String(asserted).endsWith("}"), new Function("return " + arrow)()(), new Function("return " + assertedArrow)()());
