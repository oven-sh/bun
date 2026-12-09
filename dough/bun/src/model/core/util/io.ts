"use on demand";
import { Buf } from "../../../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../../../rust/bytes.ts";
import { usizeOfInt } from "../../../../rust/integers.ts";
import { systemWrite } from "../../../../rust/system.ts";
import type { Fd } from "../../../bun-core/util.ts";

export class Writer implements Value {
  constructor(
    readonly fd: Fd,
    readonly room: usize,
    readonly held: Inline<Pinned<Buf>>,
  ) {}

  static to(fd: Fd, room: usize): Writer {
    return new Writer(fd, room, new Buf());
  }

  send(this: Pinned<Writer>, bytes: Bytes): void {
    "use inline";
    while (bytes.length !== 0) {
      const written = systemWrite(this.fd, bytes, -1);
      if (written <= 0) break;
      bytes = bytes.subarray(usizeOfInt(written));
    }
  }

  writeAll(this: Pinned<Writer>, bytes: Bytes): void {
    if (this.held.length + bytes.length > this.room) {
      this.flush();
      if (bytes.length >= this.room) {
        this.send(bytes);
        return;
      }
    }
    this.held.add(bytes);
  }

  flush(this: Pinned<Writer>): void {
    if (this.held.length !== 0) {
      this.send(this.held.bytes());
      this.held.length = 0;
    }
  }

  print(this: Pinned<Writer>, args: string): void {
    this.writeAll(bytesOf(args));
  }
}
