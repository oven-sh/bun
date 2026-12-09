"use dough";
// Messages of HTTP/1.1, as they arrive
import * as raw from "node:io/messages";

export const METHODS = "ACL BIND CHECKOUT CONNECT COPY DELETE GET HEAD LINK LOCK M-SEARCH MERGE MKACTIVITY MKCALENDAR MKCOL MOVE NOTIFY OPTIONS PATCH POST PROPFIND PROPPATCH PURGE PUT QUERY REBIND REPORT SEARCH SOURCE SUBSCRIBE TRACE UNBIND UNLINK UNLOCK UNSUBSCRIBE".split(" ");
export const STATUS_CODES = Object.fromEntries(
  [
    "100 Continue;Switching Protocols;Processing;Early Hints",
    "200 OK;Created;Accepted;Non-Authoritative Information;No Content;Reset Content;Partial Content;Multi-Status;Already Reported",
    "226 IM Used",
    "300 Multiple Choices;Moved Permanently;Found;See Other;Not Modified;Use Proxy",
    "307 Temporary Redirect;Permanent Redirect",
    "400 Bad Request;Unauthorized;Payment Required;Forbidden;Not Found;Method Not Allowed;Not Acceptable;Proxy Authentication Required;Request Timeout;Conflict;Gone;Length Required",
    "412 Precondition Failed;Payload Too Large;URI Too Long;Unsupported Media Type;Range Not Satisfiable;Expectation Failed;I'm a Teapot",
    "421 Misdirected Request;Unprocessable Entity;Locked;Failed Dependency;Too Early;Upgrade Required",
    "428 Precondition Required;Too Many Requests",
    "431 Request Header Fields Too Large",
    "451 Unavailable For Legal Reasons",
    "500 Internal Server Error;Not Implemented;Bad Gateway;Service Unavailable;Gateway Timeout;HTTP Version Not Supported;Variant Also Negotiates;Insufficient Storage;Loop Detected",
    "509 Bandwidth Limit Exceeded;Not Extended;Network Authentication Required",
  ].flatMap(run => run.slice(4).split(";").map((text, i) => [+run.slice(0, 3) + i, text])),
);
export const TOKEN = /^[\^_`a-zA-Z\-0-9!#$%&'*+.|~]+$/, MOST = 16384;
const NOTHING = Buffer.alloc(0), HEAD = 1, BODY = 2, END = 3, FAILURE = 4, SWITCH = 5;

/** It tells `to` of `head`, `body`, `end`, `fail` and `leave`. */
export class Reader {
  #it;
  #to;
  #held = NOTHING;
  #isOver = false;
  #waits = false;

  constructor(it, to) {
    [this.#it, this.#to] = [it, to];
  }

  take(chunk) {
    if (this.#isOver) return;
    const it = this.#it, to = this.#to, before = this.#held.length;
    let found;
    this.#held = before === 0 ? chunk : Buffer.concat([this.#held, chunk]);
    try {
      while (!this.#isOver && !this.#waits) {
        found = raw.next(it, this.#held);
        if (found === HEAD) to.head(...raw.about(it));
        else if (found === BODY) to.body(raw.body(it, this.#held));
        else if (found === END) to.end(raw.about(it));
        else if (found === SWITCH) to.leave(this.leave());
        else if (found === FAILURE) this.leave(), to.fail(raw.about(it), chunk, before);
        else return void (this.#held = raw.rest(it, this.#held));
      }
    } catch (e) {
      raw.blame(it, found);
      throw e;
    }
  }

  /** What follows is for somebody else. */
  leave() {
    this.#isOver = true;
    return (this.#held = raw.rest(this.#it, this.#held));
  }

  skipBody(switches) {
    raw.skipBody(this.#it, switches);
  }

  wait() {
    this.#waits = true;
  }

  goOn() {
    $$asNextTask(() => ((this.#waits = false), this.take(NOTHING)));
  }

  /** What has been queued runs before it goes on. */
  breathe() {
    if (this.#waits || (this.#held = raw.rest(this.#it, this.#held)).length === 0) return;
    this.wait();
    this.goOn();
  }

  /** There is no more. It tells whether that is in order. */
  finish() {
    const how = this.#isOver ? 0 : raw.finish(this.#it, this.#held);
    if (how === 1) this.#to.end([]);
    this.#isOver = true;
    return how !== 2;
  }
}
