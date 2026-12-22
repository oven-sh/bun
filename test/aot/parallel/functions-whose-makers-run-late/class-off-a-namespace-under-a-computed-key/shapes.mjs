export class Round {
  constructor(size) {
    this.size = size;
  }
  area() {
    return 3 * this.size * this.size;
  }
}
export class Square {
  constructor(size) {
    this.size = size;
  }
  area() {
    return this.size * this.size;
  }
}
