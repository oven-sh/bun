// From Bun's src/js/internal/freelist by tools/port-node.ts
"use strict";
class FreeList {
  name;
  max;
  ctor;
  list;
  constructor(name, max, ctor) {
    this.name = name, this.ctor = ctor, this.max = max, this.list = [];
  }
  alloc() {
    return this.list.length > 0 ? this.list.pop() : new this.ctor(...arguments);
  }
  free(obj) {
    if (this.list.length < this.max)
      return this.list.push(obj), !0;
    return !1;
  }
}
var in_default = FreeList;
module.exports = in_default;
