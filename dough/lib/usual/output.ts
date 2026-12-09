import { $clearLineOf, $clearScreenDownOf, $cursorToOf, $getColorDepthOf, $getWindowSizeOf, $hasColorsOf, $moveCursorOf } from "./terminal.ts";

export abstract class $Output$more {
  get isTTY(): true | undefined {
    if ($mentions("nextTick")) $needsTicks();
    return $sizeOfTerminal(this.fd) >= 0 ? true : undefined;
  }

  get writable(): boolean {
    return true;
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

  write<T, E, D>(chunk: T, encoding?: E, done?: D): boolean {
    if ($mentions("nextTick")) $needsTicks();
    $asMade(chunk, it => (typeof it === "string" ? $print(this.fd, it) : void $writeAll(this.fd, it)));
    if (typeof encoding === "function") $calledWith(encoding, null, (i: int) => undefined, 1);
    if (typeof done === "function") $calledWith(done, null, (i: int) => undefined, 1);
    return true;
  }
}
