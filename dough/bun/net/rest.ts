"use dough";
import { Descriptor, i64 } from "dough";
import * as sys from "../sys/calls.ts";
import { Bytes } from "./queue.ts";
import { Err, Socket } from "./socket.ts";

/** It is closed at the end of the scope, unless somebody has taken it. */
export class Unclaimed implements Resource {
  constructor(private file: Descriptor | null) {}

  take(): Descriptor | null {
    const file = this.file;
    this.file = null;
    return file;
  }

  [Symbol.dispose](this: Own<Unclaimed>): void {
    this.file?.[Symbol.dispose]();
  }
}

/** The part of a body that the kernel has yet to take. */
export abstract class Rest {
  /** How much is left, or an error. */
  abstract send(socket: Socket): int;
  abstract get left(): int;
  /** There has been less than was announced. */
  isShort = false;
  /** For whoever sends it in its own way. How much it has put there, or an error. */
  abstract copyTo(room: Uint8Array): int;
  discard(): void {}
}

export class RestOfBytes extends Rest {
  constructor(
    private readonly all: Bytes,
    private at: usize,
  ) {
    super();
  }

  send(socket: Socket): int {
    return this.sendUpTo(socket, this.left);
  }

  protected sendUpTo(socket: Socket, most: int): int {
    const sent = socket.send(this.all.bytes.subarray(this.at, this.at + most));
    if (sent < 0) return sent;
    this.at += sent;
    return this.left;
  }

  get left(): int {
    return this.all.bytes.length - this.at;
  }

  copyTo(room: Uint8Array): int {
    const part = this.all.bytes.subarray(this.at, this.at + room.length);
    room.set(part);
    this.at += part.length;
    return part.length;
  }
}

/** The peer may not want it, and gets a chance to say so before megabytes have been copied. */
export class LongRequest extends RestOfBytes {
  private turns = 0;

  send(socket: Socket): int {
    if (this.turns === 2 || this.left < 2 << 20) return super.send(socket);
    this.turns++;
    const left = this.sendUpTo(socket, 1 << 18);
    if (left > 0) socket.askForRoom();
    return left;
  }
}

/** The socket has it already. */
export class RestInSocket extends Rest {
  send(socket: Socket): int {
    return socket.buffered;
  }

  get left(): int {
    return 0;
  }

  copyTo(room: Uint8Array): int {
    return 0;
  }
}

/** There was no memory for it. */
export class LostRest extends Rest {
  send(socket: Socket): int {
    return -12;
  }

  get left(): int {
    return 1;
  }

  copyTo(room: Uint8Array): int {
    return -12;
  }
}

export class RestOfFile extends Rest {
  private readonly position = new BigInt64Array(1);
  private isUpToKernel = true;
  private failure: int = 0;

  /** `isFresh`: nothing has been read from it. */
  constructor(
    private file: Descriptor | null,
    private at: usize,
    private count: usize,
    private readonly isFresh: boolean = false,
  ) {
    super();
  }

  private step(socket: Socket, file: Descriptor): int {
    this.position[0] = i64(this.at);
    if (socket.tls === null && socket.line === null && this.isUpToKernel) {
      const sent = socket.sendFile(file, this.position, Math.min(this.count, 0x7ffff000));
      this.isUpToKernel = sent !== -22 && sent !== -38 && sent !== -95 && sent !== -1;
      if (this.isUpToKernel) return sent;
    }
    const part = new Uint8Array(Math.min(this.count, 65536));
    const count = sys.readAt(file, part, this.at);
    return count <= 0 ? count : socket.send(part.subarray(0, count));
  }

  send(socket: Socket): int {
    if (this.failure < 0) return this.failure;
    for (let file = this.file; file !== null && this.count > 0 && !socket.blocked; file = this.file) {
      const sent = this.step(socket, file);
      if (sent === Err.Again) break;
      if (sent === Err.BrokenPipe || (sent < 0 && !socket.blocked)) return sent;
      this.isShort = sent === 0 && !socket.blocked;
      if (this.isShort) return (this.count = 0);
      this.at += Math.max(sent, 0);
      this.count = Math.max(this.count - Math.max(sent, 0), 0);
    }
    return this.count;
  }

  get left(): int {
    return this.count;
  }

  copyTo(room: Uint8Array): int {
    const file = this.file, part = room.subarray(0, this.count);
    const count = file === null ? -9 : this.isFresh && this.at === 0 ? sys.read(file, part) : sys.readAt(file, part, this.at);
    this.failure = Math.min(count, 0);
    this.at += Math.max(count, 0);
    this.count = Math.max(this.count - Math.max(count, 0), 0);
    return count;
  }

  discard(): void {
    const file = this.file;
    this.file = null;
    file?.[Symbol.dispose]();
  }
}
