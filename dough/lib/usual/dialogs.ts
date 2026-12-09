import * as fs from "../node-fs.ts";

class Input {
  private readonly room: Uint8Array;
  private at = 0;
  private end = 0;

  constructor(size: int) {
    this.room = new Uint8Array(size);
  }

  private next(): int {
    if (this.at === this.end) (this.at = 0), (this.end = 0), (this.end = fs.readSync(0, this.room, 0, this.room.length, null));
    return this.at < this.end ? this.room[this.at++] : -1;
  }

  ask(question: string): string | null {
    $print(1, question);
    const bytes: number[] = [];
    try {
      for (let byte = this.next(); byte >= 0; byte = this.next()) {
        if (byte === 10) return $decodeUtf8(new Uint8Array(bytes.at(-1) === 13 ? bytes.slice(0, -1) : bytes));
        bytes.push(byte);
      }
    } catch {}
    return null;
  }
}

/** What `prompt` has read ahead is lost to the others. */
let ahead: Input | null = null;

export function alert<A>(...message: A): void {
  new Input(1).ask((message.length > 0 ? $textOf(message[0]) : "Alert") + " [Enter] ");
}

export function confirm<A>(...message: A): boolean {
  const line = new Input(1).ask((message.length > 0 ? $textOf(message[0]) : "Confirm") + " [y/N] ");
  return line === "y" || line === "Y";
}

export function prompt<A>(...given: A): string | null {
  const otherwise = given.length > 1 ? $textOf(given[1]) : null;
  const line = (ahead ??= new Input(4096)).ask((given.length > 0 ? $textOf(given[0]) : "Prompt") + " " + (otherwise === null ? "" : "[" + otherwise + "] "));
  return line === "" ? otherwise : line;
}
