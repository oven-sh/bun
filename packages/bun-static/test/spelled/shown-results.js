// Arguments that come back from the engine, as a result or in an error.
import { hash } from "node:crypto";
import { rmSync } from "node:fs";

if (process.argv[3] === "wild") {
  for (const path of [new URL("file:///proc"), Buffer.from("/proc")])
    try {
      rmSync(path);
    } catch (error) {
      console.log(error.code, String(error.path), JSON.stringify(error.info));
    }
  const out = Buffer.alloc(16);
  console.log(hash("md5", "a", out) === out, out.toString("hex"));
}
