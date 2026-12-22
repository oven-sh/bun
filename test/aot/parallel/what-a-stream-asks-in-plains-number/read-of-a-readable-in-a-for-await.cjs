const { Readable } = require("node:stream");
let reads = 0;
class R extends Readable {
  constructor() {
    super({ objectMode: true });
    this.n = 0;
  }
  _read() {
    this.push(this.n < 3 ? this.n++ : null);
  }
  get read() {
    reads++;
    return function (...a) {
      return Readable.prototype.read.apply(this, a);
    };
  }
}
const it = new R()[Symbol.asyncIterator]();
reads = 0;
it.next();
console.log(reads);
