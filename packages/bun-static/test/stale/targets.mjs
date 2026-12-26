// Only the call leads to new.target, or to the list of the arguments, while the callee allocates.
class Base {
  constructor(...all) {
    this.sum = all.reduce((sum, { n }) => sum + n, new.target.n);
  }
}
class Middle extends Base {}
class Listing extends Base {
  constructor(first) {
    super(first, ...Array.from(arguments).slice(1));
  }
}
function Plain(...all) {
  this.sum = all.reduce((sum, { n }) => sum + n, new.target.n);
}
const below = (parent, n) =>
  class extends parent {
    static n = n;
    get n() {
      return n;
    }
  };
const listOf = (length, n) => Array.from({ length }, () => ({ n }));
const ways = {
  one: (parent, n) => [1, new (below(parent, n))({ n })],
  six: (parent, n) => [6, new (below(parent, n))({ n }, { n }, { n }, { n }, { n }, { n })],
  spread: (parent, n) => [n % 9, new (below(parent, n))(...listOf(n % 9, n))],
  reflected: (parent, n) => [n % 9, Reflect.construct(parent, listOf(n % 9, n), below(parent, n))],
  bound: (parent, n) => [2, new (below(parent, n).bind(null, { n }))({ n })],
};
for (const [name, make] of Object.entries(ways))
  for (const parent of [Base, Middle, Listing, Plain])
    for (let n = 1; n < +process.argv[2]; n++) {
      if (n % 9 === 0) continue;
      const [count, made] = make(parent, n);
      if (made.n !== n || made.sum !== (count + 1) * n) throw new Error(`${name} of ${parent.name} is wrong for ${n}`);
    }
console.log("done");
