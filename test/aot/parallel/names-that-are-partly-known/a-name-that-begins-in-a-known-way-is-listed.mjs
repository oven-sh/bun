// A value stored on a prototype under a computed name is found by for-in, by the operator in, by a computed read and by a copy, also where no one spells its name.
// Env: WORDS=A B New WhatNobodySpells
const words = process.env.WORDS.split(" ");
class Holder {
  constructor() {
    this.x = 4;
  }
  method() {}
}
for (const word of words) Holder.prototype["read" + word] = word.length;
const holder = new Holder();
for (const key in holder) console.log(key, holder[key]);
console.log(Object.keys(holder), Object.keys(Holder.prototype), "readA" in holder, Object.hasOwn(holder, "readA"));
console.log(JSON.stringify({ ...holder }), JSON.stringify(Object.assign({}, Holder.prototype)));
for (const word of words) console.log(holder["read" + word]);
