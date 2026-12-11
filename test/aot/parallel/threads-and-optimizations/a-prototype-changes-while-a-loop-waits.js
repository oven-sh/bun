// Each loop reads a flag that is set after a prototype has changed. It has to see the change before long.
// Env: BUN_JSC_useJSThreads=1
"use strict";
const symbol = Symbol();
const changes = process.argv.length > 0;
const pause = new Int32Array(new SharedArrayBuffer(4));
let started = 0;
let changed = 0;

function readA() {
  return this.a;
}
function letLoopBegin(step) {
  while (started < step);
  // A loop that said where it is would store, and keep its tests for that. Any length of the pause passes.
  Atomics.wait(pause, 0, 0, 5);
}

{
  function Made() {
    this.a = 1;
  }
  const held = { Made, made: new Made() };
  const thread = new Thread(() => {
    let seen = 0;
    started = 1;
    for (let turn = 0, left = 1e7; turn < 2e9; turn++) {
      const step = changed;
      const isNew = !(held.made instanceof held.Made);
      if (step < 1) continue;
      if (isNew && ++seen === 100) break;
      if (--left === 0) break;
    }
    return seen;
  });
  letLoopBegin(1);
  if (changes) Made.prototype = { b: 1 };
  changed = 1;
  console.log("instanceof, a new prototype:", thread.join());
}

{
  function Made() {
    this.a = 1;
  }
  Made.prototype.isNew = function () {
    return false;
  };
  const thread = new Thread(() => {
    let seen = 0;
    started = 2;
    for (let turn = 0, left = 1e7; turn < 2e9; turn++) {
      const step = changed;
      const isNew = new Made().isNew();
      if (step < 2) continue;
      if (isNew && ++seen === 100) break;
      if (--left === 0) break;
    }
    return seen;
  });
  letLoopBegin(2);
  if (changes) Made.prototype = { isNew: () => true };
  changed = 2;
  console.log("new, a new prototype:", thread.join());
}

{
  class Made {
    a = true;
    isNew() {
      return false;
    }
  }
  const thread = new Thread(() => {
    let seen = 0;
    started = 3;
    for (let turn = 0, left = 1e7; turn < 2e9; turn++) {
      const step = changed;
      const isNew = new Made().isNew();
      if (step < 3) continue;
      if (isNew && ++seen === 100) break;
      if (--left === 0) break;
    }
    return seen;
  });
  letLoopBegin(3);
  if (changes) Made.prototype.isNew = readA;
  changed = 3;
  console.log("a method of an object that stays here:", thread.join());
}

{
  class Made {
    a = true;
    [symbol]() {
      return false;
    }
  }
  const made = new Made();
  const thread = new Thread(() => {
    let seen = 0;
    started = 4;
    for (let turn = 0, left = 1e7; turn < 2e9; turn++) {
      const step = changed;
      const isNew = made[symbol]();
      if (step < 4) continue;
      if (isNew && ++seen === 100) break;
      if (--left === 0) break;
    }
    return seen;
  });
  letLoopBegin(4);
  if (changes) Made.prototype[symbol] = () => true;
  changed = 4;
  console.log("a method under a symbol:", thread.join());
}
