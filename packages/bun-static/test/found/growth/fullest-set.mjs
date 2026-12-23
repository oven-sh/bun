// parts, sealed
const set = new Set();
function errorOf(add) {
  try {
    while (set.size <= 2 ** 25 * process.argv.length) add(set.size);
  } catch (error) {
    return error.name;
  }
}
const names = [errorOf(n => set.add(n)), errorOf(n => Reflect.apply(Set.prototype.add, set, [n]))].join();
console.log(names === "RangeError,RangeError" && set.add(1).has(2) ? "done" : names);
