// Under: --obfuscate: the executable holds no path of the machine that built it
import { createRequire } from "node:module";
import { basename } from "node:path";
import { value } from "./files/subject";
const name = Buffer.from("c3ViamVjdA==", "base64").toString();
const ways: Record<string, () => string> = {
  "createRequire": () => createRequire(import.meta.url).resolve("./files/" + name),
  "require.resolve": () => require.resolve("./files/" + name),
  "require": () => require("./files/" + name).value,
};
console.log(value);
for (const [way, find] of Object.entries(ways)) {
  try {
    console.log(way, basename(find()));
  } catch (error) {
    console.log(way, String(error));
    console.log(import.meta.url, import.meta.path, Bun.main, process.execPath);
    for (const written of ["./files/subject", "./files/subject.ts", import.meta.dir + "/files/subject.ts"]) {
      for (const from of [import.meta.url, import.meta.path]) {
        try {
          console.log(written, "from", from, "is", createRequire(from).resolve(written));
        } catch (error) {
          console.log(written, "from", from, "fails:", String(error));
        }
      }
    }
  }
}
