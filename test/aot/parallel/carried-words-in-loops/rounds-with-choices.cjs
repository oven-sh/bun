// Rounds whose iterations choose: words joined of two arms, stores of the counter and of what is stored elsewhere, rings that some iterations store into, iterations that always leave, eight iterations and fewer.
"use strict";
function fill(n, f) {
  const a = [];
  for (let i = 0; i < n; i++) a.push(f(i));
  return a;
}
const word = i => Math.imul(i + 1, 0x9e3779b9) | 0;
function joined(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3],
    E = s[4];
  for (let i = 0; i < 64; i++) {
    let z;
    if (A & 1) z = w[i & 15];
    else z = k[i];
    const t = (((A << 5) ^ (A >>> 27) ^ (B >>> 3)) + z + E + ((A & B) ^ (C & (A ^ B))) + k[i & 31]) | 0;
    E = D;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, E];
}
function counters(w, k, s) {
  let A = s[0] | 0,
    B = s[1] | 0,
    C = s[2] | 0,
    D = s[3] | 0;
  for (let i = 0; i < 64; i++) {
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[i & 15] + D) | 0;
    w[i & 15] = i;
    k[i] = i;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, w, k];
}
function moved(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3];
  for (let i = 0; i < 48; i++) {
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[(i + 1) & 15] + w[i & 15] + D) | 0;
    w[i & 15] = k[i];
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, w];
}
function some(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3];
  for (let i = 0; i < 64; i++) {
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[(i + 14) & 15] + w[i & 15] + D + k[i]) | 0;
    if (t & 1) w[i & 15] = t;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, w];
}
function leaving(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3],
    kept = -1;
  for (let i = 0; i < 64; i++) {
    if ((i & 15) === 13) {
      kept = [A, B, C, D, i];
      if (i > 40) break;
    }
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[i & 15] + D) | 0;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, kept];
}
function eight(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3];
  for (let i = 0; i < 8; i++) {
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[i & 15] + D + k[i & 63]) | 0;
    w[i & 15] = k[i];
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, w];
}
function rings(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3];
  for (let i = 0; i < 64; i++) {
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[i & 15] + w[(i + 3) & 7] + w[i & 31] + D) | 0;
    w[i & 7] = t;
    w[(i + 5) & 15] = t ^ i;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return [A, B, C, D, w];
}
function throwing(w, k, s) {
  let A = s[0],
    B = s[1],
    C = s[2],
    D = s[3];
  for (let i = 0; i < 32; i++) {
    if (i === 21) throw new Error([A, B, C, D].join());
    const t = (((A << 7) ^ (A >>> 25) ^ (B >>> 2) ^ (C << 3)) + w[i & 15] + D) | 0;
    D = C;
    C = B;
    B = A;
    A = t;
  }
  return 0;
}
function boxed(f) {
  const a = fill(64, word);
  a[63] = {};
  f(a);
  return a;
}
const states = [
  () => fill(8, word),
  () => fill(8, i => word(i) >>> 0),
  () => fill(8, i => i * 1.5),
  () => fill(8, i => 1099511627776 + i),
  () => [1, 2],
  () => fill(8, i => (i & 1 ? "7" : i)),
  () => new Int32Array(fill(8, word)),
];
const blocks = [
  () => fill(16, word),
  () => {
    const a = fill(16, word);
    a[9] = 1099511627776 + 5;
    return a;
  },
  () => {
    const a = fill(16, word);
    delete a[3];
    return a;
  },
  () => new Uint32Array(fill(16, word)),
  () => fill(16, i => i / 2),
  () => fill(5, word),
  () => {
    const a = fill(16, word);
    a[6] = "x";
    return a;
  },
  () => boxed(a => {}),
  () =>
    boxed(a => {
      a[9] = 1099511627776 + 2147483648;
      a[2] = -4294967299;
    }),
  () =>
    boxed(a => {
      delete a[11];
    }),
];
const tables = [
  () => fill(64, i => word(i * 3)),
  () => {
    const a = fill(64, word);
    a[20] = 4294967301;
    return a;
  },
  () => fill(64, i => i * 1.25),
  () => new Int32Array(fill(64, word)),
];
function show(f) {
  try {
    return JSON.stringify(f());
  } catch (error) {
    return error.message;
  }
}
for (const f of [joined, counters, moved, some, leaving, eight, rings, throwing])
  for (const s of states)
    for (const w of blocks) {
      let h = 0,
        text = "";
      for (const k of tables)
        for (let turn = 0; turn < 3; turn++)
          text +=
            show(() => f(w(), k(), s())) +
            show(() => {
              const own = k();
              return f(own, own, s());
            });
      for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
      console.log(f.name, h, text.length, text.slice(0, 60));
    }
