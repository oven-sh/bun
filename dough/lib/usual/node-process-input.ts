import { ReadStream } from "./node-fs-streams.ts";
import { $Done, $listener } from "./streams.ts";
import { $watchFor, Watch } from "./watching.ts";

class Input extends ReadStream {
  private waiting: Watch | null = null;
  private isHeld = true;
  private rests = false;

  $calledAs(): string {
    return "ReadStream";
  }

  constructor() {
    super(null, { fd: 0 });
    this.on("pause", $listener(() => this.heed(this.isHeld, true)));
    this.on("resume", $listener(() => this.heed(this.isHeld, false)));
    this.on("close", $listener(() => this.waiting?.stop()));
  }

  private heed(isHeld: boolean, rests: boolean): void {
    this.isHeld = isHeld;
    this.rests = rests;
    if (this.waiting !== null) this.waiting.isWaitedFor = isHeld && !rests;
  }

  get isTTY(): boolean | undefined {
    return $sizeOfTerminal(0) >= 0 ? true : undefined;
  }

  _read(size: number): void {
    this.waiting = $watchFor(0, false, () => super._read(size));
    this.heed(this.isHeld, this.rests);
  }

  _destroy(e: unknown, done: $Done): void {
    done(e);
  }

  ref(): this {
    return this.heed(true, this.rests), this;
  }

  unref(): this {
    return this.heed(false, this.rests), this;
  }
}

export const stdin = new Input();
