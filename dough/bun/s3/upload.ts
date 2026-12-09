"use dough";
// What to ask for, and when, to store an object that comes bit by bit
import { Bytes, Queue } from "../net/queue.ts";

const MOST_IN_FLIGHT = 64;
const NOTHING = new Bytes(new Uint8Array(0));

export class Manner {
  queueSize: int = 5;
  partSize: int = 5242880;
  retries: int = 3;

  copy(): Manner {
    const same = new Manner();
    [same.queueSize, same.partSize, same.retries] = [this.queueSize, this.partSize, this.retries];
    return same;
  }
}

export const enum Kind {
  Put,
  Create,
  Part,
  Commit,
  Abort,
}

export class Request {
  /** Of a part */
  index: int = 0;
  retries: int = 0;

  constructor(
    readonly kind: Kind,
    readonly id: string = "",
    readonly body: Bytes = NOTHING,
  ) {}

  get method(): string {
    return this.kind === Kind.Abort ? "DELETE" : this.kind === Kind.Put || this.kind === Kind.Part ? "PUT" : "POST";
  }

  get query(): string {
    if (this.kind === Kind.Part) return "?partNumber=" + (this.index + 1) + "&uploadId=" + this.id + "&x-id=UploadPart";
    return this.kind === Kind.Put ? "" : this.kind === Kind.Create ? "?uploads=" : "?uploadId=" + this.id;
  }
}

const enum Phase {
  Buffering,
  Putting,
  Creating,
  Sending,
  Committing,
  Finished,
}

function isUsable(id: string): boolean {
  return id !== "" && id.length <= 2000 && [...id].every(c => c > " " && c < "\x7f" && !"&#?".includes(c));
}

export abstract class Upload {
  private phase: Phase = Phase.Buffering;
  private readonly tail = new Queue();
  private readonly waiting: Bytes[] = [];
  private readonly tags: string[] = [];
  private id = "";
  private inFlight: int = 0;
  private readonly most: int;
  private retries: int;
  isEnded = false;
  accepted: int = 0;

  constructor(private readonly manner: Manner) {
    this.most = Math.min(manner.queueSize, MOST_IN_FLIGHT);
    this.retries = manner.retries;
  }

  protected abstract send(request: Request): void;
  protected abstract drained(count: int): void;
  /** `code` is empty if it has gone well. */
  protected abstract concluded(code: string, message: string): void;

  get isFinished(): boolean {
    return this.phase === Phase.Finished;
  }

  get isIdle(): boolean {
    return this.waiting.length + this.inFlight === 0;
  }

  get isBackedUp(): boolean {
    return this.waiting.length + this.inFlight >= this.most;
  }

  get hasGap(): boolean {
    return this.tail.hasGap;
  }

  write(bytes: Uint8Array): void {
    const { tail } = this, size = this.manner.partSize;
    this.accepted += bytes.length;
    for (let at = 0; at < bytes.length && !tail.hasGap; ) {
      const part = bytes.subarray(at, at + size - tail.length);
      if (2 * (tail.length + part.length) > size) tail.expect(size);
      tail.add(part);
      at += part.length;
      if (tail.length === size) this.waiting.push(new Bytes(tail.take()));
    }
  }

  end(): void {
    this.isEnded = true;
    const fitsOne = this.phase === Phase.Buffering && this.waiting.length === 0;
    if (!fitsOne && this.tail.length > 0) this.waiting.push(new Bytes(this.tail.take()));
  }

  private list(): Bytes {
    const xml = new Queue();
    xml.addLatin1('<?xml version="1.0" encoding="UTF-8"?><CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">');
    this.tags.forEach((tag, i) => xml.addLatin1("<Part><PartNumber>" + (i + 1) + "</PartNumber><ETag>" + tag + "</ETag></Part>"));
    xml.addLatin1("</CompleteMultipartUpload>");
    return new Bytes(xml.take());
  }

  private enter(phase: Phase, request: Request): Request {
    this.phase = phase;
    return request;
  }

  private next(): Request | null {
    if (this.phase === Phase.Buffering && this.waiting.length > 0) return this.enter(Phase.Creating, new Request(Kind.Create));
    if (this.phase === Phase.Buffering && this.isEnded) return this.enter(Phase.Putting, new Request(Kind.Put, "", new Bytes(this.tail.take())));
    if (this.phase !== Phase.Sending || this.inFlight >= this.most) return null;
    const data = this.waiting.shift();
    if (data === undefined) return this.isEnded && this.inFlight === 0 ? this.enter(Phase.Committing, new Request(Kind.Commit, this.id, this.list())) : null;
    const part = new Request(Kind.Part, this.id, data);
    part.index = this.tags.push("") - 1;
    part.retries = this.retries;
    this.inFlight++;
    return part;
  }

  sendWhatIsReady(): void {
    for (let request = this.next(); request !== null; request = this.next()) this.send(request);
  }

  /** `text`: the number of the upload, or the tag of the part */
  succeeded(request: Request, text: string): void {
    const { kind } = request, { phase } = this;
    if (kind === Kind.Create && phase === Phase.Finished) {
      if (isUsable(text)) this.send(new Request(Kind.Abort, text));
    } else if (kind === Kind.Create) {
      if (!isUsable(text)) return this.fail("UnknownError", "Failed to initiate multipart upload");
      this.id = text;
      this.phase = Phase.Sending;
      this.sendWhatIsReady();
    } else if (kind === Kind.Part && phase === Phase.Sending) {
      this.inFlight--;
      this.tags[request.index] = text;
      this.sendWhatIsReady();
      if (!this.isBackedUp) this.drained(request.body.bytes.length);
    } else if ((kind === Kind.Put || kind === Kind.Commit) && phase !== Phase.Finished) {
      this.phase = Phase.Finished;
      this.concluded("", "");
    }
  }

  failed(request: Request, code: string, message: string, mayCommit: boolean): void {
    const { kind } = request;
    if (kind !== Kind.Abort && this.isFinished) return;
    if (kind === Kind.Part ? request.retries-- > 0 : kind !== Kind.Create && (kind !== Kind.Commit || mayCommit) && this.retries-- > 0) {
      return this.send(request);
    }
    if (kind === Kind.Commit) this.phase = Phase.Sending;
    this.fail(code, message);
  }

  fail(code: string, message: string): void {
    const { phase } = this;
    if (phase >= Phase.Committing) return;
    this.isEnded = true;
    this.tail.clear();
    this.waiting.length = 0;
    this.inFlight = 0;
    this.phase = Phase.Finished;
    this.concluded(code, message);
    if (phase === Phase.Sending) this.send(new Request(Kind.Abort, this.id));
  }
}
