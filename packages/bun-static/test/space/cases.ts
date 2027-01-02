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
  {
    name: "kept/value/int/sparse",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
const kept = [];
function add(i) { const v = i; kept[i * 50] = v; }
for (let i = 0, step = Math.ceil(N / 300); i < N; await turn()) for (const end = Math.min(N, i + step); i < end; i++) add(i);
if (process.argv[3]) for (const v of kept) console.log(JSON.stringify(v));
console.log("done");`,
  },
  {
    name: "large/data/for-in/ints",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("[");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "" + i + ",";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("0]", at));
}
async function handle() {
  const data = JSON.parse(make().toString());
  await turn();
  const result = (() => { let n = 0; for (const k in data) n += k.length; return [n]; })();
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(data));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/format/base64/lines",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "QUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJDQUJD\\r\\n";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = Buffer.from(text, "base64");
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/format/toml/text",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("a = \\"");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "text ";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("\\"", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = Bun.TOML.parse(text);
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/format/yaml/text",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("a: ");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "text ";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write(".", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = Bun.YAML.parse(text);
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/format/xml/text",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("<r>");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "text ";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("</r>", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = Bun.XML.parse(text);
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/json/json5/escaped",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("[\\"");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "a\\\\n\\\\\\"";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("\\"]", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = Bun.JSON5.parse(text);
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/bytes/gzip/words",
    source: `const N = Number(process.argv[2]);
import zlib from "node:zlib";
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "word" + i + " <a> ";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("", at));
}
async function handle() {
  const bytes = make();
  await turn();
  const result = zlib.gunzipSync(zlib.gzipSync(bytes, { level: 1 }));
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(bytes));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/bytes/zstd/words",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "word" + i + " <a> ";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("", at));
}
async function handle() {
  const bytes = make();
  await turn();
  const result = Bun.zstdDecompressSync(Bun.zstdCompressSync(bytes));
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(bytes));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
  {
    name: "large/text/encode-uri/escapes",
    source: `const N = Number(process.argv[2]);
const turn = () => new Promise(r => setImmediate(r));
function make() {
  const out = Buffer.allocUnsafe(N + 100000);
  let at = out.write("");
  for (let i = 0; at < N; ) {
    let piece = "";
    for (const end = i + 200; i < end; i++) piece += "\\"\\u0001<";
    at += out.write(piece, at);
  }
  return out.subarray(0, at + out.write("", at));
}
async function handle() {
  const text = make().toString();
  await turn();
  const result = encodeURIComponent(text);
  if (process.argv[3]) console.log(JSON.stringify(result), JSON.stringify(text));
  console.log(typeof result, typeof result === "string" || Array.isArray(result) ? result.length : 0);
}
await handle();`,
  },
];
