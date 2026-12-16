// A key of a member that the program computes turns out to be a text: what the class holds may change under any name.
const out = [];
const log = (...values) => out.push(values.map(String).join(" "));
class Body {
  constructor(x, y) {
    this.x = x;
    this.y = y;
  }
  dot(other) {
    return this.x * other.x + this.y * other.y;
  }
}
class Keyed {
  constructor(value) {
    this.value = value;
  }
  [readKey("text")]() {
    return this.value;
  }
  get [readKey({ toString: () => "spelled" })]() {
    return this.value;
  }
}
function readKey(key) {
  return globalThis.unseen === undefined ? key : 1;
}
const keyed = new Keyed(new Body(3, 4));
log(keyed.text().x, keyed["te" + "xt"]().y, keyed.spelled.dot(keyed.spelled));
keyed.spelled.x = "text";
log(keyed.value.x, keyed.value.dot(new Body(1, 2)));
console.log(out.join("\n"));
