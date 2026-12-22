// A name read from a constant object of strings names the field that is stored or read; a name that the object inherits, or that it lacks, names another property.
// Env: WORDS=A B New WhatNobodySpells
const words = process.env.WORDS.split(" ");
const names = { a: "onA", b: "onB", method: "run" };
class Parser {
  constructor() {
    this.onA = null;
    this.onB = null;
    this.x = 1;
  }
  on(key, value) {
    this[names[key]] = value;
    return this;
  }
  get(key) {
    return this[names[key]];
  }
  run() {
    return this.x;
  }
}
for (const key of ["a", "b", "none", "method", "toString", "constructor", "__proto__", "hasOwnProperty", ...words]) {
  const parser = new Parser().on(key, "laid");
  console.log(
    key,
    parser.onA,
    parser.onB,
    parser.x,
    typeof parser.run,
    parser.get(key),
    Object.keys(parser).length,
    parser.undefined,
  );
}
console.log(new Parser().get("method").call(new Parser()), new Parser().get(words[0]));
