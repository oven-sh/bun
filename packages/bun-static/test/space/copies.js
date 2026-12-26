// Data that has been moved, kept or never listed is still the same. Takes a seed, and perhaps the name of one section.
import { mkdtempSync, promises, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import zlib from "node:zlib";

let state = 1 + 7919 * Number(process.argv[2]);
const below = n => (state = (state * 48271) % 2147483647) % n;
const pick = list => list[below(list.length)];
const turn = () => new Promise(resolve => setImmediate(resolve));
const times = (count, make) => Array.from({ length: count }, (_, n) => make(n));
const digest = x => Bun.hash(typeof x === "string" || ArrayBuffer.isView(x) ? x : JSON.stringify(x)).toString(36);
async function show(name, make) {
  try {
    console.log(name, digest((await make()) ?? "nothing"));
  } catch (error) {
    console.log(name, error.name, error.code ?? error.message);
  }
}

async function loops() {
  const numbered = (o, count = 100) => Object.assign(o, times(count, Number));
  const hidden = (o, key) => Object.defineProperty(o, key, { value: 1, enumerable: false, configurable: true });
  const subjects = [
    () => numbered([]),
    () => numbered([], 65),
    () => numbered([], 2000),
    () => numbered({ first: 1 }, 2000),
    () => numbered({}),
    () => numbered({ first: 1, "-1": 2, [Symbol()]: 3 }),
    () => Object.assign(numbered({}), { last: 1, 4294967295: 2, "01": 3 }),
    () => Object.assign(numbered({}), { 4294967294: 1, last: 2 }),
    () => Object.assign(numbered({}), { 101: 1 }),
    () => Object.assign(numbered([]), { last: 1 }),
    () => Object.assign(numbered([]), { 102: 1 }),
    () => Object.assign(numbered([]), { 1e8: 1 }),
    () => Object.assign(numbered([]), { length: 1e8 }),
    () => Object.freeze(numbered([])),
    () => hidden(numbered([]), 50),
    () => hidden(numbered({}), 50),
    () => hidden(numbered({}), 99),
    () => numbered({ __proto__: null }),
    () => numbered({ __proto__: { above: 1, both: 2 }, both: 3 }),
    () => hidden(numbered({ __proto__: { above: 1, both: 2 } }), "both"),
    () => numbered({ __proto__: { 3: 1, 200: 2 } }),
    () => numbered({ __proto__: new Proxy({ above: 1 }, {}) }),
    () => Object.setPrototypeOf(numbered([]), { length: 1, above: 2 }),
    () => Object.setPrototypeOf(new Int8Array(100), { length: 1, NaN: 2, "-0": 3, 1.5: 4, above: 5 }),
    () => Object.assign(new Float64Array(100), { last: 1 }),
    () => numbered(new Map()),
    () => numbered(new Error()),
  ];
  const changes = [
    () => {},
    o => Reflect.deleteProperty(o, 70) + Reflect.deleteProperty(o, "last"),
    o => Reflect.set(o, 300, 1) + Reflect.set(o, "added", 1),
    o => Array.isArray(o) && Reflect.set(o, "length", 80),
    o => o.buffer?.transfer(),
  ];
  for (const [n, make] of subjects.entries())
    for (const [k, change] of changes.entries())
      await show(`loop ${n} ${k}`, async () => {
        const [o, keys] = [make(), []];
        for (const key in o) {
          if (keys.push(key) === 5) (change(o), await turn());
          if (o[key] === undefined) keys.push(null);
        }
        for (const key in o) if (keys.push(key) % 7 === 0) break;
        return keys;
      });
  const keys = [];
  for (const key in Buffer.alloc(100)) keys.push(key);
  console.log(keys.slice(0, 100).join(), keys.includes("readInt8"), new Set(keys).size === keys.length);
}

async function keeping() {
  class Point {
    constructor(x) {
      this.x = x;
    }
  }
  const pause = async x => {
    for (let n = below(6); n >= 0; n--) await turn();
    return x;
  };
  const item = () => pick([below(100), "s" + below(1000), { x: below(9) }, [below(9)], null]);
  const key = () => pick(["k" + below(300), below(300), pick(["a", "b", "c", "d"])]);
  const grown = count => {
    const list = [];
    while (list.length < count) list.push(item());
    return list;
  };
  const filled = (o, count) => (times(count, () => (o[key()] = item())), o);
  const listChanges = [
    a => a.push(item()),
    a => a.push(item(), item(), item()),
    a => a.pop(),
    a => a.shift(),
    a => a.unshift(item()),
    a => a.splice(below(5), below(5), item()),
    a => (a.length = below(a.length + 3)),
    a => (a[a.length + below(3)] = item()),
    a => (a.name = item()),
  ];
  const objectChanges = [
    o => (o[key()] = item()),
    o => (o.a = o.b ?? item()),
    o => ((o.c = item()), (o.d = item())),
    o => delete o[key()],
    o => Object.keys(o).forEach(k => below(4) && delete o[k]),
    o => Object.assign(o, { e: item(), f: item() }),
    o => heirs.push(Object.create(o)),
  ];
  // Each is interrupted while it has something half made or half read.
  const interrupted = [
    async () => [...grown(5), await pause(1), item(), item(), ...grown(9), await pause(2), item()],
    async () => [item(), , await pause(1), , item(), ...grown(20), , await pause(2)],
    async () => ({ ...filled({}, 9), p: await pause(1), q: item(), r: item(), s: await pause(2), t: item() }),
    async () => ({ [key()]: 1, ...filled({}, 20), [key()]: await pause(1), p: 1, q: 2, r: 3, s: 4, t: 5, u: 6 }),
    async () => Array.of(...grown(17), await pause(1), item(), item()),
    async () => {
      const [list, out] = [grown(9), []];
      for (const x of list) (out.push(await pause(x)), list.length < 12 && list.push(item()));
      return out;
    },
    async () => {
      const [o, out] = [filled({}, 12), {}];
      for (const k in o) ((out[k] = await pause(o[k])), delete o[k]);
      return out;
    },
    async () => {
      const [first = await pause(1), ...rest] = [undefined, ...grown(10)];
      const { absent = await pause(2), ...others } = filled({}, 30);
      return [first, rest, absent, others];
    },
    async () => {
      const list = new Array(40);
      for (let n = 0; n < 50; n++) list[n] = n % 16 ? n : await pause(n);
      return list;
    },
    () => Promise.all(grown(21).map(pause)),
    () => Promise.allSettled(new Set(grown(21).map(pause))),
    () => Array.fromAsync(grown(6), pause),
  ];
  const [lists, objects, heirs, tables, views, ballast] = [[], [], [], [], [], []];
  let isDone = false;
  const growing = (async () => {
    for (; !isDone; await turn()) if (ballast.push(times(3000, n => ({ n }))) % 8 === 0) Bun.gc(true);
  })();
  for (let round = 0; round < 36; round++) {
    for (let n = 0; n < 40; n++) {
      lists.push(grown(below(pick([5, 20, 200]))));
      objects.push(filled(pick([{}, { a: 1, b: 2 }, new Point(n), Object.create(null)]), below(pick([9, 40, 300]))));
      for (let k = 0; k < 8; k++) (pick(listChanges)(pick(lists)), pick(objectChanges)(pick(objects)));
    }
    const [keys, map, set] = [times(below(300), n => ({ n })), new WeakMap(), new WeakSet()];
    for (const each of keys) (map.set(each, [each.n]), set.add(each));
    tables.push({ keys: keys.filter(() => round % 3 && !below(round + 1)), map, set });
    const [other, added] = [pick(tables), { n: -round }];
    (other.keys.push(added), other.map.set(added, [added.n]), other.set.add(added));
    const view = new Uint8Array(1 << below(18)).fill(round);
    views.push([view, view.subarray(1), view.buffer.transfer(view.length + below(2))]);
    await show("interrupted " + round, interrupted[round % interrupted.length]);
    console.log(digest(heirs.map(heir => [heir.a, heir.c, heir[7]])));
  }
  isDone = true;
  await growing;
  console.log(digest(lists), digest(lists.map(a => Object.keys(a))), digest(objects));
  console.log(digest(objects.map(o => times(300, n => [o[n], o["k" + n]]))));
  console.log(digest(tables.map(({ keys, map, set }) => [keys.map(k => [map.get(k), set.delete(k)]), map.has(keys)])));
  console.log(
    digest(views.map(([a, b, buffer]) => [a.length, b.length, a[0], b.byteOffset, digest(Buffer.from(buffer))])),
  );
}

async function gaps() {
  for (let round = 0; round < 40; round++) {
    const [list, step, count] = [[], 1 + below(pick([9, 40, 400])), below(3000)];
    for (let n = 0; n < count; n++) list[round % 4 ? n * step : below(count * step)] = n % 5 ? n : { n };
    for (let n = below(2) * below(Math.min(list.length + 1, 50_000)); n--;) list[n] ??= -n;
    (list.push(1), list.pop(), list.pop());
    console.log(list.length, list.indexOf(count - 2), digest(Object.entries(list)), digest(list.slice(-900)));
  }
}

async function flattening() {
  for (const step of [2, 20]) {
    const grow = (list, count) => times(count, n => (list[list.length + step] = n)).length;
    const made = () => {
      const list = [];
      list[0] = Object.defineProperty([], 0, { get: () => grow(list, 20_000), enumerable: true });
      return (grow(list, 200), list);
    };
    const plain = made().fill(0, 0, 1);
    await show("by an element", () => made().flat());
    await show("by a nested element", () => [made()].flat(2));
    await show("by the depth", () => plain.flat({ valueOf: () => grow(plain, 20_000) }));
  }
}

async function sparse() {
  const changes = [
    () => {},
    a => (a[3000] = a[3000.5] = a[-3000] = a[3001] = [1]),
    a => (delete a[3000], (a.length = 5000)),
    a => a.push(1, 2),
    a => Object.defineProperty(a, 3000, { writable: false }),
    a => Object.defineProperty(a, 3000, { get: () => a.seen, set: x => (a.seen = [x]) }),
    a => Object.setPrototypeOf(a, { __proto__: Array.prototype, 3001: "above" }),
    Object.freeze,
    Object.seal,
  ];
  for (const [n, change] of changes.entries()) {
    const [list, seen] = [[], []];
    for (let at = 299_000; at >= 0; at -= 1000) list[at] = at;
    let at = 0;
    for (const x of list) {
      if (x !== undefined) seen.push(at, x);
      if (at++ === 2000) (change(list), await show("store " + n, () => (list[3000] = list[299_000] = { n })));
    }
    console.log(at, digest(seen), digest(Object.entries(list)));
  }
}

async function documents() {
  const pieces = ["a", "__proto__", "0", "17", "-1", " ", "é", "語", "😀", "\ud800", '"', "\n", "\0", "\\", "<", "&"];
  const text = () => times(below(4), () => pick(pieces).repeat(pick([1, 1, 1, 9, 300]))).join("");
  const value = depth =>
    depth && below(3)
      ? below(2)
        ? times(below(6), () => value(depth - 1))
        : Object.fromEntries(times(below(6), () => [text(), value(depth - 1)]))
      : pick([text, text, () => below(99) / 4, () => pick([true, false, null, -0, 1e300, Infinity, NaN])])();
  const spelled = x => JSON.stringify(x, (_, y) => (typeof y === "number" ? `${y} ${1 / y}` : y));
  for (let n = 0; n < 60; n++) {
    const data = { data: value(4) };
    for (const [format, source] of [
      [Bun.JSON5, Bun.JSON5.stringify(data)],
      [Bun.JSONC, JSON.stringify(data) + " // end"],
      [Bun.YAML, Bun.YAML.stringify(data, null, below(3))],
      [Bun.TOML, times(9, k => `[t${k}.u]\n${JSON.stringify(text())} = [${k}, ${JSON.stringify(text())}]\n`).join("")],
      [
        Bun.XML,
        `<r>${times(9, k => `<e${k % 3} a="${k}">${Bun.escapeHTML(text()).replaceAll("\0", "")}</e${k % 3}>`)}</r>`,
      ],
    ])
      for (const given of [source, Buffer.from(source), source.slice(0, below(source.length))])
        await show("document " + n, () => spelled(format.parse(given)));
  }
  for (const content of ["a", "é", "語", "é&#x8a9e;", "a&#xe9;", "語&#x1f600;", "語é".slice(1), "&é;", "<é>", "<語>"])
    await show("xml", () => [Bun.XML.parse(`<é a="é"><b>${content}</b>${content.repeat(200)}<b/></é>`)]);
  const { a, b } = Bun.YAML.parse("a: &x [1, &y {k: *x}]\nb: [*x, *y]");
  console.log(b[0] === a, b[1] === a[1], a[1].k === a);
  await show("keys", () => Bun.YAML.parse("a: 1\n[b, c]: 2\n? {d: 1}\n: 3\n1.5: 4\ntrue: 5\n?\n: 6\na: 7"));
}

async function moves() {
  const text = (size, end = "") =>
    times(999, () => below(1e6))
      .join()
      .padEnd(size, "ab c/" + below(99)) + end;
  const directory = mkdtempSync(tmpdir() + "/bun-static-copies-");
  const ways = {
    text: async request => [await request.text()],
    json: async request => [await request.json()],
    bytes: async request => [await request.bytes()],
    twice: async request => [await request.clone().text(), await request.text()],
    blob: async request => {
      const blob = await request.blob();
      return [await blob.text(), await blob.bytes(), await blob.slice(1).text()];
    },
    again: async request => {
      const bytes = await request.bytes();
      return [await new Response(bytes).text(), await new Blob([bytes]).text(), bytes];
    },
  };
  const kept = [];
  using server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      kept.push(...(await ways[request.url.split("/").pop()](request)));
      return new Response(kept.at(-1));
    },
  });
  for (const size of [40_000, 300_000, 3_000_000].map(size => size + below(size))) {
    const body = `"${text(size, pick(["", "", "é", "語"]))}"`;
    for (const way in ways)
      await show(way, async () => (await fetch(server.url + way, { method: "POST", body })).text());
    const packed = zlib.gzipSync(body, { level: 1 });
    const lying = change => {
      const copy = Buffer.from(packed);
      return (copy.writeUInt32LE(copy.readUInt32LE(copy.length - 4) + change, copy.length - 4), copy);
    };
    const followed = [packed, Buffer.alloc(9), packed.subarray(-4)].map(rest => Buffer.concat([packed, rest]));
    for (const input of [packed, lying(1), lying(-1), packed.with(-5, 1), packed.subarray(0, -9), ...followed]) {
      await show("at once", () => zlib.gunzipSync(input));
      await show("later", () => promisify(zlib.gunzip)(input));
      await show("either", () => promisify(zlib.unzip)(input));
      await show("other", () => zlib.inflateSync(input));
      await show("limited", () => promisify(zlib.gunzip)(input, { maxOutputLength: size }));
    }
    kept.push(Bun.gunzipSync(packed), zlib.zstdDecompressSync(zlib.zstdCompressSync(body)));
    kept.push(await promisify(zlib.inflate)(zlib.deflateSync(body)));
    writeFileSync(directory + "/file", body);
    kept.push(...(await Promise.all(times(6, n => promises.readFile(directory + "/file", n % 2 ? "utf8" : null)))));
    kept.push(await Bun.file(directory + "/file").text(), encodeURIComponent(body), body.replaceAll("b", "bb"));
    kept.push(JSON.stringify([body, body]), body.split(" ").join(), body.toUpperCase(), Bun.escapeHTML(body));
    console.log(kept.splice(0).map(digest).join());
  }
  rmSync(directory, { recursive: true });
}

async function digits() {
  const bytes = Buffer.from(times(40_000 + below(300_000), () => below(256)));
  for (const from of ["base64", "base64url", "hex"]) {
    const [text, at] = [bytes.toString(from), below(20) + 1];
    const texts = [text, text.slice(at), text.replace(/.{76}/g, "$&\r\n"), text.replace(/./g, "$& "), "=" + text];
    for (const odd of ["=", "==", "!", " ", "\0", "é", "語", "\u0141"])
      texts.push(text + odd, text.slice(0, -at) + odd + text.slice(-at), odd + text);
    for (const to of ["base64", "base64url", "hex", "HEX", "latin1"])
      for (const each of texts) await show(to, () => new Uint8Array(Buffer.from(each, to).buffer));
  }
  // The engine does numbers of this size.
  const huge = BigInt("1" + bytes.subarray(0, 40_000).join(""));
  const edge = 1n << BigInt(64 * (5000 + below(99)) - below(2));
  for (const x of [huge, edge, edge - 1n, edge + 1n])
    for (const y of [x * x, -x * x, (x * x) / -x, (x * x) / (x * x), (x * x) % x, x ** 2n - x * x])
      console.log(digest(y.toString(16)), y === 0n, !y, y === -x);
  for (const x of [0n, 1n, 2n ** 63n - 1n, 2n ** 63n, 2n ** 63n + 1n, 2n ** 64n - 1n, 2n ** 64n, 2n ** 128n])
    for (const y of [x, -x]) console.log(BigInt(` ${y} `), BigInt(` ${y} `) === y, y == `${x}`, !BigInt(` ${y}`));
}

for (const section of [loops, keeping, gaps, flattening, sparse, documents, moves, digits])
  if (section.name === (process.argv[3] ?? section.name)) await section();
