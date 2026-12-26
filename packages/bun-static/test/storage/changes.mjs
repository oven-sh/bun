// Random steps on a Bun.file, and on its slices, streams and bodies, while its file changes. Each run gives a line.
import fs from "node:fs";

let state;
const below = n => ((state = (Math.imul(state, 1664525) + 1013904223) | 0), Math.floor(((state >>> 0) / 2 ** 32) * n));
const pick = list => list[below(list.length)];
const content = () => Array.from({ length: pick([0, 1, 3, 8, 8, 20]) }, () => below(36).toString(36)).join("");
async function drained(stream) {
  let text = "";
  for await (const chunk of stream) text += Buffer.from(chunk);
  return text;
}

async function run(seed, moreSteps) {
  state = Math.imul(seed, 0x9e3779b1) ^ (seed << 13);
  const [blobs, streams, bodies, log] = [[Bun.file("a")], [], [], []];
  const noted = x => (log.push(JSON.stringify(x)), x);
  const blob = () => blobs[noted(below(2) && below(blobs.length))];
  const taken = (list, make) => (list.length ? list.splice(noted(below(list.length)), 1)[0] : make());
  const stream = () => taken(streams, () => blob().stream());
  const body = () => taken(bodies, () => new Response(blob()));
  const target = () => (below(2) ? blob() : noted(pick(["a", "b", "link"])));
  const index = () => pick([0, 0, 1, 2, 5, 12, 2 ** 50, -1, -4, -100]);
  const steps = {
    append: () => fs.appendFileSync("a", noted(content())),
    replace: () => fs.writeFileSync("a", noted(content())),
    remove: () => below(4) || fs.rmSync("a", { force: true }),
    size: () => blob().size,
    exists: () => blob().exists(),
    // Of a file that has gone, only Bun still has the time from its last read.
    time: () => fs.existsSync("a") && blob().lastModified < 2 ** 51,
    slice: () => blobs.push(blob().slice(...noted(Array.from({ length: below(3) }, index)))),
    copy: () => blobs.push(new Blob([blob()])),
    text: () => blob().text(),
    stream: () => streams.push(blob().stream()),
    response: () => bodies.push(new Response(blob())),
    wrap: () => bodies.push(new Response(stream())),
    body: () => streams.push(body().body),
    touch: (it = body()) => (it.body, bodies.push(it)),
    clone: (it = body()) => bodies.push(it, it.clone()),
    blob: async () => blobs.push(await body().blob()),
    read: () => body().text(),
    drain: () => drained(stream()),
    writeText: () => Bun.write(target(), noted(content())),
    writeBlob: () => Bun.write(target(), blob()),
    writeBody: () => Bun.write(target(), body()),
    writeStream: () => Bun.write(target(), stream()),
    writeOpened: (it = stream()) => (
      it.getReader().releaseLock(),
      Bun.write(target(), below(2) ? it : new Response(it))
    ),
    writeFailed() {
      const it = new ReadableStream({ type: pick([undefined, "bytes"]), start: c => c.error(new Error("failed")) });
      return Bun.write(target(), below(2) ? it : new Response(it));
    },
    writeNowhere: (it = stream()) => (streams.push(it), Bun.write(".", it)),
    method: () => blob().write(below(2) ? noted(content()) : stream()),
    writer: (it = blob().writer()) => (it.write(noted(content())), it.end()),
    ...moreSteps?.({ blob, stream, body, target }),
  };
  (fs.writeFileSync("a", noted(content())), fs.writeFileSync("b", "b"));
  const names = [...Object.keys(steps), "append", "append", "append", "size", "size", "slice", "slice", "body", "wrap"];
  for (let n = 0; n < 14; n++) {
    const name = pick(names);
    log.push("|", name);
    try {
      noted([await steps[name]()]);
    } catch (error) {
      log.push(error.errno ? error.code : error.message);
    }
    if (/write|method/.test(name))
      noted(["a", "b"].map(path => fs.existsSync(path) && fs.readFileSync(path, "latin1")));
  }
  console.log(seed, log.join(" "));
}

export async function runAll(count, moreSteps) {
  fs.symlinkSync("a", "link");
  const first = +process.env.FIRST || 0;
  for (let seed = first; seed < first + (+process.env.COUNT || count); seed++) await run(seed, moreSteps);
}
