// These collections are compiled to hidden fields. Unlike a private field, an entry may be added twice.
// Env: BUN_JSC_useJSThreads=1
function _assertClassBrand(e, t, n) {
  if ("function" == typeof e ? e === t : e.has(t)) return arguments.length < 3 ? t : n;
  throw new TypeError("Private element is not present on this object");
}
function _classPrivateFieldGet2(s, a) {
  return s.get(_assertClassBrand(s, a));
}

var _marked = new WeakSet();
var _number = new WeakMap();
class Item {
  constructor(isMarked) {
    if (!isMarked) return;
    _marked.add(this);
    _number.set(this, 0);
  }
}

const count = 10000;
const items = Array.from({ length: count }, (_, i) => (i & 1 ? { i } : new Item(i === 0)));
const arrived = new Int32Array(new SharedArrayBuffer(4));
function markAll() {
  let failures = 0;
  for (let i = 0; i < count; i++) {
    if (i % 100 === 0) {
      Atomics.add(arrived, 0, 1);
      while (Atomics.load(arrived, 0) < 2 * (i / 100 + 1));
    }
    const item = items[i];
    try {
      _marked.add(item);
      _number.set(item, i);
      if (!_marked.has(item) || _classPrivateFieldGet2(_number, item) !== i) failures++;
    } catch {
      failures++;
    }
  }
  return failures;
}

const thread = new Thread(markAll);
console.log(markAll() + thread.join());
