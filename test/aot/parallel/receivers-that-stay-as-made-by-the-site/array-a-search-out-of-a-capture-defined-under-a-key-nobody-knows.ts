// Array, a search, out of a capture: defined under a key nobody knows
let between = () => {};
let atEnd: () => unknown = () => "";
const reader = (() => {
  let at: any;
  return {
    put(it: any) {
      at = it;
    },
    ask() {
      const it: number[] = at;
      between();
      return it.indexOf(2);
    },
  };
})();
function ask() {
  return reader.ask();
}
const seen: unknown[] = [];
function look(it: any) {
  reader.put(it);
  try {
    seen.push(String(ask()));
  } catch (error) {
    seen.push((error as Error).name);
  }
}
function make() {
  return [1, 2, 3, 4];
}
const plain = make();
for (let i = 0; i < 3; i++) look(plain);
const other: any = make();
const k: any = process.env.NO_SUCH_VARIABLE_OF_THIS_TEST ?? "indexOf";
Object.defineProperty(other, k, { value: () => "mine", configurable: true });
for (let i = 0; i < 3; i++) {
  look(other);
  look(plain);
}
seen.push(atEnd());
console.log(seen.join());
