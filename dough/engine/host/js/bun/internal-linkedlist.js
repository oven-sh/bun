// From Bun's src/js/internal/linkedlist by tools/port-node.ts
"use strict";
function init(list) {
  return list._idleNext = list, list._idlePrev = list, list;
}
function peek(list) {
  if (list._idlePrev === list)
    return null;
  return list._idlePrev;
}
function remove(item) {
  let { _idleNext: next, _idlePrev: prev } = item;
  if (next)
    next._idlePrev = prev;
  if (prev)
    prev._idleNext = next;
  item._idleNext = null, item._idlePrev = null;
}
function append(list, item) {
  if (item._idleNext || item._idlePrev)
    remove(item);
  item._idleNext = list._idleNext, item._idlePrev = list, list._idleNext._idlePrev = item, list._idleNext = item;
}
function isEmpty(list) {
  return list._idleNext === list;
}
module.exports = {
  append,
  init,
  isEmpty,
  peek,
  remove
};
