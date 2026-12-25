// Loops that hold their lists lose no store and read no garbage while another thread grows, shrinks, converts and freezes them.
// Env: BUN_JSC_useJSThreads=1
"use strict";
const size = 6000;
const make = first => Array.from({ length: 2 * size + 8 }, () => first);

function step(list, from, to) {
  for (let i = from; i < to; i++) list[i] += 1;
}
function stepBoth(one, other, from, to) {
  for (let i = from; i < to; i++) {
    one[i] += 1;
    other[i] += 1;
  }
}
function stepColumn(rows, column) {
  for (let i = 0; i < rows.length; i++) rows[i][column] += 1;
}

const reshapes = [
  list => {
    for (let i = 0; i < 3 * size; i++) list.push(1);
  },
  list => (list.length = 2 * size + 4),
  list => (list[2 * size] = 0.5),
  list => list.splice(2 * size, 1),
  () => Bun.gc(false),
  list => (list[2 * size] = "text"),
  list => (list[1e8] = 1),
];

// Runs work(0) and work(1) again and again, with a pass of each between two changes. Gives the numbers of passes.
function beside(work, changes) {
  const ctl = { stop: false, passes: [0, 0] };
  const threads = [0, 1].map(
    t =>
      new Thread(() => {
        for (; !ctl.stop; ctl.passes[t]++) work(t);
      }),
  );
  for (const change of changes) {
    const [first, second] = ctl.passes;
    while (ctl.passes[0] === first || ctl.passes[1] === second);
    change();
  }
  ctl.stop = true;
  for (const thread of threads) thread.join();
  return ctl.passes;
}

function countWrong(list, first, passes) {
  let wrong = 0;
  for (let i = 0; i < 2 * size; i++) wrong += list[i] !== first + passes[i < size ? 0 : 1];
  return wrong;
}

for (const first of [0, 0.5]) {
  const list = make(first);
  let passes = beside(
    t => step(list, t * size, t * size + size),
    reshapes.map(reshape => () => reshape(list)),
  );
  console.log(countWrong(list, first, passes));

  const [one, other] = [make(first), make(first)];
  passes = beside(
    t => stepBoth(t ? one : other, t ? other : one, t * size, t * size + size),
    reshapes.flatMap(reshape => [() => reshape(one), () => reshape(other)]),
  );
  console.log(countWrong(one, first, passes), countWrong(other, first, passes));

  const rows = Array.from({ length: 500 }, () => Array.from({ length: 2 }, () => first));
  passes = beside(
    t => stepColumn(rows, t),
    [1, 1, 1, 1, 0.5, "text"].map(value => () => rows.forEach(row => row.push(value))),
  );
  console.log(rows.every(row => row[0] === first + passes[0] && row[1] === first + passes[1]));
}

function countOthers(list, expected) {
  const length = list.length;
  let others = 0;
  for (let i = 0; i < length; i++) if (list[i] < expected || list[i] > expected) others++;
  for (const value of list) if (value < expected || value > expected) others++;
  return others;
}
for (const value of [7, 7.5]) {
  const list = make(value);
  const others = [0, 0];
  const refill = () => {
    while (list.length < size) list.push(value);
  };
  beside(
    t => (others[t] += countOthers(list, value)),
    [
      () => (list.length = 0),
      refill,
      () => list.shift(),
      () => list.unshift(value, value),
      () => delete list[5],
      () => list.push(undefined),
    ],
  );
  console.log(others);
}

for (const first of [0, 0.5]) {
  const list = make(first);
  const thread = new Thread(() => {
    try {
      for (;;) step(list, 0, size);
    } catch (error) {
      return error.name;
    }
  });
  while (list[0] < 3);
  const frozen = Object.freeze(list).join();
  console.log(thread.join(), list.join() === frozen);
}

// A length that was known before the loop says nothing in it.
const box = { list: undefined };
function fillAsRead(list) {
  const length = list.length;
  for (box.list = list; box.list;);
  for (let i = 0; i < length; i++) list[i] = 1.5;
  return list;
}
function fillAsMade() {
  const list = new Array(size).fill(0.5);
  for (box.list = list; box.list;);
  for (let i = 0; i < size; i++) list[i] = 1.5;
  return list;
}
function fillAsTested(list) {
  if (list.length < size) return list;
  for (box.list = list; box.list;);
  for (let i = 0; i < size; i++) list[i] = 1.5;
  return list;
}
for (const fill of [() => fillAsRead(make(0.5)), fillAsMade, () => fillAsTested(make(0.5))]) {
  const thread = new Thread(fill);
  while (!box.list);
  box.list.length = 2;
  box.list = undefined;
  console.log(thread.join().length);
}
