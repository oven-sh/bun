"use dough";
// What a server of node:http sends
import { storeLatin1 } from "dough";
import { Bytes, Queue } from "../net/queue.ts";
import { Peer, Socket } from "../net/socket.ts";
import { ascii, spells } from "./bytes.ts";
import { LAST_CHUNK, writeChunk } from "./chunks.ts";
import { CONTENT_LENGTH, TRANSFER_ENCODING } from "./node-head.ts";
import { writeDate, writeLength } from "./reply.ts";
import { statusLine } from "./status.ts";

const NOTHING = new Uint8Array(0);
const CRLF = ascii("\r\n");
const CLOSE = ascii("Connection: close\r\n");
const KEEP_ALIVE = ascii("Connection: keep-alive\r\n");
const CHUNKED = ascii("Transfer-Encoding: chunked\r\n");
const UNKNOWN = -1;
const NO_BODY = -2;

/** The numbers are those of `AUTO_HEADER_*` in _http_server. */
export const enum Usual {
  Date = 1,
  KeepAlive = 2,
  Close = 4,
  Timeout = 8,
  Chunked = 16,
  /** Two bits from here: 1 for chunks, 2 until the end of the connection, 3 for no body, 0 if it is left open */
  Body = 32,
}

/** Of the response whose turn it is */
export const enum Reply {
  IsPending = 1,
  HasStatus = 2,
  HasDate = 4,
  HasLength = 8,
  HasEncoding = 16,
  /** The head is complete, and the body comes in parts. */
  HasBegun = 32,
  HasEnded = 64,
  Closes = 128,
  IsAncient = 256,
  HasConnection = 512,
  IsFramed = 1024,
  InChunks = 2048,
  EndsWithConnection = 4096,
  HasNoBody = 6144,
}

let keepAlive = new Bytes(new Uint8Array(0));
let keepAliveSeconds = -1;

function keepAliveFor(seconds: u32): Bytes {
  if (seconds !== keepAliveSeconds) keepAlive = new Bytes(ascii("Connection: keep-alive\r\nKeep-Alive: timeout=" + seconds + "\r\n"));
  keepAliveSeconds = seconds;
  return keepAlive;
}

function addField(out: Queue, name: string, value: string): u32 {
  const size = name.length + value.length + 4;
  const room = out.room(size);
  if (room.length < size) return 0;
  storeLatin1(room, 0, name);
  room[name.length] = 58;
  room[name.length + 1] = 32;
  storeLatin1(room, name.length + 2, value);
  room[size - 2] = 13;
  room[size - 1] = 10;
  const says =
    name.length === 14 && spells(room, 0, 14, CONTENT_LENGTH)
      ? Reply.HasLength
      : name.length === 17 && spells(room, 0, 17, TRANSFER_ENCODING)
        ? Reply.HasEncoding
        : 0;
  out.wrote(size);
  return says;
}

/** All of a head but what depends on the body. `field` gives names and values by turns. What it adds to the `Reply` */
export function addHead(out: Queue, code: Int<100, 999>, message: string, count: int, field: (i: int) => string, usual: u32, seconds: u32): u32 {
  if (message === "") out.add(statusLine(code).bytes);
  else out.addLatin1("HTTP/1.1 " + code + " " + message + "\r\n");
  const body = (Math.floor(usual / Usual.Body) & 3) * Reply.InChunks || (code < 200 || code === 204 ? Reply.HasNoBody : 0);
  let says: u32 = Reply.HasStatus | Reply.HasDate | Reply.HasConnection | (body === 0 ? 0 : body | Reply.IsFramed);
  for (let i = 0; i + 1 < count; i += 2) says |= addField(out, field(i), field(i + 1));
  if ((usual & Usual.Date) !== 0) writeDate(out);
  if ((usual & Usual.KeepAlive) !== 0) out.add((usual & Usual.Timeout) !== 0 ? keepAliveFor(seconds).bytes : KEEP_ALIVE);
  else if ((usual & Usual.Close) !== 0) out.add(CLOSE);
  if ((usual & Usual.Chunked) !== 0) out.add(CHUNKED);
  return says;
}

export abstract class NodeReplies extends Peer {
  reply: u16 = 0;
  /** Of the response, each with the end of its line */
  trailers = "";
  wantsRoom = false;
  protected isIdle = false;
  protected isParsing = false;
  protected hasMoreToParse = false;
  private hasHeldBack = false;
  /** What `reply` begins with, for each that waits for its turn */
  protected readonly queued: u16[] = [];

  constructor(readonly socket: Socket) {
    super();
  }

  /** `flush` has to be called soon. */
  protected abstract flushSoon(): void;
  abstract closeIfDone(): void;

  protected get isDrainingBeforeClose(): boolean {
    return (this.reply & (Reply.Closes | Reply.IsPending)) === Reply.Closes;
  }

  flush(): void {
    if (this.socket.out.length > 0) this.socket.flush();
    else if (this.hasHeldBack) this.socket.setOption(6, 1, 1);
    this.hasHeldBack = false;
  }

  /** The end takes along what has been held back. */
  protected flushBeforeEnd(): void {
    this.hasHeldBack &&= !this.socket.canSend;
    this.flush();
  }

  /** What has been held back can wait until all that has been read is parsed. */
  flushBetween(): void {
    if (this.socket.out.length > 0 || !(this.hasMoreToParse || (this.isParsing && this.isDrainingBeforeClose))) this.flush();
  }

  private put(bytes: Uint8Array): void {
    using cork = this.socket.cork();
    cork.postpone();
    cork.add(bytes);
  }

  /** What is no part of a response, or comes before one */
  writeRaw(bytes: Uint8Array): void {
    this.put(bytes);
    this.flush();
  }

  /** After `addHead` */
  gotHead(says: u32): void {
    this.reply |= says & 65535;
    this.flushSoon();
  }

  fail500(): void {
    this.socket.out.add(statusLine(500).bytes);
    this.reply |= Reply.HasStatus;
  }

  private get body(): u32 {
    return this.reply & Reply.HasNoBody;
  }

  private frameFor(length: int): u32 {
    const reply = this.reply;
    const isAncient = (reply & Reply.IsAncient) !== 0;
    if (length === NO_BODY) return Reply.HasNoBody;
    const wantsChunks = length === UNKNOWN || (reply & Reply.HasEncoding) !== 0 || (!isAncient && this.trailers !== "");
    return (reply & Reply.HasLength) !== 0 || !wantsChunks ? 0 : isAncient ? Reply.EndsWithConnection : Reply.InChunks;
  }

  private endHead(length: int): void {
    if ((this.reply & (Reply.HasBegun | Reply.HasEnded)) !== 0) return;
    const out = this.socket.out;
    if ((this.reply & Reply.HasStatus) === 0) out.add(statusLine(200).bytes);
    const isOpen = (this.reply & Reply.IsFramed) === 0;
    if (isOpen) this.reply |= this.frameFor(length) & 65535;
    if (this.body === Reply.EndsWithConnection) this.reply |= Reply.Closes;
    if ((this.reply & Reply.HasDate) === 0) writeDate(out);
    if (isOpen && this.body === Reply.InChunks && (this.reply & Reply.HasEncoding) === 0) out.add(CHUNKED);
    if ((this.reply & (Reply.Closes | Reply.HasConnection)) === Reply.Closes) out.add(CLOSE);
    if (isOpen && this.body === 0 && (this.reply & Reply.HasLength) === 0) writeLength(out, length);
    else out.add(CRLF);
    this.reply |= Reply.HasStatus | Reply.HasDate | Reply.HasConnection | Reply.IsFramed;
  }

  private startBody(): void {
    const isOpen = (this.reply & Reply.HasEnded) === 0;
    this.endHead(UNKNOWN);
    if (isOpen) this.reply |= Reply.HasBegun;
  }

  flushHead(): void {
    this.startBody();
    this.flushSoon();
  }

  private putBody(bytes: Uint8Array): void {
    if (this.body !== Reply.InChunks) return this.put(bytes);
    using cork = this.socket.cork();
    cork.postpone();
    writeChunk(cork, bytes);
  }

  flushUnlessParsing(): void {
    if (!this.isParsing) this.flush();
  }

  write(bytes: Uint8Array): void {
    this.startBody();
    this.putBody(bytes);
    this.flushSoon();
  }

  private markDone(): void {
    this.wantsRoom = false;
    this.reply = (this.reply | Reply.HasEnded) & ~Reply.IsPending;
    this.isIdle = this.queued.length === 0;
  }

  /** It goes to the kernel at once, because the script may go on for long. The kernel can wait a moment for the next one, or for the end. */
  finish(): void {
    this.markDone();
    this.hasHeldBack = (this.hasMoreToParse || this.isDrainingBeforeClose) && this.socket.tls === null;
    this.socket.flush(this.hasHeldBack);
    if (!this.isParsing) this.closeIfDone();
  }

  /** `bytes` are the body, or the last of it. To be followed by `finish` */
  endReply(bytes: Uint8Array): void {
    this.endHead(bytes.length);
    if (this.body !== Reply.HasNoBody) this.putBody(bytes);
    if (this.body !== Reply.InChunks) return;
    this.reply |= Reply.HasBegun;
    if (this.trailers === "") this.socket.out.add(LAST_CHUNK);
    else this.socket.out.addLatin1("0\r\n" + this.trailers + "\r\n");
    this.trailers = "";
  }

  endParts(closes: boolean): void {
    if (closes) this.reply |= Reply.Closes;
    this.startBody();
    this.endReply(NOTHING);
    this.finish();
  }

  endBare(closes: boolean): void {
    if (closes) this.reply |= Reply.Closes;
    this.endHead(NO_BODY);
    this.markDone();
    this.flushSoon();
  }

  /** It ends where it is. */
  giveUpReply(): void {
    this.reply |= Reply.Closes;
    this.markDone();
  }
}
