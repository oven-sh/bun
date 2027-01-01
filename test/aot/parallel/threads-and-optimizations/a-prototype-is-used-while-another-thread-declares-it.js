// A prototype for Object.create() is compiled to a constructor and its prototype. No thread may find the one without the other.
// Env: BUN_JSC_useJSThreads=1
const begun = new Int32Array(new SharedArrayBuffer(4));
const makers = [
  () => Object.create(P0),
  () => Object.create(P1),
  () => Object.create(P2),
  () => Object.create(P3),
  () => Object.create(P4),
  () => Object.create(P5),
];

function countWrongObjects() {
  let wrong = 0;
  for (const make of makers) {
    Atomics.add(begun, 0, 1);
    for (;;) {
      try {
        if (typeof make().method !== "function") wrong++;
        break;
      } catch (error) {
        if (!(error instanceof ReferenceError)) throw error;
      }
    }
  }
  return wrong;
}

const threads = [1, 2, 3].map(() => new Thread(countWrongObjects));
while (Atomics.load(begun, 0) < 3);
const P0 = { method() {} };
while (Atomics.load(begun, 0) < 6);
const P1 = { method() {} };
while (Atomics.load(begun, 0) < 9);
const P2 = { method() {} };
while (Atomics.load(begun, 0) < 12);
const P3 = { method() {} };
while (Atomics.load(begun, 0) < 15);
const P4 = Object.create(P3);
while (Atomics.load(begun, 0) < 18);
const P5 = Object.create(P4);
console.log(...threads.map(thread => thread.join()));
