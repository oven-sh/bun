"use dough";
import * as E from "../../index.ts";
import { JSPromise } from "../../index.ts";
import type { JS } from "../../index.ts";
import { SinkController } from "../streams/pump.ts";
import { quietly, withBytes } from "./shared.ts";

/** Where the chunks of a stream are pumped */
export abstract class Sink {
  source: SinkController | null = null;
  private waiting: JSPromise | null = null;
  protected waitedFor: int = 0;
  /** It takes no more. */
  takesNoMore = false;

  constructor(
    readonly name: string,
    readonly id: int,
  ) {}

  /** -1 if there is none */
  abstract start(mark: int): void;
  /** Whether there is room for more */
  abstract write(bytes: Uint8Array): boolean;
  abstract flush(waits: boolean): JS;
  abstract end(): JS;
  abstract fail(reason: JS): void;

  get isWaitedFor(): boolean {
    return this.waiting !== null;
  }

  /** A promise that is fulfilled when there is room. */
  wait(count: int): JSPromise {
    this.waitedFor = count;
    return (this.waiting ??= E.newPromise());
  }

  release(value: JS = this.waitedFor): void {
    this.waiting?.fulfill(value);
    this.waiting = null;
  }

  refuse(reason: JS): void {
    this.waiting?.reject(reason);
    this.waiting = null;
  }

  tellReady(): void {
    this.release();
    this.tellSource();
  }

  tellSource(): void {
    quietly(() => this.source?.sinkIsReady());
  }

  /** Where it leads is closed. */
  tellClosed(reason: JS): void {
    quietly(() => this.source?.sinkIsClosed(reason));
  }

  detach(): void {
    quietly(() => this.source?.detach());
  }

  writeChunk(chunk: JS): JS {
    if (this.takesNoMore) return 0;
    let count = 0;
    const hasRoom = withBytes(chunk, bytes => (count = bytes.length) === 0 || this.write(bytes));
    return hasRoom ? count : this.wait(count);
  }
}
