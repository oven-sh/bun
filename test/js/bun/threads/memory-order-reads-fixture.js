// Each `const` in these functions is used once, so the transpiler wants to inline it.
let value = 0;
const increase = () => new Thread(() => ++value).join();

function readBeforePureCall() {
  const read = value;
  return /* @__PURE__ */ increase() > read;
}

function readAfterPureCall() {
  const written = /* @__PURE__ */ increase();
  return value === written;
}

function readTwice() {
  const first = value;
  const second = value;
  return second >= first;
}

// No test can force a write in between those two reads, so this looks at the code.
console.log(readBeforePureCall(), readAfterPureCall(), String(readTwice).includes(">= first"));
