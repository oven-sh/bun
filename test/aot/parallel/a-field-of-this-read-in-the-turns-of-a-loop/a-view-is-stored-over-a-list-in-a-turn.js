// `this.items[i]` in a method: `this` is proven. In front of the loop the slot is asked whether it is filled and read once; what it gives is told apart: a list of numbers, a list, a buffer, bytes, another view. A turn stores a view over a list and a list over a view: the next read sees it.
class Box {
  constructor(items, other) {
    this.items = items;
    this.other = other;
  }
  sum() {
    let s = 0;
    for (let i = 0; i < this.items.length; i++) {
      s += this.items[i];
      if (i === 1 && this.other) {
        const next = this.other;
        this.other = null;
        this.items = next;
      }
    }
    return s;
  }
}
const name = JSON.parse('"sum"');
for (const [first, next] of [
  [[0.5, 1.5, 2.5], new Uint8Array(5).fill(9)],
  [new Uint8Array(6).fill(3), [10.5, 20.5, 30.5, 40.5]],
  [Buffer.from([1, 1, 1]), new Uint8Array(6).fill(3)],
  [new Float64Array([1.5, 2.5, 3.5]), Buffer.from([7, 7, 7, 7])],
  [new Uint8Array(3).fill(2), null],
]) {
  const box = new Box(first, next);
  console.log(box[name](), box.items === (next ?? first));
}
