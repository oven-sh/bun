// Each binding is stored once, after a thread has entered the loop that will read it.
// Env: BUN_JSC_useJSThreads=1
const gate = { isOpen: false, turns: 0 };
const three = process.argv.length > 9 ? 0 : 3;

function start(fn) {
  gate.isOpen = false;
  gate.turns = 0;
  const thread = new Thread(fn);
  while (!gate.turns);
  return thread;
}

function finish(thread) {
  gate.isOpen = true;
  console.log(thread.join());
}

const ofConstant = start(() => {
  const read = () => constant;
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    while (!gate.isOpen) gate.turns++;
    sum += read();
  }
  return sum;
});
const constant = three + 1;
finish(ofConstant);

const ofVar = start(() => {
  let sum = 0;
  for (let i = 0; i < 100; i++) {
    while (!gate.isOpen) gate.turns++;
    sum += list[i & 1];
  }
  return sum;
});
var list = [three, 5];
finish(ofVar);

const readsTwice = start(() => {
  const before = twice;
  while (!gate.isOpen) gate.turns++;
  return `${before} ${twice}`;
});
var twice = three + 2;
finish(readsTwice);

function inScope() {
  const thread = start(() => {
    let sum = 0;
    for (let i = 0; i < 100; i++) {
      while (!gate.isOpen) gate.turns++;
      sum += local + localVar;
    }
    return sum;
  });
  const local = three + 3;
  var localVar = three + 4;
  finish(thread);
}
inScope();
inScope();

const waits = start(() => {
  while (awaited === undefined) gate.turns++;
  return awaited;
});
var awaited = three + 5;
finish(waits);
