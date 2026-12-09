import { measure } from "./harness.ts";

const enum Op {
  Set,
  Add,
  Times,
  And,
  Shift,
  Load,
  Store,
  JumpIfLess,
  Stop,
}

function run(code: Int32Array, memory: Int32Array): i32 {
  const r = new Int32Array(16);
  for (let pc = 0; ; pc += 4) {
    const a = code[pc + 1] & 15, b = code[pc + 2] & 15, c = code[pc + 3];
    switch (code[pc]) {
      case Op.Set:
        r[a] = c;
        break;
      case Op.Add:
        r[a] = r[b] + r[c & 15];
        break;
      case Op.Times:
        r[a] = Math.imul(r[b], r[c & 15]);
        break;
      case Op.And:
        r[a] = r[b] & c;
        break;
      case Op.Shift:
        r[a] = r[b] >>> c;
        break;
      case Op.Load:
        r[a] = memory[r[b]];
        break;
      case Op.Store:
        memory[r[b]] = r[a];
        break;
      case Op.JumpIfLess:
        if (r[a] < r[b]) pc = c - 4;
        break;
      default:
        return r[a];
    }
  }
}

const code = new Int32Array([
  ...[Op.Set, 0, 0, 0, Op.Set, 1, 0, 5000000, Op.Set, 2, 0, 1, Op.Set, 3, 0, 1103515245, Op.Set, 4, 0, 12345, Op.Set, 5, 0, 1, Op.Set, 8, 0, 0],
  ...[Op.Times, 5, 5, 3, Op.Add, 5, 5, 4, Op.Shift, 6, 5, 12, Op.And, 6, 6, 4095, Op.Load, 7, 6, 0, Op.Add, 8, 8, 7, Op.Store, 5, 6, 0, Op.Add, 0, 0, 2],
  ...[Op.JumpIfLess, 0, 1, 28, Op.Stop, 8, 0, 0],
]);
measure(8, () => run(code, new Int32Array(4096)));
