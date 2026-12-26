// A Bun.file whose file changes, and a write that must not empty its destination.
import fs from "node:fs";
import { checkpoint, log } from "./common.js";

const put = size => fs.writeFileSync("a", Buffer.alloc(size, "abcdefg"));
const count = async stream => Buffer.concat(await Array.fromAsync(stream)).length;
const attempt = promise => promise.catch(error => [error.name, error.code, error.message]);

const BEFORE = {
  exists: async file => (await file.exists(), file),
  size: file => (file.size, file),
  time: file => (file.lastModified, file),
  body: async file => (await count(new Response(file).body), file),
  tail: file => file.slice(-4),
  longTail: file => file.slice(-20),
};
const CHANGES = {
  grows: () => put(30),
  shrinks: () => put(8),
  written: file => Bun.write(file, "x".repeat(25)),
  method: file => file.write("x".repeat(25)),
  async writer(file) {
    const writer = file.writer();
    (writer.write("x".repeat(25)), await writer.end());
  },
};
const AFTER = [file => file.size, file => count(file.stream()), file => count(new Response(file).body)];
for (const before in BEFORE)
  for (const change in CHANGES)
    for (const after of AFTER) {
      const whole = (put(10), Bun.file("a"));
      const file = await BEFORE[before](whole);
      await CHANGES[change](whole);
      log(before, change, await after(file));
    }
const missing = Bun.file("missing");
log(await missing.exists(), await Bun.write("missing", "abc"), missing.size);
const slice = Bun.file(fs.openSync("a")).slice(2, 7);
log(await count(slice.stream()), await attempt(count(slice.stream())));
checkpoint();

const failed = () => new ReadableStream({ start: controller => controller.error(new Error("failed")) });
const SOURCES = {
  stream: () => Bun.file("a").stream(),
  link: () => Bun.file("link").stream(),
  slice: () => Bun.file("a").slice(5).stream(),
  body: () => new Response(Bun.file("a")).body,
  grown(stream = new Response(Bun.file("a").slice(5)).body) {
    return (fs.appendFileSync("a", "more"), stream);
  },
  grownResponse(response = new Response(Bun.file("a").slice(5))) {
    return (response.body, fs.appendFileSync("a", "more"), response);
  },
  other: () => Bun.file("missing").stream(),
  hadReader(stream = Bun.file("a").stream()) {
    return (stream.getReader().releaseLock(), stream);
  },
  failed,
  failedBody: () => new Response(failed()),
};
fs.linkSync("a", "link");
for (const size of [100, 1e6])
  for (const name in SOURCES) {
    const source = (put(size), SOURCES[name]());
    log(name, await attempt(Bun.write("a", source)), source.locked, source.bodyUsed);
    log(fs.statSync("a").size, fs.readFileSync("a").toString("latin1", 0, 9));
  }
