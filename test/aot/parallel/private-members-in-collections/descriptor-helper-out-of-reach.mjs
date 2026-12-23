// Each closure of a scope keeps that scope's FinalizationRegistry alive, so code outside it cannot call the helper that applies a descriptor.
// STATISTIC: KnownHelperCalls >= 1
var _classPrivateFieldGet, _classPrivateFieldSet;
function _classExtractFieldDescriptor(receiver, privateMap, action) {
  if (!privateMap.has(receiver)) {
    throw new TypeError("attempted to " + action + " private field on non-instance");
  }
  return privateMap.get(receiver);
}
function defineGet() {
  const registry = new FinalizationRegistry(() => {});
  function _classApplyDescriptorGet(receiver, descriptor) {
    if (descriptor.get) {
      return descriptor.get.call(receiver);
    }
    return descriptor.value;
  }
  _classPrivateFieldGet = function (receiver, privateMap) {
    var descriptor = _classExtractFieldDescriptor(receiver, privateMap, "get");
    return _classApplyDescriptorGet(receiver, descriptor);
  };
  return () => registry;
}
function defineSet() {
  let registry = new FinalizationRegistry(() => {});
  function _classApplyDescriptorSet(receiver, descriptor, value) {
    if (descriptor.set) {
      descriptor.set.call(receiver, value);
    } else {
      if (!descriptor.writable) {
        throw new TypeError("attempted to set read only private field");
      }
      descriptor.value = value;
    }
  }
  _classPrivateFieldSet = function (receiver, privateMap, value) {
    var descriptor = _classExtractFieldDescriptor(receiver, privateMap, "set");
    _classApplyDescriptorSet(receiver, descriptor, value);
    return value;
  };
  return () => (registry = new FinalizationRegistry(() => {}));
}
defineGet();
defineSet();

var _size = new WeakMap();
class Box {
  constructor(size) {
    _size.set(this, { writable: true, value: size });
  }
  grow() {
    return _classPrivateFieldSet(this, _size, _classPrivateFieldGet(this, _size) + 1);
  }
}
const box = new Box(1);
console.log(box.grow(), _classPrivateFieldGet(box, _size));
_size.set(box, { writable: true, value: 10 });
console.log(box.grow());
try {
  box.grow.call({});
} catch (error) {
  console.log(error.message);
}
