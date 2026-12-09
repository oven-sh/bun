import { measure } from "./harness.ts";

const n = 1000000;
const starts = new Uint32Array(n + 1), targets = new Uint32Array(n * 3);
let x: i32 = 1;
for (let i = 0; i < n * 3; i++) {
  x = (Math.imul(x, 1103515245) + 12345) | 0;
  targets[i] = (Math.trunc(i / 3) + ((x >>> 12) & 0x3fff)) % n;
}
for (let i = 0; i <= n; i++) starts[i] = i * 3;

function breadthFirst(depth: Int32Array): int {
  const queue = new Uint32Array(n);
  let head = 0, tail = 1, sum = 0;
  depth.fill(-1);
  depth[0] = 0;
  while (head < tail) {
    const v = queue[head++];
    sum += depth[v];
    for (let e = starts[v]; e < starts[v + 1]; e++) {
      const w = targets[e];
      if (depth[w] >= 0) continue;
      depth[w] = depth[v] + 1;
      queue[tail++] = w;
    }
  }
  return sum;
}

function root(parent: Uint32Array, v: u32): u32 {
  let at = v;
  while (parent[at] !== at) at = parent[at] = parent[parent[at]];
  return at;
}

function components(): int {
  const parent = new Uint32Array(n);
  let count = n;
  for (let i = 0; i < n; i++) parent[i] = i;
  for (let v = 0; v < n; v += 2) {
    const a = root(parent, v), b = root(parent, targets[starts[v]]);
    if (a === b) continue;
    parent[a] = b;
    count--;
  }
  return count;
}

const depth = new Int32Array(n);
measure(8, () => breadthFirst(depth) + components());
