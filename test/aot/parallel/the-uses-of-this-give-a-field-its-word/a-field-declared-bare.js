// A class in a file without types: a constructor's parameter fills the field, so nothing is written of it; what the class's own methods do with `this.<name>` gives the field a word, as a parameter's uses give the parameter one. The word is expected alone: every read is guarded at the run. The data comes out of a text. The class declares the field bare, without a type or a value, and a method pushes views onto it.
class Loom {
  cloth;
  constructor(height, width) {
    this.width = width;
    this.height = height;
    this.cloth = Array.from({ length: height }, () => new Float64Array(width));
  }
  knot(row, place, weight) {
    this.cloth[row][place] = weight;
    return this;
  }
  sum() {
    let all = 0;
    for (let row = 0; row < this.height; row++)
      for (let place = 0; place < this.width; place++) all += this.cloth[row][place];
    return all;
  }
}
const name = JSON.parse('"sum"');
const loom = new Loom(3, 4).knot(0, 0, 1.5).knot(2, 3, 2.25);
console.log(loom[name]());
loom.cloth[1] = [1, 2, 3, 4];
console.log(loom[name]());
loom.cloth = [[1, 1, 1, 1], "abcd", new Uint8Array(4).fill(2)];
console.log(loom[name]());
