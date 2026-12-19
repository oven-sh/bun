// Each of these would keep 400 MB or more.
import { readFileSync } from "node:fs";

const megabytes = () => /RssAnon:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] / 1024;
const text = n => "x".repeat(4000) + n;
const registry = new FinalizationRegistry(() => {});
for (const [name, step] of Object.entries({
  environment: n => (process.env[`NAME${n % 9}`] = text(n)),
  holdings: n => registry.register({}, text(n)),
  references: n => new WeakRef(new Blob([text(n)])),
  targets: n => registry.register(new Blob([text(n)]), 0),
})) {
  const before = megabytes();
  for (let n = 0; n < 100000; n++) if ((step(n), n % 500 === 0)) await new Promise(resolve => setImmediate(resolve));
  console.log(name, megabytes() - before < (process.env.MEGABYTES ?? Infinity));
}

const [blob, symbol] = [new Blob(), Symbol()];
console.log(new WeakRef(blob).deref() === blob, new WeakRef(symbol).deref() === symbol);
for (const token of [blob, symbol, registry])
  for (const target of [blob, symbol, text])
    console.log(registry.register(target, 1, token), registry.unregister(token), registry.unregister(token));
