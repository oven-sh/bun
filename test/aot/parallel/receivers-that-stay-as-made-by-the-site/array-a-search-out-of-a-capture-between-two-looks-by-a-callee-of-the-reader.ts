// Array, a search, out of a capture: between two looks by a callee of the reader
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
let turns = 0;
between = () => {
  if (++turns === 3) Object.defineProperty(other, "indexOf", { value: () => "mine", configurable: true });
};
for (let i = 0; i < 3; i++) {
  look(other);
  look(plain);
}
seen.push(atEnd());
console.log(seen.join());
