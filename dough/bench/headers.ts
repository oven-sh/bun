import { measure } from "./harness.ts";

const NAMES = "Host Accept Accept-Encoding User-Agent Content-Type Content-Length X-Forwarded-For Cookie Cache-Control Connection".split(" ");
const requests: string[] = [];
let x: i32 = 1;
for (let i = 0; i < 1000; i++) {
  const lines = ["GET /api/items/" + i + "?page=2 HTTP/1.1"];
  for (const name of NAMES) {
    x = (Math.imul(x, 1103515245) + 12345) | 0;
    if ((x & 0x30000) !== 0) lines.push(name + ":  " + (name === "Content-Length" ? "" : "value-") + (x >>> 12) + " ");
  }
  requests.push(lines.join("\r\n"));
}

measure(8, () => {
  let sum = 0;
  for (let round = 0; round < 60; round++) {
    for (const request of requests) {
      const lines = request.split("\r\n"), headers = new Map<string, string>();
      for (let i = 1; i < lines.length; i++) {
        const colon = lines[i].indexOf(":");
        headers.set(lines[i].slice(0, colon).toLowerCase(), lines[i].slice(colon + 1).trim());
      }
      sum += headers.size + (headers.get("host")?.length ?? 0) + parseInt(headers.get("content-length") ?? "0", 10) + lines[0].split(" ")[1].length;
    }
  }
  return sum;
});
