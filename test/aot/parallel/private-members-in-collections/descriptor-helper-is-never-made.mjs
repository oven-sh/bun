// `typeof` of a function is folded, so the helpers in it are never lowered.
var _classPrivateFieldGet;
console.log(
  typeof function () {
    function _classExtractFieldDescriptor(receiver, privateMap, action) {
      if (!privateMap.has(receiver)) {
        throw new TypeError("attempted to " + action + " private field on non-instance");
      }
      return privateMap.get(receiver);
    }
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
  },
);
var _size = new WeakMap();
class Box {
  constructor(size) {
    _size.set(this, { writable: true, value: size });
  }
}
try {
  console.log(_classPrivateFieldGet(new Box(1), _size));
} catch (error) {
  console.log(error.name);
}
