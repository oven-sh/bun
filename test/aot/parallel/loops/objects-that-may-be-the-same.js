class Account {
  constructor(balance) {
    this.balance = balance;
    this.count = 0;
  }
}

function move(from, to, amount, times) {
  let moved = 0;
  for (let i = 0; i < times; i++) {
    if (from.balance >= amount) {
      from.balance -= amount;
      to.balance += amount * 2;
      from.count++;
      to.count += 2;
      moved++;
    }
  }
  return moved + " " + from.balance + " " + to.balance + " " + from.count + " " + to.count;
}

function three(a, b, c, times) {
  for (let i = 0; i < times; i++) {
    a.balance = b.balance + 1;
    b.balance = c.balance * 2 - a.balance;
    c.balance = a.balance - 3 + i;
    if (c.balance > 1000) c.balance = 0.5;
  }
  return [a.balance, b.balance, c.balance].join(" ");
}

function changesObjects(list, times) {
  let a = list[0];
  let b = list[1];
  for (let i = 0; i < times; i++) {
    a.balance += 1;
    b.balance += 2;
    if (i % 7 === 3) b = a;
    if (i % 7 === 5) b = list[1];
    if (a.balance > 50) a = list[2];
  }
  return list.map(it => it.balance).join(" ");
}

function pairs(list, turns) {
  for (let turn = 0; turn < turns; turn++) {
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
        const d = (a.balance - b.balance) * 0.25;
        a.balance -= d;
        b.balance += d;
        a.count += 1;
        b.count += 1;
      }
    }
  }
  return list.map(it => it.balance.toFixed(4) + "/" + it.count).join(" ");
}

function leaves(a, b, times) {
  let seen = "";
  for (let i = 0; i < times; i++) {
    a.balance += i;
    b.balance += 1;
    if (i === 5) seen += JSON.stringify([a, b]);
    if (a.balance > 1e6) return seen + "left";
    if (b.balance % 64 === 0) b.balance = -b.balance;
  }
  return seen + a.balance + " " + b.balance;
}

function holdsText(a, b, times) {
  for (let i = 0; i < times; i++) {
    a.balance += 1;
    b.balance += i === 9 ? "t" : 1;
  }
  return a.balance + " " + b.balance;
}

const make = () => new Account(100);
const one = make();
console.log(move(make(), make(), 2, 1000), move(one, one, 2, 1000));
for (const pattern of ["abc", "aab", "aba", "abb", "aaa"]) {
  const objects = { a: make(), b: make(), c: make() };
  console.log(pattern, three(...[...pattern].map(letter => objects[letter]), 500));
}
console.log(changesObjects([make(), make(), make()], 300));
const same = make();
console.log(changesObjects([same, same, make()], 300));
console.log(
  pairs(
    [1, 2, 3, 4].map(it => new Account(it)),
    5,
  ),
);
const twice = new Account(7);
console.log(pairs([new Account(1), twice, new Account(3), twice], 5));
const first = make();
console.log(leaves(first, make(), 300), leaves(first, first, 300));
const text = make();
console.log(holdsText(make(), make(), 12), holdsText(text, text, 12));
