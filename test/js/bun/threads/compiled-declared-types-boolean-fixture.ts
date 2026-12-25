// No object has the layout of `Flags`, which counts as shared because `counter` is. The read of `a` has to guess its receiver.
class Other {
  a = 0;
}
interface Flags {
  a: boolean;
}
function make(n: number): Flags {
  return { a: n > 0, b: n > 0 } as Flags;
}
const same = (flags: Flags) => flags;
const current = same.bind(null, make(1));
let outcome = "same";
function read(id: number, end: number) {
  for (let i = 0; i & 15 || Date.now() < end; i++) {
    const flags: Flags = current();
    const value = flags.a,
      list = [value];
    if (list[0] !== value) outcome = "changed";
  }
}
const counter = { value: 0 };
function write(id: number, end: number) {
  for (let i = 0; i & 15 || Date.now() < end; i++) counter.value = i;
}
const end = Date.now() + 5;
const readers = [1, 2].map(id => new Thread(read, id, end));
const writers = [1].map(id => new Thread(write, id, end));
for (const thread of [...readers, ...writers]) thread.join();
console.log(outcome);
export {};
