// bun threads.js <way>
// A thread lends a string and lets go of it. The other thread still has what it got.
const addon = require(process.env.ADDON);
const { Worker, isMainThread, parentPort, workerData } = require("worker_threads");

const lend = () => addon.createExternalLatin1String(4096);
const isIntact = it => /^[a-z]{4096}$/.test(it);
async function collect() {
  for (let i = 0; i < 100 && addon.countBlocksOnLoan() > 0; i++) {
    Bun.gc(true);
    await new Promise(resolve => setImmediate(resolve));
  }
  return addon.countBlocksOnLoan();
}
const many = make => Array.from({ length: 20 }, make);

if (isMainThread) {
  const way = process.argv[2];
  const options = {
    workerData: () => ({ workerData: { way, texts: many(lend) } }),
    argv: () => ({ argv: many(lend) }),
    env: () => ({ env: { ...process.env, ...Object.fromEntries(many((_, i) => ["LENT" + i, lend()])) } }),
  };
  const worker = new Worker(__filename, { workerData: { way }, ...options[way]?.() });
  let got = [];
  worker.on("message", async message => {
    if (message.urls) got = await Promise.all(message.urls.map(async url => (await (await fetch(url)).blob()).name));
    else if (message.texts) got = message.texts;
    if (way === "cleanup") return;
    if (message.onLoan === undefined) return worker.postMessage(await collect());
    console.log(JSON.stringify({ intact: message.intact ?? got.filter(isIntact).length, onLoan: message.onLoan }));
  });
  worker.on("error", error => {
    console.log(JSON.stringify({ intact: [error.message, error.code].filter(isIntact).length * 10, onLoan: 0 }));
  });
  worker.on("exit", () => {
    if (way === "cleanup") console.log(JSON.stringify({ intact: got.filter(isIntact).length, onLoan: 0 }));
    collect();
  });
} else {
  const { way, texts } = workerData;
  const got = { workerData: texts, argv: process.argv.slice(-20), env: many((_, i) => process.env["LENT" + i]) }[way];
  if (way === "error") throw Object.assign(new Error(lend()), { code: lend() });
  if (way === "cleanup") parentPort.postMessage({ texts: many(addon.createExternalStringWithoutFinalizer) });
  else if (way === "message") parentPort.postMessage({ texts: many(lend) });
  else if (way === "url") parentPort.postMessage({ urls: many(() => URL.createObjectURL(new File([], lend()))) });
  else parentPort.postMessage({});
  if (way === "cleanup") process.exit();
  parentPort.once("message", async onLoan => {
    parentPort.postMessage(got ? { intact: got.filter(isIntact).length, onLoan } : { onLoan: await collect() });
  });
}
