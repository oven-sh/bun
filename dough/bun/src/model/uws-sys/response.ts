"use on demand";
import type { Any } from "../../../../bun/rust/script.ts";
import { type Bytes, NOTHING, bytesOf } from "../../../rust/bytes.ts";
import { arrayOver, bytesIn, callInternal, functionOf, listOf } from "../../../rust/script.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, latin1, u64 } from "dough";
import { RefPtr, refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2 } from "../../ptr/index.ts";
import { DeferredScriptRequest } from "../../runtime/bake/dev-server/deferred-request.ts";
import type { Route } from "../../runtime/server/htmlbundle.ts";

export class Reply implements Value {
  constructor(
    readonly exchange: Any,
    public status: u16,
    readonly fields: Inline<Pinned<Vec<Any>>>,
    public onAborted: (() => void) | null,
    public isOver: boolean,
  ) {}

  eq(this: Pinned<Reply>, other: Pinned<Reply>): boolean {
    return this === other;
  }

  send(this: Pinned<Reply>, body: Any, closes: boolean): void {
    const old = this.isOver;
    this.isOver = true;
    if (!old) {
      this.clearAborted();
      callInternal("answerPage", [this.exchange, this.status, listOf(this.fields.all()), body, closes]);
    }
  }

  writeStatus(this: Pinned<Reply>, status: Bytes): void {
    const count = Math.min(status.length, 3);
    let sum: u16 = 0;
    for (let i = 0; i < count; i++) sum = (((sum * 10) & 0xffff) + ((status[i] - ch("0")) & 255)) & 0xffff;
    this.status = sum;
  }

  writeHeader(this: Pinned<Reply>, key: Bytes, value: Bytes): void {
    "use inline";
    this.fields.push(listOf([latin1(key), latin1(value)]));
  }

  writeHeaderInt(this: Pinned<Reply>, key: Bytes, value: u64): void {
    "use inline";
    this.writeHeader(key, bytesOf(String(value)));
  }

  end(this: Pinned<Reply>, data: Bytes, closes: boolean): void {
    this.send(arrayOver(data), closes);
  }

  tryEnd(this: Pinned<Reply>, data: Bytes, given: usize, closes: boolean): boolean {
    "use inline";
    this.end(data, closes);
    return true;
  }

  endWithoutBody(this: Pinned<Reply>, closes: boolean): void {
    this.send(undefined, closes);
  }

  corked(this: Pinned<Reply>, f: () => void): void {
    f();
  }

  whenAborted(this: Pinned<Reply>, then: () => void): void {
    this.onAborted = then;
    const tell = functionOf(given => {
      this.isOver = true;
      const then = this.onAborted;
      this.onAborted = null as (() => void) | null;
      if (then !== null) then();
      return undefined;
    });
    callInternal("watchPage", [this.exchange, tell]);
  }

  withOnAborted<U>(this: Pinned<Reply>, handler: (a: U | null, b: Pinned<Reply>) => void, data: U | null): void {
    "use inline";
    this.whenAborted(() => {
      handler(data, this);
    });
  }

  onAbortedRef(
    this: Pinned<Reply>,
    handler: (a: Pinned<RefPtr<Pinned<DeferredScriptRequest>>>, b: Pinned<Reply>) => void,
    owner: Pinned<RefPtr<Pinned<DeferredScriptRequest>>>,
  ): void {
    "use inline";
    const owner2 = owner.asPtr();
    this.whenAborted(() => {
      handler(RefPtr.initRef(owner2, DeferredScriptRequest), this);
    });
  }

  onAbortedRefRoute(
    this: Pinned<Reply>,
    handler: (a: Pinned<RefPtr<Pinned<Route>>>, b: Pinned<Reply>) => void,
    owner: Pinned<RefPtr<Pinned<Route>>>,
  ): void {
    const owner2 = owner.asPtr();
    this.whenAborted(() => {
      handler(RefPtr.initRef_2(owner2, refCountRcAssertValid_HtmlBundleRoute2, refCountRcRef_HtmlBundleRoute2), this);
    });
  }

  clearAborted(this: Pinned<Reply>): void {
    this.onAborted = null as (() => void) | null;
  }

  suspendTimeout(this: Pinned<Reply>): void {
    callInternal("takeTimeForPage", [this.exchange]);
  }
}

export function anyResponseTo(exchange: Any): Pinned<Reply> {
  const anys: [Pinned<Vec<Any>>, (() => void) | null, boolean] = [pinned(new Vec<Any>()), null, false];
  const fields = anys[0];
  const onAborted: (() => void) | null = anys[1];
  const isOver = anys[2];
  return new Reply(exchange, /* status */ 200, fields.moved(), onAborted, isOver);
}

export class Body implements Value {
  constructor(public value: Pinned<Reply>) {}

  onData<U>(this: Pinned<Body>, handler: (a: U | null, b: Pinned<Reply>, c: Bytes, d: boolean) => void, ctx: U | null): void {
    "use inline";
    const to = this.value;
    const tell = functionOf(given => {
      handler(ctx, to, bytesIn(given[0]) ?? NOTHING, true);
      return undefined;
    });
    callInternal("readPage", [to.exchange, tell]);
  }
}
