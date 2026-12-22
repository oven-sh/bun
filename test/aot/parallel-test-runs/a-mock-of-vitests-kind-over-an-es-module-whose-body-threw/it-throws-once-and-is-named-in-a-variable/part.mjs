console.log("SAID the body of part");
if (!globalThis.threw) {
  globalThis.threw = true;
  throw new Error("part");
}
export const a = 1;
