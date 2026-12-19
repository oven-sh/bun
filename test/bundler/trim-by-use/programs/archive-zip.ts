import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const folder = mkdtempSync(join(tmpdir(), "trim-archive-zip-"));
const text = Buffer.alloc(1_200_000, "zip ").toString();
await Bun.write(join(folder, "on-disk.txt"), text);
for (const compress of ["deflate", "store", "zstd"] as const) {
  const path = join(folder, compress + ".zip");
  const files = { "small.txt": text.slice(0, 300), "folder/lärge.txt": Bun.file(join(folder, "on-disk.txt")) };
  console.log(compress, await Bun.write(path, new Bun.Archive(files, { format: "zip", compress })));
  const archive = new Bun.Archive(Bun.file(path));
  for (const [name, file] of await archive.files()) console.log(name, file.size);
  console.log(
    "extracted",
    await archive.extract(join(folder, compress), { glob: "folder/**" }),
    readFileSync(join(folder, compress, "folder/lärge.txt"), "utf8") === text,
  );
}
rmSync(folder, { recursive: true, force: true });
await new Bun.Archive(new Uint8Array(30), { format: "zip" }).files().catch(error => console.log(error.code));
