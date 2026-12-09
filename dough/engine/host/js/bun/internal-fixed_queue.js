// From Bun's src/js/internal/fixed_queue by tools/port-node.ts
"use strict";
const { $newArrayWithSize } = require("internal/node-natives");
var ArrayPrototypeFill = Array.prototype.fill;
class FixedCircularBuffer {
  top;
  bottom;
  list;
  next;
  constructor() {
    this.bottom = 0, this.top = 0, this.list = ArrayPrototypeFill.call($newArrayWithSize(2048), void 0), this.next = null;
  }
  isEmpty() {
    return this.top === this.bottom;
  }
  isFull() {
    return (this.top + 1 & 2047) === this.bottom;
  }
  push(data) {
    this.list[this.top] = data, this.top = this.top + 1 & 2047;
  }
  shift() {
    var { list, bottom } = this;
    let nextItem = list[bottom];
    if (nextItem === void 0)
      return null;
    return list[bottom] = void 0, this.bottom = bottom + 1 & 2047, nextItem;
  }
}

class FixedQueue {
  head;
  tail;
  constructor() {
    this.head = this.tail = new FixedCircularBuffer;
  }
  isEmpty() {
    return this.head.isEmpty();
  }
  push(data) {
    if (this.head.isFull())
      this.head = this.head.next = new FixedCircularBuffer;
    this.head.push(data);
  }
  shift() {
    let tail = this.tail, next = tail.shift();
    if (tail.isEmpty() && tail.next !== null)
      this.tail = tail.next, tail.next = null;
    return next;
  }
}
var in_default = {
  FixedQueue
};
module.exports = in_default;

// From src/js/internal/fixed_queue.ts:
// https://github.com/nodejs/node/blob/bae03c4e30f927676203f61ff5a34fe0a0c0bbc9/lib/internal/fixed_queue.js
