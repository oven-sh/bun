class Account {
  #owner;
  constructor(name) {
    this.#owner = { name };
  }
  owner() {
    return this.#owner.name;
  }
}

class Savings extends Account {
  #rates;
  constructor(name, rate) {
    super(name);
    this.#rates = [rate];
  }
  rate() {
    return this.#rates[0];
  }
}

const tools = [Math.max, Bun.deepMatch, parseInt, Array.isArray];
const seen = [];
for (const tool of tools) seen.push(String(tool(new Savings("a", 1), new Savings("a", 1))));
for (const tool of tools) seen.push(String(tool(new Savings("a", 1), new Savings("a", 2))));
console.log(seen.join());
console.log(new Savings("c", 3).owner(), new Savings("c", 3).rate());
