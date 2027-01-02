// Each operator on each pair of values, whose types the compiler knows to different degrees.
const values = `[0, -0, 1, -1, 1.5, 31, 2 ** 31, -(2 ** 31), 2 ** 32 + 3, 2 ** 53, 2 ** 63, -(2 ** 64), 5e-324, NaN, Infinity, undefined, null, true, false, "", "1", "ab", ["a", "b"].join(""), [2], { valueOf: () => 3 }]`;
const show = x => (Object.is(x, -0) ? "-0" : typeof x + x);
const operands = ["a", "(a | 0)", "(a >>> 0)", "+a", "!a", "(a + '')", "1", "0", "'ab'"];
const operators = "+ - * / % & | ^ << >> >>> < <= > >= == === && ??".split(" ");
const bodies = [
  ...operators.flatMap(op => operands.map(a => operands.map(b => `${a} ${op} ${b.replace(/\ba\b/, "b")}`))),
  [
    "-a",
    "~a",
    "typeof a",
    "typeof a === 'object'",
    "typeof a === 'boolean'",
    "[4, , 6][a]",
    "'xyz'.charCodeAt(a)",
    "a++",
    "--b",
    "a",
  ],
];
/** The program. */
export default `const values = ${values};
const show = ${show};
for (const f of [${bodies.map(list => `(a, b) => [${list}]`)}]) {
  let hash = 0;
  for (const a of values) for (const b of values) for (const c of f(a, b).map(show).join()) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  console.log(hash);
}`;
