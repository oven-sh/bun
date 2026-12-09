"use dough";

class Point implements Value {
  constructor(
    readonly x: number,
    readonly y: number,
  ) {}
}

class Shape {
  readonly corners: Point[] = [];
  readonly tag: Inline<Uint8Array, 4> = new Uint8Array(4);
  parent: Shape | null = null;
  constructor(readonly names: Gc<string[]>) {}
}

const names: Gc<string[]> = ["square"];
const a = new Shape(names);
const b = new Shape(names);
a.parent = b;
b.parent = a;
a.corners.push(new Point(0, 0), new Point(1, 1));
a.names.push("box");
console.log(b.names.join(), a.parent.parent === a, a.corners[1].x);
