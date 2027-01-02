// Arrays change after a function has begun, and before it uses its rest parameter.
const show = (...list) => list.length + ":" + list[0];
const { values } = Array.prototype;
function spreads(...list) {
  Array.prototype[Symbol.iterator] = function* () {
    yield "other";
  };
  const text = show(...list);
  Array.prototype[Symbol.iterator] = values;
  return text;
}
console.log(spreads(1, 2, process.argv.length));
try {
  ((a = rest.length, ...rest) => console.log(a))();
} catch (error) {
  console.log(error.name);
}
