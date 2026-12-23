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

new Bun.Archive(Bun.file("in.zip"), { password: "secret" });
new Bun.Archive(new Uint8Array(), { format: "zip", password: new Uint8Array(), encoding: "shift_jis" });
new Bun.Archive(new ArrayBuffer(0), { password: new DataView(new ArrayBuffer(1)), encoding: "cp850" });
new Bun.Archive(new Blob([]), { password: process.env.PASSWORD, encoding: undefined });
new Bun.Archive(new Blob([]), { encoding: "ibm437" } satisfies Bun.ZipArchiveReadOptions);
new Bun.Archive(new Blob([]), process.env.PASSWORD ? { password: process.env.PASSWORD } : undefined);
// @ts-expect-error
new Bun.Archive(files, { format: "zip", password: "secret" });
// @ts-expect-error
new Bun.Archive(Bun.file("in.tar"), { format: "tar", password: "secret" });
// @ts-expect-error
new Bun.Archive(Bun.file("in.tar"), { compress: "gzip", encoding: "gbk" });
// @ts-expect-error
new Bun.Archive(Bun.file("in.zip"), { encoding: "utf-16le" });
// @ts-expect-error
new Bun.Archive(Bun.file("in.zip"), { encoding: "cp1" });
// @ts-expect-error
new Bun.Archive(Bun.file("in.zip"), { password: 1234 });
// @ts-expect-error
Bun.Archive.write("out.zip", files, { password: "secret" });

// @ts-expect-error
new Bun.Archive(Bun.file("in.zip"), { encoding: "ibm949" });

new Bun.Archive(Bun.file("in.tar.gz"), { maxExtractedSize: 1024 });
new Bun.Archive(new Uint8Array(), { format: "tar", maxExtractedSize: 1024 });
new Bun.Archive(new Blob([]), { compress: "gzip", level: 9, maxExtractedSize: 1024 });
new Bun.Archive(new ArrayBuffer(0), { format: "zip", password: "secret", maxExtractedSize: 1024 });
new Bun.Archive(new Blob([]), { maxExtractedSize: undefined } satisfies Bun.ZipArchiveReadOptions);
new Bun.Archive(new Blob([]), { maxExtractedSize: 1024 } satisfies Bun.ArchiveReadOptions);
declare const isZip: boolean;
declare const maybeLimit: number | undefined;
new Bun.Archive(new Blob([]), { format: isZip ? "zip" : "tar", maxExtractedSize: 1024 });
new Bun.Archive(new Blob([]), { format: isZip ? "zip" : undefined, maxExtractedSize: maybeLimit });
new Bun.Archive(new Blob([]), isZip ? { format: "zip", password: "secret" } : { format: "tar", maxExtractedSize: 1024 });
new Bun.Archive(new Blob([]), maybeLimit === undefined ? undefined : { maxExtractedSize: maybeLimit });
// @ts-expect-error
new Bun.Archive(new Blob([]), { format: "zip", compress: "store", maxExtractedSize: 1024 });
// @ts-expect-error
new Bun.Archive(Bun.file("in.zip"), { maxExtractedSize: "1024" });
// @ts-expect-error
new Bun.Archive(files, { maxExtractedSize: 1024 });
// @ts-expect-error
new Bun.Archive(files, { format: "zip", maxExtractedSize: 1024 });
// @ts-expect-error
new Bun.Archive(Bun.file("in.tar"), { format: "tar", maxExtractedSize: 1024, password: "secret" });
// @ts-expect-error
Bun.Archive.write("out.tar", files, { maxExtractedSize: 1024 });
// @ts-expect-error
new Bun.Archive(new Blob([])).extract("out", { maxExtractedSize: 1024 });
[files, { format: "zip" }] satisfies ConstructorParameters<typeof Bun.Archive>;

interface NamedOptions extends Bun.ArchiveOptions {
  name: string;
}
interface LeveledReadOptions extends Bun.ZipArchiveReadOptions {
  level?: number;
}
new Bun.Archive(new Blob([]), { format: "zip", level: 6, password: "secret" } as LeveledReadOptions);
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
