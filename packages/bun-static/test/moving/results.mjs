// Results of the engine that are too large for a copy. Each case runs in a process of its own.
const MB = 2 ** 20;
const ballast = [];
function leave(megabytes) {
  try {
    while (ballast.length < 256) ballast.push(new Uint8Array(16 * MB));
  } catch {}
  ballast.length -= megabytes / 16;
}
const text = length => `"${Buffer.alloc(length, "a")}"`;
const list = (item, count) => `[${Buffer.alloc((item.length + 1) * count, item + ",")}0]`;
function contentOf(name) {
  if (name === "nested") return `[[[[${text(28 * MB)}],${text(28 * MB)}],${text(28 * MB)}],${text(28 * MB)}]`;
  if (name === "pieces" || name === "garbage") return list(text(400000), 300);
  if (name === "key") return `{${text(96 * MB)}:1}`;
  if (name === "records") return list('{"a":1}', 4e6);
  return name === "bytes" ? text(63 * MB) : list("0", 70e6);
}
async function check(name, blob) {
  if (name !== "long") leave(32);
  if (name === "garbage") ballast.length -= 40;
  const isRight = name === "bytes" ? (await blob.bytes()).length === blob.size : (await blob.json()).last[0] === 7;
  console.log(isRight && ballast.every(x => !x[0]) ? "done" : "wrong");
}
const name = process.argv[2];
if (name) {
  const blob = new Blob([`{"first":${contentOf(name)},"last":[7]}`]);
  setTimeout(() => (Bun.gc(true), void check(name, blob)));
} else console.log("nested,pieces,garbage,key,records,bytes,long");
