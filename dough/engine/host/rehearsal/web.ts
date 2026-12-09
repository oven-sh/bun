"use dough";
// An HTTP server that has everything
import { latin1 } from "dough";
import { lowered } from "../../../bun/net/ascii.ts";
import { acceptFor } from "../../../bun/websocket/handshake.ts";
import { Container, Deflater, Flush, Strategy } from "../../../bun/zlib/deflater.ts";
import { bytesOf } from "./actors.ts";
import { Slot } from "./clues.ts";
import { below, pick } from "./lines.ts";
import { answers, howToAnswer, mood, Service } from "./service.ts";

const TROUBLE = ["404 Not Found", "500 Internal Server Error", "429 Too Many Requests", "401 Unauthorized", "503 Service Unavailable"];
const MOST_PLACES = 64;
const places = new Map<string, Slot>();

function field(head: string, name: string): string {
  const at = lowered(head).indexOf("\r\n" + name + ":"),
    end = head.indexOf("\r\n", at + 2);
  return at < 0 ? "" : head.slice(at + name.length + 3, end < 0 ? head.length : end).trim();
}

/** What varies is left out: numbers, and the last of several parts */
function placeOf(method: string, host: string, path: string): Slot {
  const parts = path.split("/").map(part => ([...part].some(c => c >= "0" && c <= "9") && part.length !== 2 ? "#" : part));
  const key = method + host + (places.size < MOST_PLACES ? parts.join("/") : parts.slice(0, 2).join("/"));
  if (!places.has(key)) places.set(key, new Slot());
  return places.get(key)!;
}

export class Web extends Service {
  private hasAllowed = false;
  private isOpenToAll = false;

  /** The type and the body */
  private content(method: string, head: string, path: string): [string, string] {
    const wanted = field(head, "accept"),
      isOneOf = (ends: string[]): boolean => ends.some(end => path.endsWith(end));
    if (isOneOf([".png", ".jpg", ".gif", ".webp", ".pdf", ".bin", ".zip"]) || wanted.startsWith("image/"))
      return ["application/octet-stream", "\x89\0\xff".repeat([100, 7000, 60000][below(3)])];
    if (isOneOf([".html"]) || wanted.startsWith("text/html"))
      return [
        "text/html; charset=utf-8",
        '<!doctype html><title>a</title><p class="b">h\xc3\xa9llo <a href="/c">c</a></p>'.repeat(below(40) + 1),
      ];
    if (isOneOf([".txt", ".css", ".js", ".csv"]) || wanted.startsWith("text/plain"))
      return ["text/plain", "a,b\n1,2\n".repeat(below(200) + 1)];
    const text = answers().document(placeOf(method, field(head, "host"), path), howToAnswer());
    if (wanted.startsWith("text/event-stream")) return [wanted, ("data: " + text + "\n\n").repeat(below(8) + 1) + "data: [DONE]\n\n"];
    return [pick(["application/json", "application/json; charset=utf-8"]), text];
  }

  private answer(head: string): void {
    const [method, target] = head.split("\r")[0].split(" "),
      odd = mood.isBad ? below(60) : 60;
    if (odd === 0) return;
    if (odd === 1 && !target.endsWith("moved")) return this.say("HTTP/1.1 302 Found\r\nLocation: /moved\r\nContent-Length: 0\r\n\r\n");
    const isTrouble = odd > 1 && odd < 6,
      isLast = odd === 6 || below(40) === 0 || lowered(field(head, "connection")) === "close";
    const [type, plain] = isTrouble
      ? ["application/json", '{"error":"no","message":"no"}']
      : this.content(method, head, target.split("?")[0]);
    const isPacked = field(head, "accept-encoding").includes("gzip") && below(3) === 0,
      isChunked = below(3) === 0;
    const body = isPacked
      ? latin1(new Deflater(Container.Gzip, 15, 8, 1, Strategy.Default).pack(bytesOf(plain).bytes, Flush.Finish))
      : plain;
    const fields = [
      "Date: Sun, 06 Nov 1994 08:49:37 GMT",
      "Content-Type: " + type,
      isChunked ? "Transfer-Encoding: chunked" : "Content-Length: " + body.length,
      "Connection: " + (isLast ? "close" : "keep-alive"),
      ...[
        "Server: a",
        "Cache-Control: max-age=60",
        'ETag: "a"',
        "Vary: Accept-Encoding",
        "Set-Cookie: a=1",
        "Set-Cookie: b=2",
        "X-Request-Id: 7",
      ].filter(() => below(3) === 0),
    ];
    if (isPacked) fields.push("Content-Encoding: gzip");
    const status = isTrouble ? pick(TROUBLE) : method === "POST" && below(2) === 0 ? "201 Created" : "200 OK";
    const framed = isChunked ? body.length.toString(16) + "\r\n" + body + "\r\n0\r\n\r\n" : body;
    this.say("HTTP/1.1 " + status + "\r\n" + fields.join("\r\n") + "\r\n\r\n");
    if (method !== "HEAD") this.say(odd === 6 ? framed.slice(0, framed.length >> 1) : framed);
    if (isLast) this.socket.shutDown();
  }

  serve(text: string): int {
    if (this.isOpenToAll) return text.length;
    const end = text.indexOf("\r\n\r\n") + 4,
      head = text.slice(0, Math.max(end - 4, 0));
    if (end < 4 || !head.split("\r")[0].includes(" ")) return 0;
    const key = field(head, "sec-websocket-key");
    if (key !== "") {
      this.isOpenToAll = true;
      this.say(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
          acceptFor(key) +
          "\r\n\r\n",
      );
      return end;
    }
    const last = text.indexOf("\r\n0\r\n\r\n", end - 2);
    const all =
      field(head, "transfer-encoding") === ""
        ? end + Math.max(parseInt(field(head, "content-length")) | 0, 0)
        : last < 0
          ? Infinity
          : last + 7;
    if (all > text.length && !this.hasAllowed && field(head, "expect") !== "") this.say("HTTP/1.1 100 Continue\r\n\r\n");
    this.hasAllowed = all > text.length;
    if (all > text.length) return 0;
    this.answer(head);
    return all as int;
  }
}
