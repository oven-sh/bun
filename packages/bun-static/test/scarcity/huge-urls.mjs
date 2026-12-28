// Prints whether the result is right, and how many times the size of the text it took at the peak.
import { readFileSync } from "node:fs";

const SIZE = 2 ** 25;
const change = (key, value) => text => Object.assign(new URL(text), { [key]: value }).href;
const set = key => text => change(key, text)("http://a/");
const href = text => new URL(text).href;
/** The start of the text, what is done with it, and the start of the result. */
const [start, use, expected] = {
  kept: ["data:,", href, "data:,"],
  rewritten: ["HTTP://a/ ", href, "http://a/%20"],
  relative: ["/", text => new URL(text, "http://a").href, "http://a/"],
  port: ["http://a/", change("port", 1), "http://a:1/"],
  hash: ["", set("hash"), "http://a/#"],
  decoded: ["data:;base64,", fetch, ""],
}[process.argv[2]];
const peak = () => 1024 * /VmHWM:\s*(\d+)/.exec(readFileSync("/proc/self/status", "latin1"))[1];
const bytes = Buffer.alloc(start.length + SIZE, "a");
bytes.write(start);
const text = bytes.toString("latin1");
const before = peak();
let result = await use(text);
const copies = Math.ceil((peak() - before) / SIZE - 0.3);
if (result instanceof Response) result = (await result.bytes()).toBase64();
console.log(String(result === expected + bytes.toString("latin1", start.length)), String(copies));
