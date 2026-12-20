// The program tests the length of each view itself and throws where one is too short. The loop behind that test is still asked in front for the greatest position of each view, and no load in it tests the length.
// STATISTIC: TypedArrayBoundsChecksHoisted >= 2
function schedule(s0: Int32Array, s1: Int32Array): number {
  if (s0.length < 1042 || s1.length < 1042) throw new RangeError("tables");
  let L0 = 0, R0 = 0, L1 = 0, R1 = 0, t = 0;
  for (let i = 0; i < 1042; i += 2) {
    L0 ^= s0[0]; L1 ^= s1[0];
    R0 ^= (((((s0[18 + (L0 >>> 24)] + s0[274 + ((L0 >>> 16) & 255)]) | 0) ^ s0[530 + ((L0 >>> 8) & 255)]) + s0[786 + (L0 & 255)]) | 0) ^ s0[1];
    R1 ^= (((((s1[18 + (L1 >>> 24)] + s1[274 + ((L1 >>> 16) & 255)]) | 0) ^ s1[530 + ((L1 >>> 8) & 255)]) + s1[786 + (L1 & 255)]) | 0) ^ s1[1];
    t = L0; L0 = R0 ^ s0[17]; R0 = t; s0[i] = L0; s0[i + 1] = R0;
    t = L1; L1 = R1 ^ s1[17]; R1 = t; s1[i] = L1; s1[i + 1] = R1;
  }
  return L0 ^ R0 ^ L1 ^ R1;
}
const tables = [0, 1].map(lane => new Int32Array(1042).map((_, i) => Math.imul(i + 1 + lane * 1042, 0x9e3779b1)));
let sum = 0;
for (let run = 0; run < 20; run++) sum ^= schedule(tables[0], tables[1]);
console.log(sum, tables[0][5], tables[1][1041]);
try {
  schedule(tables[0], new Int32Array(1041));
} catch (error) {
  console.log(error instanceof RangeError, (error as Error).message);
}
