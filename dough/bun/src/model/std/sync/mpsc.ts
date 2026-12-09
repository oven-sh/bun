"use on demand";
import { Vec } from "../../../../rust/vec.ts";
import type { Node, ThrownMacroFailure } from "../../../js-parser-jsc/macro.ts";
import { ThrownRecvError } from "../../records.ts";
import { threadPoolRunUntil } from "../../threading/thread-pool.ts";

export class Receiver<T> implements Value {
  constructor(
    readonly first: Pinned<Vec<T>> | null,
    readonly second: boolean,
  ) {}

  recv(this: Receiver<Pinned<Vec<Node>> | ThrownMacroFailure>): Pinned<Vec<Node>> | ThrownMacroFailure {
    if (this.second) threadPoolRunUntil(() => this.first!.length !== 0);
    const list = this.first!;
    if (list.length === 0) throw new ThrownRecvError(true);
    const nodes = list.pop();
    return nodes;
  }
}

export const enum TryRecvError {
  Empty,
  Disconnected,
}

export function channel<T>(): [Pinned<Vec<T>> | null, Receiver<T>] {
  "use inline";
  const sent: Pinned<Vec<T>> | null = new Vec<T>();
  return [sent, new Receiver<T>(sent, false)];
}

export class ThrownTryRecvError {
  constructor(readonly error: TryRecvError) {}
}
