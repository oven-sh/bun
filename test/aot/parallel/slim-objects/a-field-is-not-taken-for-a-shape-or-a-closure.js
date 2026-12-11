// The second field lies where other cells have their shape or their code, and passes no test for either.
// Flags: --aot-testing=SlimEveryLayout
let list = null;
for (let i = 0; i < 20000; i++) list = { count: i | 0, next: list };
class Other {
  count = 0.5;
  twice() {
    return 1;
  }
}
const strangers = [new Other(), () => 2, "text", [3]];

function describe(value) {
  if (typeof value === "function") return value();
  if (value instanceof Other) return value.twice();
  return value.count ?? value.length;
}
let sum = 0;
let refused = 0;
for (let node = list; node; node = node.next) {
  const value = node.count % 3 ? node : strangers[node.count % 4];
  sum += describe(value);
  if (node.count < 200) {
    try {
      value();
    } catch {
      refused++;
    }
  }
}
console.log(sum, refused);
