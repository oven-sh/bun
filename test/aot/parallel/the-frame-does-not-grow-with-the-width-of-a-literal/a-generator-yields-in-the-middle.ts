const deep = +process.argv[2] || 12000;
const base = deep % 97;
type Row = {
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  f5: number;
  f6: number;
  f7: number;
  f8: number;
  f9: number;
  f10: number;
  f11: number;
  f12: number;
  f13: number;
  f14: number;
  f15: number;
  f16: number;
  f17: number;
  f18: number;
  f19: number;
  f20: number;
  f21: number;
  f22: number;
  f23: number;
  f24: number;
  f25: number;
  f26: number;
  f27: number;
  f28: number;
  f29: number;
  f30: number;
  f31: number;
  f32: number;
  f33: number;
  f34: number;
  f35: number;
  f36: number;
  f37: number;
  f38: number;
  f39: number;
  f40: number;
  f41: number;
  f42: number;
  f43: number;
  f44: number;
  f45: number;
  f46: number;
  f47: number;
  f48: number;
  f49: number;
  f50: number;
  f51: number;
  f52: number;
  f53: number;
  f54: number;
  f55: number;
  f56: number;
  f57: number;
  f58: number;
  f59: number;
  f60: number;
  f61: number;
  f62: number;
  f63: number;
  next: Row | null;
};
const node: Row = {
  f0: base + 0,
  f1: base + 1,
  f2: base + 2,
  f3: base + 3,
  f4: base + 4,
  f5: base + 5,
  f6: base + 6,
  f7: base + 7,
  f8: base + 8,
  f9: base + 9,
  f10: base + 10,
  f11: base + 11,
  f12: base + 12,
  f13: base + 13,
  f14: base + 14,
  f15: base + 15,
  f16: base + 16,
  f17: base + 17,
  f18: base + 18,
  f19: base + 19,
  f20: base + 20,
  f21: base + 21,
  f22: base + 22,
  f23: base + 23,
  f24: base + 24,
  f25: base + 25,
  f26: base + 26,
  f27: base + 27,
  f28: base + 28,
  f29: base + 29,
  f30: base + 30,
  f31: base + 31,
  f32: base + 32,
  f33: base + 33,
  f34: base + 34,
  f35: base + 35,
  f36: base + 36,
  f37: base + 37,
  f38: base + 38,
  f39: base + 39,
  f40: base + 40,
  f41: base + 41,
  f42: base + 42,
  f43: base + 43,
  f44: base + 44,
  f45: base + 45,
  f46: base + 46,
  f47: base + 47,
  f48: base + 48,
  f49: base + 49,
  f50: base + 50,
  f51: base + 51,
  f52: base + 52,
  f53: base + 53,
  f54: base + 54,
  f55: base + 55,
  f56: base + 56,
  f57: base + 57,
  f58: base + 58,
  f59: base + 59,
  f60: base + 60,
  f61: base + 61,
  f62: base + 62,
  f63: base + 63,
  next: null,
};
node.next = node;
function* make(n: Row): Generator<number, Row, number> {
  return {
    f0: n.f0 | 0,
    f1: n.f1 | 0,
    f2: n.f2 | 0,
    f3: n.f3 | 0,
    f4: n.f4 | 0,
    f5: n.f5 | 0,
    f6: n.f6 | 0,
    f7: n.f7 | 0,
    f8: yield 8,
    f9: n.f9 | 0,
    f10: n.f10 | 0,
    f11: n.f11 | 0,
    f12: n.f12 | 0,
    f13: n.f13 | 0,
    f14: n.f14 | 0,
    f15: n.f15 | 0,
    f16: n.f16 | 0,
    f17: n.f17 | 0,
    f18: n.f18 | 0,
    f19: n.f19 | 0,
    f20: n.f20 | 0,
    f21: n.f21 | 0,
    f22: n.f22 | 0,
    f23: n.f23 | 0,
    f24: yield 24,
    f25: n.f25 | 0,
    f26: n.f26 | 0,
    f27: n.f27 | 0,
    f28: n.f28 | 0,
    f29: n.f29 | 0,
    f30: n.f30 | 0,
    f31: n.f31 | 0,
    f32: n.f32 | 0,
    f33: n.f33 | 0,
    f34: n.f34 | 0,
    f35: n.f35 | 0,
    f36: n.f36 | 0,
    f37: n.f37 | 0,
    f38: n.f38 | 0,
    f39: n.f39 | 0,
    f40: yield 40,
    f41: n.f41 | 0,
    f42: n.f42 | 0,
    f43: n.f43 | 0,
    f44: n.f44 | 0,
    f45: n.f45 | 0,
    f46: n.f46 | 0,
    f47: n.f47 | 0,
    f48: n.f48 | 0,
    f49: n.f49 | 0,
    f50: n.f50 | 0,
    f51: n.f51 | 0,
    f52: n.f52 | 0,
    f53: n.f53 | 0,
    f54: n.f54 | 0,
    f55: n.f55 | 0,
    f56: yield 56,
    f57: n.f57 | 0,
    f58: n.f58 | 0,
    f59: n.f59 | 0,
    f60: n.f60 | 0,
    f61: n.f61 | 0,
    f62: n.f62 | 0,
    f63: n.f63 | 0,
    next: null,
  };
}
let total = 0;
for (let turn = 0; turn < (deep > 2000 ? 2000 : deep); turn++) {
  const it = make(node);
  let step = it.next(0);
  while (!step.done) step = it.next((step.value as number) * 2);
  const row = step.value as Row;
  total = (total + row.f8 + row.f24 + row.f40 + row.f56 + row.f63) | 0;
}
console.log("SAID", total);
