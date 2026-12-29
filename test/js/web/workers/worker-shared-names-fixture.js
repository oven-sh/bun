// Property names are atoms of the process. Workers make, use and drop the same ones at once, send them on, and exit
// while other threads still hold them.
const count = 150;
const wide = "\u3042";
const prefixes = ["key", "\u043a\u043b\u044e\u0447", ...[40, 100, 2000].map(n => Buffer.alloc(n, "k").toString())];
const makers = [
  name => name,
  name => ["<", name, ">"].join("").slice(1, -1),
  // 16-bit, also where every character is Latin-1.
  name => [wide, name].join("").slice(1),
  name => Buffer.from(name, "utf16le").toString("utf16le"),
  name => JSON.parse(JSON.stringify([name]))[0],
];

const nameOf = (round, i) => prefixes[i % prefixes.length] + "-" + (i + 50 * (round % 3));

function check(actual, expected) {
  if (actual !== expected) throw new Error(`expected ${expected}, got ${actual}`);
}

function checkMessage({ round, object, values }) {
  const keys = Object.keys(object);
  check(keys.length, count);
  for (let i = 0; i < count; i++) {
    check(keys[i], nameOf(round, i));
    check(object[nameOf(round, i)], i);
    check(object[values[i]], i);
    check(object[nameOf(round, count + i)], undefined);
  }
}

if (Bun.isMainThread) {
  const rounds = Number(process.argv[2]);
  const workers = Array.from({ length: 3 }, () => new Worker(import.meta.url));
  const lastMessages = [];
  let ready = 0;
  let received = 0;
  const exitCodes = await Promise.all(
    workers.map((worker, index) => {
      const { promise, resolve, reject } = Promise.withResolvers();
      worker.addEventListener("error", event => reject(new Error(event.message)));
      worker.addEventListener("close", event => resolve(event.code));
      worker.addEventListener("message", ({ data }) => {
        if (data === "ready") {
          if (++ready === workers.length) workers.forEach((it, id) => it.postMessage({ id, rounds }));
          return;
        }
        checkMessage(data);
        lastMessages[index] = data;
        received++;
      });
      return promise;
    }),
  );
  Bun.gc(true);
  lastMessages.forEach(checkMessage);
  console.log(JSON.stringify({ exitCodes, received }));
} else {
  addEventListener("message", event => work(event.data), { once: true });
  postMessage("ready");
}

function work({ id, rounds }) {
  // Each Worker exits while the next one still has rounds to go.
  for (let round = 0; round < (id + 1) * rounds; round++) {
    const object = {};
    const values = [];
    for (let i = 0; i < count; i++) {
      values.push(makers[(id + round + (i >> 3)) % makers.length](nameOf(round, i)));
      object[values[i]] = i;
    }
    const message = { round, object, values };
    postMessage(message);
    checkMessage(message);

    // Native code takes and drops references to the same names.
    const params = new URLSearchParams(object).toJSON();
    for (const [key, value] of Object.entries(object)) check(params[key], String(value));
    for (let i = 0; i < 200; i++) check(Bun.stringWidth("a literal of every Worker"), 25);

    Bun.gc(true);
  }
}
