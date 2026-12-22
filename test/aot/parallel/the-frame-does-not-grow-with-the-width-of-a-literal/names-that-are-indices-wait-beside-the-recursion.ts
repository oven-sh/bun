const deep = +process.argv[2] || 12000;
const base = deep % 97;
type Row = { [index: number]: number; next: Row | null };
function copy(seed: number, left: number): Row | null {
  return left === 0
    ? null
    : {
        0: (seed + 0) | 0,
        1: (seed + 1) | 0,
        2: (seed + 2) | 0,
        3: (seed + 3) | 0,
        4: (seed + 4) | 0,
        5: (seed + 5) | 0,
        6: (seed + 6) | 0,
        7: (seed + 7) | 0,
        8: (seed + 8) | 0,
        9: (seed + 9) | 0,
        10: (seed + 10) | 0,
        11: (seed + 11) | 0,
        12: (seed + 12) | 0,
        13: (seed + 13) | 0,
        14: (seed + 14) | 0,
        15: (seed + 15) | 0,
        16: (seed + 16) | 0,
        17: (seed + 17) | 0,
        18: (seed + 18) | 0,
        19: (seed + 19) | 0,
        20: (seed + 20) | 0,
        21: (seed + 21) | 0,
        22: (seed + 22) | 0,
        23: (seed + 23) | 0,
        24: (seed + 24) | 0,
        25: (seed + 25) | 0,
        26: (seed + 26) | 0,
        27: (seed + 27) | 0,
        28: (seed + 28) | 0,
        29: (seed + 29) | 0,
        30: (seed + 30) | 0,
        31: (seed + 31) | 0,
        32: (seed + 32) | 0,
        33: (seed + 33) | 0,
        34: (seed + 34) | 0,
        35: (seed + 35) | 0,
        36: (seed + 36) | 0,
        37: (seed + 37) | 0,
        38: (seed + 38) | 0,
        39: (seed + 39) | 0,
        40: (seed + 40) | 0,
        41: (seed + 41) | 0,
        42: (seed + 42) | 0,
        43: (seed + 43) | 0,
        44: (seed + 44) | 0,
        45: (seed + 45) | 0,
        46: (seed + 46) | 0,
        47: (seed + 47) | 0,
        48: (seed + 48) | 0,
        49: (seed + 49) | 0,
        50: (seed + 50) | 0,
        51: (seed + 51) | 0,
        52: (seed + 52) | 0,
        53: (seed + 53) | 0,
        54: (seed + 54) | 0,
        55: (seed + 55) | 0,
        56: (seed + 56) | 0,
        57: (seed + 57) | 0,
        58: (seed + 58) | 0,
        59: (seed + 59) | 0,
        60: (seed + 60) | 0,
        61: (seed + 61) | 0,
        62: (seed + 62) | 0,
        63: (seed + 63) | 0,
        next: copy(seed + 1, left - 1),
      };
}
const made = copy(base, deep);
let count = 0,
  sum = 0;
for (let at = made; at; at = at.next) {
  count++;
  sum += at[0] + at[63];
}
console.log("SAID", count, sum);
