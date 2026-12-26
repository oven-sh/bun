class Shape {
  size = 1;
  get double() {
    return 2 * this.size;
  }
}
class Square extends Shape {
  area = function squareArea() {};
  name() {}
}
class Circle extends Shape {
  area = function circleArea() {};
}

const kinds = (text, list, o, view) => [text.length, list[0] + o.count, o.name + text, view[0], o.next];
const places = shape => [shape.size, shape.name, shape.double, shape.missing];
const methods = shape => shape.area();
const builtins = (text, list, map) => [text.slice(1), list.slice(1), map.get(1), Math.floor(1)];
const callback = f => f();
const forwarder = f => f.call(null);
// Only the keys say what this gets.
const lost = o => o.rareKey + o.otherRareKey;
const data = o => o.rareKey + o.otherRareKey;
const once = () => 1;
const often = () => 1;
globalThis.table = { unused() {} };

kinds("a", [1], { count: 1, name: "b", next: process.argv[5] ? { last: 1 } : null }, new Uint8Array(1));
places(new Square());
[new Square(), new Circle()].forEach(methods);
builtins("a", [], new Map());
callback(function given() {});
forwarder(function forwarded() {});
once();
for (let n = 0; n < 3; n++) for (let k = 0; k < 3; k++) often();
try {
  throw { rareKey: 1, otherRareKey: 2 };
} catch (thrown) {
  console.log(lost(thrown), data(JSON.parse("{}")));
}

function Message() {}
Message.prototype.code = 0;
function withDefault(options, message) {
  message.code = options.code;
  message.copy = message.code;
}
withDefault(JSON.parse(process.argv[3] ?? "null") ?? { code: 1 }, new Message());
