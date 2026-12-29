const [ballast, source] = [[], Buffer.alloc(2 ** 20 + 1, "ab")];

/** Fills the heap. */
export function leave(megabytes) {
  Bun.gc(true);
  try {
    for (;;) ballast.push(source.toString("latin1"));
  } catch {}
  release(megabytes);
}
export function release(megabytes = ballast.length) {
  while (megabytes--) ballast.pop();
  Bun.gc(true);
}
export function attempt(name, action) {
  try {
    console.log(name, `${action()}`);
  } catch (error) {
    // Where there may be other realms, the engine only throws the text.
    console.log(name, `threw ${error.message ?? error}`);
  }
}
