// system.test.ts runs each program here without the engine, and again with it starting at each checkpoint.

let count = 0;
/** Simpler text is interpreted without the engine. */
export function checkpoint() {
  if (++count === +process.env.ENGINE_AT) new Function("return class {}")();
}
export const log = (...values) => console.log(JSON.stringify(values, (_, x) => (typeof x === "bigint" ? `${x}n` : x)));
checkpoint();
