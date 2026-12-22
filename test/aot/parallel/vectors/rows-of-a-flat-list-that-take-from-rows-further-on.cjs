// A flat list holds rows: a nest stores into one row what it takes of the row itself and of rows further on or further back, with other widths, steps and lists.
"use strict";
const bits = new DataView(new ArrayBuffer(8));
const hash = list => {
  let h = 7;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (!(i in list)) {
      h = (Math.imul(h, 33) + 1) | 0;
      continue;
    }
    if (typeof v !== "number") {
      h = (Math.imul(h, 33) + String(v).length) | 0;
      continue;
    }
    bits.setFloat64(0, v === v ? v : 0);
    h = ((Math.imul(h, 33) ^ bits.getInt32(0)) + bits.getInt32(4)) | 0;
  }
  return (h >>> 0).toString(36) + "/" + list.length;
};
function further(list, width, height, off) {
  for (let y = 0; y < height; y++) {
    const at = y * width,
      other = (y + off) * width;
    for (let x = 0; x < width; x++) list[at + x] = list[at + x] * 0.5 + list[other + x] * 0.25;
  }
  return list;
}
function across(list, width, height, k) {
  for (let y = height - 1; y >= 0; y--) {
    const at = y * width;
    let carried = k;
    for (let x = width - 1; x > 0; x--) {
      carried = carried * 0.125 + list[at + x];
      list[at + x - 1] = carried;
    }
  }
  return list;
}
function twoLists(to, from, width, height) {
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) to[y * width + x] = from[x * height + y] - to[y * width + x] * 2;
  return to;
}
function everyOther(list, width, height) {
  for (let y = 0; y + 1 < height; y += 2)
    for (let x = y & 1; x + 1 < width; x += 2) {
      const here = y * width + x,
        t = list[here];
      list[here] = list[here + width + 1] + 1;
      list[here + width + 1] = t - 1;
    }
  return list;
}
function turns(list, width, height, n) {
  for (let t = 0; t < n; t++) {
    const factor = 1 / (t + 2);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) list[y * width + x] += factor * (x - y);
  }
  return list;
}
const makers = [
  n => Array.from({ length: n }, (_, i) => i * 0.75 - 3),
  n => Array.from({ length: n }, (_, i) => (i * 5) % 11),
  n => Float64Array.from({ length: n }, (_, i) => i / 3),
  n => Float32Array.from({ length: n }, (_, i) => i * 1.1),
  n => Int16Array.from({ length: n }, (_, i) => i * 9 - 40),
  n => {
    const l = Array.from({ length: n }, (_, i) => i + 0.5);
    delete l[2];
    return l;
  },
  n => Array.from({ length: n }, (_, i) => (i === 4 ? "4" : i === 7 ? undefined : i * 0.5)),
];
for (const make of makers)
  for (const [w, h] of [
    [1, 1],
    [2, 5],
    [3, 3],
    [4, 4],
    [5, 2],
    [8, 3],
    [0, 4],
  ])
    console.log(
      w,
      h,
      hash(further(make(w * h), w, h - 1, 1)),
      hash(further(make(w * h), w, h, 0)),
      hash(further(make(w * h), w, h, -1)),
      hash(across(make(w * h), w, h, 2)),
      hash(twoLists(make(w * h), make(w * h), w, h)),
      hash(everyOther(make(w * h), w, h)),
      hash(turns(make(w * h), w, h, 3)),
    );
const same = makers[0](20);
console.log(
  hash(twoLists(same, same, 5, 4)),
  hash(further(same, 5, 6, 1)),
  hash(across(Object.assign([], { length: 6, 1: 2 }), 3, 2, 1)),
);
