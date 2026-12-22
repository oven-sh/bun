const deep = +process.argv[2] || 12000;
const base = deep % 97;
type Leaf = { tag: string };
type Shelf = {
  f0: Leaf;
  f1: Leaf;
  f2: Leaf;
  f3: Leaf;
  f4: Leaf;
  f5: Leaf;
  f6: Leaf;
  f7: Leaf;
  f8: Leaf;
  f9: Leaf;
  f10: Leaf;
  f11: Leaf;
  f12: Leaf;
  f13: Leaf;
  f14: Leaf;
  f15: Leaf;
  f16: Leaf;
  f17: Leaf;
  f18: Leaf;
  f19: Leaf;
  f20: Leaf;
  f21: Leaf;
  f22: Leaf;
  f23: Leaf;
  f24: Leaf;
  f25: Leaf;
  f26: Leaf;
  f27: Leaf;
  f28: Leaf;
  f29: Leaf;
  f30: Leaf;
  f31: Leaf;
  f32: Leaf;
  f33: Leaf;
  f34: Leaf;
  f35: Leaf;
  f36: Leaf;
  f37: Leaf;
  f38: Leaf;
  f39: Leaf;
  f40: Leaf;
  f41: Leaf;
  f42: Leaf;
  f43: Leaf;
  f44: Leaf;
  f45: Leaf;
  f46: Leaf;
  f47: Leaf;
  f48: Leaf;
  f49: Leaf;
  f50: Leaf;
  f51: Leaf;
  f52: Leaf;
  f53: Leaf;
  f54: Leaf;
  f55: Leaf;
  f56: Leaf;
  f57: Leaf;
  f58: Leaf;
  f59: Leaf;
  f60: Leaf;
  f61: Leaf;
  f62: Leaf;
  f63: Leaf;
};
function leaf(i: number, turn: number): Leaf {
  if (i % 16 === 8) Bun.gc(true);
  return { tag: "leaf " + i + " of " + turn };
}
function make(turn: number): Shelf {
  return {
    f0: leaf(0, turn),
    f1: leaf(1, turn),
    f2: leaf(2, turn),
    f3: leaf(3, turn),
    f4: leaf(4, turn),
    f5: leaf(5, turn),
    f6: leaf(6, turn),
    f7: leaf(7, turn),
    f8: leaf(8, turn),
    f9: leaf(9, turn),
    f10: leaf(10, turn),
    f11: leaf(11, turn),
    f12: leaf(12, turn),
    f13: leaf(13, turn),
    f14: leaf(14, turn),
    f15: leaf(15, turn),
    f16: leaf(16, turn),
    f17: leaf(17, turn),
    f18: leaf(18, turn),
    f19: leaf(19, turn),
    f20: leaf(20, turn),
    f21: leaf(21, turn),
    f22: leaf(22, turn),
    f23: leaf(23, turn),
    f24: leaf(24, turn),
    f25: leaf(25, turn),
    f26: leaf(26, turn),
    f27: leaf(27, turn),
    f28: leaf(28, turn),
    f29: leaf(29, turn),
    f30: leaf(30, turn),
    f31: leaf(31, turn),
    f32: leaf(32, turn),
    f33: leaf(33, turn),
    f34: leaf(34, turn),
    f35: leaf(35, turn),
    f36: leaf(36, turn),
    f37: leaf(37, turn),
    f38: leaf(38, turn),
    f39: leaf(39, turn),
    f40: leaf(40, turn),
    f41: leaf(41, turn),
    f42: leaf(42, turn),
    f43: leaf(43, turn),
    f44: leaf(44, turn),
    f45: leaf(45, turn),
    f46: leaf(46, turn),
    f47: leaf(47, turn),
    f48: leaf(48, turn),
    f49: leaf(49, turn),
    f50: leaf(50, turn),
    f51: leaf(51, turn),
    f52: leaf(52, turn),
    f53: leaf(53, turn),
    f54: leaf(54, turn),
    f55: leaf(55, turn),
    f56: leaf(56, turn),
    f57: leaf(57, turn),
    f58: leaf(58, turn),
    f59: leaf(59, turn),
    f60: leaf(60, turn),
    f61: leaf(61, turn),
    f62: leaf(62, turn),
    f63: leaf(63, turn),
  };
}
let said = "";
for (let turn = 0; turn < (deep > 40 ? 40 : deep); turn++) {
  const shelf = make(turn);
  said = shelf.f0.tag + " | " + shelf.f7.tag + " | " + shelf.f8.tag + " | " + shelf.f63.tag;
}
console.log("SAID", said);
