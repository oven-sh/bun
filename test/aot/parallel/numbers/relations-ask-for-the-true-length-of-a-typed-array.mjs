// STATISTIC: RelationsFailedByHoles >= 8
function moved(list) {
  for (let i = 1; i < list.length && i < 12; i++) {
    const x = list[i];
    let j = i;
    while (j >= 0 && list[j] > 3) {
      list[j + 1] = list[j];
      j--;
    }
    list[j + 2] = x;
  }
  return list;
}
function longest(list, limit) {
  let best = 0,
    run = 0;
  for (let i = 0; i < 40; i++) {
    if (list[i & 15] > limit) run++;
    else {
      best = Math.max(best, run);
      run = 0;
    }
  }
  return best + ":" + run;
}
function counted(list, limit) {
  let n = 0;
  for (let i = 0; i < 200; i++) if (list[i % 9] < limit) n++;
  return n;
}
function chased(list, at, limit) {
  let turns = 0;
  while ((at = list[at & 7]) >= limit && ++turns < 30);
  return turns + ":" + at;
}
function shrinking(list, buffer, limit) {
  let n = 0;
  for (let i = 0; i < 24; i++) {
    if (i === 9) buffer.resize(4);
    if (i === 15) buffer.resize(16);
    if (list[i & 7] >= limit) n += i;
  }
  return n;
}
const limits = JSON.parse("[0, 2, 3, 5, 100]");
const kinds = [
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
for (const Kind of kinds)
  for (let length = 0; length < 18; length += length < 5 ? 1 : 4) {
    const fill = list => {
      for (let i = 0; i < list.length; i++) list[i] = (i * 7 + 4) % 10;
      return list;
    };
    const size = Kind.BYTES_PER_ELEMENT;
    const resizable = new ArrayBuffer(length * size, { maxByteLength: 64 * size });
    const shared = new SharedArrayBuffer(length * size, { maxByteLength: 64 * size });
    const within = new ArrayBuffer((length + 2) * size);
    const lists = [
      fill(new Kind(length)),
      fill(new Kind(resizable)),
      fill(new Kind(resizable, 0, length)),
      fill(new Kind(shared)),
      fill(new Kind(within, size, length)),
    ];
    const out = [];
    for (const list of lists) {
      for (const limit of limits) out.push(longest(list, limit), counted(list, limit), chased(list, 1, limit));
      out.push(moved(list.slice()).join("."));
    }
    const gone = fill(new Kind(length));
    structuredClone(gone.buffer, { transfer: [gone.buffer] });
    out.push(longest(gone, 0), counted(gone, 5), chased(gone, 1, 0));
    console.log(Kind.name, length, out.join(" "));
  }
for (const limit of limits) {
  const buffer = new ArrayBuffer(8, { maxByteLength: 64 });
  const list = new Uint8Array(buffer),
    fixed = new Uint8Array(buffer, 0, 6);
  list.set([9, 8, 7, 6, 5, 4, 3, 2]);
  console.log(shrinking(list, buffer, limit), list.join());
  console.log(shrinking(fixed, buffer, limit), fixed.join());
}
function inResizable(limit, at) {
  const buffer = new ArrayBuffer(8, { maxByteLength: 64 });
  const list = new Uint8Array(buffer);
  list.set([9, 8, 7, 6, 5, 4, 3, 2]);
  let turns = 0;
  do {
    at++;
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
function inPart(limit, at) {
  const buffer = new ArrayBuffer(16, { maxByteLength: 64 });
  const list = new Uint16Array(buffer, 2, 5);
  list.set([9, 8, 7, 6, 5]);
  let turns = 0;
  do {
    at++;
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
function inShared(limit, at) {
  const list = new Int32Array(new SharedArrayBuffer(16, { maxByteLength: 64 }));
  list.set([9, 8, 7, 6]);
  let turns = 0;
  do {
    at++;
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
function inFixed(limit, at) {
  const list = new Int16Array(6);
  list.set([9, 8, 7, 6, 5, 4]);
  let turns = 0;
  do {
    at++;
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
function resized(limit, at) {
  const buffer = new ArrayBuffer(8, { maxByteLength: 64 });
  const list = new Uint8Array(buffer);
  list.set([9, 8, 7, 6, 5, 4, 3, 2]);
  let turns = 0;
  do {
    at++;
    if (turns === 2) buffer.resize(5);
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at + ":" + list.length;
}
function smallRange(limit) {
  const list = new Uint8Array([4, 3, 9, 1]);
  let hits = 0;
  for (let i = 0; i < 12; i++) {
    let j = i & 7,
      turns = 0;
    do {
      j++;
      hits += 3;
    } while (list[j & 7] >= limit && ++turns !== 5);
    hits = (hits * 7 + j) % 1009;
  }
  return hits;
}
function grownLater(limit) {
  const buffer = new ArrayBuffer(2, { maxByteLength: 64 });
  const list = new Uint8Array(buffer);
  let turns = 0,
    at = 0;
  do {
    if (turns === 1) {
      buffer.resize(40);
      list.fill(7);
    }
    at++;
  } while (list[at | 0] >= limit && ++turns !== 30);
  return turns + ":" + at;
}
for (const limit of [0, 2, 3, 5, 100]) {
  const out = [smallRange(limit), grownLater(limit)];
  for (const at of [-1, 0, 2, 5, 9, -7])
    out.push(inResizable(limit, at), inPart(limit, at), inShared(limit, at), inFixed(limit, at), resized(limit, at));
  console.log(out.join(" "));
}
