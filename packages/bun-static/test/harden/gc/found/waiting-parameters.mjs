// sealed, open
// As in JavaScriptCore, a function keeps its parameters while it waits, and no longer.
const [weak, waiting] = [new Map(), []];
const wait = () => new Promise(go => waiting.push(go));
// prettier-ignore
const CASES = {
  async plain(a) { await wait(a.signal); },
  async second(a) { await a.signal, await wait(); },
  async unused(a) { await wait(); },
  async loop(a) { for await (const b of [wait(a.signal)]); },
  async assigned(a) { (a ??= 0), await [0].map(() => wait(a.signal))[0]; },
  async cleanup(a) { try { a.signal.missing(); } catch {} finally { await wait(); } },
  member: a => (async b => void (await wait(b.c.signal)))({ c: a }),
  pattern: a => (async ({ c }) => void (await wait(c.signal)))({ c: a }),
  receiver: a => ({ a, async run() { await wait(this.a.signal); } }).run(),
  generator: a => (async function* (b) { await wait(b.signal); })(a).next(),
};
function start(name) {
  const controller = new AbortController();
  weak.set(name, new WeakRef(controller));
  CASES[name](controller);
}
async function alive() {
  for (let n = 0; n < 4; n++) (await new Promise(go => setTimeout(go, 2)), Bun.gc(true));
  return Object.keys(CASES).filter(name => weak.get(name).deref());
}
for (const name in CASES) setTimeout(start, 0, name);
setTimeout(async () => {
  const during = await alive();
  while (waiting.length) waiting.pop()();
  const after = await alive();
  // A word on the stack may keep one.
  console.log(during.length === weak.size && after.length < 2 ? "done" : `during: ${during}; after: ${after}`);
});
