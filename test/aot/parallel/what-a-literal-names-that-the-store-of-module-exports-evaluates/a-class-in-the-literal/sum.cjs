class Adder {
  add(a, b) {
    for (let i = 0; i < 2; i++) a += 0;
    return a + b;
  }
}
const held = { Adder };
module.exports = held;
