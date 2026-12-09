"use dough";
"use on demand";
import { brief, extend } from "dough";
import { Bytes } from "../net/queue.ts";
import { ascii } from "./bytes.ts";

const TEXTS =
  "100 Continue|101 Switching protocols|102 Processing|103 Early Hints|200 OK|201 Created|202 Accepted|203 Non-Authoritative Information|204 No Content|" +
  "205 Reset Content|206 Partial Content|207 Multi-Status|208 Already Reported|226 IM Used|300 Multiple Choices|301 Moved Permanently|302 Found|" +
  "303 See Other|304 Not Modified|305 Use Proxy|306 Switch Proxy|307 Temporary Redirect|308 Permanent Redirect|400 Bad Request|401 Unauthorized|" +
  "402 Payment Required|403 Forbidden|404 Not Found|405 Method Not Allowed|406 Not Acceptable|407 Proxy Authentication Required|408 Request Timeout|" +
  "409 Conflict|410 Gone|411 Length Required|412 Precondition Failed|413 Payload Too Large|414 URI Too Long|415 Unsupported Media Type|" +
  "416 Range Not Satisfiable|417 Expectation Failed|418 I'm a Teapot|421 Misdirected Request|422 Unprocessable Entity|423 Locked|424 Failed Dependency|" +
  "425 Too Early|426 Upgrade Required|428 Precondition Required|429 Too Many Requests|431 Request Header Fields Too Large|" +
  "451 Unavailable For Legal Reasons|500 Internal Server Error|501 Not Implemented|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout|" +
  "505 HTTP Version Not Supported|506 Variant Also Negotiates|507 Insufficient Storage|508 Loop Detected|510 Not Extended|511 Network Authentication Required";

export type Status = Int<100, 999>;

export function lineFor(text: string): Bytes {
  return new Bytes(ascii("HTTP/1.1 " + text + "\r\n"));
}

const lines: (Bytes | null)[] = [];
extend<Bytes | null>(lines, 1000, null);

function makeLine(status: Status): Bytes {
  "use cold";
  return (lines[status] = brief<Bytes>(() => lineFor(TEXTS.split("|").find(t => t.startsWith(status + " ")) ?? status + " HM")));
}

export function statusLine(status: Status): Bytes {
  return lines[status] ?? makeLine(status);
}

export function hasNullBody(status: int): boolean {
  return status === 101 || status === 103 || status === 204 || status === 205 || status === 304;
}

const DAYS = "Thu Fri Sat Sun Mon Tue Wed".split(" ");
const MONTHS = "Mar Apr May Jun Jul Aug Sep Oct Nov Dec Jan Feb".split(" ");

/** `Sun, 06 Nov 1994 08:49:37 GMT` */
export function httpDate(ms: number): string {
  return brief(() => spelledDate(ms));
}

function spelledDate(ms: number): string {
  const seconds = Math.floor(ms / 1000) >>> 0;
  const days = Math.floor(seconds / 86400);
  const ofEra = (days + 719468) % 146097;
  const year = Math.floor((ofEra - Math.floor(ofEra / 1460) + Math.floor(ofEra / 36524) - Math.floor(ofEra / 146096)) / 365);
  const ofYear = ofEra - (365 * year + Math.floor(year / 4) - Math.floor(year / 100));
  const month = Math.floor((5 * ofYear + 2) / 153);
  const two = (n: int): string => String(n).padStart(2, "0");
  const date = two(ofYear - Math.floor((153 * month + 2) / 5) + 1) + " " + MONTHS[month] + " " + (Math.floor((days + 719468) / 146097) * 400 + year + (month >= 10 ? 1 : 0));
  return DAYS[days % 7] + ", " + date + " " + two(Math.floor(seconds / 3600) % 24) + ":" + two(Math.floor(seconds / 60) % 60) + ":" + two(seconds % 60) + " GMT";
}
