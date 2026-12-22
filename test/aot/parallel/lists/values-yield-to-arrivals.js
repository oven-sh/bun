// Values that a for-of, an index or a field finds: parsed objects, and objects of a literal with the same names by ways that a compiler may lose sight of.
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
const text =
  '{"list":[1,2,3],"grid":[[1,2,3],[4,5],[6]],"at":2,"name":"parsed","users":[{"at":4,"grid":[[1,2],[3]],"list":[1,7],"name":"u"},{"at":5,"grid":[[8]],"list":[],"name":"vv","deep":{"at":9}}]}';
const parse = () => JSON.parse(text);
{
  const p = parse(),
    key = "inner";
  p[key] = { grid: [[2.5, 3], [1]], at: 1 };
  let D;
  function go() {
    let h = 0;
    for (const u of D.users ?? [D]) for (let j = 0; j < (u.list?.length ?? 0); j++) h += u.list[j];
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p[key];
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p.inner;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 3 " + s);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { list: [7, 8], grid: [[9, 1], [2]] });
  function go(D) {
    let h = 0;
    h = D.at + (D.name ?? "").length;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = b();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 1 " + s);
  }
}
{
  const p = parse();
  Object.defineProperty(p, "made", {
    get() {
      return { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" };
    },
  });
  const go = D => {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    for (const u of D.users ?? [D]) h += u.name?.length ?? 3;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("accessor 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p.made;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("accessor 1 " + s);
  }
}
{
  let seen;
  const o = { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" };
  JSON.stringify({ a: o }, function (k, v) {
    if (k === "a") seen = v;
    return v;
  });
  let D;
  function go() {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("tojson 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = seen;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("tojson 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("tojson 2 " + s);
  }
}
{
  const s = new Set([{ grid: [[2.5, 3], [1]], at: 1 }, parse()]);
  function go(D) {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = [...s][0];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("set 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = [...s][1];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("set 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("set 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("set 3 " + s);
  }
}
{
  const f = [
    parse(),
    { users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }], at: 2, grid: [] },
  ].find(e => e.name !== "parsed");
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (let x = 0; x < 2; x++) this.D.grid[x & 0][x] = x;
      h = this.D.grid[0].length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("find 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("find 1 " + s);
  }
}
{
  const all = [parse(), { list: [7, 8], grid: [[9, 1], [2]] }, parse()];
  let D;
  function go() {
    let h = 0;
    for (let x = 0; x < 2; x++) D.grid[x & 0][x] = x;
    h = D.grid[0].length;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("list 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = all[0];
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("list 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = all[1];
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("list 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = all[2];
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("list 3 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("list 4 " + s);
  }
}
{
  const o = Object.freeze({ list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  const go = D => {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 1 " + s);
  }
}
{
  const o = Object.create({ list: [7, 8], grid: [[9, 1], [2]] });
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (let y = 0; y < this.D.grid.length; y++) h += this.D.grid[y].length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("create 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("create 1 " + s);
  }
}
{
  const f = [[{ grid: [[2.5, 3], [1]], at: 1 }], [parse()]].flat();
  function go(D) {
    let h = 0;
    for (const u of D.users ?? [D]) h += (u.at ?? 1) + (u.grid ? u.grid.length : 0);
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f[0];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f[1];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 2 " + s);
  }
}
{
  const m = new Map();
  m.set("a", {
    users: [
      { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
      { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
    ],
    at: 3,
    grid: [[1]],
  });
  m.set("b", parse());
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      const us = this.D.users ?? [D];
      for (let i = 0; i < us.length; i++) h += us[i].list?.includes?.(7) ? 5 : us[i].at;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = m.get("a");
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("map 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = m.get("b");
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("map 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("map 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("map 3 " + s);
  }
}
{
  const o = Object.assign({ name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 }, parse());
  let D;
  function go() {
    let h = 0;
    for (let i = 0; i < 2; i++) {
      const u = (D.users ?? [D, D])[i];
      h += u.at;
      if (u.grid) h += u.grid[0].length;
    }
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 2 " + s);
  }
}
{
  const f = [[{ at: 0, grid: [[4]], list: 1 }], [parse()]].flat();
  function go(D) {
    let h = 0;
    for (let i = 0; i < 2; i++) {
      const u = (D.users ?? [D, D])[i];
      h += u.at;
      if (u.grid) h += u.grid[0].length;
    }
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f[0];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f[1];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("flat 2 " + s);
  }
}
{
  const box = { v: { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 } };
  const r = Reflect.get(box, "v");
  const go = D => {
    let h = 0;
    for (let i = 0; i < 2; i++) {
      const u = (D.users ?? [D, D])[i];
      h += u.at;
      if (u.grid) h += u.grid[0].length;
    }
    let best = -1;
    for (const u of D.users ?? [D]) {
      for (let i = 0; i < u.grid.length; i++) if (u.grid[i].length > best) best = u.grid[i].length;
    }
    h = best;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = r;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("reflect 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("reflect 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("reflect 2 " + s);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  let D;
  function go() {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = b();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 1 " + s);
  }
}
{
  function pick() {
    return arguments[arguments.length - 1];
  }
  const r = pick(parse(), {
    users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }],
    at: 2,
    grid: [],
  });
  const go = D => {
    let h = 0;
    for (let x = 0; x < 2; x++) D.grid[x & 0][x] = x;
    h = D.grid[0].length;
    for (const { at, grid: [first] = [] } of D.users ?? [D]) h += at + (first ? first.length : 0);
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("arguments 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = r;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("arguments 1 " + s);
  }
}
{
  const v = Object.fromEntries([["a", { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" }]]);
  function go(D) {
    let h = 0;
    for (const row of D.grid) for (let j = 0; j < row.length; j++) h += row[j];
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("entries 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = v.a;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("entries 1 " + s);
  }
}
{
  const o = { list: [7, 8], grid: [[9, 1], [2]] };
  let t;
  [o].forEach(function (v) {
    t = v;
  });
  const go = D => {
    let h = 0;
    for (const row of D.grid) for (const e of row) h += e;
    for (const u of D.users ?? [D]) h += u.deep?.at ?? u.at;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("timer 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = t;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("timer 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("timer 2 " + s);
  }
}
{
  const p = Object.setPrototypeOf(parse(), { at: 0, grid: [[4]], list: 1 });
  delete p.grid;
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      let best = -1;
      for (const u of this.D.users ?? [D]) {
        for (let i = 0; i < u.grid.length; i++) if (u.grid[i].length > best) best = u.grid[i].length;
      }
      h = best;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("prototype 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("prototype 1 " + s);
  }
}
{
  const o = structuredClone({ list: [7, 8], grid: [[9, 1], [2]] });
  function go(D) {
    let h = 0;
    for (const u of D.users ?? [D]) h += u.name?.length ?? 3;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 2 " + s);
  }
}
{
  const p = Object.setPrototypeOf(parse(), {
    users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }],
    at: 2,
    grid: [],
  });
  delete p.grid;
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (let y = 0; y < this.D.grid.length; y++) h += this.D.grid[y].length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("prototype 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("prototype 1 " + s);
  }
}
{
  const p = parse(),
    key = "inner";
  p[key] = { list: [7, 8], grid: [[9, 1], [2]] };
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      this.D.extra = 1;
      for (let x = 0; x < 3; x++) h += this.D.extra;
      delete this.D.extra;
      h += Object.keys(this.D).length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p[key];
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = p.inner;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("key-of-parsed 2 " + s);
  }
}
{
  function pick() {
    return arguments[arguments.length - 1];
  }
  const r = pick(parse(), { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  let D;
  function go() {
    let h = 0;
    for (const u of D.users ?? [D]) h += u.name?.length ?? 3;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("arguments 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = r;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("arguments 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("arguments 2 " + s);
  }
}
{
  const o = { users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }], at: 2, grid: [] };
  const e = new Function("v", "return v");
  function go(D) {
    let h = 0;
    for (const u of D.users ?? [D]) {
      u.at = (u.at + 1) & 7;
      h += u.at;
    }
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("eval 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = e(o);
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("eval 1 " + s);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { list: [7, 8], grid: [[9, 1], [2]], at: 1, name: "made" });
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = b();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 1 " + s);
  }
}
{
  const o = Object.assign({ name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 }, parse());
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      this.D.extra = 1;
      for (let x = 0; x < 3; x++) h += this.D.extra;
      delete this.D.extra;
      h += Object.keys(this.D).length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("assign 2 " + s);
  }
}
{
  const f = [parse()].concat([
    {
      users: [
        { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
        { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
      ],
      at: 3,
      grid: [[1]],
    },
  ]);
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (const u of this.D.users ?? [D]) for (let j = 0; j < (u.list?.length ?? 0); j++) h += u.list[j];
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("concat 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = f[1];
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("concat 1 " + s);
  }
}
{
  const v = Object.fromEntries([["a", { list: [7, 8], grid: [[9, 1], [2]] }]]);
  const go = D => {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) for (let x = 0; x < D.grid[y].length; x++) h += D.grid[y][x];
    for (const u of D.users ?? [D]) h += u.name?.length ?? 3;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = v.a;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("entries 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("entries 1 " + s);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 });
  function go(D) {
    let h = 0;
    const us = D.users ?? [D];
    for (let i = 0; i < us.length; i++) h += us[i].list?.includes?.(7) ? 5 : us[i].at;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = b();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 1 " + s);
  }
}
{
  const o = Object.freeze({ name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 });
  const go = D => {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 1 " + s);
  }
}
{
  const o = { grid: [[2.5, 3], [1]], at: 1 };
  log.push(o.at);
  const go = D => {
    let h = 0;
    let best = -1;
    for (const u of D.users ?? [D]) {
      for (let i = 0; i < u.grid.length; i++) if (u.grid[i].length > best) best = u.grid[i].length;
    }
    h = best;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("none 0 " + s);
  }
}
{
  const o = structuredClone({ grid: [[2.5, 3], [1]], at: 1 });
  const go = D => {
    let h = 0;
    for (const { at, grid: [first] = [] } of D.users ?? [D]) h += at + (first ? first.length : 0);
    for (const { at, grid: [first] = [] } of D.users ?? [D]) h += at + (first ? first.length : 0);
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("clone 2 " + s);
  }
}
{
  const o = Object.create({ at: 0, grid: [[4]], list: 1 });
  function go(D) {
    let h = 0;
    h = (D.users ?? [D]).map(u => u.at).reduce((a, b) => a + b, 0);
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("create 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("create 1 " + s);
  }
}
{
  const o = { grid: [[2.5, 3], [1]], at: 1 };
  log.push(JSON.stringify(o));
  let D;
  function go() {
    let h = 0;
    let best = -1;
    for (const u of D.users ?? [D]) {
      for (let i = 0; i < u.grid.length; i++) if (u.grid[i].length > best) best = u.grid[i].length;
    }
    h = best;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("stringified-arrives 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("stringified-arrives 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("stringified-arrives 2 " + s);
  }
}
{
  const o = { users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }], at: 2, grid: [] };
  const e = new Function("v", "return v");
  let D;
  function go() {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("eval 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = e(o);
      s = show(((D = value), go())) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("eval 1 " + s);
  }
}
{
  function pick(...all) {
    return all[all.length - 1];
  }
  const r = pick(parse(), { list: [7, 8], grid: [[9, 1], [2]] });
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (const u of this.D.users ?? [D]) {
        u.at = (u.at + 1) & 7;
        h += u.at;
      }
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = r;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("rest 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("rest 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("rest 2 " + s);
  }
}
{
  const got = [];
  [
    {
      users: [
        { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
        { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
      ],
      at: 3,
      grid: [[1]],
    },
    parse(),
    {
      users: [
        { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
        { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
      ],
      at: 3,
      grid: [[1]],
    },
  ].sort((a, b) => {
    got.push(a, b);
    return 0;
  });
  const go = D => {
    let h = 0;
    for (let x = 0; x < 4; x++) {
      D.at = x;
      h += D.at;
    }
    for (let y = 0; y < D.grid.length; y++) h += D.grid[y].length;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("sort 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = got[0];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("sort 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = got[1];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("sort 2 " + s);
  }
}
{
  const o = log.length > 40 ? parse() : { list: [7, 8], grid: [[9, 1], [2]] };
  function go(D) {
    let h = 0;
    for (let x = 0; x < D.list.length; x++) h += D.list[x];
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = null;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 3 " + s);
  }
}
{
  const v = Object.values({ a: { list: [7, 8], grid: [[9, 1], [2]] }, b: parse() });
  function go(D) {
    let h = 0;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("values 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = v[0];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("values 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = v[1];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("values 2 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = { ...parse() };
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("values 3 " + s);
  }
}
{
  globalThis.kept = { users: [{ at: 1.5, grid: [["x"]], list: "text", name: null, deep: { at: 4 } }], at: 2, grid: [] };
  const go = D => {
    let h = 0;
    for (const u of D.users ?? [D]) h += u.name?.length ?? 3;
    h = (D.users ?? [D]).map(u => u.at).reduce((a, b) => a + b, 0);
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("global 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = globalThis.kept;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("global 1 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = globalThis["kept"];
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("global 2 " + s);
  }
}
{
  const box = { v: { at: 0, grid: [[4]], list: 1 } };
  const r = Reflect.get(box, "v");
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      const us = this.D.users ?? [D];
      for (let i = 0; i < us.length; i++) h += us[i].list?.includes?.(7) ? 5 : us[i].at;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = r;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("reflect 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("reflect 1 " + s);
  }
}
{
  const o = Object.freeze({
    users: [
      { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
      { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
    ],
    at: 3,
    grid: [[1]],
  });
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (const u of this.D.users ?? [D]) h += u.name?.length ?? 3;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("freeze 1 " + s);
  }
}
{
  const o = { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 };
  function go(D) {
    let h = 0;
    for (const u of D.users ?? [D]) h += u.deep?.at ?? u.at;
    return h;
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("direct 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("direct 1 " + s);
  }
}
{
  function hand(v) {
    return v;
  }
  const b = hand.bind(null, { name: "n", list: [1.5], grid: [["a", "b"], ["c"]], at: 0 });
  const go = D => {
    let h = 0;
    for (let y = 0; y < D.grid.length; y++) if (D.grid[y][0] > 1) h += D.list ? D.list.length : 1;
    for (let x = 0; x < 3; x++) h += D.at;
    return h;
  };
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = b();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(go(value)) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("bind 1 " + s);
  }
}
{
  const o =
    log.length > 40
      ? parse()
      : {
          users: [
            { at: 1, grid: [[1, 2, 3]], list: [7], name: "made" },
            { at: 2, grid: [[4]], list: [2, 3], name: "m2" },
          ],
          at: 3,
          grid: [[1]],
        };
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      h = this.D.at + (this.D.name ?? "").length;
      return h;
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = o;
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 0 " + s);
  }
  for (let turn = 0; turn < 2; turn++) {
    let s;
    try {
      const value = parse();
      s = show(new C(value).go()) + " " + show(value);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 80);
    }
    log.push("either 1 " + s);
  }
}
{
  function pick(...all) {
    return all[all.length - 1];
  }
  const r = pick(parse(), { list: [7, 8], grid: [[9, 1], [2]] });
  class C {
    constructor(D) {
      this.D = D;
    }
    go() {
      let h = 0;
      for (const u of this.D.users ?? [this.D]) {
        u.at = (u.at + 1) & 7;
        h += u.at;
      }
      return h;
    }
  }
  for (const value of [r, parse(), null])
    for (let turn = 0; turn < 2; turn++) {
      let s;
      try {
        s = show(new C(value).go()) + " " + show(value);
      } catch (e) {
        s = "threw " + e?.constructor?.name;
      }
      log.push("rest again " + s);
    }
}
for (const line of log) console.log(line);
