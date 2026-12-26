// What a program can tell about its steps through streams of the engine.
const log = [];
const note = x => void log.push("" + x);
const sleep = () => new Promise(resolve => setTimeout(resolve, 1));
async function ticks() {
  for (let n = 0; n < 24; n++) (await 0, note("t" + n));
}
function source(kind) {
  let n = 0;
  const give = c => {
    note("pull");
    if (++n > 4) kind === "fails" ? c.error(new RangeError("failed")) : c.close();
    else c.enqueue(n === 2 ? undefined : n === 3 ? "x".repeat(2 ** 20) : "a" + n);
  };
  const pull = c => (kind === "late" ? void setTimeout(() => give(c), 1) : give(c));
  return new ReadableStream({ pull, cancel: why => note("cancel " + why) }, { highWaterMark: kind === "late" ? 0 : 2 });
}
async function loop(steps, limit) {
  for await (const x of steps) if ((note(x?.length), !--limit)) break;
}
async function read(reader) {
  for (;;) {
    const step = await reader.read();
    if ((note(Object.keys(step).join() + step.value?.length), step.done)) return;
  }
}
async function* delegate(stream) {
  note(yield* stream);
}
async function use(how, stream) {
  if (how === "loop" || how === "break") await loop(stream, how === "break" ? 2 : 9);
  else if (how === "delegate") await loop(delegate(stream), 2);
  else if (how === "two loops") {
    const steps = stream.values();
    await Promise.allSettled([loop(steps, 9), loop(steps, 9)]);
  } else {
    const reader = stream.getReader();
    const first = read(reader);
    if (how === "release") reader.releaseLock();
    await first;
  }
}
for (const kind of ["plain", "late", "fails"])
  for (const how of ["loop", "break", "delegate", "two loops", "read", "release"]) {
    await sleep();
    const stream = source(kind);
    const ticking = ticks();
    try {
      await use(how, stream);
    } catch (error) {
      note(error.name + error.message);
    }
    await ticking;
    console.log(kind, how, stream.locked, log.splice(0).join());
  }
