// It only parses as Bun prints it. Places are those of the file.
const eight = 010, where = () => new Error().stack.split("\n")[2].replace(/.*\//, "");
function a(n) { let s = 0; for (let i = 0; i < n; i++) s = (s * 31 + i) | 0; return s + " " + where(); } function b() { return a(2000); }
const all = new Set();
for (let i = 0; i < 20000; i++) all.add(b());
console.log(eight, ...all);
