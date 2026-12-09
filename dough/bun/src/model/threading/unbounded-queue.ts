"use on demand";
import { Vec, pinned, reversePart } from "../../../rust/vec.ts";
import type { AsyncHTTP } from "../../http/async-http.ts";
import type { Task } from "../../install/isolated-install/installer.ts";
import { bunThreadingAfterTasks } from "../threading.ts";

export class Batch<P> implements Value {
  constructor(readonly reversed: Inline<Pinned<Vec<P>>>) {}

  next(this: Pinned<Batch<P>>): P | null {
    return this.reversed.length > 0 ? this.reversed.pop() : null;
  }

  next_2(this: Pinned<Batch<Task | null>>): Task | null | undefined {
    return this.reversed.length > 0 ? this.reversed.pop() : undefined;
  }
}

export function unboundedQueueDefault(): Vec<Task | null> {
  return newUnboundedQueue<Task | null>();
}

export function newUnboundedQueue<P>(): Vec<P> {
  return new Vec<P>();
}

export function unboundedQueuePush_BoxAsyncHTTP(self: Pinned<Vec<AsyncHTTP>>, asyncHTTP: AsyncHTTP): void {
  bunThreadingAfterTasks(() => {
    self.push(asyncHTTP);
    return;
  });
}

export function unboundedQueuePush<P>(self: Pinned<Vec<P>>, item: P): void {
  "use inline";
  bunThreadingAfterTasks(() => {
    self.push(item);
  });
}

export function unboundedQueuePop(self: Pinned<Vec<AsyncHTTP>>): AsyncHTTP | null {
  "use inline";
  return !unboundedQueueIsEmpty(self) ? self.remove(0) : null;
}

export function unboundedQueuePopBatch<P>(self: Pinned<Vec<P>>): Batch<P> {
  "use inline";
  const reversed = pinned(self.taken());
  reversePart(reversed.room, 0, reversed.length);
  return new Batch<P>(reversed.moved());
}

export function unboundedQueueIsEmpty(self: Pinned<Vec<AsyncHTTP>>): boolean {
  return self.length === 0;
}
