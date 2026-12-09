// What has been found out about a function on one way does not hold on the others.
class Tree {
  constructor(depth, n) {
    this.n = n;
    this.a = n & 1;
    this.b = n & 2;
    this.c = n & 4;
    this.kids = depth === 0 ? [] : [new Tree(depth - 1, n * 3), new Tree(depth - 1, n * 3 + 1), new Tree(depth - 1, n * 3 + 2)];
  }

  each(func) {
    var k, len, ref = this.kids;
    for (k = 0, len = ref.length; k < len; k++) if (func(ref[k]) === false) return this;
    return this;
  }

  walk(cross, func) {
    return this.each(function (child) {
      if (func(child) !== false) return child.walk(cross, func);
    });
  }

  contains(pred) {
    var found;
    this.walk(false, function (t) {
      if (pred(t)) {
        found = t;
        return false;
      }
    });
    return found;
  }

  sum() {
    var s = 0;
    this.walk(false, function (t) {
      s += t.n + t.a + t.b + t.c + t.kids.length;
    });
    return s;
  }

  count() {
    var c = 0;
    this.walk(true, function (t) {
      c++;
      return t.a === 0;
    });
    return c;
  }

  widest() {
    var w = 0;
    this.walk(true, function (t) {
      if (t.c !== 0) return false;
      w = Math.max(w, t.n);
    });
    return w;
  }
}

function tally(name, rounds, run) {
  const seen = new Map();
  for (let i = 0; i < rounds; i++) {
    const line = String(run(i));
    seen.set(line, (seen.get(line) ?? 0) + 1);
  }
  console.log(name, [...seen].join(" "));
}

const tree = new Tree(5, 1);
tally("captured", 400, () => [tree.sum(), tree.count(), tree.widest(), tree.contains(t => t.n === 300)?.n, tree.contains(t => t.n < 0)]);

const inc = x => x + 1, dbl = x => x * 2, neg = x => -x;
const all = [inc, dbl, neg];

function twice(f, x) {
  const box = { f, x };
  const once = box.f(box.x);
  return box.f(once);
}
tally("in an object", 6000, i => twice(all[i % 3], 5));

function replacedInALoop(n) {
  let box = { f: x => x + 1 }, s = box.f(1);
  for (let i = 0; i < n; i++) {
    s += box.f(i);
    box = { f: x => x * 3 };
  }
  return s;
}
tally("replaced", 3000, () => replacedInALoop(6));

function eitherClosure(isFirst, x) {
  let box;
  if (isFirst) {
    box = { f: y => y + 1 };
    x = box.f(x);
  } else {
    box = { f: y => y * 5 };
    x = box.f(x);
  }
  return box.f(x);
}
tally("either", 6000, i => eitherClosure(i & 1, 2));

function readBefore(holder, list) {
  let s = holder.f(1);
  for (let i = 0; i < list.length; i++) s += holder.f(list[i]);
  return s;
}
const holders = all.map(f => ({ f })), lists = [[1, 2, 3], [1.5, 2, 3], ["1", 2, 3]];
tally("read before", 6000, i => readBefore(holders[i % 3], lists[i % 50 === 0 ? (i / 50) % 3 : 0]));

function inScope(f, list) {
  const each = x => f(x);
  let s = each(0);
  for (const x of list) s += each(x);
  return s + each(1);
}
tally("in a scope", 6000, i => inScope(all[i % 3], lists[0]));
