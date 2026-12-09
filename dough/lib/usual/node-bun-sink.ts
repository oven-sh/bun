import { Buffer } from "./bytes.ts";
import { $bytesFrom } from "./digests.ts";
import { $Uint8Array } from "./typed.ts";

export class ArrayBufferSink {
  private waiting: Buffer[] = [];
  private isView = false;
  private streams = false;

  start(options?): void {
    this.waiting = [];
    this.isView = options !== undefined && "asUint8Array" in options && !!options.asUint8Array;
    this.streams = options !== undefined && "stream" in options && !!options.stream;
  }

  write<T>(chunk: T): number {
    const bytes = Buffer.$of($bytesFrom(chunk));
    this.waiting.push(bytes);
    return bytes.length;
  }

  flush() {
    return this.streams ? this.end() : 0;
  }

  end() {
    const all = $Uint8Array.$of(Buffer.concat(this.waiting.splice(0)).$items.slice());
    return this.isView ? all : all.buffer;
  }
}
