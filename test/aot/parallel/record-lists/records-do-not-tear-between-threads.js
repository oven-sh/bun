// Threads that race on a list see whole records, and no append is lost.
// Env: BUN_JSC_useJSThreads=1
import assert from "node:assert";

const turns = 20000;
const inThreads = work => [0, 1, 2, 3].map(id => new Thread(work, id)).forEach(thread => thread.join());

const lists = [[]];
const appended = lists[0];
inThreads(id => {
  const own = [];
  for (let i = 0; i < turns; i++) {
    appended.push({ n: i, box: [i], id });
    const last = appended[appended.length - 1];
    assert.strictEqual(last.box[0], last.n);
    own.push({ p: i, q: -i });
    if (i % 3 === 0) assert.strictEqual(own.pop().p, i);
    if (i % 5000 === 0) {
      Bun.gc(false);
      for (const { n, box } of appended) assert.strictEqual(box[0], n);
    }
  }
});
const next = [0, 0, 0, 0];
for (const { n, id } of appended) assert.strictEqual(n, next[id]++);
assert.deepStrictEqual(next, [turns, turns, turns, turns]);

const overwritten = [];
overwritten.push({ a: 0, b: 0 });
overwritten.push(overwritten.pop());
inThreads(() => {
  for (let i = 0; i < 10 * turns; i++) {
    overwritten[0] = { a: i, b: i };
    Atomics.pause();
    const { a, b } = overwritten[0];
    assert.strictEqual(a, b);
  }
});

function behindMethods() {
  const captured = [];
  captured.push({ a: 0, b: 0 });
  captured.push(captured.pop());
  class Writer {
    swap(i) {
      const { a, b } = captured[0];
      captured[0] = { a: i, b: i };
      return a - b;
    }
  }
  inThreads(() => {
    for (let i = 0; i < 10 * turns; i++) assert.strictEqual(new Writer().swap(i), 0);
  });
}
behindMethods();

function* resumedElsewhere() {
  const stack = [];
  for (let i = 0; ; i++) {
    stack.push({ a: i, b: 1 });
    yield stack.pop().a;
  }
}
const steps = resumedElsewhere();
for (let i = 0; i < 3; i++) assert.strictEqual(new Thread(() => steps.next().value).join(), i);
