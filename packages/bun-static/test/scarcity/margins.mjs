import { readFileSync } from "node:fs";
import { StringDecoder } from "node:string_decoder";

const [name, scale] = [process.argv[2], +process.argv[3]];
const sized = count => Math.ceil(count * scale);
const kept = [];
function digest(text) {
  let sum = 0;
  for (let i = text.length - 1; i >= 0; i -= 1021) sum = (sum * 31 + text.charCodeAt(i)) | 0;
  return (kept.push(text), text.length + ":" + sum);
}
/** It only ever is in the engine, unless the program is in parts. */
const blobOf = (piece, count) => new Blob(Array.from({ length: count }, () => piece));
const LINE = "The quick brown fox jumps over the lazy dog. 0123456789 ABCDEFG\n";
const listOf = (item, count) => "[" + (item + ",").repeat(count) + "0]";

async function work() {
  switch (name) {
    case "text":
      return digest(await blobOf(LINE.repeat(1024), sized(1600)).text());
    case "texts": {
      // Either side may let go first.
      let out = "";
      for (let n = 0; n < 6; n++) {
        const text = await blobOf((LINE + (n & 1 ? "é€" : n)).repeat(1024), sized(200)).text();
        const event = new MessageEvent("message", { data: text.slice(n) });
        ((out += digest(text) + digest(text + n)), (kept.length = 0), Bun.gc(true));
        out += digest(event.data + "");
      }
      return out;
    }
    case "decoding": {
      const bytes = Buffer.alloc(sized(60e6) + 1, "é" + LINE);
      return digest(new StringDecoder("base64").end(bytes));
    }
    case "pieces": {
      const [bytes, all] = [Buffer.alloc(1 << 19, LINE), { text: "" }];
      for (let n = 0; n < sized(160); n++) (await 0, (all.text += bytes.toString()));
      return all.text.charCodeAt(5) + digest(all.text);
    }
    case "letters":
      return digest(("€" + LINE).repeat(sized(5e5)).toUpperCase());
    case "capitals":
      return digest("ΐ".repeat(sized(6.34e7)).toUpperCase());
    case "normal":
      return digest(("é€" + LINE).repeat(sized(5e5)).normalize("NFD"));
    case "numbers":
      return digest(JSON.stringify(JSON.parse(listOf("0", sized(1e7))), null, 4));
    case "nested": {
      const list = await new Response(listOf("[[[[[0]]]]]", sized(8e5))).json();
      const inner = [];
      for (let n = 0; n < list.length - 1; n++) inner.push(list[n][0], list[n][0][0], list[n][0][0][0]);
      return inner.length + digest(JSON.stringify(list));
    }
    case "chain":
      return (await new Response("[".repeat(sized(2e6)) + "]".repeat(sized(2e6))).json())[0][0].length;
    case "rows": {
      const [text, all] = [listOf('{"qa":1,"qb":"abcdef","qc":[1]}', sized(2000)), []];
      for (let n = 0; n < 1000; n++) all.push(JSON.parse(text));
      return digest(JSON.stringify(all[999])) + Object.keys(all[998][0]);
    }
    case "matches": {
      const all = [..."a".repeat(sized(2e6)).matchAll(/a/g)];
      return all.length + ":" + all[7].index;
    }
    case "query": {
      const query = new URLSearchParams("b=1&a=2&".repeat(sized(3e6)));
      return query.size + query.get("a");
    }
  }
}
const result = await work();
// Pages that both heaps have are in there twice.
const status = readFileSync("/proc/self/status", "utf8");
const size = name => parseInt(status.slice(status.indexOf(name) + name.length));
console.log(result, (size("VmHWM:") - size("RssFile:") - size("RssShmem:") / 2) >> 10);
