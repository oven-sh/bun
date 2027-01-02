// A callee that goes on in the job of its caller keeps the order of all jobs.
let seed = process.argv.length;
const random = n => (seed = (seed * 48271) % 2147483647) % n;
const log = [];
function tick(left) {
  log.push("t" + left);
  if (left) queueMicrotask(() => tick(left - 1));
}
function note(what) {
  log.push(what);
  const n = random(24);
  if (n === 0) tick(random(6));
  if (n === 1) process.nextTick(() => log.push("next"));
}
async function leaf(n) {
  note("leaf");
  if (n === 0) throw new Error("leaf");
  if (n === 1) return Promise.resolve(1);
  if (n === 2) return { then: resolve => (note("then"), resolve(2)) };
  return n === 3 ? { n } : n;
}
class Tree {
  count = 0;
  async walk(depth, name = "w" + depth) {
    if (!random(5)) return name;
    try {
      note(JSON.stringify(await leaf(random(9))));
      if (!random(30)) await new Promise(resolve => setImmediate(resolve));
      if (depth) note(JSON.stringify(await this.walk(depth - 1)));
      for (let n = random(3); n--;) note(name + (await n));
      return random(2) ? [name, this.count++] : leaf(random(9));
    } finally {
      if (random(2)) await null;
      note("end " + name);
    }
  }
}
const tree = new Tree();
async function* inner(n) {
  while (n--) (note("yield"), yield random(3) ? n : leaf(n + 1), note("back"));
}
async function* outer() {
  for await (const x of inner(3)) yield x;
  yield* inner(1);
}
function wrapped() {
  const promise = tree.walk(1);
  return (note("wrapped"), promise);
}
for (let round = 0; round < 400; round++) {
  try {
    note(JSON.stringify(await tree.walk(random(4))));
    note(JSON.stringify(await wrapped()));
    for await (const x of outer()) if ((note(JSON.stringify(x)), !random(6))) break;
  } catch (error) {
    note(error.message);
  }
  console.log(log.splice(0).join());
}
async function deep(n) {
  await null;
  return n ? (await deep(n - 1)) + 1 : 0;
}
for (const n of [1, 500_000]) console.log(await deep(n));
