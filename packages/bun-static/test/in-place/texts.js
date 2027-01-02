// Data, patterns and the variables of the top level in evaluated text.
let count = process.argv.length;
const hidden = "top";
function run(text) {
  const hidden = "local";
  try {
    return eval(text);
  } catch (error) {
    return error.name;
  }
}
for (let n = 0; n < 3; n++)
  for (const text of [
    '({"a": [1, -0, 1e400, "\\u2028"], "a2": {"b": null}, "1": true, "a2": 2})',
    "[1, 2]",
    '(["a"])',
    '["a"], ["b"]',
    '({"a": 1}).a + ({"b": 2})',
    '["a", count]',
    "[1, , 8 ]",
    '({"__proto__": {"inherited": 1}})',
    '({"\\u005f_proto__": {"inherited": 1}})',
    "[++count, hidden, typeof run]",
    "late",
    "0 instanceof []",
    "(() => count++)()",
    "[1, 2].map(() => { const r = /a(b)?/g; return [r.extra, r.exec('aab').index, r.lastIndex, (r.extra = 1)]; })",
  ]) {
    const result = run(text);
    console.log(JSON.stringify(result), result.inherited, count);
  }
const late = 1;
console.log(run("late"), eval("hidden" + process.argv.slice(9)));
