// Sends streams to a server that answers at once, and later adds their sizes. Prints how many have gone wrong.
import { closeSync, openSync, promises, truncateSync, writeFileSync } from "node:fs";
const [url, kind, tier] = process.argv.slice(2);
if (tier === "engine") new Function("/* bun:jsc */ " + tier);
async function send(path, use, signal) {
  const upload = {};
  const body = new ReadableStream({
    start: controller => (upload.controller = controller).enqueue(new Uint8Array(1)),
    cancel: reason => void (upload.reasons = [reason]),
  });
  upload.text = await fetch(url + path, { method: "POST", body, signal }).then(use);
  return upload;
}
const ignore = () => {};
async function readAll(reader) {
  let text = "";
  for (let step; !(step = await reader.read()).done;) text += Buffer.from(step.value);
  return text;
}
const later = (x, finish) => () => finish(x);
const KEEPERS = [
  r => later(r, r => r.text()),
  r => later(r.clone(), r => r.text()),
  r => later(r.body, body => new Response(body).text()),
  r => later(r.body.getReader(), readAll),
  r => later(r.body.tee()[1].getReader(), readAll),
  r => later(r.body.pipeThrough(new TextDecoderStream()).getReader(), readAll),
  r => later(r.text(), text => text),
  r => later(r.blob(), async blob => (await blob).text()),
];
/** Returns how many have not been cut. */
async function pileUp() {
  let left = 12;
  for (let n = left; n--;) {
    const source = {
      rest: Buffer.alloc(2 ** 22, 1),
      start: c => c.enqueue(new Uint8Array(1)),
      cancel: () => (source.rest.fill(0), left--),
    };
    await fetch(url, { method: "POST", body: new ReadableStream(source) });
  }
  for (let n = 0; left > 1 && n < 500; n++) await Bun.sleep(20);
  return Math.max(left - 1, 0);
}
let holders = 0;
const heavy = () => Buffer.alloc(12 * 2 ** 20, 1);
function hold(rest) {
  const source = { start: c => (holders++, c.enqueue(new Uint8Array(1))), cancel: () => (rest.fill(0), holders--) };
  return fetch(url, { method: "POST", body: new ReadableStream(source) });
}
async function reportHolders(wrong = 0) {
  for (let n = 0; holders && n < 500; n++) await Bun.sleep(20);
  console.log(holders + wrong);
  process.exit();
}
async function crowd(path, use = ignore) {
  const [kept, dropped, aborter] = [[], [], new AbortController()];
  for (let n = 0; n < 1200; n++) {
    if (n % 30) dropped.push(await send(path, use, aborter.signal));
    else kept.push(await send(path, KEEPERS[kept.length % KEEPERS.length]));
  }
  for (const { controller, text } of kept) {
    (controller.enqueue(new Uint8Array(2)), controller.close());
    if (+(await text()) !== 3) throw new Error("a kept response is wrong");
  }
  aborter.abort("stop");
  await new Promise(setImmediate);
  // Most were cut, and the others have heard of the signal.
  if (dropped.at(-1).reasons[0] !== "stop") throw new Error("the newest was cut");
  console.log(dropped.filter(({ reasons }) => !reasons || (reasons[0] ?? "stop") !== "stop").length);
  process.exit();
}
/** In Bun, the scope of the result keeps the response. */
function inScope(response) {
  const isFine = [200, 201].some(status => status === response.status);
  return () => isFine;
}
async function outlast(count, path, meanwhile) {
  const uploads = [];
  while (uploads.length < count) uploads.push(await send(path, inScope));
  await meanwhile?.(uploads);
  await new Promise(setImmediate);
  console.log(uploads.filter(upload => upload.reasons || !upload.text()).length);
  process.exit();
}
function countFree() {
  const all = [];
  try {
    for (;;) all.push(openSync("/dev/null"));
  } catch {}
  return all.map(fd => closeSync(fd)).length;
}
const LARGE = 2 ** 26;
const large = ends => new ReadableStream({ start: c => (c.enqueue(new Uint8Array(LARGE)), ends && c.close()) });
/** The server does not read this. With a Request, the engine does not take over for a stream of its own. */
const leave = async body => (await fetch(new Request(url + "deaf", { method: "POST", body })), console.log(0));
/** It reads this after a long time, and only the request can keep the process alive until then. */
async function waitForServer(body, use) {
  const response = await fetch(new Request(url + "late", { method: "POST", body }));
  setTimeout(async () => console.log((await response.text()) - LARGE), 7500).unref();
  await use?.(response);
}
const inEngine = (code, x) => new Function("x", `/* bun:jsc */ with ({}) return ${code}; //${tier}`)(x);
/** The engine gets the response first. Only that use of it keeps the process alive. */
async function useCrossed(code) {
  const { controller, text: response } = await send("", r => (inEngine("x.status", r), r));
  await Bun.sleep(10);
  const used = inEngine(code, response);
  setTimeout(async () => (controller.close(), console.log((await readAll(used.getReader())) - 1)), 100).unref();
}
const kinds = {
  stalled: () => leave(large(false)),
  "stalled-end": () => leave(large(true)),
  "stalled-file": () => (writeFileSync(tier, ""), truncateSync(tier, LARGE), leave(Bun.file(tier))),
  "late-use": () => waitForServer(large(true), async r => (await Bun.sleep(6500), r.body)),
  "relayed-text": async () => waitForServer((await fetch(url + "large")).textStream()),
  relayed: async () => waitForServer((await fetch(url + "large")).body),
  async "crossed-sent"() {
    const { controller } = await send("deaf", r => inEngine("x.status", (globalThis.kept = r)));
    (controller.close(), console.log(0));
  },
  "crossed-starved": async () => (await send("", r => inEngine("x.status", r)), console.log(0)),
  "crossed-body": () => useCrossed("x.body"),
  "crossed-text": () => useCrossed("x.textStream()"),
  "crossed-clone": () => useCrossed("x.clone().body"),
  "stalled-moved": () => leave(inEngine("x.locked, x", large(false))),
  "relayed-moved": async () => waitForServer(inEngine("x.body", await fetch(url + "large"))),
  "stalled-engine": () => leave(inEngine("new ReadableStream({ start: c => c.enqueue(new Uint8Array(x)) })", LARGE)),
  "relayed-engine": async () => waitForServer((await inEngine("fetch(x)", url + "large")).body),
  "relayed-engine-text": async () => waitForServer(inEngine("x.textStream()", await fetch(url + "large"))),
  async endless() {
    const body = new ReadableStream({ pull: c => c.enqueue(new Uint8Array(2 ** 16)) });
    (await fetch(url + "slow", { method: "POST", body }), console.log(0));
  },
  async tail() {
    await fetch(url, { method: "POST", body: (await fetch(url)).body });
    await fetch(url + "go");
    console.log(0);
  },
  fitting: async () => (await send("", ignore), outlast(countFree() - 8, "")),
  few: () => outlast(5, "", countFree),
  async copies() {
    writeFileSync("original", "a");
    const kept = [];
    while (kept.length < 300) await send("", r => kept.push(r));
    for (let free = countFree(); free--;) openSync("/dev/null");
    kept.length = 0;
    // A search in vain is not repeated at once.
    await Bun.sleep(3000);
    await promises.cp("original", "copy");
    console.log(0);
    process.exit();
  },
  apart: () =>
    outlast(20, "log", async () => {
      for (let n = 0; n < 1200; n++) (await send("item/" + n, ignore), await Bun.sleep(3));
    }),
  busy: () =>
    outlast(20, "", async uploads => {
      for (let n = 0; n < 1200; n++) {
        const { reasons, controller } = uploads[n % uploads.length];
        if (!reasons) controller.enqueue(new Uint8Array(1));
        (await send("", ignore), await Bun.sleep(3));
      }
    }),
  idle: () => crowd(""),
  paused: () => crowd("paused"),
  /** What has arrived is freed, but they all go on. */
  async heavy() {
    const [uploads, before] = [[], process.memoryUsage.rss()];
    while (uploads.length < 400) uploads.push(await send("paused", ignore));
    if (process.memoryUsage.rss() > before + 2 ** 26) throw new Error("their bodies are kept");
    console.log(uploads.filter(upload => upload.reasons).length);
    process.exit();
  },
  crossed() {
    KEEPERS.push(new Function("{ body }", "/* bun:jsc */ with ({}) return () => body.text(); //" + tier));
    return crowd("", new Function("r", "/* bun:jsc */ with (r) body.locked; //" + tier));
  },
  /** Nothing is left that could write more. */
  starved: async () => (await send("", ignore), console.log(0)),
  async touched() {
    const { controller, text: response } = await send("", r => r);
    await Bun.sleep(10);
    const { body } = response;
    setTimeout(async () => (controller.close(), console.log((await readAll(body.getReader())) - 1)), 100).unref();
  },
  async full() {
    let left = 20;
    const { promise, resolve } = Promise.withResolvers();
    async function pull(controller) {
      await promise;
      left-- ? controller.enqueue(new Uint8Array(2 ** 23)) : (console.log(0), process.exit());
    }
    await fetch(url, { method: "POST", body: new ReadableStream({ pull }) });
    resolve();
  },
  /** It has 128 MB. */
  async limited() {
    const before = process.memoryUsage.rss();
    for (let n = 0; n < 450; n++) {
      const source = {
        rest: Buffer.alloc(2 ** 19, 1),
        start: c => c.enqueue(new Uint8Array(1)),
        cancel: () => source.rest.fill(0),
      };
      await fetch(url, { method: "POST", body: new ReadableStream(source) });
      if (process.memoryUsage.rss() > before + 2 ** 27) throw new Error("their streams are kept");
    }
    console.log(0);
    process.exit();
  },
  /** So has this, and it needs them after its last request. */
  async "limited-later"() {
    const [uploads, kept] = [[], []];
    while (uploads.length < 1200) uploads.push(await send("", ignore));
    if (uploads[0].reasons) throw new Error("they are cut early");
    while (!uploads[0].reasons && kept.push(Buffer.alloc(2 ** 20, 1)) < 128) await Bun.sleep(20);
    console.log(+!uploads[0].reasons);
    process.exit();
  },
  /** A few that keep much go long before the limit. */
  async "limited-few"() {
    const wanted = await Promise.all(KEEPERS.map(keep => send("", keep)));
    let wrong = await pileUp();
    for (const { controller, text } of wanted) (controller.close(), (wrong += +(await text()) !== 1));
    console.log(wrong);
    process.exit();
  },
  /** One that comes when the pile has gone is left alone. */
  async "limited-after"() {
    const left = await pileUp();
    await Bun.sleep(1500);
    const upload = await send("", ignore);
    await Bun.sleep(3500);
    console.log(left + +!!upload.reasons);
    process.exit();
  },
  /** A function that waits keeps the response that it was given. */
  async "limited-given"() {
    const { promise, resolve } = Promise.withResolvers();
    const wait = async response => response.ok && (await promise);
    const upload = await send("", r => void wait(r));
    const left = await pileUp();
    resolve(console.log(left + +!!upload.reasons));
    process.exit();
  },
  /** All the growth comes before the first response. */
  async "limited-together"() {
    await Promise.all(Array.from({ length: 4 }, () => hold(heavy()).then(ignore)));
    await reportHolders();
  },
  /** The responses are still wanted when the last of them comes. */
  async "limited-gathered"() {
    const responses = await Promise.all(Array.from({ length: 4 }, () => hold(heavy())));
    await Bun.sleep(1);
    await reportHolders(4 - holders + responses.splice(0).filter(response => !response.ok).length);
  },
  /** A second pile comes slowly. */
  async "limited-again"() {
    for (let n = 0; n < 6; n++) await hold(heavy()).then(() => Bun.sleep(n === 2 ? 2000 : 50));
    await reportHolders();
  },
  /** Those that came while the heap was small are not to blame for its growth. */
  async "limited-light"() {
    for (let n = 0; n < 4; n++) await hold(Buffer.alloc(1)).then(ignore);
    const more = Array.from({ length: 6 }, heavy);
    await Bun.sleep(2500);
    console.log(4 - holders + more.filter(bytes => !bytes[holders]).length);
    process.exit();
  },
  /** A batch has time to finish. */
  async "limited-brief"() {
    await Promise.all(Array.from({ length: 3 }, () => hold(heavy()).then(ignore)));
    await Bun.sleep(20);
    console.log(3 - holders);
    process.exit();
  },
  /** Something else grows while they wait for their responses. */
  async "limited-meanwhile"() {
    const heads = Array.from({ length: 4 }, () => hold(Buffer.alloc(1)).then(ignore));
    const more = Array.from({ length: 4 }, heavy);
    await Promise.all(heads);
    await Bun.sleep(2500);
    console.log(4 - holders + more.filter(bytes => !bytes[holders]).length);
    process.exit();
  },
  /** Later uploads do not put off the end of a batch. */
  async "limited-followed"() {
    const responses = await Promise.all(Array.from({ length: 4 }, () => hold(heavy())));
    await Bun.sleep(300);
    responses.length = 0;
    for (let n = 0; holders && n < 50; n++) {
      const { controller, text } = await send("", KEEPERS[0]);
      (controller.close(), await text(), await Bun.sleep(200));
    }
    console.log(holders);
    process.exit();
  },
  /** Those of a batch that are wanted go on. */
  async "limited-among"() {
    const wanted = Promise.all(KEEPERS.map(keep => send("", keep)));
    await Promise.all(Array.from({ length: 4 }, () => hold(heavy()).then(ignore)));
    await Bun.sleep(2500);
    let wrong = 0;
    for (const { controller, text } of await wanted) (controller.close(), (wrong += +(await text()) !== 1));
    await reportHolders(wrong);
  },
  /** Other responses go first. */
  async mixed() {
    const uploads = [];
    while (uploads.length < 50) uploads.push(await send("", ignore));
    for (let n = 0; n < 1200; n++) await fetch(url);
    console.log(uploads.filter(upload => upload.reasons).length);
    process.exit();
  },
};
kinds[kind]();
