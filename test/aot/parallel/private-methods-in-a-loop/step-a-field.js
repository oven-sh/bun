class Counter {
  #n = 0;
  #log = [];
  #bump(by) {
    this.#n += by;
    if (this.#log.length < 3) this.#log.push(by);
  }
  inc() {
    this.#bump(1);
    return this;
  }
  add(by) {
    this.#bump(by);
    return this;
  }
  get value() {
    return this.#n;
  }
  get log() {
    return this.#log.join();
  }
}

function counts() {
  const counter = new Counter();
  for (let i = 0; i < 3000; i++) counter.inc().add(i % 5);
  return counter.value + " " + counter.log;
}

class Account {
  #balance;
  constructor(balance) {
    this.#balance = balance;
  }
  transfer(to, amount) {
    if (this.#balance < amount) return false;
    this.#balance -= amount;
    to.#balance += amount;
    return true;
  }
  get balance() {
    return this.#balance;
  }
}

function transfers(isSame) {
  const from = new Account(5000);
  const to = isSame ? from : new Account(0);
  let moved = 0;
  for (let i = 0; i < 3000; i++) if (from.transfer(to, 2)) moved++;
  return [from.balance, to.balance, moved].join(" ");
}

function throwsInTheMiddle() {
  class Failing {
    #n = 0;
    #step(by) {
      this.#n += by;
      if (this.#n > 100) throw new Error("at " + this.#n);
    }
    step(by) {
      this.#step(by);
    }
    get value() {
      return this.#n;
    }
  }
  const failing = new Failing();
  let caught = 0;
  for (let i = 0; i < 20; i++) {
    try {
      for (let j = 0; j < 30; j++) failing.step(j);
    } catch (error) {
      caught++;
      if (i === 0 || i === 19) console.log(error.message, failing.value);
    }
  }
  return caught + " " + failing.value;
}

class Seen {
  n = 0;
  #add(by) {
    this.n += by;
    this.onAdd?.(this);
  }
  add(by) {
    this.#add(by);
  }
}

function readByOthers() {
  const seen = new Seen();
  const sums = [];
  seen.onAdd = object => {
    if (object.n % 50 === 0) sums.push((object.n += 5));
  };
  for (let i = 0; i < 200; i++) seen.add(1);
  return seen.n + " " + sums.join();
}

function becomesText() {
  class Grows {
    #n = 0;
    #add(by) {
      this.#n += by;
    }
    add(by) {
      this.#add(by);
    }
    get value() {
      return this.#n;
    }
  }
  const grows = new Grows();
  for (let i = 0; i < 12; i++) grows.add(i === 8 ? "x" : i);
  return grows.value;
}

class Base {
  constructor() {
    this.start();
  }
  start() {}
}

class Derived extends Base {
  #steps = 0;
  #step() {
    return ++this.#steps;
  }
  start() {
    return this.#step();
  }
  run(times) {
    let last = 0;
    for (let i = 0; i < times; i++) last = this.#step();
    return last;
  }
}

class Given {
  constructor(object) {
    return object;
  }
}

class Stamped extends Given {
  #step(by) {
    return by + 1;
  }
  static run(object, times) {
    let sum = 0;
    for (let i = 0; i < times; i++) sum = object.#step(sum);
    return sum;
  }
}

function errorOf(run) {
  try {
    return run();
  } catch (error) {
    return error.name;
  }
}

console.log(counts());
console.log(transfers(false));
console.log(transfers(true));
console.log(throwsInTheMiddle());
console.log(readByOthers());
console.log(becomesText());
console.log(errorOf(() => new Derived()));
console.log(errorOf(() => Object.create(Derived.prototype).run(3)));
console.log(errorOf(() => Counter.prototype.add.call({}, 1)));
console.log(errorOf(() => Counter.prototype.inc.call(Object.create(Counter.prototype))));
const stamped = {};
console.log(errorOf(() => Stamped.run(stamped, 5)));
new Stamped(stamped);
console.log(errorOf(() => Stamped.run(stamped, 5)));
console.log(errorOf(() => new Stamped(stamped)));
