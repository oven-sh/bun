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
function copy(n: Row, left: number): Row | null {
  return left === 0
    ? null
    : {
        f0: n.f0 | 0,
        f1: n.f1 | 0,
        f2: n.f2 | 0,
        f3: n.f3 | 0,
        f4: n.f4 | 0,
        f5: n.f5 | 0,
        f6: n.f6 | 0,
        f7: n.f7 | 0,
        f8: n.f8 | 0,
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
        f24: n.f24 | 0,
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
        f40: n.f40 | 0,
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
        f56: n.f56 | 0,
        f57: n.f57 | 0,
        f58: n.f58 | 0,
        f59: n.f59 | 0,
        f60: n.f60 | 0,
        f61: n.f61 | 0,
        f62: n.f62 | 0,
        f63: n.f63 | 0,
        next: copy(n.next!, left - 1),
      };
}
const deep = 12000;
let chain: Row | null = null;
for (let i = 0; i < deep; i++)
  chain = {
    f0: i + 0,
    f1: i + 1,
    f2: i + 2,
    f3: i + 3,
    f4: i + 4,
    f5: i + 5,
    f6: i + 6,
    f7: i + 7,
    f8: i + 8,
    f9: i + 9,
    f10: i + 10,
    f11: i + 11,
    f12: i + 12,
    f13: i + 13,
    f14: i + 14,
    f15: i + 15,
    f16: i + 16,
    f17: i + 17,
    f18: i + 18,
    f19: i + 19,
    f20: i + 20,
    f21: i + 21,
    f22: i + 22,
    f23: i + 23,
    f24: i + 24,
    f25: i + 25,
    f26: i + 26,
    f27: i + 27,
    f28: i + 28,
    f29: i + 29,
    f30: i + 30,
    f31: i + 31,
    f32: i + 32,
    f33: i + 33,
    f34: i + 34,
    f35: i + 35,
    f36: i + 36,
    f37: i + 37,
    f38: i + 38,
    f39: i + 39,
    f40: i + 40,
    f41: i + 41,
    f42: i + 42,
    f43: i + 43,
    f44: i + 44,
    f45: i + 45,
    f46: i + 46,
    f47: i + 47,
    f48: i + 48,
    f49: i + 49,
    f50: i + 50,
    f51: i + 51,
    f52: i + 52,
    f53: i + 53,
    f54: i + 54,
    f55: i + 55,
    f56: i + 56,
    f57: i + 57,
    f58: i + 58,
    f59: i + 59,
    f60: i + 60,
    f61: i + 61,
    f62: i + 62,
    f63: i + 63,
    next: chain,
  };
let count = 0,
  sum = 0;
for (let at = copy(chain!, deep); at; at = at.next) {
  count++;
  sum += at.f0 + at.f63;
}
console.log("SAID", count, sum);
