// A store on a prototype under a computed name runs the setter that has the name, throws where there is only a getter, leaves an instance's own field in front, and throws on a frozen prototype.
// Env: WORDS=A B New WhatNobodySpells
const words = process.env.WORDS.split(" ");
let given;
class WithAccessors {
  set readA(value) {
    given = value;
  }
  get readB() {
    return 7;
  }
}
class WithField {
  constructor(isOwn) {
    if (isOwn) this.readA = "own";
  }
}
class Frozen {}
Object.freeze(Frozen.prototype);
for (const word of words) {
  for (const made of [WithAccessors, WithField, Frozen]) {
    try {
      made.prototype["read" + word] = "laid";
    } catch (error) {
      console.log(made.name, word, error.constructor.name);
    }
  }
}
console.log(
  given,
  new WithAccessors().readA,
  new WithAccessors().readB,
  new WithField(true).readA,
  new WithField(false).readA,
  new Frozen().readA,
);
