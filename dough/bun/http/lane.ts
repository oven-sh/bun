"use dough";

/** What a request has to itself of a connection that it shares */
export abstract class Lane {
  isPaused = false;
  abstract get version(): 2 | 3;
  /** Whether there is room for more */
  abstract write(bytes: Uint8Array): boolean;
  abstract askForRoom(): void;
  abstract endBody(): void;
  abstract setPaused(yes: boolean): void;
  /** Its call is done with it. */
  abstract drop(isWhole: boolean): void;
  /** Perhaps because nothing gets through any more */
  wasGivenUp(): void {}
}
