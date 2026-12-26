export { checkpoint } from "../system/common.js";

const ROOT = process.cwd();
/** Unlike JSON, it tells all values apart, and has the attributes of each property. */
export function describe(x) {
  if (typeof x === "string") return JSON.stringify(x).replaceAll(ROOT, "root");
  if (typeof x === "bigint") return `${x}n`;
  if (typeof x === "function") return `function ${x.name}(${x.length})`;
  if (typeof x !== "object" || !x) return Object.is(x, -0) ? "-0" : String(x);
  const name = Object.getPrototypeOf(x)?.constructor.name;
  if (ArrayBuffer.isView(x)) return `${name}[${x.join()}]`;
  if (Array.isArray(x)) return `[${x.map(describe)}]`;
  const isError = x instanceof Error;
  const keys = Reflect.ownKeys(x).filter(
    key => !isError || !/^(stack|(original)?(line|column)|sourceURL)$/i.test(String(key)),
  );
  const members = (isError ? keys.sort() : keys).map(key => {
    const d = Object.getOwnPropertyDescriptor(x, key);
    // Those of Bun's system errors cannot be deleted.
    if (isError && "syscall" in x) d.configurable = true;
    const marks = ["writable", "enumerable", "configurable"].map(what => (d[what] === false ? `-${what[0]}` : ""));
    return `${String(key)}${marks.join("")}:${d.get ? "get" : describe(d.value)}${d.set ? " set" : ""}`;
  });
  return `${name}${isError ? ` ${x.code}` : ""}{${members}}`;
}
/** Prints what each function returns or throws. */
export function show(...functions) {
  for (const f of functions)
    try {
      console.log(describe(f()));
    } catch (error) {
      console.log(`throws ${describe(error)}`);
    }
}
/** The same for promises, one after the other. */
export async function showLater(...functions) {
  for (const f of functions) {
    let result;
    try {
      console.log(describe(await (result = f())), result instanceof Promise ? "later" : "at once");
    } catch (error) {
      console.log(`${result ? "rejects with" : "throws"} ${describe(error)}`);
    }
  }
}
