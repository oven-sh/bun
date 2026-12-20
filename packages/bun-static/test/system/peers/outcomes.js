// For the programs named web-*.js.

/** A text that tells apart what JSON would not. */
export function shown(x, seen = []) {
  if (typeof x === "string") return JSON.stringify(x);
  if (typeof x === "function") return "function";
  if (typeof x !== "object" || !x) return Object.is(x, -0) ? "-0" : String(x);
  if (seen.includes(x)) return `#${seen.indexOf(x)}`;
  const all = items => Array.from(items, item => shown(item, [...seen, x])).join();
  const name = x.constructor?.name;
  if (x instanceof Error) return `${x.name}(${x.code}, ${x.message})`;
  if (x instanceof Blob) return `${x instanceof File ? "File" : "Blob"}(${all([x.size, x.type, x.name])})`;
  if (x instanceof ArrayBuffer) return `${name}(${x.detached ? "detached" : new Uint8Array(x)})`;
  if (ArrayBuffer.isView(x)) return `${name}(${new Uint8Array(x.buffer, x.byteOffset, x.byteLength)})`;
  if (x instanceof Date || x instanceof RegExp) return `${name}(${x.valueOf()})`;
  return `${Array.isArray(x) ? "" : name}[${all(Symbol.iterator in x ? x : Object.entries(x))}]`;
}
/** Runs the functions in turn, and prints what each returns, throws or rejects with. */
export async function outcomes(cases) {
  for (const [name, f] of Object.entries(cases)) {
    let how = "throws";
    try {
      const result = f();
      how = "rejects";
      console.log(`${name}: ${shown(await result)}`);
    } catch (error) {
      console.log(`${name} ${how}: ${shown(error)}`);
    }
  }
}
export const streamOf = (...chunks) =>
  new ReadableStream({ pull: c => (chunks.length ? c.enqueue(chunks.shift()) : c.close()) });
export const bytesOf = text => new TextEncoder().encode(text);
export const turn = () => new Promise(resolve => setTimeout(resolve, 1));
