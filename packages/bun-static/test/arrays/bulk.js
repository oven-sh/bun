// The built-ins that the runtime does for many elements at once, on lengths around its thresholds.
let seed = process.argv.length;
const below = n => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 8) % n;
const CORNERS = [
  0,
  -0,
  NaN,
  1,
  -1,
  0.5,
  1.5,
  127,
  128,
  255,
  256,
  -129,
  65535,
  2 ** 31,
  -(2 ** 31),
  2 ** 32 + 3,
  1e30,
  Infinity,
  -Infinity,
];
const number = () => (below(4) ? (below(2000) - 1000) * (below(2) ? 1 : 77777.25) : CORNERS[below(CORNERS.length)]);
const LENGTHS = [0, 1, 2, 17, 33, 70, 255, 256, 257, 700];

let digest = 0;
function note(x) {
  const text = Object.is(x, -0) ? "-0" : `${x}`;
  for (let i = 0; i < text.length; i++) digest = (Math.imul(digest, 31) + text.charCodeAt(i)) | 0;
  digest ^= 5;
}
function noteAll(list) {
  for (let i = 0; i < list.length; i++) note(i in list ? list[i] : "hole");
}
function report(name) {
  console.log(name, digest);
  digest = 0;
}
function search(list, item) {
  const from = below(2 * list.length + 5) - list.length - 2;
  note(`${list.indexOf(item)} ${list.lastIndexOf(item)} ${list.includes(item)}`);
  note(`${list.indexOf(item, from)} ${list.lastIndexOf(item, from)} ${list.includes(item, from)}`);
}

const KINDS = [
  Int8Array,
  Uint8Array,
  Uint8ClampedArray,
  Int16Array,
  Uint16Array,
  Int32Array,
  Uint32Array,
  Float32Array,
  Float64Array,
];
for (const Kind of KINDS) {
  for (const length of LENGTHS) {
    const view = new Kind(Array.from({ length }, number));
    noteAll(view);
    for (const item of CORNERS) search(view, item);
    for (const item of [view[below(length + 1)], view[0], view[length - 1], "1", undefined]) search(view, item);
    for (const Other of KINDS) noteAll(new Other(view));
    noteAll(Kind.from(view).reverse());
    noteAll(view.slice(1).sort());
    noteAll(view.subarray(1, -1).sort().sort());
    noteAll([...view]);
    note(String.fromCharCode.apply(null, view));
    note(`${Math.max(...view)} ${Math.min(...view.filter(x => x === x))}`);
  }
  for (const Other of KINDS) {
    const { buffer } = new Uint8Array(4000).map(() => below(100));
    new Kind(buffer, 8 * below(9), 400).set(new Other(buffer, 8 * below(9), 300), below(9));
    noteAll(new Uint8Array(buffer));
  }
  noteAll(new Kind([1, 2, "3", 4, undefined, , 5]));
  report(Kind.name);
}

class Named {
  constructor(name) {
    this.name = name;
    this.serial = below(1000);
  }
  toString() {
    return this.name;
  }
}
const word = letters =>
  (below(3) ? "" : "a long start ") + Array.from({ length: below(11) }, () => letters[below(3)]).join("");
const MAKERS = [number, () => word("a\0\xff"), () => word("a\xff\u4e00"), () => new Named(word("aab").slice(-3))];
for (const make of [...MAKERS, () => (below(5) ? MAKERS[below(4)]() : below(2) ? null : undefined)]) {
  for (const length of LENGTHS) {
    const list = Array.from({ length }, make);
    delete list[below(2 * length + 1)];
    for (const item of [list[below(length + 1)], list[0], list[length - 1], make(), 0, NaN]) search(list, item);
    for (const sorted of [list.toSorted(), list.slice().sort()])
      noteAll(sorted.map(x => (x instanceof Named ? x.serial : x)));
    noteAll(list.concat(list.toReversed(), [...list]).reverse());
    const position = () => below(2 * length + 3) - length;
    for (let i = 0; i < 6; i++) noteAll(list.copyWithin(position(), position(), i % 2 ? position() : undefined));
    noteAll(list.fill(make(), position(), position()));
  }
  report("lists");
}

for (const length of LENGTHS) {
  const numbers = Array.from({ length }, number).filter(x => x === x);
  noteAll(numbers.toSorted((a, b) => a - b));
  noteAll(numbers.toSorted((a, b) => b - a));
  noteAll(numbers.toSorted((a, b) => a - a));
  noteAll([...numbers, "5", undefined].sort((a, b) => a - b));
  noteAll(new Float32Array(numbers).sort((a, b) => b - a));
}
report("comparators");

const data = new DataView(new ArrayBuffer(40), 3, 20);
for (let i = 0; i < 400; i++) {
  const [at, x, little] = [below(50) / 2 - 2, number() || 0, [true, false, undefined, 1, ""][below(5)]];
  try {
    note(`${data.getInt8(at)} ${data.setUint8(at, x)} ${data.getUint8(at)} ${data.setInt8(at, -x)}`);
    note(
      `${data.getInt16(at, little)} ${data.setUint16(at, x, little)} ${data.getUint16(at)} ${data.setInt16(at, -x)}`,
    );
    note(
      `${data.getInt32(at, little)} ${data.setUint32(at, x, little)} ${data.getUint32(at)} ${data.setInt32(at, -x)}`,
    );
    note(`${data.getFloat32(at, little)} ${data.setFloat32(at, x, little)}`);
    note(`${data.getFloat64(at, little)} ${data.setFloat64(at, x, little)}`);
  } catch (error) {
    note(error.message);
  }
}
report("data");

// Dense, these would not fit in the heap.
const rows = [];
for (let i = 0; i < 20000; i++) {
  const row = [];
  for (let n = 0; n < 4; n++) row[below(1 << 24) % 100000] = i;
  rows.push(row);
}
for (const row of rows) note(`${row.length} ${Object.keys(row)} ${row[row.length - 1]} ${row[below(1 << 24) & 4095]}`);
report("rows");
