import { readFileSync } from "node:fs";
import { measure } from "./harness.ts";
import { Interner, SOURCE, isId } from "./interner.ts";

type Node = { kind: i32; atom: i32; first: u32; last: u32; next: u32 };

function add(tree: Node[], parent: u32, kind: i32, atom: i32): u32 {
  const id = tree.length;
  tree.push({ kind, atom, first: 0, last: 0, next: 0 });
  const last = tree[parent].last;
  if (last === 0) tree[parent].first = id;
  else tree[last].next = id;
  tree[parent].last = id;
  return id;
}

function parse(src: Uint8Array): Node[] {
  const tree: Node[] = [{ kind: 0, atom: 0, first: 0, last: 0, next: 0 }];
  const atoms = new Interner();
  const stack: u32[] = [0];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const top = stack[stack.length - 1];
    if (isId(c)) {
      const start = i;
      let h: i32 = 0;
      while (i < src.length && isId(src[i])) h = (Math.imul(h, 31) + src[i++]) | 0;
      add(tree, top, 1, atoms.intern(src, start, i, h));
      continue;
    }
    if (c === 40 || c === 123) stack.push(add(tree, top, 2, c));
    else if ((c === 41 || c === 125) && stack.length > 1) stack.pop();
    i++;
  }
  return tree;
}

function walk(tree: Node[]): u32 {
  let sum: i32 = 0;
  const work: u32[] = [0];
  while (work.length > 0) {
    const x = tree[work.pop()!];
    sum = (Math.imul(sum, 33) + x.atom + x.kind) | 0;
    for (let k = x.first; k !== 0; k = tree[k].next) work.push(k);
  }
  return sum >>> 0;
}

const src = new Uint8Array(readFileSync(SOURCE));
measure(12, () => walk(parse(src)));
