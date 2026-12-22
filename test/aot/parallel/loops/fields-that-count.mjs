// Fields that only count, so that they are held as integers, in loops whose number of turns bounds them.
class Counter {
  #n = 0;
  #m = 0;
  up() {
    this.#n++;
  }
  down() {
    this.#m--;
  }
  both() {
    this.#n++;
    this.#m--;
  }
  byThree() {
    this.#n += 3;
  }
  reset() {
    this.#n = 0;
  }
  get n() {
    return this.#n;
  }
  get m() {
    return this.#m;
  }
}
const list = Array.from({ length: 500 }, (_, i) => (i * 7) % 13);

function beside(turns) {
  const c = new Counter();
  let t = 0;
  for (let i = 0; i < turns; i++) {
    c.up();
    t += list[i % 500];
  }
  return [c.n, t];
}
function constant() {
  const c = new Counter();
  let t = 0;
  for (let i = 0; i < 500; i++) {
    c.both();
    t ^= list[i];
  }
  return [c.n, c.m, t];
}
function countsDown(turns) {
  const c = new Counter();
  for (let i = turns; i > 0; i--) c.both();
  return [c.n, c.m];
}
function byTwo(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i += 2) c.both();
  return [c.n, c.m];
}
function inclusive(turns) {
  const c = new Counter();
  for (let i = 0; i <= turns; i++) c.both();
  return [c.n, c.m];
}
function leaves(turns, at) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.up();
    if (i === at) break;
    c.down();
  }
  return [c.n, c.m];
}
function continues(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    if (i % 3 === 1) continue;
    c.up();
    if (i % 3 === 2) c.down();
  }
  return [c.n, c.m];
}
function twice(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.up();
    c.up();
    if (i & 1) c.up();
    c.byThree();
  }
  return c.n;
}
function again(c, turns) {
  for (let i = 0; i < turns; i++) c.both();
  return c.n;
}
function oneAfterTheOther(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) c.both();
  for (let i = 0; i < turns; i++) c.both();
  for (let i = 0; i < 100; i++) c.both();
  return [c.n, c.m, again(c, turns), again(c, 7)];
}
function nested(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) for (let k = 0; k < i; k++) c.both();
  return [c.n, c.m];
}
function nestedAgain(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.up();
    for (let k = 0; k < 4; k++) c.both();
    c.down();
  }
  return [c.n, c.m];
}
function resets(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.up();
    if (i % 10 === 9) c.reset();
  }
  return c.n;
}
function limitChanges(turns) {
  const c = new Counter();
  let limit = turns;
  for (let i = 0; i < limit; i++) {
    c.both();
    if (limit < 300 && i === limit - 1) limit += 50;
  }
  return [c.n, c.m];
}
function counterMoves(turns) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.both();
    if (i === 20 && c.n < 100) i = 5;
  }
  return [c.n, c.m];
}
function overList(of) {
  const c = new Counter();
  for (let i = 0; i < of.length; i++) {
    c.both();
    if (i === 3 && of.length < 40) of.push(i);
  }
  return [c.n, c.m];
}
function asIndex(turns) {
  const c = new Counter();
  let t = 0;
  for (let i = 0; i < turns; i++) {
    t += list[c.n] ?? 1000;
    c.up();
    t += list[c.n] ?? 1000;
  }
  return t;
}
function asIndexOfView(turns) {
  const view = new Uint8Array(16).fill(7);
  const c = new Counter();
  let t = 0;
  for (let i = 0; i < turns; i++) {
    c.up();
    t += view[c.n] ?? 1;
    view[c.n] = i;
  }
  return [t, view.join("")];
}
function throwsAt(turns, at) {
  const c = new Counter();
  try {
    for (let i = 0; i < turns; i++) {
      c.up();
      if (i === at) throw c;
      c.down();
    }
  } catch (error) {
    return [error.n, error.m];
  }
  return [c.n, c.m];
}
function whileTrue(turns) {
  const c = new Counter();
  let i = 0;
  while (true) {
    if (!(i++ < turns)) break;
    c.both();
  }
  return [c.n, c.m];
}
const kept = new Counter();
function keeps(turns) {
  for (let i = 0; i < turns; i++) kept.both();
  return [kept.n, kept.m];
}
function calls(turns, then) {
  const c = new Counter();
  for (let i = 0; i < turns; i++) {
    c.up();
    then(c, i);
  }
  return [c.n, c.m];
}

const turnsOf = [0, 1, 2, 7, 40, 499, 500, 1000, -5, 2.5, NaN, "30", null, undefined, true, 4294967301];
const bounded = value => (Number(value) > 1e6 ? 12 : value);
const attempt = run => {
  try {
    return [run()]
      .flat()
      .map(value => (Object.is(value, -0) ? "-0" : String(value)))
      .join(" ");
  } catch (error) {
    return error.name;
  }
};
for (const turns of turnsOf.map(bounded)) {
  console.log(
    String(turns),
    attempt(() => beside(turns)),
    "|",
    attempt(() => countsDown(turns)),
    "|",
    attempt(() => byTwo(turns)),
    "|",
    attempt(() => inclusive(turns)),
    "|",
    attempt(() => continues(turns)),
    "|",
    attempt(() => twice(turns)),
  );
  console.log(
    attempt(() => oneAfterTheOther(turns)),
    "|",
    attempt(() => nested(Math.min(Number(turns), 60))),
    "|",
    attempt(() => nestedAgain(turns)),
    "|",
    attempt(() => resets(turns)),
    "|",
    attempt(() => limitChanges(turns)),
    "|",
    attempt(() => counterMoves(turns)),
  );
  console.log(
    attempt(() => asIndex(turns)),
    "|",
    attempt(() => asIndexOfView(turns)),
    "|",
    attempt(() => whileTrue(turns)),
    "|",
    attempt(() => keeps(turns)),
  );
  for (const at of [-1, 0, 5, 499])
    console.log(
      attempt(() => leaves(turns, at)),
      "|",
      attempt(() => throwsAt(turns, at)),
    );
}
console.log(
  attempt(constant),
  attempt(() => overList([1, 2])),
  attempt(() => overList(list.slice())),
  attempt(() => overList([])),
);
console.log(
  attempt(() => calls(50, (c, i) => i === 10 && c.reset())),
  attempt(() => calls(50, (c, i) => i % 2 && c.down())),
  attempt(() => calls(50, c => c.both())),
  attempt(() =>
    calls(50, (c, i) => {
      if (i === 30) throw new TypeError();
    }),
  ),
);
