// A loop without turns calls no closure, so what its closure captures need not be there yet.
const all = [];
function sumOf(list) {
  let sum = 0;
  for (const item of list) sum += item.count();
  return sum;
}
console.log(sumOf(all));
function main() {
  const held = [3];
  class Counter {
    #read() {
      return held[0];
    }
    count() {
      return this.#read();
    }
  }
  JSON.parse("{}").kept = Counter;
  all.push(new Counter(), new Counter());
}
main();
console.log(sumOf(all));
