// A method that a class declares is replaced by one stored on its prototype under a computed name, and the classes below see it.
// Env: WORDS=A B New WhatNobodySpells
const words = process.env.WORDS.split(" ");
class Base {
  readA() {
    return "base";
  }
  readB() {
    return "also base";
  }
  go() {
    return this.readNew ? this.readNew() : "none";
  }
}
class Middle extends Base {}
class Leaf extends Middle {
  readA() {
    return "leaf " + super.readA();
  }
}
const show = () =>
  console.log(
    new Base().readA(),
    new Middle().readA(),
    new Leaf().readA(),
    new Middle().readB(),
    new Base().go(),
    new Leaf().go(),
  );
show();
for (const word of words) {
  Middle.prototype["read" + word] = function () {
    return "laid " + word;
  };
  show();
}
