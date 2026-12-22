console.log("holder");
export class Point {
  constructor(x) {
    this.x = x + process.argv.length;
  }
}
