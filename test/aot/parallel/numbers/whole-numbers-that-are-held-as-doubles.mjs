const n = Number(process.argv[2]) || 40;
let h = 2166136261;
const said = v => {
  const t = typeof v + ":" + String(v) + (Object.is(v, -0) ? "-" : "");
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619);
};
const box = { a: 0, b: 0, any: null };
const div = (x, y) => x / y,
  root = x => Math.sqrt(x),
  half = x => x + 0.5;
const keep = [];
const map = new Map(),
  set = new Set(),
  weak = {};
function look(v) {
  switch (v) {
    case 0:
      return "zero";
    case 1:
      return "one";
    case 2:
      return "two";
    case 3:
      return "three";
    case 7:
      return "seven";
    case -4:
      return "minus four";
    default:
      return "other";
  }
}
function dense(v) {
  switch (v) {
    case 1:
      return 10;
    case 2:
      return 20;
    case 3:
      return 30;
    case 4:
      return 40;
    case 5:
      return 50;
    case 6:
      return 60;
    case 7:
      return 70;
    case 8:
      return 80;
  }
  return 0;
}
const ints = [],
  mixed = [],
  i32 = new Int32Array(8),
  u8 = new Uint8Array(8),
  f64 = new Float64Array(8);
function index(list, at) {
  return list[at];
}
function add(a, b) {
  return a + b;
}
function bits(v) {
  return [v | 0, v >>> 1, ~v, v << 3, v & 7, v ^ 5].join();
}
for (let i = 0; i < n; i++) {
  const whole = div((i % 9) * ((i % 4) + 1), (i % 4) + 1),
    w2 = root((i % 6) * (i % 6)),
    w3 = half((i % 5) - 0.5),
    w4 = div(-(i % 3) * 0, 2);
  for (const v of [whole, w2, w3, w4]) {
    box.any = v;
    box.a = v;
    keep[i & 7] = v;
    const read = box.any;
    said(read === i % 9);
    said(read === ((i % 9) | 0));
    said(read == String(i % 9));
    said(Object.is(read, i % 9));
    said(look(read));
    said(dense(read));
    said(look(keep[i & 7]));
    map.set(read, (map.get(read) ?? 0) + 1);
    set.add(keep[i & 7]);
    weak[read] = i;
    said(map.get(i % 9));
    said(set.has(i % 9));
    said(weak[i % 9]);
    said(index(ints, read));
    if (i % 3) ints.push(read);
    else ints.push(i);
    if (ints.length > 24) ints.length = 3;
    mixed[read] = read;
    said(mixed.indexOf(i % 9));
    said(mixed.includes(read));
    said(ints.indexOf(read));
    i32[read & 7] = read;
    u8[read & 7] = read;
    f64[read & 7] = read;
    said(i32[read & 7] + u8[read & 7] + f64[read & 7]);
    said(index(i32, read));
    said("abcdefgh"[read]);
    said("abcdefgh".charAt(read));
    said([..."xy"].at(read));
    said(bits(read));
    said(add(read, 1));
    said(add(read, "x"));
    said(JSON.stringify({ read, list: [read] }));
    said(`${read}`);
    said(read.toString(2));
    said(read ? 1 : 0);
    said(-read);
    said(Number.isInteger(read));
    said(Number.isSafeInteger(read));
    said([3, 1, 2].slice(read > 2 ? 1 : 0, read).length);
    said("ab".repeat(read < 0 ? 0 : read).length);
    said(new Array(read < 0 ? 0 : read).length);
    said(Array.from({ length: read }).length);
    said(Math.max(read, 1));
    said(read % 3);
    said(Math.trunc(read));
    said(parseInt(read));
    said(BigInt(read));
    said(String.fromCharCode(64 + read));
    said([read, 1, 2].sort((a, b) => a - b).join());
    said([read].concat(1).join());
    said(read in mixed);
    said(Object.keys({ [read]: 1 })[0]);
    said(arguments0(read, 2));
    said(Reflect.get(mixed, read));
  }
}
function arguments0(at) {
  return arguments[at];
}
for (const [k, v] of map) {
  said(k);
  said(v);
}
for (const k of set) said(k);
said(JSON.stringify(mixed));
said(JSON.stringify(ints));
said(Object.keys(weak).join());
console.log(h >>> 0);
