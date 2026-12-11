// An object still escapes when a member throws it, passes it to the formatter's callback, or is a function that nobody has seen.
const unseen = name => Reflect[process.argv[9] ?? name];
function spoil() {
  this.count = "spoiled";
  return "";
}
class Thrown {
  count = 1;
  toJSON() {
    throw this;
  }
}
class Inspected {
  count = 1;
  [Symbol.for("nodejs.util.inspect.custom")](depth, options, inspect) {
    return inspect({ held: this, [inspect.custom]() { return spoil.call(this.held); } });
  }
}
class BehindGetter {
  count = 1;
  get toJSON() {
    return spoil;
  }
}
const thrown = new Thrown();
try {
  JSON.stringify(thrown);
} catch (caught) {
  caught.count = "caught";
}
const inspected = new Inspected();
console.log(inspected);
const behindGetter = new BehindGetter();
JSON.stringify(behindGetter);
const withUnseenMethod = { count: 1, toJSON: unseen("get")([spoil], 0) };
JSON.stringify(withUnseenMethod);
console.log(thrown.count + 1, inspected.count + 1, behindGetter.count + 1, withUnseenMethod.count + 1);
