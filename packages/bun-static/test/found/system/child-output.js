// How much of its output a child can write while the stream waits: all of it until that is started, and a little after that.
import { readFileSync } from "node:fs";
import { Readable } from "node:stream";

const COUNT = 800_000;
/** A child that cannot end is killed, which its exit code shows. */
const start = (script, options) => Bun.spawn(["sh", "-c", script], { stderr: "pipe", timeout: 30_000, ...options });
const count = options => start(`exec seq ${COUNT}`, options);
const inEngine = code => new Function("stream", `/* bun:jsc */ return ${code}`);
const print = (...values) => console.log(...values.map(x => (x?.length ? `${x.length}:${Bun.hash.crc32(x)}` : x)));
const all = async chunks => Buffer.concat(await Array.fromAsync(chunks));
async function rest(reader, chunks = []) {
  for (let step; !(step = await reader.read()).done;) chunks.push(step.value);
  return Buffer.concat(chunks);
}
async function ends(take, read) {
  const child = count();
  const taken = take(child.stdout);
  print(await child.exited, await read(taken));
}
async function waits(take, read, options) {
  const child = count(options);
  const taken = await take(child.stdout);
  await Bun.sleep(300);
  print(child.exitCode, await read(taken), await child.exited);
}
const same = stream => stream;
const text = body => body.text();
/** Each line comes alone, since the child waits for the next one of its input. */
async function trickle(child, lines) {
  for (let n = 0; n < lines; n++) (child.stdin.write(`${n}\n`), child.stdin.flush(), await Bun.sleep(1));
  child.stdin.end();
}
const echo = () => start(`while read line; do echo $line; done`, { stdin: "pipe" });
/** The stream is only asked for after the exit. */
async function finished(use) {
  for (const lazy of [false, true])
    for (const lines of [0, 1, 20_000]) {
      const child = start(`exec seq ${lines}`, { lazy });
      print(await child.exited, await Promise.race([use(child.stdout), Bun.sleep(5000).then(() => false)]));
    }
  process.exit();
}
function withClone(stream, use) {
  const response = new Response(stream);
  return use(response.clone().body).then(() => response.text());
}

const cases = {
  getter: () => ends(same, text),
  iterator: () => ends(same, all),
  blob: () => ends(same, async stream => (await stream.blob()).bytes()),
  response: () => ends(stream => new Response(stream), text),
  request: () => ends(body => new Request("http://localhost/", { method: "POST", body }), text),
  file: () => ends(same, async stream => (await Bun.write("file", new Response(stream)), Bun.file("file").text())),
  fromWeb: () => ends(Readable.fromWeb, all),
  seenByEngine: () => ends(inEngine("(stream.locked, stream)"), all),
  responseOfEngine: () => ends(inEngine("new Response(stream)"), text),
  input: () => ends(same, stdin => start("cat", { stdin }).stdout.bytes()),
  async oneAfterTheOther() {
    const { stdout, stderr, exited } = start(`seq ${COUNT} >&2; seq ${COUNT}`);
    print(await stdout.text(), await stderr.text(), await exited);
  },
  oneChunk: () => ends(same, async stream => (await stream.getReader().read()).value),
  async maxBuffer() {
    const { stdout, exited } = count({ maxBuffer: 4e6, timeout: undefined });
    print(await Promise.race([exited, Bun.sleep(30_000)]), (await stdout.bytes()).length >= 4e6);
    process.exit();
  },
  async cancel() {
    const { stdout, exited } = start("trap '' PIPE; while echo line; do :; done");
    await stdout.cancel();
    print(await exited, await stdout.getReader().read());
  },
  async empty() {
    const { stdout, exited } = start(":");
    print(await exited, await stdout.getReader().closed);
  },

  cancelledClone: () => finished(stream => withClone(stream, body => body.cancel())),
  cancelledBranches: () =>
    finished(stream => withClone(stream, body => Promise.all(body.tee().map(it => it.cancel())))),
  cancelledRequest: () =>
    finished(body => new Request(new Request("http://localhost/", { method: "POST", body })).body.cancel()),
  cancelledCloneOfEngine: () => finished(inEngine("new Response(stream).clone().body.cancel()")),
  async leftBranch() {
    const child = start("read line; exec dd if=/dev/zero bs=100000 count=1", { stdin: "pipe" });
    const [first, second] = child.stdout.tee();
    await child.stdin.end();
    // All of it is in the pipe before the first read.
    while (!readFileSync(`/proc/${child.pid}/stat`, "utf8").includes(") Z")) Bun.sleepSync(1);
    for await (const _ of first) break;
    print(await second.bytes());
  },
  async leftLazyBranch() {
    const { stdout, exited } = start("echo line", { lazy: true });
    await exited;
    const [first, second] = stdout.tee();
    const reader = first.getReader();
    reader.read();
    // Bun reads the pipe without a turn of the loop.
    for (let n = 0; n < 20; n++) await n;
    print(await reader.cancel(), await second.text());
  },
  async leftLazyCloneOfEngine() {
    const { stdout, exited } = start("echo line", { lazy: true });
    await exited;
    const branches = inEngine("new Response(stream).clone().body.tee()")(stdout);
    for (let n = 0; n < 20; n++) await n;
    print(...(await Promise.all(branches.map(it => it.cancel()))));
  },
  typeOfBody: () => finished(async stream => (await new Response(stream).blob()).type),

  reader: () => waits(stream => stream.getReader(), rest),
  releasedReader: () => waits(stream => (stream.getReader().releaseLock(), stream), text),
  readerOfEngine: () => waits(inEngine("stream.getReader()"), rest),
  tee: () => waits(stream => stream.tee()[0], text),
  pipeThrough: () => waits(stream => stream.pipeThrough(new TransformStream()), text),
  startedFromWeb: () => waits(stream => Readable.fromWeb(stream).once("readable", same), all),
  lazy: () => waits(same, text, { lazy: true }),
  async shortLines() {
    const child = echo();
    const reader = child.stdout.getReader();
    await trickle(child, 1000);
    const chunks = [];
    print(await child.exited, await rest(reader, chunks), chunks.length < 50);
  },
};
if (process.argv[2]) await cases[process.argv[2]]();
else console.log(Object.keys(cases).join());
