// Prints the name of the case if it has passed.
// Each case sets a place to 5 and reads it several times, while another thread keeps storing other numbers there.
// Once a read has found one of those, no later read can find the 5.
const word = new Int32Array(new SharedArrayBuffer(1024));

class Holder {
  zero = word[128];
  state = 5;
}

// They stay in sight, so that each read is one load. The compiler does not know that both names are for one object.
const holders = [new Holder(), new Holder()];
const one = holders[word[128]];
const same = holders[word[129]];

function fail() {
  throw new Error("an older value");
}

function stateOf(holder, depth) {
  return depth ? stateOf(holder, depth - 1) : holder.state;
}

// The test of `zero` ends the block that has the store.
const cases = [
  function testIsRepeated(a, b) {
    b.state = 5;
    if (a.zero) return;
    if (a.state === 5 && b.state !== 5 && a.state === 5) fail();
  },
  function testIsRepeatedBehindLoad(a, b) {
    b.state = 5;
    if (a.zero) return;
    const first = a.state;
    const second = b.state;
    if (first === 5 && second !== 5 && a.state === 5) fail();
  },
  function testIsRepeatedBehindCall(a, b) {
    b.state = 5;
    if (a.zero) return;
    if (a.state === 5 && stateOf(b, b.zero) !== 5 && a.state === 5) fail();
  },
  function loadIsUsedBehindNextLoad(a, b) {
    b.state = 5;
    if (a.zero) return;
    const first = a.state;
    const second = b.state;
    if (first !== 5 && second === 5) fail();
  },
];

const name = process.argv[2];
const check = cases.find(candidate => candidate.name === name);
const writer = new Thread(() => {
  Atomics.store(word, 0, 1);
  for (let i = 0; !Atomics.load(word, 64); i++) one.state = 6 + (i & 1);
});
try {
  while (!Atomics.load(word, 0));
  for (const end = performance.now() + 400; performance.now() < end; ) for (let i = 0; i < 1000; i++) check(one, same);
} finally {
  Atomics.store(word, 64, 1);
  writer.join();
}
console.log(name);
