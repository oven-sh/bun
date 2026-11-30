import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
// @ts-expect-error @types/node does not have them yet
import { createZipArchive, createZipArchiveSync, ZipBuffer, ZipEntry, ZipFile, zipFiles } from "node:zlib";

const folder = mkdtempSync(join(tmpdir(), "trim-zlib-zip-"));
const path = join(folder, "out.zip");
const data = Buffer.from("zip ".repeat(30_000));
const entries: unknown[] = [];
for (const method of ["deflate", "store", "zstd"]) {
  entries.push(ZipEntry.createSync("sync-" + method, data, { method }));
  entries.push(await ZipEntry.create("async-" + method, data, { method }));
  entries.push(ZipEntry.createStream("stream-" + method, [data], { method }));
}
writeFileSync(path, await buffer(createZipArchive(entries, "comment")));

const file = await ZipFile.open(path, { writable: true });
await file.add("added", data);
await file.delete("sync-store");
for await (const entry of file) console.log(entry.name, entry.method, (await entry.content()).equals(data));
console.log("stream", (await buffer(await file.stream("stream-zstd"))).equals(data));
const compact = new ZipBuffer(file.compactSync());
await file.close();
console.log(compact.size, compact.comment, compact.get("added").contentSync().equals(data));
console.log("files", [...new ZipBuffer(await buffer(zipFiles([[path, "inner.zip"]]))).keys()].join());
console.log("empty", Buffer.concat([...createZipArchiveSync([])]).length);
rmSync(folder, { recursive: true, force: true });
