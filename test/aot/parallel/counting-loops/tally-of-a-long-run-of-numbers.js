// A loop that counts. The sum leaves 32 bits in the middle of the loop.
// Every operand is a number, of which the build knows nothing else.
const unknown = value => new CustomEvent("unknown", { detail: value }).detail;
const show = value =>
  Object.is(value, -0)
    ? "-0"
    : typeof value === "string"
      ? JSON.stringify(value)
      : typeof value === "bigint"
        ? value + "n"
        : typeof value === "symbol"
          ? "a symbol"
          : typeof value === "function"
            ? "a function"
            : Array.isArray(value)
              ? "[" + value.map(show).join(", ") + "]"
              : value !== null && typeof value === "object"
                ? "an object"
                : String(value);
function run(n) {
  let s = 0;
  for (let i = 0; i < n; i++) s += i;
  return s;
}
for (const given of unknown([[65535], [65536], [65537], [92681], [92682], [100000], [200000.5]])) {
  let answer;
  try {
    answer = show(run(+given[0]));
  } catch (error) {
    answer = "throws " + error.name;
  }
  console.log(given.map(show).join(", ") + " => " + answer);
}
