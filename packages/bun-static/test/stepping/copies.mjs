// A chunk that has crossed as a copy only comes back as one if nothing else has it.
const encoder = new TextEncoder();
function source(strategy) {
  let n = 0;
  const pull = c => {
    if (++n > 40) c.close();
    else if (n % 3) c.enqueue(encoder.encode("x".repeat(n * 25)));
    else c.enqueue(Buffer.from(n % 2 ? "" : "y" + n));
  };
  return new ReadableStream({ pull }, strategy);
}
const seen = new Set();
let sum = 0;
function use(x) {
  sum = (sum * 31 + x.length + Buffer.isBuffer(x) + (x.length && x[0]++ + x[x.length - 1])) | 0;
  return (seen.add(x), 1);
}
async function read(stream) {
  for (let step, reader = stream.getReader(); !(step = await reader.read()).done;) use(step.value);
}
const drain = stream => stream.pipeTo(new WritableStream({ write: use }));
const show = () => (console.log(sum, seen.size), seen.clear());
for (const consume of [read, drain]) {
  show(await consume(source()));
  show(await consume(source({ size: use })));
  show(await consume(source().pipeThrough(new TransformStream())));
  const twice = (x, c) => (use(x), c.enqueue(x), c.enqueue(x), c.enqueue(new Uint8Array(3)));
  show(await consume(source().pipeThrough(new TransformStream({ transform: twice }))));
  const branches = source().tee();
  show(await consume(branches[0]), await consume(branches[1].pipeThrough(new TransformStream())));
  const { readable, writable } = new TransformStream();
  const [writer, end] = [writable.getWriter(), consume(readable)];
  for (let n = 0; n < 9; n++) await writer.write(new Uint8Array(n));
  show(await writer.close(), await end);
}
