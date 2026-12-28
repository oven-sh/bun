import { mkdirSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";

const isWild = process.argv[3] === "wild";
const directory = tmpdir() + "/bun-static-blobs-" + process.pid;
async function show(name, f) {
  try {
    console.log(name, JSON.stringify(await f()));
  } catch (error) {
    console.log(name, error.name, error.code, error.errno, error.syscall, error.message.replace(directory, ""));
  }
}
async function readEachWay(name, file) {
  await show(name + "-text", () => file().text());
  await show(name + "-json", () => file().json());
  await show(name + "-bytes", async () => {
    const bytes = await file().bytes();
    return [bytes.constructor.name, bytes.byteOffset, bytes.buffer.byteLength, bytes.join()];
  });
  await show(name + "-buffer", async () => new Uint8Array(await file().arrayBuffer()).join());
  await show(name + "-exists", () => file().exists());
}
async function all() {
  const path = directory + "/a.json";
  // prettier-ignore
  const contents = ["", " ", "\xff\xfe", "\xff\xfea", "1", "{", '{"a":[-0,1e999,"\xc3\xa9"],"__proto__":1}', "\xef\xbb\xbf[1]", "\xef\xbb\xbf", "\xff\xfe2\0", "\xff\xfea\0b", "\xfe\xff\0a", '"a\xff\xe2\x82"'];
  for (const text of contents) (writeFileSync(path, text, "latin1"), await readEachWay("file", () => Bun.file(path)));
  await readEachWay("absent", () => Bun.file(directory + "/absent"));
  const [seen, unseen] = [Bun.file(path), Bun.file(path)];
  await seen.exists();
  writeFileSync(path, "longer than it was before");
  await show("stale", async () => [await seen.text(), seen.size, await unseen.text(), unseen.size]);
  unlinkSync(path);
  await show("gone", () => seen.exists());
  for (const data of ["a long é", Buffer.from("bc"), "\ud800"])
    await show("write", async () => [await Bun.write(path, data), readFileSync(path, "hex"), statSync(path).mode]);
  await show("promises", async () => [await readFile(path), await readFile(path, "hex"), (await stat(path)).size]);
  await show("promises-absent", () => readFile(path + "x"));
  console.log(Bun.file(path) instanceof Blob, Bun.file(path).size, Bun.argv.length, Bun.stdin === Bun.stdin);
  return Bun.file(path);
}
mkdirSync(directory);
await show("input", () => Bun.stdin.text());
const file = await all();
if (isWild) {
  await show("members", async () => [
    file.size,
    file.type,
    await file.slice(1).text(),
    await new Response(file).text(),
  ]);
  for (const after of ["0123456789", "01", undefined]) {
    const path = directory + "/changed";
    writeFileSync(path, "01234");
    const changed = Bun.file(path);
    const { size } = changed;
    after ? writeFileSync(path, after) : unlinkSync(path);
    await show("changed", async () => [size, changed.slice(1).size, await changed.slice(1).text()]);
  }
  await show("sizes", () => [Bun.file(directory + "/absent").size, new Blob(["ab"]).size]);
  await show("printed", () => [Bun.inspect(file).replace(directory, ""), String(file), Object.keys(file), file]);
  await show("copy", async () => [await Bun.write(directory + "/b", file), await Bun.write(file, "x"), file.size]);
  for (const path of [directory, "/dev/null", "", "a\0", directory + "/b/c", 999, undefined])
    await readEachWay("odd", () => Bun.file(path));
  await all();
}
for (const name of readdirSync(directory)) unlinkSync(directory + "/" + name);
rmdirSync(directory);
