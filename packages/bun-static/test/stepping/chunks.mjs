// Takes a way to read, a use, a count and a size. Prints a result and the peak in megabytes.
import { readFileSync } from "node:fs";
const [how, what, count] = [process.argv[2], process.argv[3], +process.argv[4]];
const [encoder, decoder, text, all] = [new TextEncoder(), new TextDecoder(), "x".repeat(+process.argv[5]), []];
let [n, total] = [0, 0];
const stream = new ReadableStream({ pull: c => (n++ < count ? c.enqueue(encoder.encode(text)) : c.close()) });
function use(chunk) {
  if (what === "keep") total = all.push(chunk);
  else if (what === "decode") total += decoder.decode(chunk).length;
  else for (let at = 0; at < chunk.length; at += 20) total += chunk.subarray(at, at + 20).indexOf(120);
}
if (how === "loop") for await (const chunk of stream) use(chunk);
if (how === "sink") await stream.pipeThrough(new TransformStream()).pipeTo(new WritableStream({ write: use }));
if (how === "promises") {
  const reader = stream.getReader();
  const next = () => reader.read();
  for (let step; !(step = await next()).done;) use(step.value);
}
console.log(total + " " + (/VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "utf8"))[1] >> 10));
