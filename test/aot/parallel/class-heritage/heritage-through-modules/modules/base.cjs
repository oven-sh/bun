"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Base = void 0;
class Base {
  constructor(n) {
    this.n = n;
    this.list = [];
  }
  add(m) {
    this.n += m;
    return this;
  }
  get twice() {
    return this.n * 2;
  }
  static from(n) {
    return new this(n, 1);
  }
}
exports.Base = Base;
class Own extends Base {
  constructor(n) {
    super(n);
    this.own = "own";
  }
}
exports.default = Own;
