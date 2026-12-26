// default, open, parts
const size = 1e6 * process.argv.length;
const text = "wxyz".repeat(size);
let last = "";
for (let n = 0; n < size; n++) last = text.slice(n, n + size) + "!";
console.log(last === "z" + text.slice(0, size - 1) + "!" ? "done" : "differs");
