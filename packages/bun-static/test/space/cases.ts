// Programs for space.test.ts. Each takes its size as an argument.
export const cases = [
  {
    name: "kept/part/slice/key",
    source: `const N = Number(process.argv[2]);
const PAD = "lorem ipsum dolor sit amet ".repeat(40000);
function id(i, n = 36) { return String(i).padStart(n, "k"); }
function line(i, n, k = 36) { return [id(i, k), PAD.slice(0, n), i].join(","); }
const turn = () => new Promise(r => setImmediate(r));
const kept = {};
function add(i) { const v = line(i, 2000).slice(0, 36); kept[v] = i; }
for (let i = 0, step = Math.ceil(N / 300); i < N; await turn()) for (const end = Math.min(N, i + step); i < end; i++) add(i);
if (process.argv[3]) for (const v of Object.keys(kept)) console.log(JSON.stringify(v));
console.log("done");`,
  },
  {
    name: "kept/part/split/key-and-field",
    source: `const N = Number(process.argv[2]);
const PAD = "lorem ipsum dolor sit amet ".repeat(40000);
function id(i, n = 36) { return String(i).padStart(n, "k"); }
function line(i, n, k = 36) { return [id(i, k), PAD.slice(0, n), i].join(","); }
const turn = () => new Promise(r => setImmediate(r));
const kept = {};
function add(i) { const v = line(i, 2000).split(",")[0]; kept[v] = { v }; }
for (let i = 0, step = Math.ceil(N / 300); i < N; await turn()) for (const end = Math.min(N, i + step); i < end; i++) add(i);
if (process.argv[3]) for (const v of Object.values(kept)) console.log(JSON.stringify(v));
console.log("done");`,
  },
  {
    name: "kept/part/lower/list",
    source: `const N = Number(process.argv[2]);
const PAD = "lorem ipsum dolor sit amet ".repeat(40000);
function id(i, n = 36) { return String(i).padStart(n, "k"); }
function line(i, n, k = 36) { return [id(i, k), PAD.slice(0, n), i].join(","); }
const turn = () => new Promise(r => setImmediate(r));
const kept = [];
function add(i) { const v = line(i, 2000).slice(0, 36).toLowerCase(); kept.push(v); }
for (let i = 0, step = Math.ceil(N / 300); i < N; await turn()) for (const end = Math.min(N, i + step); i < end; i++) add(i);
if (process.argv[3]) for (const v of kept) console.log(JSON.stringify(v));
console.log("done");`,
  },
  {
    name: "kept/value/map-drained/list",
    source: `const N = Number(process.argv[2]);
function times(n, f) { const a = []; for (let j = 0; j < n; j++) a.push(f(j)); return a; }
function tap(x, f) { f(x); return x; }
const turn = () => new Promise(r => setImmediate(r));
const kept = [];
function add(i) { const v = tap(new Map(times(300, j => [j, i])), m => { for (let j = 1; j < 300; j++) m.delete(j); }); kept.push(v); }
for (let i = 0, step = Math.ceil(N / 300); i < N; await turn()) for (const end = Math.min(N, i + step); i < end; i++) add(i);
if (process.argv[3]) for (const v of kept) console.log(JSON.stringify(v));
console.log("done");`,
  },
];
