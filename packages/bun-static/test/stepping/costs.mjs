// Takes a case and a count. Prints a result and the peak in megabytes.
import { readFileSync } from "node:fs";
const [what, count] = [process.argv[2], +process.argv[3]];
const encoder = new TextEncoder();
let [n, total] = [0, 0];
const source = () =>
  new ReadableStream({ pull: c => (n++ < count ? c.enqueue(encoder.encode("data: " + n)) : c.close()) });
async function abandon() {
  const ballast = new Uint8Array(20000).fill(1);
  for await (const x of new ReadableStream()) total += ballast[x.length];
}
if (what === "loop") for await (const chunk of source()) total += chunk.length;
if (what === "read")
  for (let step, reader = source().getReader(); !(step = await reader.read()).done;) total += step.value.byteLength;
if (what === "text") total = (await new Response(source()).text()).length;
if (what === "keep") {
  const all = [];
  for await (const chunk of new Blob(["x"]).stream()) while (n++ < count) total = all.push(chunk.slice());
}
if (what === "abandon") while (n++ < count) if ((abandon(), n % 100 === 0)) await new Promise(r => setImmediate(r));
if (what === "form") {
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  for (const [key] of await new Response("a=1&".repeat(count), { headers }).formData()) total += key.length;
}
console.log(total + " " + (/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10));
