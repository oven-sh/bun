import { execFileSync } from "node:child_process";
import fs from "node:fs";
import promises from "node:fs/promises";
import { checkpoint, log } from "./common.js";
import asset from "./peers/asset.txt" with { type: "file" };

const shown = x =>
  x instanceof ArrayBuffer || ArrayBuffer.isView(x)
    ? [x.constructor.name, x.byteLength, Buffer.from(x).toString("hex", 0, 9)]
    : x;
const attempt = f =>
  Promise.resolve()
    .then(f)
    .then(shown, e => [e.name, e.message, e.code, e.errno, e.syscall, e.path]);
const drained = async stream => Buffer.concat(await Array.fromAsync(stream));
async function readAsset() {
  log(
    fs.readFileSync(asset, "utf8"),
    shown(await promises.readFile(asset)),
    fs.statSync(asset).size,
    fs.existsSync(`${asset}x`),
  );
  log(
    await Bun.file(asset).text(),
    await Bun.file(asset).slice(3, 9).text(),
    `${await fs.createReadStream(asset, { start: 3 }).toArray()}`,
  );
}
await readAsset();
checkpoint();
await readAsset();

process.umask(0);
log(
  await Bun.write("d/e/a.json", '\ufeff{"é":1}'),
  await Bun.write("big", Buffer.from("abcdefg".repeat(3e5))),
  await Bun.write("empty", ""),
);
log(
  fs.statSync("d/e/a.json").mode,
  fs.statSync("d").mode,
  await attempt(() => Bun.write("d", "x")),
  await Bun.file("d/e/a.json").json(),
);
for (const path of ["d/e/a.json", "big", "empty", "none", "d", "/proc/sys/kernel/ostype"]) {
  log(
    path,
    Bun.file(path).name,
    Bun.file(path) instanceof Blob,
    path !== "d" && Bun.file(path).size,
    await Bun.file(path).exists(),
  );
  for (const part of [
    f => f,
    f => f.slice(0, 4),
    f => f.slice(2),
    f => f.slice(1, 3e5).slice(2, 4e5),
    f => f.slice(3, 1),
  ])
    log(await attempt(() => part(Bun.file(path)).arrayBuffer()), await attempt(() => part(Bun.file(path)).bytes()));
  log(await attempt(() => drained(Bun.file(path).stream())));
}
const reader = Bun.file("big").stream().getReader();
log((await reader.read()).done, await reader.cancel(), shown(await drained(Bun.file("big").slice(5, 6e5).stream())));

// Both ends of a pipe wait for the other.
execFileSync("mkfifo", ["pipe"]);
const reading = promises.readFile("pipe", "utf8");
checkpoint();
log(await promises.writeFile("pipe", "x".repeat(2e5)), (await reading).length);
const [from, to] = await Promise.all([promises.open("pipe"), promises.open("pipe", "w")]);
const first = from.read(Buffer.alloc(3));
log((await to.write("abcdef")).bytesWritten, `${(await first).buffer}`);
const rest = drained(Bun.file(from.fd).stream());
log(await to.close(), `${await rest}`, await from.close());

if (process.env.ENGINE_AT) {
  const file = Bun.file("d/e/a.json");
  log(
    file.type,
    await new Response(file).text(),
    await new Response(file.slice(4)).text(),
    await Bun.write("copy", file),
    await file.text(),
  );
  log(
    await Bun.spawn(["cat"], { stdin: file }).stdout.text(),
    await Bun.write(Bun.file("copy"), "1"),
    await Bun.file("copy").delete(),
  );
}
