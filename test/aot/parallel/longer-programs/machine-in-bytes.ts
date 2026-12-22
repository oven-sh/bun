// A program that runs for a while: a stack machine over an Int32Array.
const enum Op {
  Push,
  Add,
  Mul,
  Sub,
  Dup,
  Swap,
  Jnz,
  Load,
  Store,
  Less,
  Halt,
  Mod,
}
function assemble(text: string): Int32Array {
  const labels: Record<string, number> = {};
  const words = text.split(/\s+/).filter(Boolean);
  let at = 0;
  for (const w of words)
    if (w.endsWith(":")) labels[w.slice(0, -1)] = at;
    else at++;
  const names: Record<string, Op> = {
    push: Op.Push,
    add: Op.Add,
    mul: Op.Mul,
    sub: Op.Sub,
    dup: Op.Dup,
    swap: Op.Swap,
    jnz: Op.Jnz,
    load: Op.Load,
    store: Op.Store,
    less: Op.Less,
    halt: Op.Halt,
    mod: Op.Mod,
  };
  return Int32Array.from(words.filter(w => !w.endsWith(":")).map(w => names[w] ?? labels[w] ?? Number(w)));
}
function run(code: Int32Array, limit = 1e7) {
  const stack: number[] = [],
    memory = new Float64Array(16);
  let pc = 0,
    steps = 0;
  for (;;) {
    if (++steps > limit) throw new RangeError("too long");
    switch (code[pc++]) {
      case Op.Push:
        stack.push(code[pc++]);
        break;
      case Op.Add: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(a + b);
        break;
      }
      case Op.Sub: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(a - b);
        break;
      }
      case Op.Mul: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(a * b);
        break;
      }
      case Op.Mod: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(a % b);
        break;
      }
      case Op.Less: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(a < b ? 1 : 0);
        break;
      }
      case Op.Dup:
        stack.push(stack[stack.length - 1]);
        break;
      case Op.Swap: {
        const b = stack.pop()!,
          a = stack.pop()!;
        stack.push(b, a);
        break;
      }
      case Op.Jnz: {
        const to = code[pc++];
        if (stack.pop()) pc = to;
        break;
      }
      case Op.Load:
        stack.push(memory[code[pc++]]);
        break;
      case Op.Store:
        memory[code[pc++]] = stack.pop()!;
        break;
      case Op.Halt:
        return { steps, memory: [...memory.slice(0, 4)], depth: stack.length };
      default:
        throw new SyntaxError("bad code at " + (pc - 1));
    }
  }
}
const program = assemble(
  "push 0 store 0 push 1 store 1 loop: load 0 load 1 add push 1000003 mod store 0 load 1 push 1 add dup store 1 push 200000 less jnz loop halt",
);
console.log(JSON.stringify(run(program)));
console.log(
  JSON.stringify(
    run(
      assemble("push 1 store 0 push 30 store 1 l: load 0 load 1 mul store 0 load 1 push 1 sub dup store 1 jnz l halt"),
    ),
  ),
);
for (const bad of ["push 1 nope", "l: push 1 jnz l"])
  try {
    run(assemble(bad), 1000);
  } catch (e) {
    console.log((e as Error).name, (e as Error).message);
  }
