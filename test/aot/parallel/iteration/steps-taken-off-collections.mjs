const id = [x => x, 1][JSON.parse("0")],
  log = [];
const make = () => {
  const m = new Map();
  for (let i = 0; i < 4; i++) m.set("k" + i, i / 2);
  return m;
};
{
  function run(p) {
    const m = make();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a, b] = m.keys();
      o += a + b + p;
      m.delete(a);
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = make();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a, b, c, d, e] = m.values();
      o += a + b + c + d + e + p;
      m.set("k" + i, p);
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = make();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [[k, v]] = m.entries();
      o += k + v + p;
      m.delete(k);
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const l = [1, p, 2.5, , "x"];
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a, b, c, d, e, f] = l.values();
      o += a + b + c + d + e + f;
      l.shift();
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = make();
    if (p)
      m.keys = () => {
        log.push("own");
        return [p, 7][Symbol.iterator]();
      };
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a, b] = m.keys();
      o += a + b;
      o += m.keys().next().value;
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = new Map([
      [undefined, 1],
      [p, undefined],
    ]);
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a = "d", b = "e"] = m.keys();
      const [c, e = "f"] = m.values();
      o += a + b + c + e + String(m.keys().next().value);
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = new Map(),
      s = new Set();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const [a] = m.keys(),
        [b] = s.values(),
        [] = m.entries();
      o += a + b + m.keys().next().value + s.values().next().value + p;
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = new Map();
    let o = "";
    for (let i = 0; i < 12; i++) {
      m.set("k" + ((i * 7) % 5), p);
      if (m.size > 3) {
        const k = m.keys().next().value;
        m.delete(k);
        o += k;
      }
    }
    return o + [...m.keys()].join();
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = make();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const it = m.keys();
      o += it.next().value;
      o += it.next().value;
      const [a] = it;
      o += a + it.next().value + p;
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
{
  function run(p) {
    const m = make();
    let o = "";
    for (let i = 0; i < 3; i++) {
      const { value, done } = m.keys().next();
      o += value + done;
      const s = m.values().next();
      if (!s.done) o += s.value + p;
      m.delete(value);
    }
    return o;
  }
  for (const p of [0, 1, "x", null]) console.log(run(p), log.splice(0).join());
}
