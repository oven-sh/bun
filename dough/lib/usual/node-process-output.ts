import { $CodedTypeError } from "./coded.ts";
import { $Done, Writable } from "./streams.ts";
import { $clearLineOf, $clearScreenDownOf, $cursorToOf, $getColorDepthOf, $getWindowSizeOf, $hasColorsOf, $moveCursorOf } from "./terminal.ts";
import { $Uint8Array } from "./typed.ts";

class Output extends Writable {
  constructor(readonly fd: 1 | 2) {
    super({ decodeStrings: false, autoDestroy: false });
  }

  $calledAs(): string {
    return "WriteStream";
  }

  $lasts(): boolean {
    return true;
  }

  get isTTY(): boolean | undefined {
    return $sizeOfTerminal(this.fd) >= 0 ? true : undefined;
  }

  get columns(): number | undefined {
    return this.isTTY ? $sizeOfTerminal(this.fd) & 65535 : undefined;
  }

  get rows(): number | undefined {
    return this.isTTY ? $sizeOfTerminal(this.fd) >>> 16 : undefined;
  }

  get clearLine() {
    return $clearLineOf(this.fd);
  }

  get clearScreenDown() {
    return $clearScreenDownOf(this.fd);
  }

  get cursorTo() {
    return $cursorToOf(this.fd);
  }

  get moveCursor() {
    return $moveCursorOf(this.fd);
  }

  get getWindowSize() {
    return $getWindowSizeOf(this.fd);
  }

  get getColorDepth() {
    return $getColorDepthOf(this.fd);
  }

  get hasColors() {
    return $hasColorsOf(this.fd);
  }

  _write(chunk: unknown, encoding: string, done: $Done): void {
    if (typeof chunk === "string") $print(this.fd, chunk);
    else if (chunk instanceof $Uint8Array) $writeAll(this.fd, chunk.$items);
    else throw new $CodedTypeError(chunk === null ? "ERR_STREAM_NULL_VALUES" : "ERR_INVALID_ARG_TYPE", "write() expects a string, ArrayBufferView, or ArrayBuffer");
    done();
  }

  write<E, D>(chunk: unknown, encoding?: Own<E>, done?: Own<D>): boolean {
    this._write(chunk, "utf8", () => {});
    if ($kindOf(encoding) === $Kind.Function) $calledWith(encoding, null, (i: int) => undefined, 1);
    else if ($kindOf(done) === $Kind.Function) $calledWith(done, null, (i: int) => undefined, 1);
    return true;
  }

  cork(): void {}

  uncork(): void {}
}

export const stdout = new Output(1), stderr = new Output(2);
