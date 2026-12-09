import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { Interner, SOURCE, isId } from "./interner.ts";

class Node {
  readonly kids: Node[] = [];
  constructor(
    readonly kind: i32,
    readonly atom: i32,
  ) {}
}

function parse(src: Uint8Array): Node {
  const atoms = new Interner();
  const stack = [new Node(0, 0)];
  let top = stack[0];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (isId(c)) {
      const start = i;
      let h: i32 = 0;
      while (i < src.length && isId(src[i])) h = (Math.imul(h, 31) + src[i++]) | 0;
      const leaf = new Node(1, atoms.intern(src, start, i, h));
      top.kids.push(leaf);
      continue;
    }
    if (c === 40 || c === 123) {
      const group = new Node(2, c);
      top.kids.push(group);
      stack.push(group);
      top = group;
    } else if ((c === 41 || c === 125) && stack.length > 1) {
      stack.pop();
      top = stack[stack.length - 1];
    }
    i++;
  }
  return stack[0];
}

function walk(root: Node): u32 {
  let sum: i32 = 0;
  const work = [root];
  while (work.length > 0) {
    const x = work.pop()!;
    sum = (Math.imul(sum, 33) + x.atom + x.kind) | 0;
    for (const k of x.kids) work.push(k);
  }
  return sum >>> 0;
}

const src = new Uint8Array(readFileSync(SOURCE));
measure(12, () => walk(parse(src)));
