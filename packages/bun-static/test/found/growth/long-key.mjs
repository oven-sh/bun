// default, open, parts
const text = "x".repeat(2e6 * process.argv.length);
const [record, first, second] = [{}, text + "a", [text, "a"].join("").slice(1)];
const key = "x" + second;
record[first] = 1;
let sum = 0;
for (let n = 0; n < 1e6; n++) sum += record[key];
console.log(sum === 1e6 && !(text + "b" in record) ? "done" : sum);
