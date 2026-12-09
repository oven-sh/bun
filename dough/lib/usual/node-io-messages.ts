// What plain/http-messages.ts stands on
import { latin1 } from "dough";
import { spells } from "../../bun/http/bytes.ts";
import { Chunks } from "../../bun/http/chunks.ts";
import { scanFields } from "../../bun/http/fields.ts";
import { Eof, Found as Part, Messages } from "../../bun/http/messages.ts";
import { Bad, CONTENT_LENGTH, Framing, NodeHead, Rules, Says, scanTrailers, strayInTrailers, TRANSFER_ENCODING } from "../../bun/http/node-head.ts";
import { Fault, MOST_FIELDS, RequestHead } from "../../bun/http/request-head.ts";
import { Flaw, ResponseHead } from "../../bun/http/response-head.ts";
import { codeOf, reasonOf, Wrong } from "../../bun/http/wrong.ts";
import { Buffer } from "./bytes.ts";

type List = Gc<unknown[]>;

const enum Found {
  Nothing,
  Head,
  Body,
  End,
  Failure,
  Switch,
  Again,
}

const enum At {
  Head,
  Length,
  Chunks,
  Trailers,
  UntilEof,
  Invalid,
  Over,
}

const MOST = 16384;

function listOf(...all: unknown[]): List {
  const made: List = [];
  for (const it of all) made.push(it);
  return made;
}

function fieldsIn(bytes: Uint8Array, from: usize): List {
  const all: List = [];
  scanFields(bytes, from, (name, colon, start, end) => all.push(latin1(bytes.subarray(name, colon)), latin1(bytes.subarray(start, end))) < 0);
  return all;
}

function textIn(bytes: Uint8Array): string {
  return Buffer.$of(bytes.slice()).toString();
}

/** It is given the same bytes until it has found nothing. */
abstract class Reading {
  $from: usize = 0;
  $to: usize = 0;
  $about: List = [];

  abstract $next(bytes: Uint8Array): Found;
  abstract $done(): usize;
  abstract $skipBody(switches: boolean): void;
  abstract $finish(held: usize): Eof;

  /** Who was told of it has thrown. */
  $blame(found: number): void {}
}

abstract class Framed extends Reading {
  protected at: usize = 0;
  protected state: At = At.Head;
  protected remaining: number = 0;
  protected isLast = false;
  protected chunks: Chunks;

  constructor(protected readonly isRequest: boolean) {
    super();
    this.chunks = new Chunks(isRequest);
  }

  protected abstract head(bytes: Uint8Array): Found;
  protected abstract faultOfChunks(): unknown;
  protected abstract faultOfTrailers(bad: int): unknown;

  protected fail(why: unknown): Found {
    this.state = At.Over;
    this.$about = listOf(why);
    return Found.Failure;
  }

  protected begin(length: usize, state: At, remaining: number): Found {
    this.at += length;
    this.state = state;
    this.remaining = remaining;
    this.chunks.reset();
    return Found.Head;
  }

  private end(trailers: List): Found {
    this.state = this.isLast ? At.Over : At.Head;
    this.$about = trailers;
    return Found.End;
  }

  private body(count: usize): Found {
    this.$from = this.at;
    this.$to = this.at += count;
    this.remaining -= count;
    return count === 0 ? Found.Nothing : Found.Body;
  }

  private chunk(bytes: Uint8Array): Found {
    if (this.chunks.hasFailed) return this.fail(this.faultOfChunks());
    if (this.chunks.isDone) return this.end([]);
    if (this.at >= bytes.length) return Found.Nothing;
    this.at = this.chunks.next(bytes, this.at);
    if (this.isRequest && this.chunks.isWhole) this.state = At.Trailers;
    this.$from = this.chunks.dataStart;
    this.$to = this.chunks.dataEnd;
    return this.$to > 0 && !this.chunks.hasFailed ? Found.Body : Found.Again;
  }

  private trailers(all: Uint8Array): Found {
    let length: usize = 0;
    for (let isOver = false; !isOver; isOver = length === 2 || all[length - 3] === 10) {
      const lf = all.indexOf(10, length), cr = all.indexOf(13, length);
      if (cr >= 0 && cr + 1 < all.length && (lf < 0 || cr < lf) && all[cr + 1] !== 10) return this.fail(this.faultOfTrailers(strayInTrailers(all.subarray(0, cr), false)));
      if ((lf < 0 ? all.length : lf + 1) > this.most) return this.fail(this.faultOfTrailers(Bad.TrailersTooLarge));
      if (lf < 0) return Found.Nothing;
      length = lf + 1;
      if (length < 2 || all[length - 2] !== 13) return this.fail(this.faultOfTrailers(Bad.Chunks));
    }
    const section = all.subarray(0, length);
    let bad: int = Bad.Nothing;
    const count = scanTrailers(section, false, (name, colon) => {
      if (bad === Bad.Nothing) bad = spells(section, name, colon, CONTENT_LENGTH) ? Bad.LengthInTrailers : spells(section, name, colon, TRANSFER_ENCODING) ? Bad.Encoding : Bad.Nothing;
    });
    if (length > 2 && (count === 0 || bad !== Bad.Nothing)) return this.fail(this.faultOfTrailers(count === 0 ? Bad.Field : bad));
    this.at += length;
    return this.end(fieldsIn(section, 0));
  }

  protected get most(): int {
    return MOST;
  }

  private step(bytes: Uint8Array): Found {
    const left = bytes.length - this.at;
    if (this.state === At.Head) return this.head(bytes);
    if (this.state === At.Length) return this.remaining === 0 ? this.end([]) : this.body(int(Math.min(this.remaining, left)));
    if (this.state === At.Chunks) return this.chunk(bytes);
    if (this.state === At.Trailers) return this.trailers(bytes.subarray(this.at));
    if (this.state === At.UntilEof) return this.body(left);
    if (this.state === At.Invalid) return this.fail(Bad.Encoding);
    this.at = bytes.length;
    return Found.Nothing;
  }

  $next(bytes: Uint8Array): Found {
    for (;;) {
      const found = this.step(bytes);
      if (found !== Found.Again) return found;
    }
  }

  $done(): usize {
    const count = this.at;
    this.at = 0;
    return count;
  }

  $skipBody(switches: boolean): void {
    this.state = At.Length;
    this.remaining = 0;
  }

  $finish(held: usize): Eof {
    if (this.state === At.Over || (this.state === At.Head && held === 0)) return Eof.Ignored;
    if (this.state !== At.UntilEof && (this.isRequest || !this.chunks.isWhole)) return Eof.CutsShort;
    this.state = At.Over;
    return Eof.Completes;
  }
}

class RequestsToNode extends Framed {
  private readonly rules = new Rules();
  private sawLast = false;

  protected get most(): int {
    return MOST + (MOST_FIELDS + 2) * 4 + 64;
  }

  protected head(all: Uint8Array): Found {
    while (this.at < all.length && (all[this.at] === 13 || all[this.at] === 10)) this.at++;
    if (this.at >= all.length) return Found.Nothing;
    if (this.sawLast) return this.fail(Bad.Closed);
    const bytes = all.subarray(this.at, this.at + this.most), head = new NodeHead();
    this.rules.mostBytes = MOST;
    const bad = head.parse(bytes, this.rules) || head.decideFraming(bytes, this.rules);
    if (bad === Bad.Short && bytes.length < this.most) return Found.Nothing;
    if (bad !== Bad.Nothing) return this.fail(bad === Bad.Short ? Bad.HeadTooLarge : bad);
    this.sawLast = head.isAncient || head.isLast || (head.says & Says.Close) !== 0;
    const upgrades = (head.says & Says.Upgrade) !== 0 && (head.says & Says.ConnectionUpgrade) !== 0, hasBody = head.contentLength > 0 || head.isEncoded;
    this.$about = listOf(latin1(bytes.subarray(0, head.methodEnd)), textIn(bytes.subarray(head.methodEnd + 1, head.targetEnd)), head.isAncient ? 0 : 1, fieldsIn(bytes, head.fieldsStart), !this.sawLast, upgrades, hasBody, head.says);
    return this.begin(head.length, head.framing === Framing.Length ? At.Length : head.framing === Framing.Chunks ? At.Chunks : At.Invalid, head.contentLength);
  }

  protected faultOfChunks(): unknown {
    return this.chunks.isTooLong ? Bad.ExtensionTooLarge : this.chunks.isUnterminated ? Bad.Unterminated : Bad.Chunks;
  }

  protected faultOfTrailers(bad: int): unknown {
    return bad;
  }
}

class RequestsToBun extends Framed {
  protected head(all: Uint8Array): Found {
    if (this.at >= all.length) return Found.Nothing;
    const bytes = all.subarray(this.at), head = new RequestHead(), fault = head.parse(bytes.subarray(0, MOST + 1), MOST);
    if (fault === Fault.Short && bytes.length <= MOST) return Found.Nothing;
    if (fault !== Fault.None) return this.fail(fault === Fault.Short ? Fault.HeadTooLarge : fault);
    this.isLast = head.closes;
    const host = head.hostEnd === 0 ? "" : latin1(bytes.subarray(head.hostStart, head.hostEnd));
    this.$about = listOf(latin1(bytes.subarray(0, head.methodEnd)), latin1(bytes.subarray(head.methodEnd + 1, head.targetEnd)), head.isAncient ? 0 : 1, fieldsIn(bytes, head.fieldsStart), !head.closes && !head.isTunnel, head.isTunnel);
    this.$about.push(head.isChunked || head.contentLength > 0, head.contentLength, head.expectsContinue, head.isConditional, head.method(bytes) >= 0, host, latin1(head.path(bytes)));
    return this.begin(head.length, head.isChunked ? At.Chunks : At.Length, head.contentLength);
  }

  protected faultOfChunks(): unknown {
    return this.chunks.isTooLong ? Fault.ExtensionTooLarge : Fault.BadRequest;
  }

  protected faultOfTrailers(bad: int): unknown {
    return bad === Bad.TrailersTooLarge ? Fault.HeadTooLarge : Fault.BadRequest;
  }
}

class AnswerToFetch extends Framed {
  constructor(private readonly allowsBody: boolean) {
    super(false);
    this.isLast = true;
  }

  protected head(all: Uint8Array): Found {
    const bytes = all.subarray(this.at), head = new ResponseHead(), flaw = head.parse(bytes.subarray(0, 1048576)), status = head.status;
    if (flaw === Flaw.Short && bytes.length <= 1048576) return Found.Nothing;
    if (flaw === Flaw.Short || flaw === Flaw.TooLarge) return this.fail("ResponseHeadersTooLarge");
    if (flaw === Flaw.Malformed) return this.fail("Malformed_HTTP_Response");
    if (status === 101) return this.fail("UnrequestedUpgrade");
    if (status < 200) return (this.at += head.length), Found.Again;
    if (flaw !== Flaw.None) return this.fail(flaw === Flaw.BadLength ? "InvalidContentLength" : "UnsupportedTransferEncoding");
    if (head.hasOtherLength && this.allowsBody) return this.fail("InvalidContentLength");
    const isEmpty = status === 204 || status === 304, isAmbiguous = head.hasTransferEncoding && this.allowsBody && (isEmpty || head.contentLength >= 0 || head.isAncient);
    const isDelimited = isEmpty || head.contentLength >= 0 || head.isChunked || (!this.allowsBody && head.keepsAlive), hasBody = this.allowsBody && !isEmpty && (head.isChunked || head.contentLength !== 0);
    const staysOpen = !head.closes && (head.keepsAlive || !head.isAncient) && isDelimited && !isAmbiguous && !(status === 204 && head.contentLength > 0 && this.allowsBody) && status !== 407 && head.patience !== 0;
    this.$about = listOf(status, textIn(bytes.subarray(head.textStart, head.textEnd)), fieldsIn(bytes, head.fieldsStart), staysOpen, hasBody, head.patience, head.coding, textIn(bytes.subarray(head.locationStart, head.locationEnd)));
    return this.begin(head.length, !hasBody ? At.Length : head.isChunked ? At.Chunks : head.contentLength < 0 ? At.UntilEof : At.Length, hasBody ? head.contentLength : 0);
  }

  protected faultOfChunks(): unknown {
    return "InvalidHTTPResponse";
  }

  protected faultOfTrailers(bad: int): unknown {
    return "InvalidHTTPResponse";
  }
}

class AnswersToNode extends Reading {
  private messages = new Messages(false, 0, MOST);
  private first = "";
  private fields: string[] = [];

  private gathered(): List {
    const all: List = [];
    for (let i = 0; i < this.fields.length; i++) {
      const text = this.fields[i];
      let end = text.length;
      while (i % 2 === 1 && end > 0 && (text.charCodeAt(end - 1) === 32 || text.charCodeAt(end - 1) === 9)) end--;
      all.push(text.slice(0, end));
    }
    this.fields = [];
    return all;
  }

  $next(bytes: Uint8Array): Found {
    for (;;) {
      this.messages.fieldsLeft = Infinity;
      this.messages.places = Infinity;
      const found = this.messages.wrong === Wrong.Nothing ? this.messages.next(bytes) : Part.Failure;
      const { from, to, nameStart, nameEnd, major, minor, status, isUpgrade, keepsAlive, hasBadText, hasSwitched, wrong, position } = this.messages;
      if (found === Part.Nothing) return hasSwitched ? Found.Switch : Found.Nothing;
      if (found === Part.FirstText) this.first = latin1(bytes.subarray(from, to));
      if (found === Part.Field) this.fields.push(latin1(bytes.subarray(nameStart, nameEnd)), latin1(bytes.subarray(from, to)));
      if (found === Part.MoreOfValue) this.fields.push((this.fields.pop() ?? "") + latin1(bytes.subarray(from, to)));
      if (found === Part.Beginning) this.first = "";
      if (found === Part.Head) return (this.$about = listOf(status, hasBadText ? "" : this.first, this.gathered(), keepsAlive, isUpgrade, major, minor)), Found.Head;
      if (found === Part.End) return (this.$about = this.gathered()), Found.End;
      if (found === Part.Failure) return (this.$about = listOf(codeOf(wrong), reasonOf(wrong), position)), Found.Failure;
      if (found === Part.Body) return (this.$from = from), (this.$to = to), Found.Body;
    }
  }

  $done(): usize {
    return this.messages.done();
  }

  $skipBody(switches: boolean): void {
    this.messages.skipBody(switches);
  }

  $finish(held: usize): Eof {
    return this.messages.finish();
  }

  $blame(found: number): void {
    this.messages.wrong = found === Found.Head ? Wrong.HeadCompleteCallback : found === Found.End ? Wrong.MessageCompleteCallback : Wrong.Callback;
    this.messages.position = 4294967296;
  }
}

export function requestsToNode(): unknown {
  return new RequestsToNode(true);
}

export function requestsToBun(): unknown {
  return new RequestsToBun(true);
}

export function answerToFetch(allowsBody: boolean): unknown {
  return new AnswerToFetch(allowsBody);
}

export function answersToNode(): unknown {
  return new AnswersToNode();
}

export function next(it: unknown, held: Buffer): number {
  return (it as Reading).$next(held.$items);
}

export function about(it: unknown): List {
  return (it as Reading).$about;
}

export function body(it: unknown, held: Buffer): Buffer {
  return held.subarray((it as Reading).$from, (it as Reading).$to);
}

export function rest(it: unknown, held: Buffer): Buffer {
  return held.subarray((it as Reading).$done());
}

export function skipBody(it: unknown, switches: boolean): void {
  (it as Reading).$skipBody(switches);
}

export function finish(it: unknown, held: Buffer): number {
  return (it as Reading).$finish(held.length);
}

export function blame(it: unknown, found: number): void {
  (it as Reading).$blame(found);
}
