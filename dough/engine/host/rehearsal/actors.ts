"use dough";
// The clients of a rehearsal
import { latin1 } from "dough";
import { Tls } from "../../../bun/crypto/tls.ts";
import { Call, Caller, Question } from "../../../bun/http/client.ts";
import { Place, Pool } from "../../../bun/http/pool.ts";
import { METHODS } from "../../../bun/http/request-head.ts";
import { ResponseHead } from "../../../bun/http/response-head.ts";
import { Session } from "../../../bun/http2/asking.ts";
import { Bytes, Queue } from "../../../bun/net/queue.ts";
import { Peer, Socket } from "../../../bun/net/socket.ts";
import { attempt } from "../../index.ts";

function quietly(act: () => void): void {
  attempt<void>(act, () => {});
}

const MOST_READ = 1 << 20;
const MOST_KEPT = 8192;
const NOTHING = new Uint8Array(0);

export function bytesOf(text: string): Bytes {
  const out = new Queue();
  out.addLatin1(text);
  return new Bytes(out.take());
}

export const enum Manner {
  Plain,
  /** The body comes in pieces, */
  Slow,
  /** but not all of them. */
  Broken,
  LeavesAtOnce,
  LeavesAfterHead,
  ReadsLate,
}

/** It makes a request that is in order. */
export class Asker extends Caller {
  isDone = false;
  private readonly call: Call;
  private readonly pieces: string[] = [];
  private head = "";
  private body = "";
  private status: int = 0;
  private read: int = 0;
  private isUnsent: boolean;

  constructor(
    place: Place,
    pool: Pool,
    head: string,
    body: string | null,
    private readonly manner: Manner,
    private readonly then: (status: int, head: string, body: string) => void,
  ) {
    super();
    this.isUnsent = body !== null && (manner === Manner.Slow || manner === Manner.Broken);
    const framing = body === null ? "" : this.isUnsent ? "Transfer-Encoding: chunked\r\n" : "Content-Length: " + body.length + "\r\n";
    const question = new Question(METHODS.indexOf(head.slice(0, head.indexOf(" "))), bytesOf(head + framing + "\r\n"));
    question.isChunked = this.isUnsent;
    question.timeout = 0;
    if (!this.isUnsent) question.body = bytesOf(body ?? "");
    else this.pieces.push(body!.slice(0, body!.length >> 1), body!.slice(body!.length >> 1));
    this.call = new Call(this, place, question, pool);
    this.call.start();
    if (manner === Manner.LeavesAtOnce) this.leave();
  }

  private finish(): void {
    if (this.isDone) return;
    this.isDone = true;
    quietly(() => this.then(this.status, this.head, this.body));
  }

  /** Status 0 stands for no answer, or one that does not end. */
  giveUp(): void {
    this.status = 0;
    this.leave();
  }

  private leave(): void {
    this.call.abort();
    this.finish();
  }

  /** Whether there was something to do */
  step(): boolean {
    const piece = this.pieces.shift();
    if (piece !== undefined && piece !== "") this.call.write(bytesOf(piece).bytes);
    if (piece !== undefined && (this.manner === Manner.Slow || this.pieces.length > 0)) return true;
    if (this.manner === Manner.Broken) return (this.leave(), true);
    this.call.resume();
    if (!this.isUnsent) return false;
    this.isUnsent = false;
    this.call.endBody();
    return true;
  }

  gotHead(head: ResponseHead, bytes: Uint8Array, hasBody: boolean): void {
    this.status = head.status;
    this.head = latin1(bytes.subarray(0, MOST_KEPT));
    if (!hasBody) this.finish();
    else if (this.manner === Manner.LeavesAfterHead) this.leave();
    else if (this.manner === Manner.ReadsLate) this.call.pause();
  }

  gotBody(bytes: Uint8Array, isLast: boolean): void {
    this.body += latin1(bytes.subarray(0, Math.max(MOST_KEPT - this.body.length, 0)));
    if (isLast) this.finish();
    else if ((this.read += bytes.length) > MOST_READ) this.leave();
  }

  failed(code: string, error: int, message: string): void {
    this.finish();
  }

  refusedByProxy(head: ResponseHead, bytes: Uint8Array): void {}
}

export const enum Exit {
  Ends,
  Closes,
  Resets,
  /** Until it is thrown out */
  Stays,
}

/** It says what it has to say, one piece at a time, whatever the answer. */
export class Talker extends Peer {
  isDone = false;
  private socket: Socket | null = null;
  private isOpen = false;
  private heard = "";
  private read: int = 0;

  constructor(
    private readonly place: Place,
    private readonly pieces: string[],
    private readonly exit: Exit,
    private readonly then: (heard: string, protocol: string) => void,
  ) {
    super();
    const socket = place.connect();
    this.isDone = typeof socket === "number";
    if (typeof socket === "number") return;
    this.socket = socket;
    socket.peer = this;
    socket.allowsHalfOpen = true;
  }

  private finish(): void {
    if (this.isDone) return;
    this.isDone = true;
    quietly(() => this.then(this.heard, this.socket?.tls?.alpnProtocol ?? ""));
  }

  giveUp(): void {
    this.finish();
    this.socket?.reset();
  }

  step(): boolean {
    const socket = this.socket;
    if (socket === null || !this.isOpen || socket.buffered > 0) return false;
    const piece = this.pieces.shift();
    if (piece !== undefined) {
      socket.out.addLatin1(piece);
      socket.flush();
      return true;
    }
    this.finish();
    if (this.exit === Exit.Ends) socket.shutDown();
    else if (this.exit === Exit.Closes) socket.close();
    else if (this.exit === Exit.Resets) socket.reset();
    return true;
  }

  opened(): void {
    const context = this.place.tls;
    if (context === null) this.isOpen = true;
    else this.socket?.secure(Tls.client(context, this.place.serverName), NOTHING);
  }

  secured(tls: Tls): void {
    this.isOpen = true;
  }

  received(bytes: Uint8Array): void {
    this.heard += latin1(bytes.subarray(0, Math.max(MOST_KEPT - this.heard.length, 0)));
    if ((this.read += bytes.length) > 8 * MOST_READ) this.giveUp();
  }

  ended(): void {
    this.socket?.close();
  }

  closed(error: int): void {
    this.finish();
    this.socket = null;
  }
}

/** HTTP/2 without TLS is not agreed upon. One has to know. */
export class Opener extends Peer {
  constructor(
    private readonly socket: Socket,
    private readonly place: Place,
    private readonly pool: Pool,
  ) {
    super();
    socket.peer = this;
  }

  opened(): void {
    const session = new Session(this.socket, this.place.key, this.pool, 0);
    this.pool.sessions.push(session);
    session.send();
  }

  received(bytes: Uint8Array): void {}
  closed(error: int): void {}
}
