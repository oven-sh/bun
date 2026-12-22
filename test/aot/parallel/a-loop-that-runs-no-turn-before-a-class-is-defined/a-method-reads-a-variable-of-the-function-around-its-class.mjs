function run(o, n) {
  let s = 0;
  for (let k = 0; k < 2; k++) for (let i = 0; i < n; i++) s += o.count();
  return s;
}
console.log(run(undefined, JSON.parse("0")));
function main() {
  const held = [3];
  class K {
    #read() {
      return held[0];
    }
    count() {
      return this.#read();
    }
  }
  JSON.parse("{}").kept = K;
  console.log(run(new K(), JSON.parse("2")));
}
main();
