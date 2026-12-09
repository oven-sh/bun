"use dough";
"use on demand";
// What the clients of a rehearsal say
import { lowered } from "../../../bun/net/ascii.ts";
import { MARKED } from "../../index.ts";
import { Clues, isFraming, isWord, Slot } from "./clues.ts";

let seed: i32 = 88172645;

export function below(n: int): int {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 4) % Math.max(n, 1);
}

export function pick(all: string[]): string {
  return all.at(below(all.length)) ?? "";
}

export function several(count: int, make: () => string): string[] {
  const all: string[] = [];
  while (all.length < count) all.push(make());
  return all;
}

const PERSONAS = [
  "Host: $",
  "Host: $|User-Agent: curl/8.5.0|Accept: */*",
  "Host: $|Connection: keep-alive",
  "host: $|connection: keep-alive|accept: */*|accept-language: *|sec-fetch-mode: cors|user-agent: node|accept-encoding: gzip, deflate",
  "Connection: keep-alive|User-Agent: Bun/1.4|Accept: */*|Host: $|Accept-Encoding: gzip, deflate, br, zstd",
  "Accept: application/json, text/plain, */*|User-Agent: axios/1.7|Accept-Encoding: gzip, compress, deflate, br|Host: $|Connection: keep-alive",
  "Host: $|User-Agent: Go-http-client/1.1|Accept-Encoding: gzip",
  "Host: $|User-Agent: python-requests/2.32|Accept-Encoding: gzip, deflate|Accept: */*|Connection: keep-alive",
  'Host: $|Connection: keep-alive|sec-ch-ua: "Chromium";v="130"|sec-ch-ua-mobile: ?0|Upgrade-Insecure-Requests: 1|' +
    "User-Agent: Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36|" +
    "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8|Sec-Fetch-Site: none|Sec-Fetch-Mode: navigate|" +
    "Accept-Encoding: gzip, deflate, br|Accept-Language: en-US,en;q=0.9",
  "Host: $|User-Agent: Mozilla/5.0 (X11; Linux x86_64; rv:131.0) Gecko/20100101 Firefox/131.0|Accept: */*|Accept-Language: de,en;q=0.5|" +
    "Accept-Encoding: gzip, deflate|Referer: http://$/|Origin: http://$|DNT: 1|Connection: keep-alive|Cache-Control: no-cache",
  "Host: $|X-Forwarded-For: 203.0.113.7, 10.0.0.1|X-Forwarded-Proto: https|X-Real-IP: 203.0.113.7|X-Request-Id: 5f2b|Accept: application/json",
];
const EXTRAS = [
  "Range: bytes=0-9",
  "If-Modified-Since: Sun, 06 Nov 1994 08:49:37 GMT",
  "Pragma: no-cache",
  "X-Api-Key: secret",
  "Accept: text/plain",
];
const USUAL = ["id", "name", "title", "email", "value", "type", "count", "q", "page", "limit", "message", "text", "password", "username"];
const TEXTS = [
  "a",
  "alice",
  "hello world",
  "alice@example.com",
  "2024-01-15T10:30:00Z",
  "caf\\u00e9",
  "\\u65e5\\u672c",
  "",
  "line\\nbreak",
  "x".repeat(200),
];
const COUNTED = ["id", "count", "age", "price", "page", "limit", "offset", "size", "amount", "total", "quantity", "n", "year", "x", "y"];
const KINDS = ["string", "string", "number", "integer", "boolean", "array", "object", "null"];

export const enum How {
  /** With markers, to see what becomes of them */
  Probing,
  Full,
  Some,
}

/** A probe stays with a value as long as that leads somewhere. */
export const probing = { turn: 0, without: null as Slot | null };

export class Lines implements Alone {
  /** What the server has handed out */
  readonly cookies: string[] = [];
  readonly tokens: string[] = [];
  readonly tags: string[] = [];
  readonly ids: string[] = ["1", "2", "3", "42"];

  private readonly messages = new Slot();
  private readonly events = new Slot();
  /** For messages that are not JSON */
  readonly commands = new Slot();

  constructor(private readonly clues: Clues) {}

  private someName(): string {
    const all = [...this.clues.names.keys()];
    return all.length === 0 || below(8) === 0 ? pick(USUAL) : pick(all);
  }

  kindOf(name: string): string {
    const isCounted = COUNTED.includes(name) || name.endsWith("Id") || name.endsWith("Count") || name.endsWith("_id");
    const isFlag = ["is", "has", "done", "active", "completed", "enabled"].some(start => name.startsWith(start));
    const said = this.clues.names.get(name);
    return (
      (said === "number" && isCounted ? "integer" : said) ||
      (isCounted ? "integer" : isFlag ? "boolean" : name.endsWith("s") ? "array" : "string")
    );
  }

  private text(name: string): string {
    const words = this.clues.words;
    if (name.includes("mail")) return below(3) > 0 ? TEXTS[3] : "u" + below(50) + "@example.com";
    if (name.includes("pass") || name.includes("Pass")) return below(12) > 0 ? "Secret123!x" : "no";
    if (below(4) === 0) return pick(this.clues.texts);
    return words.length > 0 && (below(3) === 0 || ["type", "action", "event", "op", "kind", "method"].includes(name))
      ? pick(words)
      : pick(TEXTS);
  }

  /** What it has been compared with, or the marker if it is time for that */
  private wanted(slot: Slot | undefined, how: How): string | null {
    if (slot === undefined) return null;
    const isAlone = probing.turn % 4 === 2,
      isDue = how === How.Probing && !(isAlone ? slot.wasProbedAlone : slot.wasProbed);
    if (isAlone) slot.wasProbedAlone ||= isDue;
    else slot.wasProbed ||= isDue;
    if (isDue || slot.values.length === 0 || (how === How.Some && below(5) === 0)) return isDue ? slot.mark : null;
    return how === How.Probing ? slot.values[probing.turn % slot.values.length] : pick(slot.values);
  }

  private value(name: string, slot: Slot | undefined, how: How, depth: int): string {
    const wanted = this.wanted(slot, how);
    if (wanted !== null) return '"' + wanted + '"';
    const isObject = slot !== undefined && slot.members.size > 0 && slot.type !== "array";
    const kind = how === How.Some && below(6) === 0 ? pick(KINDS) : isObject ? "object" : slot?.type || this.kindOf(name);
    if (kind === "integer" || kind === "int")
      return below(how === How.Some ? 4 : 12) === 0 ? pick(["0", "-1", "1000000", "5000000000"]) : String(below(100) + 1);
    if (kind === "number") return pick(["1", "7", "2.5", "100", "0.1", "19.99"]);
    if (kind === "boolean") return pick(["true", "false"]);
    if (kind === "null") return "null";
    if (kind === "date") return '"' + TEXTS[4] + '"';
    if (slot?.type === "encoded")
      return (
        '"' +
        this.json(slot, how, depth + 1)
          .replaceAll("\\", "")
          .replaceAll('"', '\\"') +
        '"'
      );
    if (kind === "object") return depth > 2 ? "{}" : this.json(slot, how, depth + 1);
    if (kind !== "array") return '"' + this.text(name) + '"';
    return depth > 2
      ? "[]"
      : "[" +
          several(below(4) + (how === How.Some ? 0 : 1), () => this.value(name.slice(0, -1), slot?.element, how, depth + 1)).join() +
          "]";
  }

  /** In any order, so that none is taken for granted */
  private names(slot: Slot | undefined, how: How): string[] {
    const known =
      slot !== undefined && (slot.members.size > 0 || how === How.Probing)
        ? [...slot.members].filter(([, member]) => member.type !== "function" && member !== probing.without).map(([name]) => name)
        : [...this.clues.names.keys()].slice(0, 30);
    const some =
      how !== How.Some ? known.slice() : [...new Set<string>([...known.filter(() => below(3) > 0).slice(0, 8), this.someName()])];
    for (let i = some.length - 1; i > 0; i--) {
      const k = below(i + 1),
        name = some[i];
      some[i] = some[k];
      some[k] = name;
    }
    return some;
  }

  private json(slot: Slot | undefined, how: How, depth: int = 0): string {
    const fields = this.names(slot, how).map(name => '"' + name + '":' + this.value(name, slot?.members.get(name), how, depth));
    const turn = how === How.Probing ? probing.turn % 4 : 2;
    if (turn !== 2 && slot !== undefined) fields.push(turn < 2 ? '"' + MARKED + '":"' + slot.mark + '"' : '"' + slot.names.mark + '":1');
    return "{" + fields.join() + "}";
  }

  /** An object, unless a list is wanted */
  document(slot: Slot, how: How): string {
    return slot.type === "array" ? this.value("items", slot, how, 0) : this.json(slot, how);
  }

  /** For Socket.IO */
  event(how: How): string {
    const wanted = this.wanted(this.events, how) ?? "message",
      name = ["connect", "Listener", "error"].some(reserved => wanted.includes(reserved)) ? "message" : wanted;
    return "42" + pick(["", String(below(90))]) + '["' + name + '",' + this.value("data", this.events.member(name), how, 0) + "]";
  }

  /** Without quotes */
  plain(name: string, slot: Slot | undefined, how: How): string {
    return slot?.type === "encoded" ? this.document(slot, how) : (this.wanted(slot, how) ?? this.text(name).replaceAll("\\", ""));
  }

  private pairs(slot: Slot, how: How): string {
    const plain = (name: string): string =>
      ["integer", "number"].includes(slot.members.get(name)?.type || this.kindOf(name))
        ? String(below(20) + 1)
        : pick(["a", "alice", "a+b", "caf%C3%A9", "true", ""]);
    const pairs = this.names(slot, how).map(
      name => name + "=" + (this.wanted(slot.members.get(name), how)?.replaceAll(" ", "+") ?? plain(name)),
    );
    if (how === How.Probing) pairs.push(MARKED + "=" + slot.mark);
    return pairs.join("&");
  }

  private parts(slot: Slot): string {
    const part = (name: string): string => '--b0\r\nContent-Disposition: form-data; name="' + name + '"\r\n\r\nvalue\r\n';
    const file = '--b0\r\nContent-Disposition: form-data; name="file"; filename="a.txt"\r\nContent-Type: text/plain\r\n\r\nhello\r\n';
    return this.names(slot, How.Some).map(part).join("") + file + "--b0--\r\n";
  }

  /** The type and the body */
  body(slot: Slot, how: How): [string, string] {
    const kind = how === How.Some && below(2) === 0 ? below(20) : slot.type === "form" ? 11 : 0;
    if (kind < 11) return [pick(["application/json", "application/json; charset=utf-8"]), this.document(slot, how)];
    if (kind < 13) return ["application/x-www-form-urlencoded", this.pairs(slot, how)];
    if (kind < 15) return ["text/plain", pick(["hello", "", "h\xc3\xa9llo\n", "x".repeat(1024)])];
    if (kind === 15) return ["multipart/form-data; boundary=b0", this.parts(slot)];
    if (kind === 16) return ["application/json", pick(["{", "", "[]", "[" + this.json(slot, How.Full) + "]", "null", "12"])];
    return ["application/octet-stream", "\0\xff\x80binary".repeat([100, 7000, 40000][kind - 17])];
  }

  private fill(part: string): string {
    if (part.startsWith("*")) return pick(["a", "a/b.txt", "index.html"]);
    if (!part.startsWith(":") && !part.startsWith("{") && !part.startsWith("[")) return part;
    const isCounted = part.includes("id") || part.includes("Id") || part.includes("\\d") || COUNTED.includes(part.slice(1));
    return below(6) > 0 === isCounted ? pick(this.ids) : pick(["alice", "a-b", "caf%C3%A9", ...this.clues.words.slice(0, 20)]);
  }

  target(path: string, query: Slot | null, how: How, isWhole: boolean = false): string {
    const filled = path
      .split("/")
      .map(part => this.fill(part))
      .join("/");
    if (
      query === null ||
      filled.includes("?") ||
      (how !== How.Probing && (isWhole ? query.members.size === 0 : below(query.members.size > 0 ? 2 : 6) > 0))
    )
      return filled;
    return filled + "?" + this.pairs(query, how);
  }

  /** Without the empty line */
  head(method: string, target: string, host: string, more: string = "", isUpgrade: boolean = false): string {
    const fields = pick(PERSONAS)
      .replaceAll("$", host)
      .split("|")
      .filter(line => !isUpgrade || !line.includes("onnection:"));
    if (this.cookies.length > 0 && below(2) === 0) fields.push("Cookie: " + this.cookies.slice(-3).join("; "));
    else if (below(6) === 0)
      fields.push("Cookie: " + ["theme", ...this.clues.cookies].map(name => name + "=" + pick(["1", "abc", ...this.tokens])).join("; "));
    for (const name of this.clues.fields)
      if (below(3) === 0 && !lowered(more).includes(lowered(name) + ":"))
        fields.push(name + ": " + pick(["1", "abc", ...this.clues.words]));
    const passes = [
      ...this.tokens.map(token => "Bearer " + token),
      ...this.clues.texts.filter(text => text.startsWith("Bearer ") || text.startsWith("Basic ")),
    ];
    if (!more.includes("uthorization:") && (passes.length > 0 ? below(4) > 0 : below(10) === 0))
      fields.push("Authorization: " + (pick(passes) || "Bearer abc"));
    if (this.tags.length > 0 && below(8) === 0) fields.push("If-None-Match: " + pick(this.tags));
    if (below(10) === 0) fields.push(pick(EXTRAS));
    return method + " " + target + " HTTP/1.1\r\n" + fields.join("\r\n") + "\r\n" + more;
  }

  /** Lines of a head that the program has asked for */
  wantedFields(fields: Slot, how: How, given: string = ""): string {
    const lines = how === How.Probing ? [MARKED + ": " + fields.mark] : [];
    for (const [name, slot] of fields.members) {
      const isLeftOut = how === How.Probing ? slot.wasProbed : how === How.Some && below(12) > 0;
      const value = isFraming(name) || isLeftOut || lowered(given).includes(lowered(name) + ":") ? null : this.wanted(slot, how);
      if (value !== null) lines.push(name + ": " + value + (value.endsWith(" ") ? (this.tokens.at(-1) ?? "abc") : ""));
    }
    return lines.map(line => line + "\r\n").join("");
  }

  /** For whoever speaks a protocol of its own */
  message(how: How): string {
    const kind = how !== How.Some ? 0 : below(this.messages.members.size > 0 ? 4 : 8);
    return kind < 3
      ? this.json(this.messages, kind === 0 && how === How.Some ? How.Full : how)
      : kind < 6
        ? pick(["hello", "ping", "x".repeat(64), ...this.clues.words, ...this.commands.values])
        : "\x01\xfe\0".repeat(kind === 6 ? 20 : 400);
  }

  static after(text: string, mark: string, ends: string): string {
    const start = text.indexOf(mark) + mark.length;
    let end = start;
    while (end < text.length && end < start + 600 && !ends.includes(text[end])) end++;
    return start < mark.length ? "" : text.slice(start, end);
  }

  /** `head` is as it came. */
  learn(head: string, body: string): void {
    const keep = (all: string[], text: string): void => void (text !== "" && all.length < 24 && !all.includes(text) && all.push(text));
    for (const line of head.split("\r\n")) {
      const value = line.slice(line.indexOf(":") + 1).trim();
      if (line.startsWith("set-cookie:") || line.startsWith("Set-Cookie:")) keep(this.cookies, value.split(";")[0]);
      if (line.startsWith("etag:") || line.startsWith("ETag:")) keep(this.tags, value);
      if (line.startsWith("location:") || line.startsWith("Location:")) this.clues.addPath(value, "get");
    }
    const id = Lines.after(body, '"id":"', '"') || Lines.after(body, '"id":', ",}] ");
    if (isWord(id)) keep(this.ids, id);
    for (const name of ["token", "accessToken", "access_token", "jwt"]) keep(this.tokens, Lines.after(body, '"' + name + '":"', '"\\ '));
    for (const mark of ['href="', 'src="', 'action="'])
      for (const rest of body.split(mark).slice(1, 20)) this.clues.addPath(rest.split('"')[0], "get");
  }
}
