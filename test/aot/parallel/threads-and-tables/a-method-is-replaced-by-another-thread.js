// A call that was compiled for one method, or one built-in, finds the one that another thread has put in its place.
// Env: BUN_JSC_useJSThreads=1
class Shape {
  area() {
    return 1;
  }
  get sides() {
    return 1;
  }
  static unit() {
    return 1;
  }
}
class Square extends Shape {}
class Hidden {
  area() {
    return 1;
  }
}
class Plain {}
function Legacy() {}
Legacy.prototype.size = 1;
function Replaced() {}
Replaced.prototype.generation = 1;
globalThis.setting = 1;

const square = new Square();
const hidden = new Hidden();
const legacy = new Legacy();
const plain = new Plain();
const store = (object, key, value) => (object[key] = value);

const cases = {
  method: [() => square.area(), () => store(Shape.prototype, "area", () => 2)],
  getter: [() => square.sides, () => Object.defineProperty(Square.prototype, "sides", { value: 2 })],
  static: [() => Square.unit(), () => store(Shape, "unit", () => 2)],
  own: [() => hidden.area(), () => store(hidden, "area", () => 2)],
  value: [() => legacy.size, () => (Legacy.prototype.size = 2)],
  prototype: [() => new Replaced().generation, () => (Replaced.prototype = { generation: 2 })],
  instanceof: [() => (plain instanceof Legacy ? 2 : 1), () => Object.setPrototypeOf(Plain.prototype, Legacy.prototype)],
  hasInstance: [
    () => (plain instanceof Hidden ? 2 : 1),
    () => Object.defineProperty(Hidden, Symbol.hasInstance, { value: () => true }),
  ],
  toPrimitive: [() => (`${hidden}` === "2" ? 2 : 1), () => store(Hidden.prototype, Symbol.toPrimitive, () => "2")],
  toJSON: [() => (JSON.stringify(square) === "2" ? 2 : 1), () => store(Shape.prototype, "toJSON", () => 2)],
  setter: [
    () => {
      const made = new Plain();
      made.late = 1;
      return Object.hasOwn(made, "late") ? 1 : 2;
    },
    () => Object.defineProperty(Plain.prototype, "late", { set() {} }),
  ],
  "for-in": [
    () => {
      for (const key in square) if (key === "listed") return 2;
      return 1;
    },
    () => store(Square.prototype, "listed", 0),
  ],
  "for-in, element": [
    () => {
      for (const key in square) if (key === "7") return 2;
      return 1;
    },
    () => store(Shape.prototype, 7, 0),
  ],
  global: [() => setting, () => store(globalThis, "setting", 2)],
  "absent global": [() => (typeof arrival === "undefined" ? 1 : 2), () => store(globalThis, "arrival", 0)],
  "own global": [
    () => ([plain, globalThis].some(object => "mark" in object && Object.hasOwn(object, "mark")) ? 2 : 1),
    () => store(globalThis, "mark", 0),
  ],
  "built-in": [() => (btoa("a") === "2" ? 2 : 1), () => (globalThis.btoa = () => "2")],
};

for (const [name, [read, change]] of Object.entries(cases)) {
  const progress = { turns: 0 };
  const reader = new Thread(() => {
    let value;
    while ((value = read()) === 1) progress.turns++;
    return value;
  });
  for (let i = 0; i < 500 || progress.turns < 500; i++) read();
  new Thread(change).join();
  console.log(name, read(), reader.join());
}
