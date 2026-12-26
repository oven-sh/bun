// Random cases, each of which prints the order of its steps. SEEDS="<first> <count>" runs others.

let [state, steps] = [0, []];
export const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 10) % n;
export const choose = makers => makers[below(makers.length)]();
const shown = x =>
  x instanceof Promise
    ? "promise"
    : x instanceof Error
      ? x.name + (x.errors ? shown(x.errors) : "")
      : typeof x === "function"
        ? "function"
        : Object(x) === x
          ? `{${Object.keys(x).map(key => `${key}:${shown(x[key])}`)}}`
          : `${x}`;
export const note = (what, x) => (steps.push(`${what} ${shown(x)}`), x);
export function mayFail(x) {
  if (!below(25)) throw "failure";
  return x;
}

const undone = [];
/** Until the end of the case. Without a descriptor, it deletes the property. */
export function change(o, key, descriptor) {
  const old = Object.getOwnPropertyDescriptor(o, key);
  undone.push(() => (old ? Object.defineProperty(o, key, old) : delete o[key]));
  descriptor ? Object.defineProperty(o, key, { ...descriptor, configurable: true }) : delete o[key];
}
export function spyOn(o, key) {
  const original = o[key];
  function value(...args) {
    return (note(key), original ? original.apply(this, args) : {});
  }
  change(o, key, { value, writable: true });
}
export async function runCases(usualCount, run) {
  const [first, count] = (process.env.SEEDS ?? `1 ${usualCount}`).split(" ").map(Number);
  for (let seed = first; seed < first + count; seed++)
    await new Promise(next =>
      setImmediate(() => {
        [state, steps] = [Math.imul(seed, 2654435761), []];
        try {
          run();
        } catch (error) {
          note("thrown", error);
        }
        setImmediate(() => {
          while (undone.length) undone.pop()();
          (console.log(seed, steps.join()), next());
        });
      }),
    );
}
