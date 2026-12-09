// From Bun's src/js/internal/fifo by tools/port-node.ts
"use strict";
const { $newArrayWithSize, $putByValDirect, $toLength } = require("internal/node-natives");
var slice = Array.prototype.slice;

class Dequeue {
  _head;
  _tail;
  _capacityMask;
  _list;
  constructor() {
    this._head = 0, this._tail = 0, this._capacityMask = 3, this._list = $newArrayWithSize(4);
  }
  size() {
    let head = this._head, tail = this._tail;
    if (head === tail)
      return 0;
    if (head < tail)
      return tail - head;
    else
      return this._capacityMask + 1 - (head - tail);
  }
  isEmpty() {
    return this.size() == 0;
  }
  isNotEmpty() {
    return this.size() > 0;
  }
  shift() {
    var { _head: head, _tail, _list, _capacityMask } = this;
    if (head === _tail)
      return;
    var item = _list[head];
    if ($putByValDirect(_list, head, void 0), head = this._head = head + 1 & _capacityMask, head < 2 && _tail > 1e4 && _tail <= _list.length >>> 2)
      this._shrinkArray();
    return item;
  }
  peek() {
    if (this._head === this._tail)
      return;
    return this._list[this._head];
  }
  push(item) {
    var tail = this._tail;
    if ($putByValDirect(this._list, tail, item), this._tail = tail + 1 & this._capacityMask, this._tail === this._head)
      this._growArray();
  }
  toArray(fullCopy) {
    var list = this._list, len = $toLength(list.length), head = this._head, tail = this._tail;
    if (fullCopy || head > tail) {
      var _head = $toLength(head), _tail = $toLength(tail), total = $toLength(len - _head + _tail), array = $newArrayWithSize(total), j = 0;
      for (var i = _head;i < len; i++)
        $putByValDirect(array, j++, list[i]);
      for (var i = 0;i < _tail; i++)
        $putByValDirect(array, j++, list[i]);
      return array;
    } else
      return slice.call(list, head, tail);
  }
  _growArray() {
    if (this._head)
      this._list = this.toArray(!0), this._head = 0;
    this._tail = $toLength(this._list.length), this._list.length <<= 1, this._capacityMask = this._capacityMask << 1 | 1;
  }
  _shrinkArray() {
    this._list.length >>>= 1, this._capacityMask >>>= 1;
  }
}
var in_default = Dequeue;
module.exports = in_default;
