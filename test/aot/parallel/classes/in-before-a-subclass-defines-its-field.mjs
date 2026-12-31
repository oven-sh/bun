// `in` does not find a field that a constructor further down has yet to define. Of a finished object the shape still tells.
// STATISTIC: ValuesNarrowedByInstanceOf >= 1
const turns = JSON.parse("[1]");

class Base { constructor() { for (const turn of turns) console.log("q" in this); } }
class Middle extends Base { constructor() { super(); for (const turn of turns) console.log("q" in this); } }
class Heir extends Middle { q = 0; }
for (const made of [new Heir(), new Middle(), new Base()]) {
  if ("q" in made) console.log(made.q);
}

function Parent() { for (const turn of turns) console.log("r" in this); }
function Child() { Parent.call(this); this.r = 0; }
Child.prototype = Object.create(Parent.prototype);
new Child();
new Parent();
