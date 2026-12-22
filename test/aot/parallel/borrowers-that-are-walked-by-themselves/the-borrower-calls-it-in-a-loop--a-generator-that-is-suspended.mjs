let last = null;
let expected = 0;
const kept = [];
const table = new Map();
function borrow(value, visit) {
  let work = 0;
  for (let i = 0; i < 2; i++) {
    work = (work + i) | 0;
    visit(value + i);
  }
  for (let i = 0; i < 3; i++) work = (work * 3 + i) | 0;
  return work;
}
function maker(start) {
  let work = 0;
  for (let i = 0; i < 2; i++) work = (work + i) | 0;
  let count = start;
  function bump() {
    count++;
  }
  bump();
  borrow(start, x => {
    const steps = (function* () {
      for (;;) yield count;
    })();
    steps.next();
    last = { read: () => steps.next().value };
  });
  bump();
  expected = count;
  return count + work;
}
let sum = 0;
const wanted = [];
for (let turn = 0; turn < 300; turn++) {
  sum += maker(turn * 10);
  kept.push(last);
  wanted.push(expected);
}
await null;
let wrong = 0;
for (let i = 0; i < kept.length; i++) {
  if (kept[i].read() !== wanted[i]) wrong++;
}
console.log(sum, kept.length, wrong, kept[0].read(), kept[1].read(), kept[299].read());
