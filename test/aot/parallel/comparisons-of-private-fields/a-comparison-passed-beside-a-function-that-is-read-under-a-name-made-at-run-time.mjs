class Account {
  #owner;
  constructor(name) {
    this.#owner = { name };
  }
  owner() {
    return this.#owner.name;
  }
}

function run(compare, left, right) {
  return compare(left, right);
}

console.log(run(globalThis[process.argv[9] ?? "Number"], 1, 2));
console.log(run(Bun.deepMatch, new Account("a"), new Account("a")));
console.log(run(Bun.deepMatch, new Account("a"), new Account("b")));
console.log(new Account("c").owner());
