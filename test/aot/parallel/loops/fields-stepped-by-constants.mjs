// Fields that a loop steps by constants, from numbers of every kind and past the integers that a double holds exactly.
class Account {
  #balance;
  moves = 0;
  constructor(balance) {
    this.#balance = balance;
  }
  transfer(to, amount) {
    if (this.#balance < amount) return false;
    this.#balance -= amount;
    to.#balance += amount;
    this.moves++;
    return true;
  }
  step(amount) {
    this.#balance += amount;
  }
  stepBelow(amount, limit) {
    if (this.#balance < limit) this.#balance += amount;
  }
  get balance() {
    return this.#balance;
  }
}

const show = value => (Object.is(value, -0) ? "-0" : typeof value === "bigint" ? value + "n" : String(value));
const attempt = run => {
  try {
    const result = run();
    return (Array.isArray(result) ? result : [result]).map(show).join(" ");
  } catch (error) {
    return error.name;
  }
};

function transfers(from, to, turns) {
  const a = new Account(from);
  const b = new Account(to);
  let moved = 0;
  for (let i = 0; i < turns; i++) if (a.transfer(b, 2)) moved++;
  return [a.balance, b.balance, a.moves, moved];
}
function constants() {
  const a = new Account(5000);
  const b = new Account(0);
  for (let i = 0; i < 3000; i++) a.transfer(b, 2);
  return [a.balance, b.balance, a.moves];
}
function toItself() {
  const a = new Account(10);
  let moved = 0;
  for (let i = 0; i < 100; i++) if (a.transfer(a, 3)) moved++;
  return [a.balance, moved];
}
function maybeItself(same) {
  const a = new Account(100);
  const b = same ? a : new Account(1);
  for (let i = 0; i < 100; i++) a.transfer(b, 3);
  return [a.balance, b.balance];
}
function pastExact() {
  const a = new Account(9007199254740980);
  for (let i = 0; i < 100; i++) a.step(1);
  return a.balance;
}
function pastExactDown() {
  const a = new Account(-9007199254740980);
  for (let i = 0; i < 100; i++) a.step(-3);
  return a.balance;
}
function pastInt32() {
  const a = new Account(2147483600);
  for (let i = 0; i < 100; i++) a.step(7);
  return a.balance;
}
function belowExact() {
  const a = new Account(9007199254740980);
  for (let i = 0; i < 100; i++) a.stepBelow(1, Infinity);
  return a.balance;
}
function belowExactByThree() {
  const a = new Account(9007199254740980);
  for (let i = 0; i < 100; i++) a.stepBelow(3, Infinity);
  return a.balance;
}
function belowExactDown() {
  const a = new Account(-9007199254740980);
  for (let i = 0; i < 100; i++) a.stepBelow(-3, 0);
  return a.balance;
}
function belowInt32() {
  const a = new Account(2147483600);
  for (let i = 0; i < 100; i++) a.stepBelow(7, 2147483700);
  return a.balance;
}
function belowHalf() {
  const a = new Account(0.5);
  for (let i = 0; i < 100; i++) a.stepBelow(2, 100);
  return a.balance;
}
function belowByHalf() {
  const a = new Account(1);
  for (let i = 0; i < 100; i++) a.stepBelow(0.5, 20);
  return a.balance;
}
function belowFromNegativeZero() {
  const a = new Account(-0);
  for (let i = 0; i < 100; i++) a.stepBelow(0, 20);
  return a.balance;
}
function belowByLargeSteps() {
  const a = new Account(0);
  for (let i = 0; i < 100; i++) a.stepBelow(65536, 1e15);
  return a.balance;
}
function belowThenText(at) {
  const a = { n: 1 };
  for (let i = 0; i < 100; i++) {
    if (a.n < 150) a.n += 2;
    if (i === at) a.n = "3";
  }
  return a.n;
}
function belowThenHalf(at) {
  const a = { n: 1 };
  for (let i = 0; i < 100; i++) {
    if (a.n < 150) a.n += 2;
    if (i === at) a.n /= 4;
  }
  return a.n;
}
function belowWithin(turns) {
  const a = { n: 0, m: 0 };
  for (let i = 0; i < turns; i++) {
    for (let k = 0; k < i; k++) if (a.n < 500) a.n += 3;
    if (a.n > 100) a.m -= 2;
  }
  return [a.n, a.m];
}
function half() {
  const a = new Account(0.5);
  for (let i = 0; i < 100; i++) a.step(2);
  return a.balance;
}
function negativeZero(turns) {
  const a = new Account(-0);
  for (let i = 0; i < turns; i++) a.step(0);
  return a.balance;
}
function halfAtOneTurn(at) {
  const a = new Account(1);
  for (let i = 0; i < 100; i++) a.step(i === at ? 0.5 : 2);
  return a.balance;
}
function textAtOneTurn(at) {
  const a = { n: 1 };
  for (let i = 0; i < 100; i++) {
    a.n += 2;
    if (i === at) a.n = "t";
  }
  return String(a.n).length;
}
function upAndDown(turns) {
  const a = { n: 0, most: 0 };
  for (let i = 0; i < turns; i++) {
    if (i % 3) a.n += 5;
    else a.n -= 4;
    if (a.n > a.most) a.most = a.n;
  }
  return [a.n, a.most];
}
function within(turns) {
  const a = { n: 0 };
  for (let i = 0; i < turns; i++) for (let k = 0; k < i; k++) a.n += 3;
  return a.n;
}
function noCounter() {
  const a = { n: 0 };
  while (a.n < 1000) a.n += 7;
  return a.n;
}
function noCounterDown() {
  const a = { n: 1000 };
  while (a.n > 0) a.n -= 7;
  return a.n;
}
function readAsText(turns) {
  const a = { n: 0 };
  let length = 0;
  for (let i = 0; i < turns; i++) {
    a.n += 2;
    length += `${a.n}`.length;
  }
  return [a.n, length];
}
function divided(turns) {
  const a = { n: 0 };
  let sum = 0;
  for (let i = 0; i < turns; i++) {
    a.n -= 2;
    sum += 1 / a.n + a.n / 3;
  }
  return [a.n, sum];
}
function seen(turns) {
  const a = { n: 0 };
  const list = [];
  for (let i = 0; i < turns; i++) {
    a.n += 2;
    if (i === turns - 3) list.push({ ...a });
  }
  return [a.n, list[0]?.n];
}
function thrown(turns) {
  const a = { n: 0 };
  try {
    for (let i = 0; i < turns; i++) {
      a.n += 2;
      if (i === 50) throw a;
    }
  } catch (error) {
    return error.n;
  }
  return a.n;
}
function* yields(turns) {
  const a = { n: 0 };
  for (let i = 0; i < turns; i++) {
    a.n += 2;
    if (i % 40 === 0) yield a.n;
  }
}
async function awaits(turns) {
  const a = { n: 0 };
  for (let i = 0; i < turns; i++) {
    a.n += 2;
    if (i % 40 === 0) await 0;
  }
  return a.n;
}

for (const from of [
  5000,
  0,
  -1,
  1,
  0.5,
  -0,
  NaN,
  Infinity,
  -Infinity,
  2147483647,
  2147483648,
  4294967295,
  9007199254740991,
  9007199254740992,
  1e300,
  "50",
  "x",
  null,
  undefined,
  true,
  10n,
  {},
])
  for (const to of [0, 1.5, 2147483640, 9007199254740980, "s", null, 3n])
    console.log(
      "transfers",
      show(from),
      show(to),
      attempt(() => transfers(from, to, 300)),
    );
console.log(
  attempt(constants),
  attempt(toItself),
  attempt(() => maybeItself(true)),
  attempt(() => maybeItself(false)),
);
console.log(attempt(pastExact), attempt(pastExactDown), attempt(pastInt32), attempt(half));
for (const turns of [0, 1, 100])
  console.log(
    attempt(() => negativeZero(turns)),
    attempt(() => upAndDown(turns)),
    attempt(() => within(turns)),
    attempt(() => readAsText(turns)),
    attempt(() => divided(turns)),
    attempt(() => seen(turns)),
    attempt(() => thrown(turns)),
  );
for (const at of [-1, 0, 50, 99])
  console.log(
    attempt(() => halfAtOneTurn(at)),
    attempt(() => textAtOneTurn(at)),
  );
console.log(
  attempt(() => belowExact()),
  attempt(() => belowExactByThree()),
  attempt(() => belowExactDown()),
  attempt(() => belowInt32()),
  attempt(() => belowHalf()),
  attempt(() => belowByHalf()),
  attempt(() => belowFromNegativeZero()),
  attempt(() => belowByLargeSteps()),
);
for (const run of [
  belowExact,
  belowExactByThree,
  belowExactDown,
  belowInt32,
  belowHalf,
  belowByHalf,
  belowFromNegativeZero,
  belowByLargeSteps,
])
  console.log(run.name, attempt(run));
for (const at of [-1, 0, 50, 99])
  console.log(
    attempt(() => belowThenText(at)),
    attempt(() => belowThenHalf(at)),
    attempt(() => belowWithin(at)),
  );
console.log(
  attempt(noCounter),
  attempt(noCounterDown),
  attempt(() => [...yields(100)]),
);
console.log(await awaits(100));
