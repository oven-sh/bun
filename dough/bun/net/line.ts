"use dough";
import { Address } from "./address.ts";
import { Task } from "./poller.ts";

/** What stands in for the kernel. None of these calls the socket back. */
export abstract class Line extends Task {
  error: int = 0;

  constructor(
    readonly local: Address | null,
    readonly remote: Address | null,
  ) {
    super();
  }

  abstract get hasNews(): boolean;
  abstract want(events: u32): void;
  abstract receive(room: Uint8Array): int;
  abstract send(first: Uint8Array, second: Uint8Array): int;
  abstract stopSending(): void;
  abstract stopReceiving(): void;
  abstract close(isAbrupt: boolean): void;
  /** After `stopSending` */
  get mayStayOpen(): boolean {
    return false;
  }

  /** What has been sent goes out now, if it has been kept. */
  passOn(): void {}
}
