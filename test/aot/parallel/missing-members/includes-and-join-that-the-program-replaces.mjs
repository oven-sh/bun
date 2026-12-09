// The realm has Iterator.prototype.includes and join. A store that lays a member only where there is none is passed over, and a plain store replaces the member for every call after it.
console.log([1, 2].values().includes(2), [1, 2].values().join("+"));
Iterator.prototype.includes ??= () => "never laid";
Iterator.prototype.join ??= () => "never laid";
console.log([1, 2].values().includes(2), [1, 2].values().join("+"));
const builtIns = [Iterator.prototype.includes, Iterator.prototype.join];
Iterator.prototype.includes = function (searched) {
  return "stored by the program: " + [...this].indexOf(searched);
};
Iterator.prototype.join = function (separator) {
  return "stored by the program: " + [...this].join(separator);
};
console.log([1, 2].values().includes(2), [1, 2].values().join("+"));
[Iterator.prototype.includes, Iterator.prototype.join] = builtIns;
console.log([1, 2].values().includes(2), [1, 2].values().join("+"));
delete Iterator.prototype.includes;
delete Iterator.prototype.join;
for (const call of [() => [1, 2].values().includes(2), () => [1, 2].values().join("+")]) {
  try {
    call();
  } catch (error) {
    console.log(error.constructor.name);
  }
}
