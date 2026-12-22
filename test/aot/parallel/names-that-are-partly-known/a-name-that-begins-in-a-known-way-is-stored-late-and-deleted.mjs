// Objects made before and after the store both see a method stored on their prototype under a computed name, until it is deleted.
// Env: WORDS=A B New WhatNobodySpells
const words = process.env.WORDS.split(" ");
class Holder {
  constructor() {
    this.x = 1;
  }
}
const early = new Holder();
const ask = holder => holder.readA?.();
console.log(ask(early));
for (const word of words)
  Holder.prototype["read" + word] = function () {
    return this.x + word;
  };
console.log(ask(early), ask(new Holder()));
delete Holder.prototype.readA;
console.log(ask(early), ask(new Holder()));
