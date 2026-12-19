// The counter of this loop is in the frame of the generator, and passes the first addresses of the heap.
const step = { done: false, value: 0 };
const endless = { [Symbol.iterator]: () => endless, next: () => step };
function* count(n) {
  for (const _ of endless) if (!--n) yield "done";
}
console.log(count(0x6e000000).next().value);
