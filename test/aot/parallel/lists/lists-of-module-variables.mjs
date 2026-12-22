// Arrays that variables of a module hold: rows that loops read, store into and read again, rows replaced and shared, and a loop that runs before its array is there.
const log = [];
function early() {
  let sum = 0;
  for (let i = 0; i < 4; i++) {
    late[i][0] += i;
    sum += late[i][0];
  }
  return sum;
}
try {
  early();
} catch (error) {
  log.push("early " + error.name);
}
const g0 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x === 3 ? 0.5 : y);
  g0.push(row);
}
function run0(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    s += g0[j][k] - g0[k % 5][j];
    s += g0[j][k];
  }
  return s;
}
function sum0() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g0[y][x] * 8) % 1000003;
  return t;
}
log.push("c0 " + run0(24) + " " + run0(12) + " " + sum0());
log.push("d0 " + run0(30) + " " + sum0());
const g1 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x - y);
  g1.push(row);
}
function run1(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    if (g1[0][k] & 1) g1[0][k] = g1[0][k];
    g1[k % 5][j] = g1[k % 5][j] + 1;
  }
  return s;
}
function sum1() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g1[y][x] * 8) % 1000003;
  return t;
}
log.push("c1 " + run1(24) + " " + run1(12) + " " + sum1());
g1[4][2] = 2147483648;
log.push("d1 " + run1(30) + " " + sum1());
const g2 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(0);
  g2.push(row);
}
function run2(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g2[0][k] = (g2[0][k] * 2) | 0;
    const t = g2[j][k];
    g2[j][k] = g2[j][k];
    g2[j][k] = t;
  }
  return s;
}
function sum2() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g2[y][x] * 8) % 1000003;
  return t;
}
log.push("c2 " + run2(24) + " " + run2(12) + " " + sum2());
log.push("d2 " + run2(30) + " " + sum2());
const g3 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 1073741824));
function run3(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g3[j][k] < 2) {
      g3[j][k] += i;
      s++;
    } else s += g3[j][k];
  }
  return s;
}
function sum3() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g3[y][x] * 8) % 1000003;
  return t;
}
log.push("c3 " + run3(24) + " " + run3(12) + " " + sum3());
log.push("d3 " + run3(30) + " " + sum3());
const g4 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y === 1 ? -0 : x);
  g4.push(row);
}
function run4(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g4[j][(k + 1) % 6]--;
    g4[j][k] += i;
  }
  return s;
}
function sum4() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g4[y][x] * 8) % 1000003;
  return t;
}
log.push("c4 " + run4(24) + " " + run4(12) + " " + sum4());
g4[1] = [9, 8, 7, 6, 5, 4];
log.push("d4 " + run4(30) + " " + sum4());
const g5 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g5.push(row);
}
function run5(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    const t = g5[j][k];
    g5[j][k] = g5[j][k];
    g5[j][k] = t;
  }
  return s;
}
function sum5() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g5[y][x] * 8) % 1000003;
  return t;
}
log.push("c5 " + run5(24) + " " + run5(12) + " " + sum5());
g5[2] = g5[1];
log.push("d5 " + run5(30) + " " + sum5());
const g6 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run6(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g6[j][k] & 1) g6[j][k] = g6[j][k];
    if (g6[j][(k + 1) % 6] > (i & 1 ? 1 : -1)) g6[j][(k + 1) % 6] = g6[j][(k + 1) % 6] - j;
    else g6[j][(k + 1) % 6] = g6[j][(k + 1) % 6] + j;
    s += g6[j][k];
  }
  return s;
}
function sum6() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g6[y][x] * 8) % 1000003;
  return t;
}
log.push("c6 " + run6(24) + " " + run6(12) + " " + sum6());
log.push("d6 " + run6(30) + " " + sum6());
const g7 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 2 ? 1e12 : x)));
function run7(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g7[0][k] = g7[0][k] - i;
    s += g7[0][k];
    s += g7[j][k];
  }
  return s;
}
function sum7() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g7[y][x] * 8) % 1000003;
  return t;
}
log.push("c7 " + run7(24) + " " + run7(12) + " " + sum7());
g7[2] = g7[1];
log.push("d7 " + run7(30) + " " + sum7());
const g8 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 3 ? 4294967296 + x : 2)));
function run8(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g8[j][k] = Math.max(g8[j][k], 7);
    if (g8[j][k] > 1) g8[j][k] = g8[j][k] - 7;
  }
  return s;
}
function sum8() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g8[y][x] * 8) % 1000003;
  return t;
}
log.push("c8 " + run8(24) + " " + run8(12) + " " + sum8());
log.push("d8 " + run8(30) + " " + sum8());
const g9 = Array.from({ length: 5 }, (_, y) =>
  Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
);
function run9(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    if (g9[j][k] < 1073741824) {
      g9[j][k] += 2;
      s++;
    } else s += g9[j][k];
    if (g9[j][k] < k) {
      g9[j][k] += j;
      s++;
    } else s += g9[j][k];
  }
  return s;
}
function sum9() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g9[y][x] * 8) % 1000003;
  return t;
}
log.push("c9 " + run9(24) + " " + run9(12) + " " + sum9());
g9[3] = new Array(6).fill(2);
log.push("d9 " + run9(30) + " " + sum9());
const g10 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x - y);
  g10.push(row);
}
function run10(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g10[k % 5][j]--;
    g10[j][k] = 7;
  }
  return s;
}
function sum10() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g10[y][x] * 8) % 1000003;
  return t;
}
log.push("c10 " + run10(24) + " " + run10(12) + " " + sum10());
g10[4][2] = 0.5;
log.push("d10 " + run10(30) + " " + sum10());
const g11 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
function run11(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    const t = g11[j][k];
    g11[j][k] = g11[0][k];
    g11[0][k] = t;
    s += g11[j][k];
  }
  return s;
}
function sum11() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g11[y][x] * 8) % 1000003;
  return t;
}
log.push("c11 " + run11(24) + " " + run11(12) + " " + sum11());
g11[4][2] = 2147483648;
log.push("d11 " + run11(30) + " " + sum11());
const g12 = Array.from({ length: 5 }, (_, y) =>
  Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
);
function run12(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    if (g12[j][k] < 2) {
      g12[j][k] += 2;
      s++;
    } else s += g12[j][k];
    g12[j][k] = g12[j][k] - 4;
  }
  return s;
}
function sum12() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g12[y][x] * 8) % 1000003;
  return t;
}
log.push("c12 " + run12(24) + " " + run12(12) + " " + sum12());
g12[1] = [9, 8, 7, 6, 5, 4];
log.push("d12 " + run12(30) + " " + sum12());
const g13 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x));
function run13(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    s += g13[(j + 1) % 5][k];
    g13[k % 5][j] += 4;
    s += g13[(j + 1) % 5][k];
  }
  return s;
}
function sum13() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g13[y][x] * 8) % 1000003;
  return t;
}
log.push("c13 " + run13(24) + " " + run13(12) + " " + sum13());
log.push("d13 " + run13(30) + " " + sum13());
const g14 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y === 1 ? -0 : x);
  g14.push(row);
}
function run14(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    s += g14[j][(k + 1) % 6];
    g14[j][k] = g14[j][k];
  }
  return s;
}
function sum14() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g14[y][x] * 8) % 1000003;
  return t;
}
log.push("c14 " + run14(24) + " " + run14(12) + " " + sum14());
log.push("d14 " + run14(30) + " " + sum14());
const g15 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x * 1073741824);
  g15.push(row);
}
function run15(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g15[j][k] > (i & 1 ? 1 : -1)) g15[j][k] = g15[j][k] - 4;
    else g15[j][k] = g15[j][k] + 7;
    s += g15[j][(k + 1) % 6] - g15[j][(k + 1) % 6];
    s += g15[j][k];
  }
  return s;
}
function sum15() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g15[y][x] * 8) % 1000003;
  return t;
}
log.push("c15 " + run15(24) + " " + run15(12) + " " + sum15());
g15[2] = g15[1];
log.push("d15 " + run15(30) + " " + sum15());
const g16 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 3 ? 4294967296 + x : 2)));
function run16(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g16[j][k] = Math.max(g16[j][k], 0.5);
  }
  return s;
}
function sum16() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g16[y][x] * 8) % 1000003;
  return t;
}
log.push("c16 " + run16(24) + " " + run16(12) + " " + sum16());
g16[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d16 " + run16(30) + " " + sum16());
const g17 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x - y);
  g17.push(row);
}
function run17(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g17[0][k] = g17[0][k] + 3;
  }
  return s;
}
function sum17() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g17[y][x] * 8) % 1000003;
  return t;
}
log.push("c17 " + run17(24) + " " + run17(12) + " " + sum17());
g17[2] = g17[1];
log.push("d17 " + run17(30) + " " + sum17());
const g18 = Array.from({ length: 5 }, (_, y) =>
  Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
);
function run18(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g18[j][k] > 2) g18[j][k] = g18[j][k] - 1073741824;
    else g18[j][k] = g18[j][k] + k;
    g18[j][k] = g18[j][k] + 5;
    s += g18[0][k];
  }
  return s;
}
function sum18() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g18[y][x] * 8) % 1000003;
  return t;
}
log.push("c18 " + run18(24) + " " + run18(12) + " " + sum18());
g18[0][0] = -0;
log.push("d18 " + run18(30) + " " + sum18());
const g19 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 1 ? -0 : x)));
function run19(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    if (g19[j][k] > k) g19[j][k] = g19[j][k] - 1073741824;
    g19[j][k]++;
  }
  return s;
}
function sum19() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g19[y][x] * 8) % 1000003;
  return t;
}
log.push("c19 " + run19(24) + " " + run19(12) + " " + sum19());
g19[2] = g19[1];
log.push("d19 " + run19(30) + " " + sum19());
const g20 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g20.push(row);
}
function run20(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g20[j][k] = g20[j][k];
    s += g20[j][k];
    s += g20[j][(k + 1) % 6];
  }
  return s;
}
function sum20() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g20[y][x] * 8) % 1000003;
  return t;
}
log.push("c20 " + run20(24) + " " + run20(12) + " " + sum20());
log.push("d20 " + run20(30) + " " + sum20());
const g21 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x * 1073741824);
  g21.push(row);
}
function run21(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g21[j][(k + 1) % 6] = 7;
    s += g21[j][(k + 1) % 6];
    s += g21[j][(k + 1) % 6];
  }
  return s;
}
function sum21() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g21[y][x] * 8) % 1000003;
  return t;
}
log.push("c21 " + run21(24) + " " + run21(12) + " " + sum21());
log.push("d21 " + run21(30) + " " + sum21());
const g22 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y + 0.25);
  g22.push(row);
}
function run22(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g22[j][k]++;
    if (g22[j][k] < j) {
      g22[j][k] += 1;
      s++;
    } else s += g22[j][k];
  }
  return s;
}
function sum22() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g22[y][x] * 8) % 1000003;
  return t;
}
log.push("c22 " + run22(24) + " " + run22(12) + " " + sum22());
g22[1] = [9, 8, 7, 6, 5, 4];
log.push("d22 " + run22(30) + " " + sum22());
const g23 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g23.push(row);
}
function run23(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g23[j][k] > (i & 1 ? 1 : -1)) g23[j][k] = g23[j][k] - 2;
  }
  return s;
}
function sum23() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g23[y][x] * 8) % 1000003;
  return t;
}
log.push("c23 " + run23(24) + " " + run23(12) + " " + sum23());
log.push("d23 " + run23(30) + " " + sum23());
const g24 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y * 3 + x);
  g24.push(row);
}
function run24(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    s += g24[j][k];
    g24[j][(k + 1) % 6] = g24[j][(k + 1) % 6] + 1;
  }
  return s;
}
function sum24() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g24[y][x] * 8) % 1000003;
  return t;
}
log.push("c24 " + run24(24) + " " + run24(12) + " " + sum24());
g24[0][0] = -0;
log.push("d24 " + run24(30) + " " + sum24());
const g25 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x);
  g25.push(row);
}
function run25(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g25[0][k] = (g25[0][k] * 2) | 0;
    g25[j][k] = i & 1 ? 1 : -1;
    s += g25[j][k];
  }
  return s;
}
function sum25() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g25[y][x] * 8) % 1000003;
  return t;
}
log.push("c25 " + run25(24) + " " + run25(12) + " " + sum25());
g25[0][0] = -0;
log.push("d25 " + run25(30) + " " + sum25());
const g26 = Array.from({ length: 5 }, (_, y) =>
  Array.from({ length: 6 }, (_, x) => (x === 2 && y === 1 ? 2147483648 : x + y)),
);
function run26(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g26[0][k]++;
    if (g26[j][k] < -1) {
      g26[j][k] += k;
      s++;
    } else s += g26[j][k];
  }
  return s;
}
function sum26() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g26[y][x] * 8) % 1000003;
  return t;
}
log.push("c26 " + run26(24) + " " + run26(12) + " " + sum26());
g26[1] = [9, 8, 7, 6, 5, 4];
log.push("d26 " + run26(30) + " " + sum26());
const g27 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
function run27(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g27[j][k] = g27[j][k] + 4;
    if (g27[k % 5][j] < i) {
      g27[k % 5][j] += k;
      s++;
    } else s += g27[k % 5][j];
  }
  return s;
}
function sum27() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g27[y][x] * 8) % 1000003;
  return t;
}
log.push("c27 " + run27(24) + " " + run27(12) + " " + sum27());
g27[1] = [9, 8, 7, 6, 5, 4];
log.push("d27 " + run27(30) + " " + sum27());
const g28 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x === 3 ? 0.5 : y);
  g28.push(row);
}
function run28(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    if (g28[j][k] > j) g28[j][k] = g28[j][k] - 1;
    if (i === 7) g28[j] = [0.5, 1, 1, 1, 1, 1];
    s += g28[j][k];
  }
  return s;
}
function sum28() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g28[y][x] * 8) % 1000003;
  return t;
}
log.push("c28 " + run28(24) + " " + run28(12) + " " + sum28());
g28[4][2] = 2147483648;
log.push("d28 " + run28(30) + " " + sum28());
const g29 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
function run29(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g29[j][k] = g29[j][k] + j;
    if (g29[k % 5][j] & 1) g29[k % 5][j] = g29[j][k];
    s += g29[j][k];
  }
  return s;
}
function sum29() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g29[y][x] * 8) % 1000003;
  return t;
}
log.push("c29 " + run29(24) + " " + run29(12) + " " + sum29());
g29[3] = new Array(6).fill(2);
log.push("d29 " + run29(30) + " " + sum29());
const g30 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run30(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g30[j][k] = Math.max(g30[j][k], 4);
    g30[j][k] = g30[j][k];
    s += g30[j][k];
  }
  return s;
}
function sum30() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g30[y][x] * 8) % 1000003;
  return t;
}
log.push("c30 " + run30(24) + " " + run30(12) + " " + sum30());
g30[2] = g30[1];
log.push("d30 " + run30(30) + " " + sum30());
const g31 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y === 2 ? 1e12 : x);
  g31.push(row);
}
function run31(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    const t = g31[j][k];
    g31[j][k] = g31[j][k];
    g31[j][k] = t;
    s += g31[j][k];
    s += g31[j][k];
  }
  return s;
}
function sum31() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g31[y][x] * 8) % 1000003;
  return t;
}
log.push("c31 " + run31(24) + " " + run31(12) + " " + sum31());
log.push("d31 " + run31(30) + " " + sum31());
const g32 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 1073741824));
function run32(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g32[j][k] = i;
    s += g32[j][k];
    s += g32[k % 5][j];
  }
  return s;
}
function sum32() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g32[y][x] * 8) % 1000003;
  return t;
}
log.push("c32 " + run32(24) + " " + run32(12) + " " + sum32());
g32[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d32 " + run32(30) + " " + sum32());
const g33 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run33(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g33[0][k] = g33[0][k] - (i & 1 ? 1 : -1);
    if (g33[j][k] === 4) s++;
  }
  return s;
}
function sum33() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g33[y][x] * 8) % 1000003;
  return t;
}
log.push("c33 " + run33(24) + " " + run33(12) + " " + sum33());
g33[0][0] = -0;
log.push("d33 " + run33(30) + " " + sum33());
const g34 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y * 3 + x));
function run34(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g34[j][k] & 1) g34[j][k] = g34[j][k];
    if (g34[j][(k + 1) % 6] & 1) g34[j][(k + 1) % 6] = g34[j][(k + 1) % 6];
    s += g34[j][k];
  }
  return s;
}
function sum34() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g34[y][x] * 8) % 1000003;
  return t;
}
log.push("c34 " + run34(24) + " " + run34(12) + " " + sum34());
g34[0][0] = -0;
log.push("d34 " + run34(30) + " " + sum34());
const g35 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x / 3);
  g35.push(row);
}
function run35(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g35[j][k] = (g35[j][k] * 2) | 0;
    g35[j][k]++;
  }
  return s;
}
function sum35() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g35[y][x] * 8) % 1000003;
  return t;
}
log.push("c35 " + run35(24) + " " + run35(12) + " " + sum35());
g35[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d35 " + run35(30) + " " + sum35());
const g36 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
function run36(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g36[j][k] = g36[j][k] - 5;
    g36[0][k]++;
    s += g36[j][k];
  }
  return s;
}
function sum36() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g36[y][x] * 8) % 1000003;
  return t;
}
log.push("c36 " + run36(24) + " " + run36(12) + " " + sum36());
log.push("d36 " + run36(30) + " " + sum36());
const g37 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run37(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (i === 7) g37[j] = g37[0];
    if (g37[j][k] & 1) g37[j][k] = g37[(j + 1) % 5][k];
  }
  return s;
}
function sum37() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g37[y][x] * 8) % 1000003;
  return t;
}
log.push("c37 " + run37(24) + " " + run37(12) + " " + sum37());
g37[3] = new Array(6).fill(2);
log.push("d37 " + run37(30) + " " + sum37());
const g38 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
function run38(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g38[0][k] = g38[(j + 1) % 5][k] - 1073741824;
    s += g38[(j + 1) % 5][k];
  }
  return s;
}
function sum38() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g38[y][x] * 8) % 1000003;
  return t;
}
log.push("c38 " + run38(24) + " " + run38(12) + " " + sum38());
log.push("d38 " + run38(30) + " " + sum38());
const g39 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y ^ x));
function run39(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g39[j][k] = g39[0][k];
    if (g39[j][k] === j) s++;
  }
  return s;
}
function sum39() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g39[y][x] * 8) % 1000003;
  return t;
}
log.push("c39 " + run39(24) + " " + run39(12) + " " + sum39());
g39[2] = g39[1];
log.push("d39 " + run39(30) + " " + sum39());
const g40 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run40(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    s += g40[k % 5][j];
    g40[j][k] = k;
  }
  return s;
}
function sum40() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g40[y][x] * 8) % 1000003;
  return t;
}
log.push("c40 " + run40(24) + " " + run40(12) + " " + sum40());
g40[1] = [9, 8, 7, 6, 5, 4];
log.push("d40 " + run40(30) + " " + sum40());
const g41 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x);
  g41.push(row);
}
function run41(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g41[j][k] < 4) {
      g41[j][k] += 5;
      s++;
    } else s += g41[j][k];
    if (g41[k % 5][j] === -1) s++;
  }
  return s;
}
function sum41() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g41[y][x] * 8) % 1000003;
  return t;
}
log.push("c41 " + run41(24) + " " + run41(12) + " " + sum41());
log.push("d41 " + run41(30) + " " + sum41());
const g42 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y & 1 ? x * 0.5 : x)));
function run42(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    if (g42[j][k] > k) g42[j][k] = g42[j][k] - 5;
    else g42[j][k] = g42[j][k] + (i & 1 ? 1 : -1);
    g42[j][k] += 3;
  }
  return s;
}
function sum42() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g42[y][x] * 8) % 1000003;
  return t;
}
log.push("c42 " + run42(24) + " " + run42(12) + " " + sum42());
g42[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d42 " + run42(30) + " " + sum42());
const g43 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
function run43(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g43[j][k] = 2;
    if (g43[j][(k + 1) % 6] === 2) s++;
    s += g43[j][k];
  }
  return s;
}
function sum43() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g43[y][x] * 8) % 1000003;
  return t;
}
log.push("c43 " + run43(24) + " " + run43(12) + " " + sum43());
g43[4][2] = 0.5;
log.push("d43 " + run43(30) + " " + sum43());
const g44 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y & 1 ? x * 0.5 : x)));
function run44(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g44[j][k] = 1073741824;
  }
  return s;
}
function sum44() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g44[y][x] * 8) % 1000003;
  return t;
}
log.push("c44 " + run44(24) + " " + run44(12) + " " + sum44());
log.push("d44 " + run44(30) + " " + sum44());
const g45 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 3 ? 4294967296 + x : 2)));
function run45(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g45[(j + 1) % 5][k] += 1;
    s += g45[j][k];
  }
  return s;
}
function sum45() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g45[y][x] * 8) % 1000003;
  return t;
}
log.push("c45 " + run45(24) + " " + run45(12) + " " + sum45());
log.push("d45 " + run45(30) + " " + sum45());
const g46 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g46.push(row);
}
function run46(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g46[j][k] = 4;
    g46[k % 5][j]--;
  }
  return s;
}
function sum46() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g46[y][x] * 8) % 1000003;
  return t;
}
log.push("c46 " + run46(24) + " " + run46(12) + " " + sum46());
log.push("d46 " + run46(30) + " " + sum46());
const g47 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x * 0.5);
  g47.push(row);
}
function run47(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g47[j][k] & 1) g47[j][k] = g47[j][k];
    s += g47[j][k];
  }
  return s;
}
function sum47() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g47[y][x] * 8) % 1000003;
  return t;
}
log.push("c47 " + run47(24) + " " + run47(12) + " " + sum47());
g47[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d47 " + run47(30) + " " + sum47());
const g48 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
function run48(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g48[0][k] > 2) g48[0][k] = g48[0][k] - 3;
    s += g48[j][k];
  }
  return s;
}
function sum48() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g48[y][x] * 8) % 1000003;
  return t;
}
log.push("c48 " + run48(24) + " " + run48(12) + " " + sum48());
g48[3] = new Array(6).fill(2);
log.push("d48 " + run48(30) + " " + sum48());
const g49 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y & 1 ? x * 0.5 : x)));
function run49(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g49[j][k] > k) g49[j][k] = g49[j][k] - 5;
    g49[j][(k + 1) % 6] = 1073741824;
    s += g49[j][k];
  }
  return s;
}
function sum49() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g49[y][x] * 8) % 1000003;
  return t;
}
log.push("c49 " + run49(24) + " " + run49(12) + " " + sum49());
g49[4][2] = 2147483648;
log.push("d49 " + run49(30) + " " + sum49());
const g50 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 0.5));
function run50(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    if (g50[j][k] & 1) g50[j][k] = g50[j][k];
    g50[j][k]++;
    s += g50[j][k];
  }
  return s;
}
function sum50() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g50[y][x] * 8) % 1000003;
  return t;
}
log.push("c50 " + run50(24) + " " + run50(12) + " " + sum50());
g50[4][2] = 2147483648;
log.push("d50 " + run50(30) + " " + sum50());
const g51 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x - y);
  g51.push(row);
}
function run51(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g51[j][k] === -1) s++;
    g51[k % 5][j]--;
    s += g51[(j + 1) % 5][k];
  }
  return s;
}
function sum51() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g51[y][x] * 8) % 1000003;
  return t;
}
log.push("c51 " + run51(24) + " " + run51(12) + " " + sum51());
g51[1] = [9, 8, 7, 6, 5, 4];
log.push("d51 " + run51(30) + " " + sum51());
const g52 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => y + 0.25));
function run52(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g52[j][k]++;
    s += g52[j][k];
    s += g52[0][k];
  }
  return s;
}
function sum52() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g52[y][x] * 8) % 1000003;
  return t;
}
log.push("c52 " + run52(24) + " " + run52(12) + " " + sum52());
g52[1] = [9, 8, 7, 6, 5, 4];
log.push("d52 " + run52(30) + " " + sum52());
const g53 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y * 3 + x);
  g53.push(row);
}
function run53(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g53[(j + 1) % 5][k]--;
    s += g53[j][k];
    s += g53[j][k];
  }
  return s;
}
function sum53() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g53[y][x] * 8) % 1000003;
  return t;
}
log.push("c53 " + run53(24) + " " + run53(12) + " " + sum53());
g53[4][2] = 2147483648;
log.push("d53 " + run53(30) + " " + sum53());
const g54 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 7));
function run54(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g54[k % 5][j] = g54[k % 5][j] + 2;
    g54[0][k] = g54[j][(k + 1) % 6];
    s += g54[j][(k + 1) % 6];
  }
  return s;
}
function sum54() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g54[y][x] * 8) % 1000003;
  return t;
}
log.push("c54 " + run54(24) + " " + run54(12) + " " + sum54());
g54[4][2] = 0.5;
log.push("d54 " + run54(30) + " " + sum54());
const g55 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x === 2 && y === 1 ? 2147483648 : x + y);
  g55.push(row);
}
function run55(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g55[j][k] = 1;
    s += g55[j][k];
    s += g55[(j + 1) % 5][k];
  }
  return s;
}
function sum55() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g55[y][x] * 8) % 1000003;
  return t;
}
log.push("c55 " + run55(24) + " " + run55(12) + " " + sum55());
g55[3] = new Array(6).fill(2);
log.push("d55 " + run55(30) + " " + sum55());
const g56 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 1073741824));
function run56(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g56[j][(k + 1) % 6] = 2;
    g56[j][(k + 1) % 6] = g56[j][(k + 1) % 6] + -1;
  }
  return s;
}
function sum56() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g56[y][x] * 8) % 1000003;
  return t;
}
log.push("c56 " + run56(24) + " " + run56(12) + " " + sum56());
log.push("d56 " + run56(30) + " " + sum56());
const g57 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 3 ? 4294967296 + x : 2)));
function run57(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g57[j][k] > i) g57[j][k] = g57[j][k] - 2;
  }
  return s;
}
function sum57() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g57[y][x] * 8) % 1000003;
  return t;
}
log.push("c57 " + run57(24) + " " + run57(12) + " " + sum57());
log.push("d57 " + run57(30) + " " + sum57());
const g58 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x * 1073741824));
function run58(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    if (g58[0][k] & 1) g58[0][k] = g58[0][k];
    g58[j][k]--;
    s += g58[j][k];
  }
  return s;
}
function sum58() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g58[y][x] * 8) % 1000003;
  return t;
}
log.push("c58 " + run58(24) + " " + run58(12) + " " + sum58());
g58[4][2] = 2147483648;
log.push("d58 " + run58(30) + " " + sum58());
const g59 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => 0));
function run59(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g59[0][k] = Math.max(g59[0][k], i);
    g59[j][k] = Math.max(g59[j][k], 2);
    s += g59[j][k];
  }
  return s;
}
function sum59() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g59[y][x] * 8) % 1000003;
  return t;
}
log.push("c59 " + run59(24) + " " + run59(12) + " " + sum59());
log.push("d59 " + run59(30) + " " + sum59());
const g60 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g60.push(row);
}
function run60(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    s += g60[j][k];
    s += g60[0][k];
  }
  return s;
}
function sum60() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g60[y][x] * 8) % 1000003;
  return t;
}
log.push("c60 " + run60(24) + " " + run60(12) + " " + sum60());
g60[4][2] = 0.5;
log.push("d60 " + run60(30) + " " + sum60());
const g61 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x - y);
  g61.push(row);
}
function run61(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g61[j][k] = k;
    s += g61[j][k];
  }
  return s;
}
function sum61() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g61[y][x] * 8) % 1000003;
  return t;
}
log.push("c61 " + run61(24) + " " + run61(12) + " " + sum61());
log.push("d61 " + run61(30) + " " + sum61());
const g62 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(x);
  g62.push(row);
}
function run62(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5 + 3) % 6,
      j = (i * 3 + 3) % 5;
    g62[k % 5][j] = Math.max(g62[k % 5][j], 5);
    if (i === 7) g62[j] = [1, 2, 3, 4, 5, 6];
  }
  return s;
}
function sum62() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g62[y][x] * 8) % 1000003;
  return t;
}
log.push("c62 " + run62(24) + " " + run62(12) + " " + sum62());
g62[1] = [9, 8, 7, 6, 5, 4];
log.push("d62 " + run62(30) + " " + sum62());
const g63 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x - y));
function run63(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    s += g63[0][k];
    g63[j][k] = g63[j][k] + 1;
  }
  return s;
}
function sum63() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g63[y][x] * 8) % 1000003;
  return t;
}
log.push("c63 " + run63(24) + " " + run63(12) + " " + sum63());
g63[1] = [9, 8, 7, 6, 5, 4];
log.push("d63 " + run63(30) + " " + sum63());
const g64 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => x));
function run64(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    g64[j][k]++;
    g64[j][(k + 1) % 6] = g64[j][(k + 1) % 6] + 7;
  }
  return s;
}
function sum64() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g64[y][x] * 8) % 1000003;
  return t;
}
log.push("c64 " + run64(24) + " " + run64(12) + " " + sum64());
log.push("d64 " + run64(30) + " " + sum64());
const g65 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y * 3 + x);
  g65.push(row);
}
function run65(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g65[0][k] & 1) g65[0][k] = g65[0][k];
    g65[j][k] += 7;
    s += g65[j][k];
  }
  return s;
}
function sum65() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g65[y][x] * 8) % 1000003;
  return t;
}
log.push("c65 " + run65(24) + " " + run65(12) + " " + sum65());
log.push("d65 " + run65(30) + " " + sum65());
const g66 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y === 3 ? 4294967296 + x : 2);
  g66.push(row);
}
function run66(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = i % 6,
      j = ((i / 2) | 0) % 5;
    if (g66[k % 5][j] > 4) g66[k % 5][j] = g66[k % 5][j] - 3;
    s += g66[j][(k + 1) % 6];
  }
  return s;
}
function sum66() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g66[y][x] * 8) % 1000003;
  return t;
}
log.push("c66 " + run66(24) + " " + run66(12) + " " + sum66());
log.push("d66 " + run66(30) + " " + sum66());
const g67 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(7);
  g67.push(row);
}
function run67(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 5) & 3,
      j = (i * 3) & 3;
    g67[k % 5][j]++;
    s += g67[j][k];
  }
  return s;
}
function sum67() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g67[y][x] * 8) % 1000003;
  return t;
}
log.push("c67 " + run67(24) + " " + run67(12) + " " + sum67());
g67[1] = [1.5, 2.5, 3, 4, 5, 6];
log.push("d67 " + run67(30) + " " + sum67());
const g68 = Array.from({ length: 5 }, (_, y) => Array.from({ length: 6 }, (_, x) => (y === 2 ? 1e12 : x)));
function run68(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    g68[j][k] = g68[j][k] - (i & 1 ? 1 : -1);
    g68[0][k] = 2;
    s += g68[k % 5][j];
  }
  return s;
}
function sum68() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g68[y][x] * 8) % 1000003;
  return t;
}
log.push("c68 " + run68(24) + " " + run68(12) + " " + sum68());
g68[4][2] = 0.5;
log.push("d68 " + run68(30) + " " + sum68());
const g69 = [];
for (let y = 0; y < 5; y++) {
  const row = [];
  for (let x = 0; x < 6; x++) row.push(y === 3 ? 4294967296 + x : 2);
  g69.push(row);
}
function run69(n) {
  let s = 0;
  for (let i = 0; i < n; i++) {
    const k = (i * 7) % 6,
      j = (i * 2) % 5;
    s += g69[0][k] - g69[0][k];
    g69[0][k] = (g69[0][k] * 2) | 0;
    s += g69[j][(k + 1) % 6];
  }
  return s;
}
function sum69() {
  let t = 0;
  for (let y = 0; y < 5; y++) for (let x = 0; x < 6; x++) t = (t * 31 + g69[y][x] * 8) % 1000003;
  return t;
}
log.push("c69 " + run69(24) + " " + run69(12) + " " + sum69());
g69[4][2] = 0.5;
log.push("d69 " + run69(30) + " " + sum69());
const late = [[1], [2], [3], [4]];
log.push("late " + early() + " " + early() + " " + late.join());
let digest = 0;
for (const line of log) for (let i = 0; i < line.length; i++) digest = (Math.imul(digest, 31) + line.charCodeAt(i)) | 0;
if (process.argv[2] === "all") for (const line of log) console.log(line);
console.log(log.length, digest);
for (let i = 0; i < log.length; i += 17) console.log(log[i].slice(0, 160));
export {};
