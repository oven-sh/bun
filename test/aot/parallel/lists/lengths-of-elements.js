// Loops that read the length of elements of every kind: arrays, strings, views, buffers, records, functions, proxies, getters.
const log = [];
let effects = 0;
function show(v, d = 0) {
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : String(v);
  if (typeof v === "string") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map(e => show(e, d + 1)).join(",") + "]";
  return typeof v === "function" ? "fn" : typeof v === "object" && v ? "obj" : String(v);
}
const text =
  '{"lists":[[1,2,3],[4],[],[5,6]],"texts":["abc","","d","ef"],"records":[{"length":3},{"length":1},{"length":0,"w":1}],"mixed":[[1,2],"abc",{"length":7},"",[3]],"odd":[{"length":2.5},{"length":"3"},{"length":-1},{"length":null},{}],"numbers":[1,2.5],"nulls":[[1],null,"a"],"nest":[[[1,2],[3]],[[4,5,6]]]}';
const parse = () => JSON.parse(text);
class Counted {
  constructor(n) {
    this.n = n;
  }
  get length() {
    effects++;
    return this.n;
  }
}
class Short extends Uint8Array {
  get length() {
    effects++;
    return 1;
  }
}
class Plain extends Uint8Array {}
class List extends Array {}
function args() {
  return arguments;
}
const own = (o, v) => Object.defineProperty(o, "length", { value: v, configurable: true, writable: true });
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < 3; x++) {
      if (++n > 200) break;
      h += list[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        {
          get length() {
            effects += 10;
            return 3;
          },
        },
        [1],
      ];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("getters" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Counted(3), new Counted(4)];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("counted" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [];
        for (let i = 0; i < 40; i++) l.push([i, i]);
        l[37] = { length: 5 };
        l[38] = "abcd";
        l[39] = new Uint8Array(6);
        return l;
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("late" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(new Uint8Array(3), 9), new Uint8Array(2)];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownview" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < list.length) {
      if (++n > 200) break;
      h -= list[x].length / 2;
      if (!list[x].length) h += 5;
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().numbers;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("numbers" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += list[x].length;
      h += list[x]?.length ?? 9;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(Buffer.from("abc"), 8)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownbuffer" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      const n2 = d.rows[x].length;
      h += n2 + n2;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => t + "\u4e00");
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("wide" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < this.v.length; x++) {
        if (++n > 200) break;
        h += this.v[x].length;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [args(1, 2), args(), own(args(1), 5)];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("arguments" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [0, 4].map(n => {
        const b = new ArrayBuffer(n, { maxByteLength: 16 }),
          v = new Uint8Array(b);
        b.resize(n + 2);
        return v;
      });
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("resizable" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    let x = 0;
    while (x < list.length) {
      if (++n > 200) break;
      table[list[x].length] = x;
      h += list[x]["length"];
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => t + "\u4e00");
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("wide" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(Buffer.from("abc"), 8)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownbuffer" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += list[x].length ? 1 : 2;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      const n2 = list[x].length;
      h += n2 + n2;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(Buffer.from("abc"), 8)];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownbuffer" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.deep.rows.length; x++) {
      if (++n > 200) break;
      h += d.deep.rows[x].length % 3;
      if (n === 5) {
        done = true;
        d.deep.rows[x] = {
          get length() {
            effects++;
            return 2;
          },
        };
      }
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => Buffer.from(t));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("buffers" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      kept.push(list[x].length);
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(new Uint8Array(3), 9), new Uint8Array(2)];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Uint8Array(new SharedArrayBuffer(3))];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        Object.setPrototypeOf(new Uint8Array(3), { length: 5 }),
        Object.setPrototypeOf(new Uint8Array(3), null),
      ];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("protoview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h = (h * 31 + list[x].length) | 0;
      h += list[x].length % 3;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Short(3), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("short" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        {
          get length() {
            effects += 10;
            return 3;
          },
        },
        [1],
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("getters" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < d.rows.length; x++) {
        if (++n > 200) break;
        h += d.rows[x].length;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += -list[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => t + "\u4e00");
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("wide" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [new Float64Array(2)];
        for (let i = 0; i < 40; i++) l.push(i & 1 ? "ab" : [i]);
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("early" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [new Float64Array(2)];
        for (let i = 0; i < 40; i++) l.push(i & 1 ? "ab" : [i]);
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("early" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = d.deep.rows.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      h += -d.deep.rows[x].length;
      if (d.deep.rows[x].length === 2) h++;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().numbers;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("numbers" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = d.rows.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      if (d.rows[x].length > 1) h += x;
      if (h > 4 && !done) {
        done = true;
        d.rows.pop();
      }
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Uint8Array(new SharedArrayBuffer(3))];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [args(1, 2), args(), own(args(1), 5)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("arguments" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      table[d.rows[x].length] = x;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => t + "\u4e00");
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("wide" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += -list[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Uint8Array(new SharedArrayBuffer(3))];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("shared" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < 3; x++) {
      if (++n > 200) break;
      h += d.rows[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += d.rows[x].length * 2 - 1;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        Object.setPrototypeOf(new Uint8Array(3), { length: 5 }),
        Object.setPrototypeOf(new Uint8Array(3), null),
      ];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("protoview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => t + "\u4e00");
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("wide" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        for (let k = 0; k < list[x].length; k++) h += k;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += d.rows[x].length;
      d.rows[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [new Float64Array(2)];
        for (let i = 0; i < 40; i++) l.push(i & 1 ? "ab" : [i]);
        return l;
      })();
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("early" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let k = 0; k < 3; k++)
        for (let x = 0; x < this.v.length; x++) {
          if (++n > 200) break;
          t += this.v[x].length;
          if (h > 4 && !done) {
            done = true;
            this.v.push([1]);
          }
        }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [];
        for (let i = 0; i < 40; i++) l.push([i, i]);
        l[37] = { length: 5 };
        l[38] = "abcd";
        l[39] = new Uint8Array(6);
        return l;
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("late" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Short(3), new Uint8Array(2)];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("short" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        if (h > 4 && !done) {
          done = true;
          list.length = x;
        }
        h += table[list[x].length] ?? 100;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(
        l =>
          new Proxy(l, {
            get(t, k, r) {
              effects += 100;
              return Reflect.get(t, k, r);
            },
          }),
      );
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("proxies" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [args(1, 2), args(), own(args(1), 5)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("arguments" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        Object.setPrototypeOf(new Uint8Array(3), { length: 5 }),
        Object.setPrototypeOf(new Uint8Array(3), null),
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("protoview" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < d.deep.rows.length) {
      if (++n > 200) break;
      h += table[d.deep.rows[x].length] ?? 100;
      h = (h * 31 + d.deep.rows[x].length) | 0;
      x++;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Map(), new Set(), [1]];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("maps" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [];
        for (let i = 0; i < 40; i++) l.push([i, i]);
        l[37] = { length: 5 };
        l[38] = "abcd";
        l[39] = new Uint8Array(6);
        return l;
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("late" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += d.rows[x].length;
      h += d.rows[x]?.length ?? 9;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Float64Array(l));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < d.rows.length) {
      if (++n > 200) break;
      t += d.rows[x].length;
      if (!d.rows[x].length) h += 5;
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        Object.setPrototypeOf(new Uint8Array(3), { length: 5 }),
        Object.setPrototypeOf(new Uint8Array(3), null),
      ];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("protoview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.deep.rows.length; x++) {
      if (++n > 200) break;
      if (x === 1) {
        done = true;
        if (Array.isArray(d.deep.rows[x])) d.deep.rows[x].push(0);
      }
      h += -d.deep.rows[x].length;
      t += d.deep.rows[x].length;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.deep.rows.length; x++) {
      if (++n > 200) break;
      h += d.deep.rows[x]["length"];
      if (d.deep.rows[x].length === 2) h++;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = list.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      h = Math.max(h, list[x].length);
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [args(1, 2), args(), own(args(1), 5)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("arguments" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Short(3), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("short" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(Buffer.from("abc"), 8)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownbuffer" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    let x = 0;
    while (x < list.length) {
      if (++n > 200) break;
      if (list[x].length > 1) h += x;
      if (x === 2 && !done) {
        done = true;
        other = list;
      }
      h -= list[x].length / 2;
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = list.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      h += list[x].length;
      if (h > 4 && !done) {
        done = true;
        other = list;
      }
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [];
        for (let i = 0; i < 40; i++) l.push([i, i]);
        l[37] = { length: 5 };
        l[38] = "abcd";
        l[39] = new Uint8Array(6);
        return l;
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("late" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(new Uint8Array(3), 9), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += list[x].length;
      if (x === 2 && !done) {
        done = true;
        if (Array.isArray(list[x])) list[x].push(0);
      }
      h = (h * 31 + list[x].length) | 0;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().numbers;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("numbers" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        if (x === 2 && !done) {
          done = true;
          list[x + 1] = "zz";
        }
        h += list[x].length ? 1 : 2;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Counted(3), new Counted(4)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("counted" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      if (x === 2 && !done) {
        done = true;
        d.rows.push([1]);
      }
      h += table[d.rows[x].length] ?? 100;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < 3; x++) {
      if (++n > 200) break;
      h = (h * 31 + list[x].length) | 0;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        l[2] = l;
        return l;
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("itself" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < list.length) {
      if (++n > 200) break;
      h = Math.max(h, list[x].length);
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Map(), new Set(), [1]];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("maps" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.deep.rows.length; x++) {
      if (++n > 200) break;
      if (!d.deep.rows[x].length) h += 5;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => Buffer.from(t));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("buffers" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Counted(3), new Counted(4)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("counted" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = d.deep.rows.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      if (d.deep.rows[x].length > 1) h += x;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => Buffer.from(t));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("buffers" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [];
        for (let i = 0; i < 40; i++) l.push([i, i]);
        l[37] = { length: 5 };
        l[38] = "abcd";
        l[39] = new Uint8Array(6);
        return l;
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("late" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = [new Float64Array(2)];
        for (let i = 0; i < 40; i++) l.push(i & 1 ? "ab" : [i]);
        return l;
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("early" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < 3; x++) {
        if (++n > 200) break;
        h += this.v[x]["length"];
        h += this.v[x].length;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(Buffer.from("abc"), 8)];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownbuffer" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      kept.push(d.rows[x].length);
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Uint8Array(new SharedArrayBuffer(3))];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => new String(t));
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("objects" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < 3; x++) {
        if (++n > 200) break;
        t += this.v[x].length;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(
        l =>
          new Proxy(l, {
            get(t, k, r) {
              effects += 100;
              return Reflect.get(t, k, r);
            },
          }),
      );
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("proxies" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < d.deep.rows.length) {
      if (++n > 200) break;
      kept.push(d.deep.rows[x].length);
      h += d.deep.rows[x].length;
      if (n === 5) {
        done = true;
        d.deep.rows[x] = new Uint8Array(5);
      }
      x++;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Short(3), new Uint8Array(2)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("short" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = d.deep.rows.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      h -= d.deep.rows[x].length / 2;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const l = parse().lists;
        delete l[1];
        return l;
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("sparse" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [args(1, 2), args(), own(args(1), 5)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("arguments" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        {
          get length() {
            effects += 10;
            return 3;
          },
        },
        [1],
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("getters" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      if (d.rows[x].length === 2) h++;
      if (d.rows[x].length > 1) h += x;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Uint8Array(new SharedArrayBuffer(3))];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("shared" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Map(), new Set(), [1]];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("maps" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < this.v.length; x++) {
        if (++n > 200) break;
        if (n === 5) {
          done = true;
          this.v[x] = new Uint8Array(5);
        }
        h += this.v[x].length;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Counted(3), new Counted(4)];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("counted" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        const e = list[x];
        h += e.length + (e[0] === undefined ? 1 : 0);
        h += table[list[x].length] ?? 100;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Float64Array(l));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("doubles" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += d.rows[x]["length"];
      h += d.rows[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = go({ rows: v, w: 1 });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += d.rows[x].length;
      h += d.rows[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().odd;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("odd" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => Buffer.from(t));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("buffers" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < this.v.length; x++) {
        if (++n > 200) break;
        if (x === 1) {
          done = true;
          this.v.push([1]);
        }
        h -= this.v[x].length / 2;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = d.deep.rows.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      kept.push(d.deep.rows[x].length);
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = list.length - 1; x >= 0; x--) {
      if (++n > 200) break;
      if (x === 2 && !done) {
        done = true;
        list.pop();
      }
      h += -list[x].length;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [0, 4].map(n => {
        const b = new ArrayBuffer(n, { maxByteLength: 16 }),
          v = new Uint8Array(b);
        b.resize(n + 2);
        return v;
      });
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("resizable" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = Object.freeze(parse().lists.map(l => Object.freeze(l)));
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("frozen" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.assign([], { length: 4294967295 }), [1]];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("huge" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.rows.length; x++) {
      if (++n > 200) break;
      h += table[d.rows[x].length] ?? 100;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Plain(3), new Uint8Array(2)];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subclass" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    let x = 0;
    while (x < list.length) {
      if (++n > 200) break;
      h = Math.max(h, list[x].length);
      h += -list[x].length;
      x++;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Counted(3), new Counted(4)];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("counted" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          w = new Uint8Array(b, 4, 4);
        b.resize(2);
        return [w, new Uint8Array(1)];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("out" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Buffer.from("ab"), new Uint8Array(3), [1, 2], "abc"];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixedbytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = { 0: [1, 2], 1: "abc", length: 2 };
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("like" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
}
{
  function go(list) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        if (!list[x].length) h += 5;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nest;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nest" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const b = new ArrayBuffer(8, { maxByteLength: 16 }),
          v = new Uint8Array(b),
          w = new Uint8Array(b, 4);
        b.resize(6);
        return [v, w];
      })();
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("tracking" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(new Uint8Array(3), 9), new Uint8Array(2)];
      s = go(v);
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownview" + " " + s + " " + effects);
  }
}
{
  class C {
    constructor(v) {
      this.v = v;
    }
    go() {
      let h = 0,
        t = "",
        n = 0,
        done = false,
        other;
      const kept = [],
        table = [1, 2, 3, 4];
      for (let x = 0; x < 3; x++) {
        if (++n > 200) break;
        if (this.v[x].length === 2) h++;
      }
      return show([h, t, n, kept, table]);
    }
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map((t, i) => t + i + "xyzxyzxyzxyz" + t);
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ropes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = undefined;
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("undefined" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = new C(v).go();
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
}
{
  const go = d => {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < d.deep.rows.length; x++) {
      if (++n > 200) break;
      if (!d.deep.rows[x].length) h += 5;
    }
    return show([h, t, n, kept, table]);
  };
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Short(3), new Uint8Array(2)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("short" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        (a, b) => 1,
        function (x) {},
        class {
          constructor(a, b, c) {}
        },
        own(() => 1, 6),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("functions" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        {
          get length() {
            effects += 10;
            return 3;
          },
        },
        [1],
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("getters" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [List.of(1, 2), new List(), Object.setPrototypeOf([1, 2, 3], null)];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("subarrays" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go({ deep: { rows: v }, w: parse() });
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let k = 0; k < 3; k++)
      for (let x = 0; x < list.length; x++) {
        if (++n > 200) break;
        h += list[x].length;
      }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        [1, 2],
        {
          get length() {
            throw new RangeError("no");
          },
        },
      ];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("throws" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [own(new Uint8Array(3), 9), new Uint8Array(2)];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("ownview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().records;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("records" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h = (h * 31 + list[x].length) | 0;
      h -= list[x].length / 2;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("texts" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(
        l =>
          new Proxy(l, {
            get(t, k, r) {
              effects += 100;
              return Reflect.get(t, k, r);
            },
          }),
      );
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("proxies" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().texts.map(t => Buffer.from(t));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("buffers" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = (() => {
        const v = new Uint8Array(4);
        structuredClone(v.buffer, { transfer: [v.buffer] });
        return [v, new Uint8Array(2)];
      })();
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("detached" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new Map(), new Set(), [1]];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("maps" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [
        new Int8Array(2),
        new Uint16Array(3),
        new Float32Array(1),
        new Uint8ClampedArray(4),
        new BigInt64Array(2),
      ];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("views" + " " + s + " " + effects);
  }
}
{
  let list;
  function go() {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      for (let k = 0; k < list[x].length; k++) h += k;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().mixed;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("mixed" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [new DataView(new ArrayBuffer(3))];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("dataview" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [Object.create({ length: 4 }), Object.create([1, 2])];
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("inherited" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = ((list = v), go());
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
}
{
  function go(d) {
    let h = 0,
      t = "",
      n = 0,
      done = false,
      other;
    const kept = [],
      table = [1, 2, 3, 4];
    const list = d.rows;
    for (let x = 0; x < list.length; x++) {
      if (++n > 200) break;
      h += list[x].length;
      h += list[x].length * 2 - 1;
    }
    return show([h, t, n, kept, table]);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = [];
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("none" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().nulls;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("nulls" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists;
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("lists2" + " " + s + " " + effects);
  }
  for (let turn = 0; turn < 2; turn++) {
    effects = 0;
    let s;
    try {
      const v = parse().lists.map(l => new Uint8Array(l));
      s = go(Object.assign(parse(), { rows: v }));
    } catch (e) {
      s = "threw " + e?.constructor?.name + " " + String(e?.message).slice(0, 12);
    }
    log.push("bytes" + " " + s + " " + effects);
  }
}
for (const line of log) console.log(line);
