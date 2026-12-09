// From Bun's src/js/internal/streams/iter/ringbuffer by tools/port-node.ts
"use strict";
class RingBuffer {
  #backing;
  #head = 0;
  #size = 0;
  #mask;
  constructor(initialCapacity = 16) {
    this.#mask = initialCapacity - 1, this.#backing = Array(initialCapacity);
  }
  get length() {
    return this.#size;
  }
  push(item) {
    if (this.#size > this.#mask)
      this.#grow();
    this.#backing[this.#head + this.#size & this.#mask] = item, this.#size++;
  }
  unshift(item) {
    if (this.#size > this.#mask)
      this.#grow();
    this.#head = this.#head - 1 + this.#mask + 1 & this.#mask, this.#backing[this.#head] = item, this.#size++;
  }
  shift() {
    if (this.#size === 0)
      return;
    let item = this.#backing[this.#head];
    return this.#backing[this.#head] = void 0, this.#head = this.#head + 1 & this.#mask, this.#size--, item;
  }
  get(index) {
    if (index < 0 || index >= this.#size)
      return;
    return this.#backing[this.#head + index & this.#mask];
  }
  trimFront(count) {
    if (count <= 0)
      return;
    if (count >= this.#size) {
      this.clear();
      return;
    }
    for (let i = 0;i < count; i++)
      this.#backing[this.#head + i & this.#mask] = void 0;
    this.#head = this.#head + count & this.#mask, this.#size -= count;
  }
  indexOf(item) {
    for (let i = 0;i < this.#size; i++)
      if (this.#backing[this.#head + i & this.#mask] === item)
        return i;
    return -1;
  }
  removeAt(index) {
    if (index < 0 || index >= this.#size)
      return;
    for (let i = index;i < this.#size - 1; i++) {
      let from = this.#head + i + 1 & this.#mask, to = this.#head + i & this.#mask;
      this.#backing[to] = this.#backing[from];
    }
    let last = this.#head + this.#size - 1 & this.#mask;
    this.#backing[last] = void 0, this.#size--;
  }
  clear() {
    for (let i = 0;i < this.#size; i++)
      this.#backing[this.#head + i & this.#mask] = void 0;
    this.#head = 0, this.#size = 0;
  }
  #grow() {
    let newCapacity = (this.#mask + 1) * 2, newBacking = Array(newCapacity);
    for (let i = 0;i < this.#size; i++)
      newBacking[i] = this.#backing[this.#head + i & this.#mask];
    this.#backing = newBacking, this.#head = 0, this.#mask = newCapacity - 1;
  }
}
var in_default = { RingBuffer };
module.exports = in_default;
