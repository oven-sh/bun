// Four Int32Arrays are read under keys of a known range (`c + (x >>> 24)`, `c + (x & 255)`) and written under the counter, as the key schedule of Blowfish reads its S-boxes. Each view is asked once, in front of the loop, whether it holds its greatest position: no load in the loop tests the length.
// STATISTIC: TypedArrayBoundsChecksHoisted >= 4
function schedule(s0: Int32Array, s1: Int32Array, s2: Int32Array, s3: Int32Array): void {
  let L0 = 0, R0 = 0, L1 = 0, R1 = 0, L2 = 0, R2 = 0, L3 = 0, R3 = 0, t = 0;
  for (let i = 0; i < 1042; i += 2) {
    L0 ^= s0[0]; L1 ^= s1[0]; L2 ^= s2[0]; L3 ^= s3[0];
    R0 ^= (((((s0[18 + (L0 >>> 24)] + s0[274 + ((L0 >>> 16) & 255)]) | 0) ^ s0[530 + ((L0 >>> 8) & 255)]) + s0[786 + (L0 & 255)]) | 0) ^ s0[1];
    R1 ^= (((((s1[18 + (L1 >>> 24)] + s1[274 + ((L1 >>> 16) & 255)]) | 0) ^ s1[530 + ((L1 >>> 8) & 255)]) + s1[786 + (L1 & 255)]) | 0) ^ s1[1];
    R2 ^= (((((s2[18 + (L2 >>> 24)] + s2[274 + ((L2 >>> 16) & 255)]) | 0) ^ s2[530 + ((L2 >>> 8) & 255)]) + s2[786 + (L2 & 255)]) | 0) ^ s2[1];
    R3 ^= (((((s3[18 + (L3 >>> 24)] + s3[274 + ((L3 >>> 16) & 255)]) | 0) ^ s3[530 + ((L3 >>> 8) & 255)]) + s3[786 + (L3 & 255)]) | 0) ^ s3[1];
    L0 ^= (((((s0[18 + (R0 >>> 24)] + s0[274 + ((R0 >>> 16) & 255)]) | 0) ^ s0[530 + ((R0 >>> 8) & 255)]) + s0[786 + (R0 & 255)]) | 0) ^ s0[2];
    L1 ^= (((((s1[18 + (R1 >>> 24)] + s1[274 + ((R1 >>> 16) & 255)]) | 0) ^ s1[530 + ((R1 >>> 8) & 255)]) + s1[786 + (R1 & 255)]) | 0) ^ s1[2];
    L2 ^= (((((s2[18 + (R2 >>> 24)] + s2[274 + ((R2 >>> 16) & 255)]) | 0) ^ s2[530 + ((R2 >>> 8) & 255)]) + s2[786 + (R2 & 255)]) | 0) ^ s2[2];
    L3 ^= (((((s3[18 + (R3 >>> 24)] + s3[274 + ((R3 >>> 16) & 255)]) | 0) ^ s3[530 + ((R3 >>> 8) & 255)]) + s3[786 + (R3 & 255)]) | 0) ^ s3[2];
    t = L0; L0 = R0 ^ s0[17]; R0 = t; s0[i] = L0; s0[i + 1] = R0;
    t = L1; L1 = R1 ^ s1[17]; R1 = t; s1[i] = L1; s1[i + 1] = R1;
    t = L2; L2 = R2 ^ s2[17]; R2 = t; s2[i] = L2; s2[i + 1] = R2;
    t = L3; L3 = R3 ^ s3[17]; R3 = t; s3[i] = L3; s3[i + 1] = R3;
  }
}
function sumOf(view: Int32Array): number {
  let sum = 0;
  for (let i = 0; i < view.length; i++) sum = (Math.imul(sum, 31) + view[i]) | 0;
  return sum;
}
const tables = [0, 1, 2, 3].map(lane => new Int32Array(1042).map((_, i) => Math.imul(i + 1 + lane * 1042, 0x9e3779b1)));
for (let run = 0; run < 20; run++) schedule(tables[0], tables[1], tables[2], tables[3]);
console.log(tables.map(sumOf).join(" "));
// The same four tables in another order, and one table in all four places.
schedule(tables[3], tables[2], tables[1], tables[0]);
schedule(tables[1], tables[1], tables[1], tables[1]);
console.log(tables.map(sumOf).join(" "));
