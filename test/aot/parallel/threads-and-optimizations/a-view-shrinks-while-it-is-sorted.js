// The comparator is given numbers, also if another thread shrinks the buffer while sort() copies the elements.
// Env: BUN_JSC_useJSThreads=1
const size = 1 << 14;
const buffer = new ArrayBuffer(size, { maxByteLength: size });
const view = new Int32Array(buffer);
let stop = false;
let sorts = 0;
let wrong = 0;
const last = { compared: 0 };

const sorter = new Thread(() => {
  for (; !stop; sorts++) {
    try {
      view.sort((a, b) => {
        last.compared = a;
        if (a !== 0 || b !== 0) wrong++;
        return 0;
      });
    } catch {
      wrong++;
    }
  }
});

function waitForSort() {
  for (const before = sorts; sorts < before + 2;);
}
for (let i = 0; i < 40; i++) {
  waitForSort();
  buffer.resize(8);
  waitForSort();
  buffer.resize(size);
}
stop = true;
sorter.join();
console.log(wrong, last.compared);
