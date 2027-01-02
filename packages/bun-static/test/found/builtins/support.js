// The build makes these.
export const [unread, sealed] = [{ neverRead: 1 }, [{ tag: 1 }, { tag: 2 }]];
sealed[0].optional = 1;
export const kept = (function () {
  return arguments;
})(1);

export const one = Math.min(process.argv.length, 1);
let steps = "";
export const step = what => ((steps += ` ${what}`), one);
export function fail() {
  throw new EvalError("own");
}
export function text(list) {
  let out = `${list.length}:`;
  for (let i = 0; i < list.length; i++) if (i in list) out += ` ${i}=${String(list[i])}`;
  return out;
}
/** `f` gives a primitive. */
export function attempt(f) {
  try {
    return String(f());
  } catch (error) {
    return error.name;
  }
}
export function check(name, f) {
  steps = "";
  console.log(`${name}: ${attempt(f)}${steps}`);
}
