"use dough";
import * as sys from "../sys/calls.ts";
import { Ready, soon, Task, Watched } from "../net/poller.ts";
import { Err } from "../net/socket.ts";
import { Exchange, Head, Tail } from "./reply.ts";

const NOTHING = new Uint8Array(0);
const chunk = new Uint8Array(65536);

function streaming(part: Own<Head | Tail | null>): Tail | null {
  if (part instanceof Head) return part.stream();
  return part;
}

/** A response whose body comes bit by bit. What is done to it after the end has no effect. */
export class Outlet {
  constructor(private part: Head | Tail | null) {}

  get isOpen(): boolean {
    return this.part !== null;
  }

  /** For one that has been made without */
  attach(head: Own<Head | null>): void {
    const before = this.part;
    this.part = head;
    if (before instanceof Head) before.abandon();
    else before?.abandon();
  }

  private take(): Head | Tail | null {
    const part = this.part;
    this.part = null;
    return part;
  }

  /** Whether there is room for more. What it does not send has to be flushed. */
  write(bytes: Uint8Array, sends: boolean = true): boolean {
    "use no js";
    const part = this.part;
    this.part = null;
    const tail = streaming(part);
    const hasRoom = tail?.write(bytes, sends) ?? true;
    this.part = tail;
    return hasRoom;
  }

  flush(mayWait: boolean = false): void {
    this.part?.flush(mayWait);
  }

  /** The head does not wait for the body. */
  commit(mayWait: boolean = false): void {
    const part = this.part;
    if (part instanceof Head && part.canGoAhead) this.write(NOTHING, false);
    this.flush(mayWait);
  }

  /** If `bytes` are all there is, the length is known. */
  end(bytes: Uint8Array): void {
    const part = this.take();
    if (part instanceof Head) part.endWithCopy(bytes);
    else part?.end(bytes);
  }

  endChunks(bytes: Uint8Array): void {
    streaming(this.take())?.end(bytes);
  }

  abandon(): void {
    const part = this.take();
    if (part instanceof Head) part.abandon();
    else part?.abandon();
  }
}

/** What fills an outlet. It is told what becomes of the response. */
export abstract class Flow extends Exchange {
  constructor(protected readonly outlet: Outlet) {
    super();
  }

  /** Why it is `aborted` */
  cause = "The connection was closed.";

  start(): void {}

  /** Before anybody hears that it is `aborted` */
  revoke(): void {
    this.outlet.abandon();
  }
}

class Again extends Task {
  constructor(private readonly source: Source) {
    super();
  }

  run(): void {
    this.source.ready(Ready.ToRead);
  }
}

export class Source extends Watched {
  outlet = new Outlet(null);

  /** There are files that the kernel does not watch, because they never make anybody wait. */
  await(): void {
    if (!this.isClosed && this.want(Ready.ToRead) < 0) soon(new Again(this));
  }

  ready(events: u32): void {
    "use alone";
    const file = this.descriptor();
    if (file === null) return;
    const count = sys.read(file, chunk);
    if (count === Err.Again || count === Err.Interrupted) return this.await();
    if (count > 0) return this.outlet.write(chunk.subarray(0, count)) ? this.await() : this.ignore();
    this.dispose();
    if (count === 0) this.outlet.endChunks(NOTHING);
    else this.outlet.abandon();
  }

  close(): void {
    this.dispose();
  }
}

/** Of a pipe or the like */
export class FromFile extends Flow {
  constructor(
    outlet: Outlet,
    private readonly source: Source,
  ) {
    super(outlet);
    source.outlet = outlet;
  }

  start(): void {
    this.outlet.flush();
    this.source.await();
  }

  drained(): void {
    this.source.await();
  }

  aborted(): void {
    this.source.close();
    this.outlet.abandon();
  }
}
