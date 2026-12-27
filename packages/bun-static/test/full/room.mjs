// With the argument "end", the heap gets full. Otherwise there are more bytes than the lower heap holds, and never touched.
export const MB = 2 ** 20;
export const isAtEnd = process.argv[2] === "end";
const [ballast, source] = [[], Buffer.alloc(8 * MB, "ab")];

export function leave(megabytes) {
  if (!isAtEnd) {
    while (ballast.length < 64) ballast.push(new Uint8Array(64 * MB));
    return;
  }
  try {
    // Bytes would go outside.
    for (;;) ballast.push(source.toString("latin1"));
  } catch {}
  ballast.length -= megabytes / 8;
  Bun.gc(true);
}
export function release() {
  for (const x of ballast)
    if (x.length && (isAtEnd ? x[0] !== "a" || x[x.length - 1] !== "b" : x[0])) console.log("the ballast has changed");
  ballast.fill("");
  Bun.gc(true);
}
export function refused(error) {
  if (!isAtEnd || !(error instanceof RangeError || error.code === "ENOMEM")) throw error;
  console.error("refused");
  return "refused";
}
export function report(name, first, second) {
  console.log(name, second, first === "refused" || first === second);
}
export function digest(list) {
  let hash = 0;
  for (let n = list.length - 1; n >= 0; n -= 4099)
    hash = (hash * 31 + (typeof list === "string" ? list.charCodeAt(n) : list[n])) | 0;
  return list.length + ":" + hash;
}
