"use on demand";
import type { Bytes } from "../../../rust/bytes.ts";
import { letters } from "dough";

/**
 * WHATWG Fetch "null body status": a Response with one of these status codes
 * has a null body, so no body bytes reach the wire and HEAD frames like GET.
 */
export function isNullBody(code: u16): boolean {
  "use inline";
  switch (code) {
    case 101:
    case 103:
    case 204:
    case 205:
    case 304:
      return true;
    default:
      return false;
  }
}

export function httpStatusTextGet(code: u16): Bytes | null {
  switch (code) {
    case 100:
      return letters("100 Continue");
    case 101:
      return letters("101 Switching protocols");
    case 102:
      return letters("102 Processing");
    case 103:
      return letters("103 Early Hints");
    case 200:
      return letters("200 OK");
    case 201:
      return letters("201 Created");
    case 202:
      return letters("202 Accepted");
    case 203:
      return letters("203 Non-Authoritative Information");
    case 204:
      return letters("204 No Content");
    case 205:
      return letters("205 Reset Content");
    case 206:
      return letters("206 Partial Content");
    case 207:
      return letters("207 Multi-Status");
    case 208:
      return letters("208 Already Reported");
    case 226:
      return letters("226 IM Used");
    case 300:
      return letters("300 Multiple Choices");
    case 301:
      return letters("301 Moved Permanently");
    case 302:
      return letters("302 Found");
    case 303:
      return letters("303 See Other");
    case 304:
      return letters("304 Not Modified");
    case 305:
      return letters("305 Use Proxy");
    case 306:
      return letters("306 Switch Proxy");
    case 307:
      return letters("307 Temporary Redirect");
    case 308:
      return letters("308 Permanent Redirect");
    case 400:
      return letters("400 Bad Request");
    case 401:
      return letters("401 Unauthorized");
    case 402:
      return letters("402 Payment Required");
    case 403:
      return letters("403 Forbidden");
    case 404:
      return letters("404 Not Found");
    case 405:
      return letters("405 Method Not Allowed");
    case 406:
      return letters("406 Not Acceptable");
    case 407:
      return letters("407 Proxy Authentication Required");
    case 408:
      return letters("408 Request Timeout");
    case 409:
      return letters("409 Conflict");
    case 410:
      return letters("410 Gone");
    case 411:
      return letters("411 Length Required");
    case 412:
      return letters("412 Precondition Failed");
    case 413:
      return letters("413 Payload Too Large");
    case 414:
      return letters("414 URI Too Long");
    case 415:
      return letters("415 Unsupported Media Type");
    case 416:
      return letters("416 Range Not Satisfiable");
    case 417:
      return letters("417 Expectation Failed");
    case 418:
      return letters("418 I'm a Teapot");
    case 421:
      return letters("421 Misdirected Request");
    case 422:
      return letters("422 Unprocessable Entity");
    case 423:
      return letters("423 Locked");
    case 424:
      return letters("424 Failed Dependency");
    case 425:
      return letters("425 Too Early");
    case 426:
      return letters("426 Upgrade Required");
    case 428:
      return letters("428 Precondition Required");
    case 429:
      return letters("429 Too Many Requests");
    case 431:
      return letters("431 Request Header Fields Too Large");
    case 451:
      return letters("451 Unavailable For Legal Reasons");
    case 500:
      return letters("500 Internal Server Error");
    case 501:
      return letters("501 Not Implemented");
    case 502:
      return letters("502 Bad Gateway");
    case 503:
      return letters("503 Service Unavailable");
    case 504:
      return letters("504 Gateway Timeout");
    case 505:
      return letters("505 HTTP Version Not Supported");
    case 506:
      return letters("506 Variant Also Negotiates");
    case 507:
      return letters("507 Insufficient Storage");
    case 508:
      return letters("508 Loop Detected");
    case 510:
      return letters("510 Not Extended");
    case 0x1ff:
      return letters("511 Network Authentication Required");
    default:
      return null;
  }
}
