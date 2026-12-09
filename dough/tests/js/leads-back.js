// What a field leads to is what a caller has for `this`, until it is not.
const ROUNDS = 3000;
function show(name, f) {
  let sum = 0, last;
  for (let i = 0; i < ROUNDS; i++) {
    try {
      last = f(i);
    } catch (e) {
      last = e.constructor.name;
    }
    sum = (Math.imul(sum, 31) + (typeof last === "number" ? last : String(last).length)) | 0;
  }
  console.log(name, sum, last);
}

class Owner {
  constructor(id) {
    this.id = id;
    this.count = 0;
    this.current = null;
  }
  run(parts) {
    let seen = 0;
    for (let k = 0; k < parts.length; k++) {
      this.current = parts[k];
      seen += this.current.step(k);
      seen += this.count;
    }
    return seen + this.current.n;
  }
  note(n) {
    this.count += n;
    this.current.n++;
    return this.id;
  }
}
class Part {
  constructor(owner) {
    this.owner = owner;
    this.n = 0;
  }
  step(k) {
    return this.owner.note(k) + this.n;
  }
}
class Other {
  constructor(owner) {
    this.n = 5;
    this.owner = owner;
  }
  step(k) {
    const o = this.owner;
    o.count -= k;
    return this.owner.note(1);
  }
}
function made(id, strange) {
  const o = new Owner(id), parts = [new Part(o), new Other(o), new Part(o), new Other(o), new Part(o)];
  strange(o, parts);
  return o.run(parts) + 1000 * o.count + parts.reduce((all, p) => all * 7 + p.n, 0);
}
const stranger = new Owner(77);
stranger.current = { n: 0 };
show("always", i => made(i, () => {}));
show("another at last", i => made(i, (o, parts) => i > ROUNDS - 40 && (parts[i % 5].owner = stranger)) + stranger.count + stranger.current.n);
show("now and then", i => made(i, (o, parts) => i % 97 === 96 && (parts[2].owner = stranger)) + stranger.count);
show("nothing", i => made(i, (o, parts) => i % 500 === 499 && (parts[3].owner = i % 1000 === 499 ? null : undefined)));
show("a number", i => made(i, (o, parts) => i > ROUNDS - 3 && (parts[1].owner = 4)));
show("a getter", i => made(i, (o, parts) => i > ROUNDS - 9 && Object.defineProperty(parts[0], "owner", { get: () => (o.count++, i % 2 ? o : stranger) })));
show("a proxy", i => made(i, (o, parts) => i > ROUNDS - 9 && (parts[4].owner = new Proxy(o, { set: (t, k, v) => ((t[k] = k === "count" ? v + 1 : v), true) }))));
show("the current one is another", i => made(i, (o, parts) => i > ROUNDS - 9 && (parts[2].step = function (k) { return (o.current = parts[0]), Part.prototype.step.call(this, k); })));

class Moving {
  constructor(owner, next) {
    this.owner = owner;
    this.next = next;
    this.n = 0;
  }
  step(k) {
    const a = this.owner.count;
    this.owner = this.next;
    const b = this.owner.count;
    this.owner.count = b + k + 1;
    return a * 3 + b;
  }
}
show("it is changed on the way", i => {
  const o = new Owner(i), to = i > ROUNDS - 20 ? stranger : o;
  return o.run([new Moving(o, o), new Moving(o, to), new Moving(to, o)]) + o.count;
});

class Node {
  constructor(up, depth) {
    this.up = up;
    this.root = up === null ? this : up.root;
    this.visits = 0;
    this.below = depth > 0 ? [new Node(this, depth - 1), new Node(this, depth - 1)] : [];
  }
  walk() {
    let n = 1;
    for (let k = 0; k < this.below.length; k++) {
      this.visits += 2;
      n += this.below[k].tell() + this.visits + this.below[k].walk();
    }
    return n;
  }
  tell() {
    this.up.visits++;
    return this.root.visits++;
  }
}
show("a tree", i => {
  const top = new Node(null, i % 4);
  if (i > ROUNDS - 9 && top.below.length > 0) top.below[1].up = top.below[0];
  return top.walk();
});

function Old() {
  this.total = 0;
}
Old.prototype.all = function (list) {
  for (var k = 0; k < list.length; k++) (this.total = (this.total | 0) + 1), list[k].add(k);
  return this.total;
};
function Leaf(of) {
  this.of = of;
}
Leaf.prototype.add = function (k) {
  this.of.total += k;
};
show("boxed", i => {
  const o = new Old(), list = [new Leaf(o), new Leaf(o), new Leaf(o)];
  return (i > ROUNDS - 9 ? Old.prototype.all.call(i % 2 ? 5 : "text", list) : o.all(list)) + 100 * o.total;
});

class Steps {
  constructor() {
    this.total = 0;
  }
  *each(list) {
    for (const leaf of list) {
      this.total++;
      leaf.add(2);
      yield this.total;
    }
  }
  guarded(list) {
    for (const leaf of list) {
      try {
        this.total++;
        leaf.add(3);
      } catch {
        this.total += 100;
      }
    }
    return this.total;
  }
  captured(list) {
    list.forEach(leaf => (this.total++, leaf.add(4)));
    return this.total;
  }
}
const elsewhere = { total: 0 };
for (const how of ["each", "guarded", "captured"]) {
  show(how, i => {
    const s = new Steps(), list = [new Leaf(s), new Leaf(i > ROUNDS - 9 ? (i % 2 || how !== "guarded" ? elsewhere : null) : s), new Leaf(s)];
    const got = s[how](list);
    return (how === "each" ? [...got].reduce((a, b) => a * 5 + b) : got) + elsewhere.total;
  });
}

const long = new Owner(1), many = Array.from({ length: 40000 }, (_, k) => (k % 2 ? new Part(long) : new Other(long)));
many[39000].owner = stranger;
console.log("one long loop", long.run(many), long.count, stranger.count);
