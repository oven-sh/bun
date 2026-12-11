let seed;
export const below = n => ((seed = (Math.imul(seed ?? +(process.argv[2] ?? 1), 1103515245) + 12345) | 0) >>> 8) % n;
export const pick = (...items) => items[below(items.length)];
export const text = (most, ...parts) => Array.from({ length: below(most) }, () => pick(...parts)).join("");
export function report(label, f) {
  try {
    console.log(JSON.stringify([label, f()], (_, x) => (Object.is(x, -0) ? "-0" : x)));
  } catch (error) {
    console.log(JSON.stringify([label, error.name, error.code, error.message]));
  }
}
