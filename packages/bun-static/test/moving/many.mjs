// Calls that make a small cell for each piece of their input. Each case runs in a process of its own.
const MB = 2 ** 20;
const ballast = [];
function leave(megabytes) {
  try {
    while (ballast.length < 256) ballast.push(new Uint8Array(16 * MB));
  } catch {}
  ballast.length -= megabytes / 16 + 1;
  // This collects the others.
  ballast.push(new Uint8Array(16 * MB));
}
const list = (item, count) => `[${Buffer.alloc((item.length + 1) * count, item + ",")}0]`;
function contentOf(name) {
  if (name === "parse") return list("[]", 8e6);
  if (name === "text") return `"${Buffer.alloc(5e6, "a")}"`;
  if (name === "fitting-text") return `"${Buffer.alloc(8e5, "a")}"`;
  if (/matches|escape/.test(name)) return list("0", 12e6);
  if (name.startsWith("fitting")) return list("0", 1e6);
  return list("0", name === "print" ? 67e6 : /entries|spread|assign|sources/.test(name) ? 2.2e6 : 4.1e6);
}
function apply(name, text) {
  if (name === "matches") return [...text.matchAll(/0/g)];
  if (name === "from-matches") return Array.from(text.matchAll(/0/g));
  if (name === "escape") return RegExp.escape("字" + text);
  const value = name === "sources" ? JSON.parse(text, () => "a") : JSON.parse(text);
  if (name === "keys" || name === "fitting-text") return Object.keys(value);
  if (name === "names") return Object.getOwnPropertyNames(value);
  if (name === "entries") return Object.entries(value);
  if (name === "spread" || name === "text") return { ...value };
  if (name === "assign") return Object.assign({}, value);
  if (name === "fitting-values") return Object.values(value);
  if (name === "fitting-assign") return Object.assign([], value);
  if (name === "fitting-stringify") return JSON.stringify(new Uint8Array(value.length));
  if (name === "sort") return value.sort();
  if (name === "print") console.log(value);
  return value;
}
const name = process.argv[2];
if (name) {
  const text = contentOf(name);
  if (name !== "print") leave(112);
  try {
    apply(name, text);
  } catch (error) {
    if (!(error instanceof RangeError) || name.startsWith("fitting")) throw error;
  }
  console.log(apply(name, "[0]")[0] !== undefined && ballast.every(x => !x[0]) ? "done" : "wrong");
} else
  console.log(
    "parse,sources,keys,names,entries,spread,text,assign,sort,print,matches,from-matches,escape,fitting-values,fitting-assign,fitting-stringify,fitting-text",
  );
