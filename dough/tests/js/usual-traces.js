const names = s => s.split("\n").slice(1, 4).map(l => l.trim().split(" ")[1]).join();
let late;
const now = x => {
  late = new Error("x");
  return x;
};
function f(i) {
  [i, 1].map(now);
  return names(late.stack);
}
const seen = new Set();
for (let i = 0; i < 300; i++) seen.add(f(i));
console.log([...seen]);
