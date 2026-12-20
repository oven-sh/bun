// inferred, sealed
// The system does not take back a page that is locked, so it still has its bytes.
import { dlopen } from "bun:ffi";

setTimeout(async () => {
  const { mlock } = dlopen("libc.so.6", { mlock: { args: ["ptr", "usize"], returns: "int" } }).symbols;
  let [dirty, all] = [0, []];
  for (let round = 0; round < 12; round++) {
    all = Array.from({ length: 1000 }, () => new Uint8Array(1e5));
    for (const bytes of all) ((dirty += bytes[0] + bytes.at(-1)), bytes.fill(7));
    if (round < 2) all.forEach((bytes, n) => mlock(bytes, n % 250 === 9 ? 1 : 0));
    all.length = 0;
    Bun.gc(true);
    await Bun.sleep(1);
    all.push(new Uint8Array(3e8));
  }
  console.log(dirty ? "new arrays have old bytes" : "done");
});
