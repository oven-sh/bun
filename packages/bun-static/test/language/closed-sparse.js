// No built-in fills the gaps of these, which together are larger than the heap.
const n = process.argv.length - 2;
const kept = [];
function make(far = 6e6) {
  const list = [3.5, , "b"];
  list[far / 2 + n] = "a";
  list[far + n] = 1.5;
  return (kept.push(list), list);
}
const show = list => list.length + " " + Object.keys(list).map(key => key + ":" + list[+key]);
const log = (...parts) => console.log(parts.join(" "));
let list;
make().forEach((x, i, all) => (log(i, x), i || (all[5e6 + n] = "late")));
log(
  make().some(x => x === 1.5),
  make().every(x => x !== "a"),
  make().find(x => x === "a"),
  make().findIndex(x => x === "a"),
);
log(
  make().findLast(x => x === "b"),
  make().findLastIndex(x => x === "a"),
);
log(
  make().reduce((a, x, i) => "" + a + x + i),
  make().reduceRight((a, x, i) => a + x + i, ""),
);
log(
  make().indexOf(1.5),
  make().indexOf(7),
  make().lastIndexOf("a"),
  make().includes("a"),
  make().includes(undefined, 4),
);
log(
  make().join(""),
  make().filter(Boolean).join(),
  make().flat().join(),
  make()
    .flatMap(x => [x, x])
    .join(),
);
log(show(make().map((x, i) => "" + x + i)), show(make().slice(1)), show([1].concat(make(), 2, [3], make())));
log((list = make()).pop(), list.pop(), show(list), list.shift(), show(list), list.unshift(1, 2), show(list));
log(show((list = make()).splice(2, 4e6, "x", "y")), show(list), list.push(1, 2), show(list));
log(show(make().reverse()), show(make().sort()));
let count = 0;
for (const x of make()) if (x) count++;
for (const [i, x] of make().entries()) if (x) count += i;
log(count);
list = make(4e9);
log(list.at(2e9), list.indexOf(1.5, -3), list.lastIndexOf("a", 2e9 + 1), show(list.slice(2e9 - 1, 2e9 + 2)));
log(show(list.splice(4e9 - 1, 1, "x", "y")), list.pop(), show(list));
log(show(list.fill(0, 1, 3).copyWithin(7, 0, 2)), show(Object.assign([], list)));
console.log(list);
for (let i = 0; i < 60; i++) count += make(3e7).indexOf("b") + make(3e7).pop() + make(3e7).slice(0, 2).length;
log(count, kept.length > 100);
