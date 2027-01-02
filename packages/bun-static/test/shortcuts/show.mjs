/** The steps that the program could see during the current case. */
export const steps = [];

function describe(x, depth = 0) {
  if (typeof x === "string") return JSON.stringify(x.length > 200 ? [x.length, x.slice(0, 50), x.slice(-50)] : x);
  if (typeof x === "function") return "function";
  if (typeof x !== "object" || !x) return Object.is(x, -0) ? "-0" : typeof x === "bigint" ? `${x}n` : String(x);
  if (depth > 2) return "object";
  const members = Reflect.ownKeys(x).map(key => {
    const { value } = Reflect.getOwnPropertyDescriptor(x, key);
    return `${String(key)}: ${describe(value, depth + 1)}`;
  });
  return `{${members.join(", ")}}`;
}
export function outcome(f, ...args) {
  steps.length = 0;
  try {
    const result = f(...args);
    return [...steps, describe(result)].join(" ");
  } catch (error) {
    // Bun quotes the source.
    return [...steps, error.name, error.message.replace(/ \((evaluating|near|In) .*/s, "")].join(" ");
  }
}
/** Prints a line for each of the first values, with the outcomes for all of the others. */
export function table(name, f, first = [0], second = [0], third = [0]) {
  first.forEach((a, n) => console.log(name, n, second.flatMap(b => third.map(c => outcome(f, a, b, c))).join(" | ")));
}
/** The same for data that is too deep or too long for "describe". */
export function fullTable(name, f, ...values) {
  function inPieces(...args) {
    const text = JSON.stringify([f(...args)], (_, x) => (x === undefined || Object.is(x, -0) ? describe(x) : x));
    return Array.from({ length: Math.ceil(text.length / 200) }, (_, n) => text.substr(200 * n, 200));
  }
  table(name, inPieces, ...values);
}

/** An equal string that is no constant. */
export const fresh = text => [...text].join("");
export const noisy = (name, value, text = value) => ({
  valueOf: () => (steps.push(`${name}.valueOf`), value),
  toString: () => (steps.push(`${name}.toString`), text),
});
export const NUMBERS = [0, -0, 1, -1, 2, 0.5, -1.5, 31, 255, 65535, 65536, 2 ** 31, 2 ** 53 - 1, 2 ** 53, 1e21, 1e-7];
export const ODD = [NaN, Infinity, -Infinity, undefined, null, true, "", " 7 ", "x", 5n, Symbol("s"), noisy("n", 3)];
