"use dough";
import { brief, hasRoomFor, utf8Length, withUtf8 } from "dough";
import { Address } from "../net/address.ts";
import { loop } from "../net/poller.ts";
import { Bytes, Queue } from "../net/queue.ts";
import { LostRest, Rest, RestOfBytes } from "../net/rest.ts";
import { Peer, Room, Socket } from "../net/socket.ts";
import { ascii } from "./bytes.ts";
import { CONNECTION, Fields, FieldValue, Name, writeField, Written } from "./fields.ts";
import { httpDate, statusLine } from "./status.ts";
import type { Status } from "./status.ts";

const CRLF = ascii("\r\n");
const LENGTH = ascii("Content-Length: ");

const dateLine = new Uint8Array(37);
let dateSecond: u32 = 0;

export function writeDate(out: Queue): void {
  if (dateSecond !== loop.second) {
    dateSecond = loop.second;
    dateLine.set(ascii(brief(() => "Date: " + httpDate(Date.now()) + "\r\n")).subarray(0, 37));
  }
  out.add(dateLine);
}

export function writeLength(out: Queue, length: usize): void {
  const room = out.room(40);
  let end = 17;
  for (let n = length; n >= 10; n = Math.floor(n / 10)) end++;
  room.set(LENGTH);
  for (let n = length, at = end - 1; at >= 16; n = Math.floor(n / 10), at--) room[at] = 48 + (n % 10);
  room[end] = room[end + 2] = 13;
  room[end + 1] = room[end + 3] = 10;
  out.wrote(end + 4);
}

/** What happens to a request until its response is out. */
export abstract class Exchange {
  received(bytes: Uint8Array, isLast: boolean): void {}
  roomForBody(): Room | null {
    return null;
  }
  /** There is room for more of the body. */
  drained(): void {}
  timedOut(): void {}
  /** It is either this, be it that it has been broken off here, */
  finished(): void {}
  /** or this: the connection is gone. */
  aborted(): void {}
}

/** Where one request at a time is answered: a connection, or a stream of one */
export function patienceAfterStop(timeout: u8): u8 {
  return timeout > 0 && timeout < 10 ? timeout : 10;
}

export abstract class Channel extends Peer {
  exchange: Exchange | null = null;
  timeout: u8 = 10;
  /** After this response */
  closes = false;
  hasDate = false;
  hasConnection = false;
  hasNoBody = false;

  abstract remoteAddress(): Address | null;
  /** A script is going to take its time. */
  sendWhatWaits(): void {}

  /** Where the head of the response is written */
  abstract draft(): View<Queue>;
  abstract get isPending(): boolean;
  /** The body of the request is too long. The exchange is `aborted`. */
  abstract refuseBody(): void;
  /** Somebody is going to read the body of the request. */
  want(): void {}
  abstract pause(): void;
  abstract resume(): void;
  abstract setTimeout(seconds: u8): void;
  /** `mayWait`: until what has been read is dealt with */
  abstract flush(mayWait: boolean): void;
  /** How much of the body is on its way. */
  abstract sendWhole(body: Uint8Array): usize;
  abstract conclude(rest: Rest | null): void;
  abstract sendRest(rest: Rest): void;
  abstract endBare(): void;
  /** Of a response to `HEAD` */
  endWithoutLength(isOfStream: boolean): void {
    this.endBare();
  }
  abstract get version(): 1 | 2 | 3;
  /** One of many on the connection */
  get isMultiplexed(): boolean {
    return this.version !== 1;
  }
  /** The client waits to hear if it is to send the body. */
  abstract invite(isTooLarge: boolean): void;
  abstract beginChunks(): void;
  /** Whether there is room for more */
  abstract addChunk(bytes: Uint8Array, isLast: boolean, sends: boolean): boolean;
  abstract reset(): void;
  abstract close(): void;
  /** The socket is somebody else's from now on. */
  handOver(): Socket | null {
    return null;
  }

  mark(): void {
    if (!this.hasDate) writeDate(this.draft());
    this.hasDate = true;
  }

  /** What is left over of the body, if anything. */
  sendOrCopy(body: Uint8Array): Rest | null {
    const sent = this.sendWhole(body);
    if (sent === body.length) return null;
    return hasRoomFor(body.length - sent) ? new RestOfBytes(new Bytes(body.slice(sent)), 0) : new LostRest();
  }

  /** `exchange` is told what becomes of it, if there is anything left to tell. */
  watch(exchange: Exchange): boolean {
    if (!this.isPending) return false;
    this.exchange = exchange;
    return true;
  }
}

/** The right to answer a request. There is one for each, and the connection takes no other request until it has been used. */
export class Reply implements Resource {
  constructor(readonly connection: Channel) {}

  start(this: Own<Reply>, status: Status): Head {
    return this.startWith(statusLine(status), status < 200 || status === 204);
  }

  startWith(this: Own<Reply>, line: Bytes, hasNoBody: boolean): Head {
    const c = this.connection;
    c.hasNoBody = hasNoBody;
    c.draft().add(line.bytes);
    return new Head(c);
  }

  abandon(this: Own<Reply>): void {
    this.connection.close();
  }
}

/** The connection is closed at the end of the scope, unless somebody has taken the reply. */
export class Unanswered implements Resource {
  readonly connection: Channel;
  private reply: Reply | null;

  constructor(reply: Own<Reply>) {
    this.connection = reply.connection;
    this.reply = reply;
  }

  get isTaken(): boolean {
    return this.reply === null;
  }

  take(): Reply | null {
    const reply = this.reply;
    this.reply = null;
    return reply;
  }

  start(status: Status): Head | null {
    return this.take()?.start(status) ?? null;
  }

  [Symbol.dispose](this: Own<Unanswered>): void {
    this.reply?.abandon();
  }
}

/** The status has been written. */
export class Head implements Resource {
  constructor(private readonly connection: Channel) {}

  field(name: Name, value: FieldValue): void {
    writeField(this.connection.draft(), name.lower, value);
  }

  spelledField(name: Name, value: FieldValue): void {
    writeField(this.connection.draft(), name.spelled, value);
  }

  fields(fields: Fields): void {
    fields.writeTo(this.connection.draft());
    this.connection.hasDate ||= fields.hasDate;
    if (!fields.has(CONNECTION)) return;
    this.connection.hasConnection = true;
    this.connection.closes ||= fields.closes;
  }

  written(fields: Written): void {
    this.connection.draft().add(fields.bytes);
    this.connection.hasDate ||= fields.hasDate;
    this.connection.hasConnection ||= fields.hasConnection;
    this.connection.closes ||= fields.closes;
  }

  closeAfterwards(): void {
    this.connection.closes = true;
  }

  flush(mayWait: boolean): void {
    this.connection.flush(mayWait);
  }

  end(this: Own<Head>, body: Bytes): void {
    const c = this.connection;
    const sent = c.sendWhole(body.bytes);
    c.conclude(sent === body.bytes.length ? null : new RestOfBytes(body, sent));
  }

  endWithOwn(this: Own<Head>, body: Own<Uint8Array>): void {
    const c = this.connection;
    const sent = c.sendWhole(body);
    c.conclude(sent === body.length ? null : new RestOfBytes(new Bytes(body), sent));
  }

  endWithCopy(this: Own<Head>, body: Uint8Array): void {
    const c = this.connection;
    c.conclude(c.sendOrCopy(body));
  }

  endWithText(this: Own<Head>, body: string): void {
    const c = this.connection;
    if (body.length > 65536 && !hasRoomFor(3 * body.length) && !hasRoomFor(utf8Length(body))) return c.reset();
    c.conclude(withUtf8(body, bytes => c.sendOrCopy(bytes)));
  }

  /** The fields have said how long it is. */
  endWithRest(this: Own<Head>, rest: Rest): void {
    const c = this.connection;
    c.mark();
    c.sendRest(rest);
  }

  /** No body, and not a word about it. */
  endBare(this: Own<Head>): void {
    this.connection.endBare();
  }

  endWithoutLength(this: Own<Head>, isOfStream: boolean): void {
    this.connection.endWithoutLength(isOfStream);
  }

  get canGoAhead(): boolean {
    return !this.connection.isMultiplexed;
  }

  stream(this: Own<Head>): Tail {
    const c = this.connection;
    c.mark();
    c.beginChunks();
    return new Tail(c);
  }

  /** The socket needs another peer. */
  upgrade(this: Own<Head>): Socket | null {
    const c = this.connection;
    c.mark();
    c.draft().add(CRLF);
    return c.handOver();
  }

  abandon(this: Own<Head>): void {
    this.connection.reset();
  }
}

/** For while a script runs. The response is broken off at the end of the scope, unless somebody has taken the head. */
export class Unfinished implements Resource {
  constructor(public head: Head | null) {}

  take(): Head | null {
    const head = this.head;
    this.head = null;
    return head;
  }

  [Symbol.dispose](this: Own<Unfinished>): void {
    this.head?.abandon();
  }
}

/** The head is complete, and the length of the body is not known. */
export class Tail implements Resource {
  constructor(private readonly connection: Channel) {}

  flush(mayWait: boolean): void {
    this.connection.flush(mayWait);
  }

  /** Whether there is room for more. What it does not send has to be flushed. */
  write(bytes: Uint8Array, sends: boolean = true): boolean {
    return this.connection.addChunk(bytes, false, sends);
  }

  end(this: Own<Tail>, bytes: Uint8Array): void {
    this.connection.addChunk(bytes, true, true);
    this.connection.conclude(null);
  }

  abandon(this: Own<Tail>): void {
    this.connection.reset();
  }
}
