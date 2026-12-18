import fs from "node:fs";
import { tmpdir } from "node:os";

const isWild = process.argv[3] === "wild";
const root = fs.mkdtempSync(tmpdir() + "/bun-static-changes-");
const at = name => root + "/" + name;
async function step(f) {
  try {
    console.log(typeof (await f()));
  } catch (error) {
    console.log(error.code, error.message.replaceAll(root, ""));
  }
  console.log(
    fs
      .readdirSync(root)
      .sort()
      .map(name => name[0] + fs.lstatSync(at(name)).mode + " " + fs.lstatSync(at(name)).size)
      .join(),
  );
}
fs.writeFileSync(at("a"), "abcdef");
fs.mkdirSync(at("d/e"), { recursive: true, mode: 0o777 });
for (const f of [
  ...["wx", "a", "w", "wx"].map(flag => () => fs.writeFileSync(at("w"), flag, { flag, mode: 0o600 })),
  (fd = fs.openSync(at("a"))) => console.log(fs.readSync(fd, Buffer.alloc(2)), fs.readFileSync(fd, "utf8")),
  () => fs.copyFileSync(at("a"), at("b")),
  () => fs.promises.copyFile(at("a"), at("d/e/é")),
  () => fs.symlinkSync("d", at("s")),
  () => fs.promises.link(at("a"), at("l")),
  () => fs.truncateSync(at("l"), 2),
  () => fs.fsyncSync(fs.openSync(at("a"))),
  () => fs.rmSync(at("s"), { recursive: true }),
  () => fs.promises.rm(at("b")),
  () => fs.rmSync(at("absent"), { force: true }),
  () => fs.promises.mkdtemp(at("t")),
])
  await step(f);
if (isWild)
  for (const f of [
    () => fs.promises.rm(at("d"), { force: true }),
    () => fs.rmSync(at("d")),
    () => fs.rmSync(at("absent")),
    () => fs.rmSync(at("a"), { force: undefined }),
    () => fs.symlinkSync("d", at("a")),
    () => fs.copyFileSync(at("d"), at("c")),
    () => fs.promises.mkdtemp(at("u"), "buffer"),
  ])
    await step(f);
fs.rmSync(root, { recursive: true, force: true });
console.log(fs.existsSync(root));
