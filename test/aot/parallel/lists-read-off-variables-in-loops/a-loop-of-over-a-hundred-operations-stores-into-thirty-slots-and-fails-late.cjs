"use strict";
function fill(d) {
  const o = {
    x0: 0,
    x1: 1,
    x2: 2,
    x3: 3,
    x4: 4,
    x5: 5,
    x6: 6,
    x7: 7,
    x8: 8,
    x9: 9,
    x10: 10,
    x11: 11,
    x12: 12,
    x13: 13,
    x14: 14,
    x15: 15,
    x16: 16,
    x17: 17,
    x18: 18,
    x19: 19,
    x20: 20,
    x21: 21,
    x22: 22,
    x23: 23,
    x24: 24,
    x25: 25,
    x26: 26,
    x27: 27,
    x28: 28,
    x29: 29,
  };
  for (let i = 0; i < d.length; i++) {
    o.x0 = (o.x0 + d[i]) | 0;
    o.x1 = (o.x1 + d[i]) | 0;
    o.x2 = (o.x2 + d[i]) | 0;
    o.x3 = (o.x3 + d[i]) | 0;
    o.x4 = (o.x4 + d[i]) | 0;
    o.x5 = (o.x5 + d[i]) | 0;
    o.x6 = (o.x6 + d[i]) | 0;
    o.x7 = (o.x7 + d[i]) | 0;
    o.x8 = (o.x8 + d[i]) | 0;
    o.x9 = (o.x9 + d[i]) | 0;
    o.x10 = (o.x10 + d[i]) | 0;
    o.x11 = (o.x11 + d[i]) | 0;
    o.x12 = (o.x12 + d[i]) | 0;
    o.x13 = (o.x13 + d[i]) | 0;
    o.x14 = (o.x14 + d[i]) | 0;
    o.x15 = (o.x15 + d[i]) | 0;
    o.x16 = (o.x16 + d[i]) | 0;
    o.x17 = (o.x17 + d[i]) | 0;
    o.x18 = (o.x18 + d[i]) | 0;
    o.x19 = (o.x19 + d[i]) | 0;
    o.x20 = (o.x20 + d[i]) | 0;
    o.x21 = (o.x21 + d[i]) | 0;
    o.x22 = (o.x22 + d[i]) | 0;
    o.x23 = (o.x23 + d[i]) | 0;
    o.x24 = (o.x24 + d[i]) | 0;
    o.x25 = (o.x25 + d[i]) | 0;
    o.x26 = (o.x26 + d[i]) | 0;
    o.x27 = (o.x27 + d[i]) | 0;
    o.x28 = (o.x28 + d[i]) | 0;
    o.x29 = (o.x29 + d[i]) | 0;
  }
  return Object.values(o).join();
}
const late = [
    1,
    2,
    3,
    {
      valueOf() {
        return 10;
      },
    },
    5,
  ],
  text = [1, 2, "3", 4],
  hole = [1, 2, , 4];
for (const d of [JSON.parse(process.argv[2] ?? "[1,2,3]"), late, text, hole, [0.5, 1.5], [2147483647, 1]])
  console.log("SAID", fill(d));
