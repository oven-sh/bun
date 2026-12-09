// Views that are made with an offset, and used by a function that is put in place.
const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
function fill(text, into) {
  for (let i = 0; i < text.length; ) into[i] = text.charCodeAt(i++);
}
function sum(from) {
  let s = 0;
  for (let i = 0; i < from.length; i++) s += from[i];
  return s;
}
const text = "some text é€ that is copied";
const ways = {
  part: buffer => { const v = new Uint16Array(buffer, 16, text.length); fill(text, v); return sum(v); },
  whole: buffer => { const v = new Uint16Array(buffer, 0, buffer.byteLength >> 1); fill(text, v); return sum(v); },
  rest: buffer => { const v = new Uint8Array(buffer, 8); fill(text, v); return sum(v); },
  short: buffer => { const v = new Int32Array(buffer, 8, 5); fill(text, v); return sum(v); },
  empty: buffer => { const v = new Float64Array(buffer, 8, 0); fill(text, v); return sum(v); },
  list: () => { const v = new Float32Array([1, 2, 3], 1, 1); fill(text, v); return sum(v) + v.length; },
  length: () => { const v = new Uint8ClampedArray(40, 8); fill(text, v); return sum(v) + v.length; },
};
const buffers = {
  plain: () => new ArrayBuffer(256),
  resizable: () => new ArrayBuffer(256, { maxByteLength: 512 }),
  shared: () => new SharedArrayBuffer(256),
  memory: () => new WebAssembly.Memory({ initial: 1 }).buffer.slice(0, 256),
};
for (const [name, way] of Object.entries(ways)) {
  for (const [kind, make] of Object.entries(buffers)) {
    let all = 0;
    for (let i = 0; i < 600; i++) all += way(make());
    console.log(name, kind, all);
  }
}

const memory = new WebAssembly.Memory({ initial: 1, maximum: 40 });
function grows(i) {
  const v = new Uint16Array(memory.buffer, 64, text.length);
  if (i % 100 === 99) memory.grow(1);
  fill(text, v);
  return sum(v) + v.length;
}
let grown = 0;
for (let i = 0; i < 2000; i++) grown += grows(i);
console.log(grown);

function refuses(buffer, at, count) {
  try {
    const v = new Uint32Array(buffer, at, count);
    fill(text, v);
    return sum(v);
  } catch (e) {
    return e.constructor.name.length;
  }
}
let refused = 0;
for (let i = 0; i < 2000; i++) refused += refuses(new ArrayBuffer(128), i % 500 === 499 ? 3 : 4, i % 700 === 699 ? 99 : 20);
console.log(refused);

function varies(Kind, buffer) {
  const v = new Kind(buffer, 8, 12);
  fill(text, v);
  return sum(v);
}
let varied = 0;
for (let i = 0; i < 3000; i++) varied += varies(i < 1500 ? Uint16Array : kinds[i % kinds.length], new ArrayBuffer(128));
console.log(varied);
