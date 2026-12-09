// The names that have been looked up, and what is counted, are the same for all threads
const dns = require("dns"), { Worker } = require("worker_threads");
const counts = () => Object.values(Bun.dns.getCacheStats()).join();
const connect = (hostname, port) => Bun.connect({ hostname, port, socket: { data() {} } }).then(s => (s.end(), "connected"), e => e.code);
const say = (what, result = "") => console.log(what, result, counts());
const server = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }), open = server.port, shut = 1;
const inWorker = async body => {
  const worker = new Worker(`const connect = ${connect}, dns = require("dns"); (async () => ${body})().then(r => require("worker_threads").parentPort.postMessage(r));`, { eval: true });
  const result = await new Promise(done => worker.once("message", done));
  await worker.terminate();
  return result;
};

(async () => {
  say("an address", await connect("127.0.0.1", open));
  say("a name", await connect("a.localhost", open));
  say("again", await connect("a.localhost", open));
  say("three refused", await Promise.all([1, 2, 3].map(() => connect("a.localhost", shut))));
  Bun.dns.prefetch("b.localhost");
  Bun.dns.prefetch("b.localhost");
  say("fetched before, twice");
  Bun.dns.prefetch("no name");
  say("no name, before");
  say("no name", await connect("no name", open));
  say("a long one", await connect("a".repeat(600), open));
  say("a worker finds it", await inWorker(`connect("b.localhost", ${open})`));
  say("a worker learns", await inWorker(`connect("c.localhost", ${open})`));
  say("for all", await connect("c.localhost", open));
  say("a worker is refused", await inWorker(`connect("c.localhost", ${shut})`));
  say("and it is gone", await connect("c.localhost", open));
  say("a worker does not order", await inWorker(`dns.setDefaultResultOrder("ipv4first") ?? ""`));
  dns.setDefaultResultOrder("ipv4first");
  say("another order");
  for (let i = 0; i < 204; i++) Bun.dns.prefetch(i + ".localhost");
  say("kept", await connect("0.localhost", open));
  Bun.dns.prefetch("d.localhost");
  say("nearly full", await connect("1.localhost", open));
  for (let i = 0; i < 80; i++) Bun.dns.prefetch(i + ".more.localhost");
  say("full");
  say("the last", await connect("79.more.localhost", open));
  const script = `Bun.dns.prefetch("localhost"); Bun.sleepSync(1050); Bun.dns.prefetch("localhost"); console.log((${counts})());`;
  const settings = [{}, { BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS: "0" }, { BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS: "x" }, { BUN_FEATURE_FLAG_DISABLE_DNS_CACHE: "1" }];
  const said = await Promise.all(settings.map(more => Bun.spawn([process.execPath, "-e", script], { env: { ...process.env, ...more } }).stdout.text()));
  settings.forEach((more, i) => console.log(JSON.stringify(more), said[i].trim()));
  server.stop(true);
})();
