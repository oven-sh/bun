import { expectType } from "./utilities";

const files = {
  "text.txt": "text",
  "blob.bin": new Blob([]),
  "bytes.bin": new Uint8Array(),
  "disk.txt": Bun.file("disk.txt"),
  "run.sh": { data: "#!/bin/sh", mode: 0o755 },
  "plain.txt": { data: Bun.file("disk.txt") },
} satisfies Bun.ArchiveInput;

new Bun.Archive(files);
new Bun.Archive(files, {});
new Bun.Archive(files, { compress: "gzip", level: 9 });
new Bun.Archive(files, { format: "tar", compress: "gzip" });
new Bun.Archive(files, { format: "zip" });
new Bun.Archive(files, { format: "zip", level: 9 });
new Bun.Archive(files, { format: "zip", compress: "deflate" });
new Bun.Archive(files, { format: "zip", compress: "store" });
new Bun.Archive(files, { format: "zip", compress: "zstd", level: 19 });
new Bun.Archive(Bun.file("in.zip"), { format: "zip" });

// @ts-expect-error
new Bun.Archive(files, { format: "rar" });
// @ts-expect-error
new Bun.Archive(files, { format: "zip", compress: "gzip" });
// @ts-expect-error
new Bun.Archive(files, { format: "tar", compress: "store" });
// @ts-expect-error
new Bun.Archive(files, { compress: "zstd" });
// @ts-expect-error
new Bun.Archive({ "run.sh": { mode: 0o755 } });
// @ts-expect-error
new Bun.Archive({ "run.sh": { data: "", mode: "755" } });

interface NamedOptions extends Bun.ArchiveOptions {
  name: string;
}
new Bun.Archive(files, { name: "a", compress: "gzip" } as NamedOptions);

expectType(Bun.Archive.write("out.zip", files, { format: "zip" })).is<Promise<void>>();
Bun.Archive.write("out.zip", files, { compress: "zstd", level: 19 });
Bun.Archive.write("out.zip", files, { compress: "gzip" });
// @ts-expect-error
Bun.Archive.write("out.zip", files, { format: "zip", compress: "gzip" });
// @ts-expect-error
Bun.Archive.write("out.zip", files, { format: "tar", compress: "store" });
// @ts-expect-error
Bun.Archive.write("out.zip", files, { compress: "lzma" });
expectType(new Bun.Archive(files).extract("out", { glob: "**", mtime: false })).is<Promise<number>>();
// @ts-expect-error
new Bun.Archive(files).extract("out", { mtime: 0 });
expectType(Bun.write("out.zip", new Bun.Archive(files, { format: "zip" }))).is<Promise<number>>();
