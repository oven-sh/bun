// A function reads fields off what comes to it: parsed objects, and objects of a literal with the same names by ways that a compiler may lose sight of.
const log = [];
function show(v, d = 0) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (d > 3) return "..";
  if (Array.isArray(v))
    return (
      "[" +
      v.length +
      ":" +
      v
        .slice(0, 6)
        .map(e => show(e, d + 1))
        .join(",") +
      "]"
    );
  if (typeof v === "object" && v)
    return (
      "{" +
      Object.keys(v)
        .slice(0, 6)
        .map(k => k + "=" + show(v[k], d + 1))
        .join(",") +
      "}"
    );
  return typeof v === "function" ? "fn" : typeof v === "string" ? JSON.stringify(v) : String(v);
}
const text = '{"list":[1,2,3],"grid":[[1,2,3],[4,5],[6]],"at":2,"name":"parsed"}';
const parse = () => JSON.parse(text);
{
  const o = { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" };
  log.push(o.at);
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) for (let x = 0; x < D.grid[y].length; x++) h += D.grid[y][x];
    return h;
  }
  try {
    const value = parse();
    log.push("none " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("none threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("none " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("none threw " + e?.constructor?.name);
  }
}
{
  const o = { list: [7, 8], grid: [[9, 1], [2]] };
  log.push(JSON.stringify(o));
  function go(D) {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    return h;
  }
  try {
    const value = parse();
    log.push("stringified " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("stringified threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("stringified " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("stringified threw " + e?.constructor?.name);
  }
}
{
  const o = { grid: [[2.5, 3], [1]], at: 1 };
  log.push(JSON.stringify(o));
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  try {
    const value = parse();
    log.push("stringified-arrives " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("stringified-arrives threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("stringified-arrives " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("stringified-arrives threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("stringified-arrives " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("stringified-arrives threw " + e?.constructor?.name);
  }
}
{
  const o = { at: 0, grid: [[4]], list: 1 };
  function go(D) {
    let h = 0;
    h = D.at + (D.name ?? "").length;
    return h;
  }
  try {
    const value = parse();
    log.push("direct " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("direct threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("direct " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("direct threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("direct " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("direct threw " + e?.constructor?.name);
  }
}
{
  const all = [parse(), { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 }, parse()];
  function go(D) {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    return h;
  }
  try {
    const value = parse();
    log.push("list " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("list threw " + e?.constructor?.name);
  }
  try {
    const value = all[0];
    log.push("list " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("list threw " + e?.constructor?.name);
  }
  try {
    const value = all[1];
    log.push("list " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("list threw " + e?.constructor?.name);
  }
  try {
    const value = all[2];
    log.push("list " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("list threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("list " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("list threw " + e?.constructor?.name);
  }
}
{
  const m = new Map();
  m.set("a", { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  m.set("b", parse());
  function go(D) {
    let h = 0;
    for (let y = 0; y < 2; y++) {
      const row = D.grid[y];
      if (row) for (let x = 0; x < row.length; x++) h += row[x];
    }
    return h;
  }
  try {
    const value = parse();
    log.push("map " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("map threw " + e?.constructor?.name);
  }
  try {
    const value = m.get("a");
    log.push("map " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("map threw " + e?.constructor?.name);
  }
  try {
    const value = m.get("b");
    log.push("map " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("map threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("map " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("map threw " + e?.constructor?.name);
  }
}
{
  const s = new Set([{ list: [7, 8], grid: [[9, 1], [2]] }, parse()]);
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  }
  try {
    const value = parse();
    log.push("set " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("set threw " + e?.constructor?.name);
  }
  try {
    const value = [...s][0];
    log.push("set " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("set threw " + e?.constructor?.name);
  }
  try {
    const value = [...s][1];
    log.push("set " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("set threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("set " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("set threw " + e?.constructor?.name);
  }
}
{
  const p = parse();
  p.inner = { grid: [[2.5, 3], [1]], at: 1 };
  function go(D) {
    let h = 0;
    for (let x = 0; x < 4; x++) {
      D.at = x;
      h += D.at;
    }
    return h;
  }
  try {
    const value = parse();
    log.push("field-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("field-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = p.inner;
    log.push("field-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("field-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = p;
    log.push("field-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("field-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("field-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("field-of-parsed threw " + e?.constructor?.name);
  }
}
{
  const p = parse(),
    key = process.argv[3] ?? "inner";
  p[key] = { at: 0, grid: [[4]], list: 1 };
  function go(D) {
    let h = 0;
    for (let x = 0; x < 2; x++) D.grid[x & 0][x] = x;
    h = D.grid[0].length;
    return h;
  }
  try {
    const value = parse();
    log.push("key-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("key-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = p[key];
    log.push("key-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("key-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = p.inner;
    log.push("key-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("key-of-parsed threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("key-of-parsed " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("key-of-parsed threw " + e?.constructor?.name);
  }
}
{
  let seen;
  const o = { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 };
  JSON.stringify({ a: o }, function (k, v) {
    if (k === "a") seen = v;
    return v;
  });
  function go(D) {
    let h = 0;
    const { grid, at = 5 } = D;
    for (let x = 0; x < grid.length; x++) h += grid[x].length + at;
    return h;
  }
  try {
    const value = parse();
    log.push("tojson " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("tojson threw " + e?.constructor?.name);
  }
  try {
    const value = seen;
    log.push("tojson " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("tojson threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("tojson " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("tojson threw " + e?.constructor?.name);
  }
}
{
  let k = 0;
  const back = JSON.parse("[1,2]", (key, v) => (key === "1" ? { list: [7, 8], grid: [[9, 1], [2]] } : v));
  function go(D) {
    let h = 0;
    D.extra = 1;
    for (let x = 0; x < 3; x++) h += D.extra;
    delete D.extra;
    h += Object.keys(D).length;
    return h;
  }
  try {
    const value = parse();
    log.push("reviver " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reviver threw " + e?.constructor?.name);
  }
  try {
    const value = back[1];
    log.push("reviver " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reviver threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("reviver " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reviver threw " + e?.constructor?.name);
  }
}
{
  const got = [];
  [{ grid: [[2.5, 3], [1]], at: 1 }, parse(), { grid: [[2.5, 3], [1]], at: 1 }].sort((a, b) => {
    got.push(a, b);
    return 0;
  });
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) for (let x = 0; x < D.grid[y].length; x++) h += D.grid[y][x];
    return h;
  }
  try {
    const value = parse();
    log.push("sort " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("sort threw " + e?.constructor?.name);
  }
  try {
    const value = got[0];
    log.push("sort " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("sort threw " + e?.constructor?.name);
  }
  try {
    const value = got[1];
    log.push("sort " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("sort threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("sort " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("sort threw " + e?.constructor?.name);
  }
}
{
  const last = [parse(), { at: 0, grid: [[4]], list: 1 }].reduce((a, b) => b);
  function go(D) {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    return h;
  }
  try {
    const value = parse();
    log.push("reduce " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reduce threw " + e?.constructor?.name);
  }
  try {
    const value = last;
    log.push("reduce " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reduce threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("reduce " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reduce threw " + e?.constructor?.name);
  }
}
{
  const f = [parse(), { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 }].find(e => e.name !== "parsed");
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  try {
    const value = parse();
    log.push("find " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("find threw " + e?.constructor?.name);
  }
  try {
    const value = f;
    log.push("find " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("find threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("find " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("find threw " + e?.constructor?.name);
  }
}
{
  let c;
  try {
    throw { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" };
  } catch (e) {
    c = e;
  }
  function go(D) {
    let h = 0;
    h = D.at + (D.name ?? "").length;
    return h;
  }
  try {
    const value = parse();
    log.push("thrown " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("thrown threw " + e?.constructor?.name);
  }
  try {
    const value = c;
    log.push("thrown " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("thrown threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("thrown " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("thrown threw " + e?.constructor?.name);
  }
}
{
  const give = (
    v => () =>
      v
  )({ list: [7, 8], grid: [[9, 1], [2]] });
  function go(D) {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    return h;
  }
  try {
    const value = parse();
    log.push("closure " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("closure threw " + e?.constructor?.name);
  }
  try {
    const value = give();
    log.push("closure " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("closure threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("closure " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("closure threw " + e?.constructor?.name);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { grid: [[2.5, 3], [1]], at: 1 });
  function go(D) {
    let h = 0;
    for (let y = 0; y < 2; y++) {
      const row = D.grid[y];
      if (row) for (let x = 0; x < row.length; x++) h += row[x];
    }
    return h;
  }
  try {
    const value = parse();
    log.push("bind " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("bind threw " + e?.constructor?.name);
  }
  try {
    const value = b();
    log.push("bind " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("bind threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("bind " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("bind threw " + e?.constructor?.name);
  }
}
{
  function hand(v) {
    return v;
  }
  const r = hand.apply(null, [{ at: 0, grid: [[4]], list: 1 }]);
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  }
  try {
    const value = parse();
    log.push("apply " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("apply threw " + e?.constructor?.name);
  }
  try {
    const value = r;
    log.push("apply " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("apply threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("apply " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("apply threw " + e?.constructor?.name);
  }
}
{
  const box = { v: { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 } };
  const r = Reflect.get(box, process.argv[3] ?? "v");
  function go(D) {
    let h = 0;
    for (let x = 0; x < 4; x++) {
      D.at = x;
      h += D.at;
    }
    return h;
  }
  try {
    const value = parse();
    log.push("reflect " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reflect threw " + e?.constructor?.name);
  }
  try {
    const value = r;
    log.push("reflect " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reflect threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("reflect " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("reflect threw " + e?.constructor?.name);
  }
}
{
  const box = new Proxy({}, { get: () => ({ list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" }) });
  function go(D) {
    let h = 0;
    for (let x = 0; x < 2; x++) D.grid[x & 0][x] = x;
    h = D.grid[0].length;
    return h;
  }
  try {
    const value = parse();
    log.push("proxy " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("proxy threw " + e?.constructor?.name);
  }
  try {
    const value = box.x;
    log.push("proxy " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("proxy threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("proxy " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("proxy threw " + e?.constructor?.name);
  }
}
{
  function pick() {
    return arguments[arguments.length - 1];
  }
  const r = pick(parse(), { list: [7, 8], grid: [[9, 1], [2]] });
  function go(D) {
    let h = 0;
    const { grid, at = 5 } = D;
    for (let x = 0; x < grid.length; x++) h += grid[x].length + at;
    return h;
  }
  try {
    const value = parse();
    log.push("arguments " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("arguments threw " + e?.constructor?.name);
  }
  try {
    const value = r;
    log.push("arguments " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("arguments threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("arguments " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("arguments threw " + e?.constructor?.name);
  }
}
{
  function pick(...all) {
    return all[all.length - 1];
  }
  const r = pick(parse(), { grid: [[2.5, 3], [1]], at: 1 });
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    return h;
  }
  try {
    const value = parse();
    log.push("rest " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("rest threw " + e?.constructor?.name);
  }
  try {
    const value = r;
    log.push("rest " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("rest threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("rest " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("rest threw " + e?.constructor?.name);
  }
}
{
  function* g() {
    yield parse();
    yield { at: 0, grid: [[4]], list: 1 };
  }
  const [one, two] = g();
  function go(D) {
    let h = 0;
    D.extra = 1;
    for (let x = 0; x < 3; x++) h += D.extra;
    delete D.extra;
    h += Object.keys(D).length;
    return h;
  }
  try {
    const value = parse();
    log.push("generator " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("generator threw " + e?.constructor?.name);
  }
  try {
    const value = one;
    log.push("generator " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("generator threw " + e?.constructor?.name);
  }
  try {
    const value = two;
    log.push("generator " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("generator threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("generator " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("generator threw " + e?.constructor?.name);
  }
}
{
  globalThis.kept = { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 };
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) for (let x = 0; x < D.grid[y].length; x++) h += D.grid[y][x];
    return h;
  }
  try {
    const value = parse();
    log.push("global " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("global threw " + e?.constructor?.name);
  }
  try {
    const value = globalThis.kept;
    log.push("global " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("global threw " + e?.constructor?.name);
  }
  try {
    const value = globalThis[process.argv[3] ?? "kept"];
    log.push("global " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("global threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("global " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("global threw " + e?.constructor?.name);
  }
}
{
  const v = Object.values({ a: { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" }, b: parse() });
  function go(D) {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    return h;
  }
  try {
    const value = parse();
    log.push("values " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("values threw " + e?.constructor?.name);
  }
  try {
    const value = v[0];
    log.push("values " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("values threw " + e?.constructor?.name);
  }
  try {
    const value = v[1];
    log.push("values " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("values threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("values " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("values threw " + e?.constructor?.name);
  }
}
{
  const v = Object.fromEntries([["a", { list: [7, 8], grid: [[9, 1], [2]] }]]);
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  try {
    const value = parse();
    log.push("entries " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("entries threw " + e?.constructor?.name);
  }
  try {
    const value = v.a;
    log.push("entries " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("entries threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("entries " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("entries threw " + e?.constructor?.name);
  }
}
{
  const s = Symbol(),
    box = { [s]: { grid: [[2.5, 3], [1]], at: 1 } };
  function go(D) {
    let h = 0;
    h = D.at + (D.name ?? "").length;
    return h;
  }
  try {
    const value = parse();
    log.push("symbol " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("symbol threw " + e?.constructor?.name);
  }
  try {
    const value = box[s];
    log.push("symbol " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("symbol threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("symbol " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("symbol threw " + e?.constructor?.name);
  }
}
{
  const w = new WeakMap(),
    k = {};
  w.set(k, { at: 0, grid: [[4]], list: 1 });
  function go(D) {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    return h;
  }
  try {
    const value = parse();
    log.push("weak " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("weak threw " + e?.constructor?.name);
  }
  try {
    const value = w.get(k);
    log.push("weak " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("weak threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("weak " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("weak threw " + e?.constructor?.name);
  }
}
{
  const o = Object.freeze({ name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 });
  function go(D) {
    let h = 0;
    for (let y = 0; y < 2; y++) {
      const row = D.grid[y];
      if (row) for (let x = 0; x < row.length; x++) h += row[x];
    }
    return h;
  }
  try {
    const value = parse();
    log.push("freeze " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("freeze threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("freeze " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("freeze threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("freeze " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("freeze threw " + e?.constructor?.name);
  }
}
{
  const o = Object.assign({ list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" }, parse());
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  }
  try {
    const value = parse();
    log.push("assign " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assign threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("assign " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assign threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("assign " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assign threw " + e?.constructor?.name);
  }
}
{
  const o = Object.assign(parse(), { list: [7, 8], grid: [[9, 1], [2]] });
  function go(D) {
    let h = 0;
    for (let x = 0; x < 4; x++) {
      D.at = x;
      h += D.at;
    }
    return h;
  }
  try {
    const value = parse();
    log.push("assigned " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assigned threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("assigned " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assigned threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("assigned " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("assigned threw " + e?.constructor?.name);
  }
}
{
  const o = { ...parse(), ...{ grid: [[2.5, 3], [1]], at: 1 } };
  function go(D) {
    let h = 0;
    for (let x = 0; x < 2; x++) D.grid[x & 0][x] = x;
    h = D.grid[0].length;
    return h;
  }
  try {
    const value = parse();
    log.push("spread " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("spread threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("spread " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("spread threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("spread " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("spread threw " + e?.constructor?.name);
  }
}
{
  const o = Object.create({ at: 0, grid: [[4]], list: 1 });
  function go(D) {
    let h = 0;
    const { grid, at = 5 } = D;
    for (let x = 0; x < grid.length; x++) h += grid[x].length + at;
    return h;
  }
  try {
    const value = parse();
    log.push("create " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("create threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("create " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("create threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("create " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("create threw " + e?.constructor?.name);
  }
}
{
  const o = structuredClone({ name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 });
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    return h;
  }
  try {
    const value = parse();
    log.push("clone " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("clone threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("clone " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("clone threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("clone " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("clone threw " + e?.constructor?.name);
  }
}
{
  const o = process.argv.length > 40 ? parse() : { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" };
  function go(D) {
    let h = 0;
    D.extra = 1;
    for (let x = 0; x < 3; x++) h += D.extra;
    delete D.extra;
    h += Object.keys(D).length;
    return h;
  }
  try {
    const value = parse();
    log.push("either " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("either threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("either " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("either threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("either " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("either threw " + e?.constructor?.name);
  }
}
{
  let o = parse();
  if (process.argv.length < 40) o = { list: [7, 8], grid: [[9, 1], [2]] };
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) for (let x = 0; x < D.grid[y].length; x++) h += D.grid[y][x];
    return h;
  }
  try {
    const value = parse();
    log.push("later " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("later threw " + e?.constructor?.name);
  }
  try {
    const value = o;
    log.push("later " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("later threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("later " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("later threw " + e?.constructor?.name);
  }
}
{
  class B {
    constructor(v) {
      this.v = v;
    }
  }
  const b = new B(parse());
  b.v = { grid: [[2.5, 3], [1]], at: 1 };
  function go(D) {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    return h;
  }
  try {
    const value = parse();
    log.push("class " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("class threw " + e?.constructor?.name);
  }
  try {
    const value = b.v;
    log.push("class " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("class threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("class " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("class threw " + e?.constructor?.name);
  }
}
{
  const o = { at: 0, grid: [[4]], list: 1 };
  const e = new Function("v", "return v");
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  try {
    const value = parse();
    log.push("eval " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("eval threw " + e?.constructor?.name);
  }
  try {
    const value = e(o);
    log.push("eval " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("eval threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("eval " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("eval threw " + e?.constructor?.name);
  }
}
{
  const o = { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 };
  let t;
  [o].forEach(function (v) {
    t = v;
  });
  function go(D) {
    let h = 0;
    h = D.at + (D.name ?? "").length;
    return h;
  }
  try {
    const value = parse();
    log.push("timer " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("timer threw " + e?.constructor?.name);
  }
  try {
    const value = t;
    log.push("timer " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("timer threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("timer " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("timer threw " + e?.constructor?.name);
  }
}
{
  const p = Object.setPrototypeOf(parse(), { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  delete p.grid;
  function go(D) {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    return h;
  }
  try {
    const value = parse();
    log.push("prototype " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("prototype threw " + e?.constructor?.name);
  }
  try {
    const value = p;
    log.push("prototype " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("prototype threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("prototype " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("prototype threw " + e?.constructor?.name);
  }
}
{
  const p = parse();
  Object.defineProperty(p, "made", {
    get() {
      return { list: [7, 8], grid: [[9, 1], [2]] };
    },
  });
  function go(D) {
    let h = 0;
    for (let y = 0; y < 2; y++) {
      const row = D.grid[y];
      if (row) for (let x = 0; x < row.length; x++) h += row[x];
    }
    return h;
  }
  try {
    const value = parse();
    log.push("accessor " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("accessor threw " + e?.constructor?.name);
  }
  try {
    const value = p.made;
    log.push("accessor " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("accessor threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("accessor " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("accessor threw " + e?.constructor?.name);
  }
}
{
  const f = [[{ grid: [[2.5, 3], [1]], at: 1 }], [parse()]].flat();
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  }
  try {
    const value = parse();
    log.push("flat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("flat threw " + e?.constructor?.name);
  }
  try {
    const value = f[0];
    log.push("flat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("flat threw " + e?.constructor?.name);
  }
  try {
    const value = f[1];
    log.push("flat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("flat threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("flat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("flat threw " + e?.constructor?.name);
  }
}
{
  const f = [parse()].concat([{ at: 0, grid: [[4]], list: 1 }]);
  function go(D) {
    let h = 0;
    for (let x = 0; x < 4; x++) {
      D.at = x;
      h += D.at;
    }
    return h;
  }
  try {
    const value = parse();
    log.push("concat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("concat threw " + e?.constructor?.name);
  }
  try {
    const value = f[1];
    log.push("concat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("concat threw " + e?.constructor?.name);
  }
  try {
    const value = parse();
    log.push("concat " + show(go(value)) + " " + show(value));
  } catch (e) {
    log.push("concat threw " + e?.constructor?.name);
  }
}
for (const line of log) console.log(line);
