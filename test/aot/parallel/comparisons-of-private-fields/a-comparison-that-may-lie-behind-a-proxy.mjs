class Account {
  #owner;
  constructor(name) {
    this.#owner = { name };
  }
  owner() {
    return this.#owner.name;
  }
}

let compare = new Proxy(String, {});

function run(left, right) {
  return compare(left, right);
}

console.log(run(1, 2));
compare = Bun.deepMatch;
console.log(run(new Account("a"), new Account("a")));
console.log(run(new Account("a"), new Account("b")));
console.log(new Account("c").owner());
