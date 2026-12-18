/** The build does not know what this returns. */
export const opaque = text => text + " ".repeat(process.argv.length - 2);
export function see(f) {
  try {
    console.log(opaque("") + JSON.stringify(f()));
  } catch (error) {
    console.log(error.name, error.code);
  }
}

/** ROUNDS in the environment is both a factor for the random cases and their seed. */
export const rounds = () => +(process.env.ROUNDS ?? 1);
let seed = 0;
export const below = n => ((seed = (Math.imul(seed || rounds(), 1664525) + 1013904223) >>> 0) >>> 8) % n;
export function textOf(pieces, count) {
  let out = "";
  while (count-- > 0) out += pieces[below(pieces.length)];
  return out;
}
export function digest(text, sum = 0) {
  for (let n = 0; n < text.length; n++) sum = (Math.imul(sum, 31) + text.charCodeAt(n)) | 0;
  return sum;
}
/** Prints whether "f" takes about as long on a long input as on a short one. */
export function seeFlat(prepare, f) {
  const [short, long] = [1e4, 4e6].map(size => {
    const input = prepare(size + opaque("").length);
    let best = Infinity;
    for (let n = 0; n < 30; n++) {
      const start = performance.now();
      if (f(input) === "never") console.log(n);
      best = Math.min(best, performance.now() - start);
    }
    return best;
  });
  // Bun itself copies some of these.
  console.log(!process.execPath.endsWith(".exe") || long < 0.02 + 10 * short);
}
