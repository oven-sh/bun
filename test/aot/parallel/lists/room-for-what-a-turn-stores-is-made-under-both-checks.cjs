// Under: --aot-testing=CheckEffectsAtRunTime --aot-harden=proof-checks: a list that gets room, and an object that becomes a prototype
// Room for what a turn stores is made: the capacity of the list is written, and its kind stays as it is. A first instance makes the object above it a prototype.
function positions(text) { const at = []; let place = 0; for (const c of text) { at.push(place); place += c.length; } return at; }
function Animal(name) { this.name = name; }
Animal.prototype.score = function () { return this.name.length; };
function Dog(name) { Animal.call(this, name); }
Dog.prototype = Object.create(Animal.prototype);
Dog.prototype.total = function () { return this.score() + 1; };
globalThis.Dog = Dog;
for (const text of ["", "a", "plain text", "\u{1F600}a\u{1F601}"]) console.log(positions(text).join());
let sum = 0;
for (let turn = 0; turn < 10; turn++) {
  if (turn === 5) (0, eval)("Dog.prototype = { total() { return 1; } }");
  const dog = new Dog("rex");
  sum += dog.total() + (dog instanceof Dog ? 10 : 0);
}
console.log(sum);
