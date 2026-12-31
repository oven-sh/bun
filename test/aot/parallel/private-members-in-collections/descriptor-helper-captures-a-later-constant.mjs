// Each closure of `run` keeps `registry` alive, the helper that applies a descriptor too. `read` is made before `registry` has a value.
// STATISTIC: KnownHelperCalls >= 1
var _classPrivateFieldGet;
function _classExtractFieldDescriptor(receiver, privateMap, action) {
  if (!privateMap.has(receiver)) {
    throw new TypeError("attempted to " + action + " private field on non-instance");
  }
  return privateMap.get(receiver);
}
var _size = new WeakMap();
class Box {
  constructor(size) {
    _size.set(this, { writable: true, value: size });
  }
  size() {
    return _classPrivateFieldGet(this, _size);
  }
}
function run() {
  const read = () => {
    try {
      console.log(_classPrivateFieldGet(new Box(1), _size));
    } catch (error) {
      console.log(error.name);
    }
  };
  read();
  const registry = new FinalizationRegistry(() => {});
  globalThis.keep = () => registry;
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
  read();
}
run();
run();
