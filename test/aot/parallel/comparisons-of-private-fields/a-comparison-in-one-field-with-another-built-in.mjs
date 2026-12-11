class Account {
  #owner;
  constructor(name) {
    this.#owner = { name };
  }
  owner() {
    return this.#owner.name;
  }
}

const kit = { compare: Math.max };

function run(left, right) {
  return kit.compare(left, right);
}

console.log(run(1, 2));
kit.compare = Bun.deepMatch;
console.log(run(new Account("a"), new Account("a")));
console.log(run(new Account("a"), new Account("b")));
console.log(new Account("c").owner());
