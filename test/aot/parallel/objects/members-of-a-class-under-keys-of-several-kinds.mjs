// A class that is evaluated several times has a member under a number, a text, a symbol.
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
let late = 1;
const makeLate = key => {
  class Late {
    constructor() {
      this.held = new Body(1, 2);
    }
    [key]() {
      return this.held;
    }
    direct() {
      return this.held.dot(this.held);
    }
  }
  return new Late();
};
for (const key of [7, 8n, null, "direct", Symbol.iterator, "late"]) {
  const made = makeLate(key);
  const found = made[key];
  log(String(key), typeof found, made.direct());
  if (found && String(key) !== "direct") made[key]().x = late++;
  log(made.held.x, made.held.dot(made.held));
}
console.log(out.join("\n"));
