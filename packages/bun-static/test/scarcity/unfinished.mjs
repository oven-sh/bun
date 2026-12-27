// Drops most of its responses before their ends, and prints how many of the others still work.
const [url, kind, tier] = process.argv.slice(2);
if (tier === "engine") new Function("/* bun:jsc */ " + tier);
const [kept, aborted, texts, controller] = [[], [], [], new AbortController()];
const { signal } = controller;
for (let n = 0; n < 1000; n++) {
  const uploads = n % 100 > 2 && kind.endsWith("upload");
  const options = uploads ? { method: "POST", body: Bun.file(process.execPath) } : n % 100 > 1 ? { signal } : {};
  const response = await fetch(url + (uploads ? kind : ""), options);
  if (n % 100 === 0) kept.push(response);
  if (n % 100 === 1) texts.push(response.text());
  if (n % 100 === 2) aborted.push(response);
  if (kind !== "rush") await Bun.sleep(4);
}
controller.abort();
await fetch(url + "end");
texts.push(...kept.map(response => response.text()));
texts.push(
  ...aborted.map(response =>
    response.text().then(
      () => "",
      error => error === signal.reason && "ab",
    ),
  ),
);
console.log((await Promise.all(texts)).filter(text => text === "ab").length);
process.exit();
