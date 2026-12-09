import { measure } from "./harness.ts";

abstract class Expr {
  abstract evaluate(slots: Int32Array): i32;
}
class Literal extends Expr {
  constructor(readonly value: i32) {
    super();
  }
  evaluate(slots: Int32Array): i32 {
    return this.value;
  }
}
class Name extends Expr {
  constructor(readonly slot: u8) {
    super();
  }
  evaluate(slots: Int32Array): i32 {
    return slots[this.slot];
  }
}
class Negate extends Expr {
  constructor(readonly of: Expr) {
    super();
  }
  evaluate(slots: Int32Array): i32 {
    return -this.of.evaluate(slots) | 0;
  }
}
abstract class Binary extends Expr {
  constructor(
    readonly left: Expr,
    readonly right: Expr,
  ) {
    super();
  }
}
class Add extends Binary {
  evaluate(slots: Int32Array): i32 {
    return (this.left.evaluate(slots) + this.right.evaluate(slots)) | 0;
  }
}
class Times extends Binary {
  evaluate(slots: Int32Array): i32 {
    return Math.imul(this.left.evaluate(slots), this.right.evaluate(slots));
  }
}
class Less extends Binary {
  evaluate(slots: Int32Array): i32 {
    return this.left.evaluate(slots) < this.right.evaluate(slots) ? 1 : 0;
  }
}

let x: i32 = 1;
function build(depth: i32): Expr {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  const r = (x >>> 16) & 7;
  if (depth === 0) return r < 3 ? new Literal(r) : new Name(r);
  if (r === 0) return new Negate(build(depth - 1));
  const left = build(depth - 1), right = build(depth - 1);
  return r < 4 ? new Add(left, right) : r < 6 ? new Times(left, right) : new Less(left, right);
}

const tree = build(16), slots = new Int32Array(256);
measure(8, () => {
  let sum: i32 = 0;
  for (let i = 0; i < 300; i++) {
    slots[3 + (i % 5)] = i;
    sum = (sum + tree.evaluate(slots)) | 0;
  }
  return sum;
});
