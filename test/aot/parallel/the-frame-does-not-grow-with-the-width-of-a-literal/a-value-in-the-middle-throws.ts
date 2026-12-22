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
let seen = 0;
function note(x: number): number {
  seen++;
  return x;
}
function fail(x: number): number {
  if (x >= 0) throw new Error("in the middle " + seen);
  return x;
}
function make(n: Row): Row {
  return {
    f0: note(n.f0),
    f1: note(n.f1),
    f2: note(n.f2),
    f3: note(n.f3),
    f4: note(n.f4),
    f5: note(n.f5),
    f6: note(n.f6),
    f7: note(n.f7),
    f8: note(n.f8),
    f9: note(n.f9),
    f10: note(n.f10),
    f11: note(n.f11),
    f12: note(n.f12),
    f13: note(n.f13),
    f14: note(n.f14),
    f15: note(n.f15),
    f16: note(n.f16),
    f17: note(n.f17),
    f18: note(n.f18),
    f19: note(n.f19),
    f20: note(n.f20),
    f21: note(n.f21),
    f22: note(n.f22),
    f23: note(n.f23),
    f24: note(n.f24),
    f25: note(n.f25),
    f26: note(n.f26),
    f27: note(n.f27),
    f28: note(n.f28),
    f29: note(n.f29),
    f30: note(n.f30),
    f31: note(n.f31),
    f32: fail(n.f32),
    f33: note(n.f33),
    f34: note(n.f34),
    f35: note(n.f35),
    f36: note(n.f36),
    f37: note(n.f37),
    f38: note(n.f38),
    f39: note(n.f39),
    f40: note(n.f40),
    f41: note(n.f41),
    f42: note(n.f42),
    f43: note(n.f43),
    f44: note(n.f44),
    f45: note(n.f45),
    f46: note(n.f46),
    f47: note(n.f47),
    f48: note(n.f48),
    f49: note(n.f49),
    f50: note(n.f50),
    f51: note(n.f51),
    f52: note(n.f52),
    f53: note(n.f53),
    f54: note(n.f54),
    f55: note(n.f55),
    f56: note(n.f56),
    f57: note(n.f57),
    f58: note(n.f58),
    f59: note(n.f59),
    f60: note(n.f60),
    f61: note(n.f61),
    f62: note(n.f62),
    f63: note(n.f63),
    next: null,
  };
}
let said = "";
for (let turn = 0; turn < (deep > 50 ? 50 : deep); turn++) {
  seen = 0;
  try {
    make(node);
    said = "no throw";
  } catch (error) {
    said = (error as Error).message;
  }
}
console.log("SAID", said, seen);
