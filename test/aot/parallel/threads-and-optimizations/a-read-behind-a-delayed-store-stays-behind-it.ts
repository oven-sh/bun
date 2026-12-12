// The stores of a turn are made behind its last test. The build fails if the sum, which only the loop's result needs, is put in front of its operand there.
// Env: BUN_JSC_useJSThreads=1
declare const Thread: any;

function turn(list: number[], other: number[], box: { list: number[] }, from: number, to: number) {
  let last = 1;
  for (let i = from; i < to && i < list.length; i += 2) {
    const old = list[i];
    list[i] = list[i];
    list[i] = old;
    last = other[i] + box.list[0];
  }
  return last + 0;
}

const list = [1, 2, 3];
const other = [4, 5, 6];
const box = { list: [2] };
const thread = new Thread(() => turn(list, other, box, 0, list.length));
list.push(1);
other.push(1);
box.list = [2];
console.log(thread.join());
export {};
