let events = [];
/** Notes that it has happened, and returns the value. */
export const log = (event, value) => (events.push(event), value);

export function show(x) {
  if (x instanceof Map) return `Map${show([...x])}`;
  if (typeof x === "function") return "function";
  if (typeof x !== "object" || !x)
    return Object.is(x, -0) ? "-0" : typeof x === "string" ? JSON.stringify(x) : String(x);
  const keys = Reflect.ownKeys(x);
  let text = x.constructor?.name + "{";
  for (let n = 0; n < keys.length; n++) text += String(keys[n]) + ":" + show(x[keys[n]]) + " ";
  return text + "}";
}
/** Prints what the function does. */
export function check(name, f, omitsMessage) {
  let outcome;
  events = [];
  try {
    outcome = show(f());
  } catch (error) {
    outcome = `throws ${omitsMessage ? error.name : error}`;
  }
  console.log(name, outcome, events.join());
}
/** The functions between that and "check". */
export function callers() {
  const names = new Error().stack.split("\n").map(line => /at (\S+) \(/.exec(line)?.[1]);
  return names.slice(2, names.indexOf("check")).join(" < ");
}
/** Runs the checks before and after the change to the built-ins that the argument names. Without one, it lists those. */
export function runWith(changes, checkAll) {
  if (!process.argv[2]) return console.log(Object.keys(changes).join());
  checkAll();
  changes[process.argv[2]]();
  checkAll();
}
