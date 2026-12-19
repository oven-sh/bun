// A read of a private field is lowered to a call of the helper that applies its descriptor, in front of that helper's declaration.
// STATISTIC: KnownHelperCalls >= 2
var _size = new WeakMap();
class Box {
  constructor(size) {
    _size.set(this, { writable: true, value: size });
  }
  size() {
    return _classPrivateFieldGet(this, _size);
  }
}
try {
  console.log(_classPrivateFieldGet(new Box(1), _size));
} catch (error) {
  console.log(error.name);
}
var _classExtractFieldDescriptor = function (receiver, privateMap, action) {
  if (!privateMap.has(receiver)) {
    throw new TypeError("attempted to " + action + " private field on non-instance");
  }
  return privateMap.get(receiver);
};
var _classApplyDescriptorGet = function (receiver, descriptor) {
  if (descriptor.get) {
    return descriptor.get.call(receiver);
  }
  return descriptor.value;
};
var _classPrivateFieldGet = function (receiver, privateMap) {
  var descriptor = _classExtractFieldDescriptor(receiver, privateMap, "get");
  return _classApplyDescriptorGet(receiver, descriptor);
};
console.log(new Box(2).size(), _classApplyDescriptorGet.name);
