// A tree with parent pointers per frame, so all of the garbage is cyclic.
class Box {
  children: Box[] = [];
  top = 0;
  constructor(
    readonly parent: Box | null,
    public height: number,
  ) {
    if (parent) parent.children.push(this);
  }
}

function build(parent: Box | null, depth: number, seed: number): Box {
  const box = new Box(parent, seed % 5);
  if (depth > 0) for (let i = 0; i < 2 + (seed % 3); i++) build(box, depth - 1, (seed * 31 + i) % 1009);
  return box;
}

function measure(box: Box): number {
  for (const child of box.children) {
    child.top = box.height;
    box.height += measure(child);
  }
  return box.height;
}

function checksum(box: Box): number {
  let sum = 0;
  for (let b: Box | null = box; b; b = b.parent) sum += b.top;
  for (const child of box.children) sum += checksum(child);
  return sum;
}

function frame(n: number): number {
  const root = build(null, 8, n % 1009);
  measure(root);
  return checksum(root);
}

function main(frames: number) {
  let total = 0;
  for (let n = 0; n < frames; n++) total += frame(n);
  console.log(total);
}

main(Number(process.argv[2]));
