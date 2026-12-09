"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { Ordered } from "dough";
import { BackRef } from "../ptr/index.ts";

export class Signals implements Value {
  constructor(
    public headerProgress: Lasting<boolean[]> | null,
    readonly responseBodyStreaming: Lasting<boolean[]> | null,
    readonly aborted: Lasting<boolean[]> | null,
    readonly certErrors: Lasting<boolean[]> | null,
    readonly bodyUnread: Lasting<boolean[]> | null,
    readonly bodyReceiveMode: Bytes | null,
  ) {}

  static default(): Pinned<Signals> {
    return new Signals(
      /* headerProgress */ null,
      /* responseBodyStreaming */ null,
      /* aborted */ null,
      /* certErrors */ null,
      /* bodyUnread */ null,
      /* bodyReceiveMode */ null,
    );
  }

  /**
   * Resolve `field` to a `BackRef` over its `AtomicBool` slot, if wired.
   *
   * Centralises the back-reference upgrade so `get`/`store` are
   * unsafe-free. Every non-None pointer here was created via
   * `NonNull.from(&store.<field>)` in `Store.to` (or an equivalent
   * caller-side `NonNull.from(&signalStore.<field>)`); the BACKREF
   * invariant — the `Store` outlives every `Signals` derived from it — is
   * exactly the `BackRef` contract, so the safe `From<NonNull>`
   * + `Deref` path applies. `AtomicBool` is `Sync` interior-mutable, so a
   * shared `&` (via `BackRef.Deref`) suffices for both load and store.
   *
   * [`BackRef`]: bun_ptr::BackRef
   */
  slot(this: Pinned<Signals>, field: Field): BackRef<boolean, Lasting<boolean[]>> | null {
    "use inline";
    let ptr: Lasting<boolean[]> | null;
    switch (field) {
      case Field.HeaderProgress:
        ptr = this.headerProgress;
        break;
      case Field.ResponseBodyStreaming:
        ptr = this.responseBodyStreaming;
        break;
      case Field.Aborted:
        ptr = this.aborted;
        break;
      case Field.CertErrors:
        ptr = this.certErrors;
        break;
      default:
        ptr = this.bodyUnread;
        break;
    }
    if (ptr === null) return null;
    return new BackRef<boolean, Lasting<boolean[]>>(ptr);
  }

  get(this: Pinned<Signals>, field: Field): boolean {
    const slot = this.slot(field);
    return slot !== null && slot.first[0];
  }

  isReceivePaused(this: Pinned<Signals>): boolean {
    "use inline";
    const bodyReceiveMode = this.bodyReceiveMode;
    return bodyReceiveMode !== null && Ordered.load(new BackRef<u8, Bytes>(bodyReceiveMode).first, 0) === 1 + 0;
  }

  /** `BufferAll`, or a consumer without backpressure. */
  wantsWholeBody(this: Pinned<Signals>): boolean {
    "use inline";
    const bodyReceiveMode = this.bodyReceiveMode;
    return bodyReceiveMode === null || Ordered.load(new BackRef<u8, Bytes>(bodyReceiveMode).first, 0) === 2 + 0;
  }

  /** `Abandoned`: nobody will read the body. */
  isBodyAbandoned(this: Pinned<Signals>): boolean {
    "use inline";
    const bodyReceiveMode = this.bodyReceiveMode;
    return bodyReceiveMode !== null && Ordered.load(new BackRef<u8, Bytes>(bodyReceiveMode).first, 0) === 3 + 0;
  }

  /** `Unclaimed -> Paused`: a whole body waits for the consumer, which resumes the transport. */
  holdForConsumer(this: Pinned<Signals>): boolean {
    "use inline";
    const bodyReceiveMode = this.bodyReceiveMode;
    if (bodyReceiveMode === null) return false;
    const given = 4 + 0;
    const given2 = 1 + 0;
    const old = Ordered.compareExchange(new BackRef<u8, Bytes>(bodyReceiveMode).first, 0, given, given2);
    return !((old === given ? old : new ThrownU8(old)) instanceof ThrownU8);
  }
}

/**
 * Receive backpressure high-water mark: bytes no consumer has taken, on either side of the
 * HTTP→JS hop. A body shorter than this completes unread, which frees its connection.
 */
export const BODY_HIGH_WATER_MARK: usize = 0x100 * 0x400;

export class Store implements Value {
  readonly responseBodyStreamingAt: Inline<Lasting<boolean[]>, 1>;

  get responseBodyStreaming(): boolean {
    return this.responseBodyStreamingAt[0];
  }

  set responseBodyStreaming(x: boolean) {
    this.responseBodyStreamingAt[0] = x;
  }

  constructor(responseBodyStreaming: boolean) {
    this.responseBodyStreamingAt = [responseBodyStreaming];
  }

  become(this: Pinned<Store>, other: Store): void {
    this.responseBodyStreaming = other.responseBodyStreaming;
  }

  static default(): Pinned<Store> {
    return new Store(false);
  }
}

/** Selects one of the atomic flag fields of `Signals`. */
export const enum Field {
  HeaderProgress,
  ResponseBodyStreaming,
  Aborted,
  CertErrors,
  BodyUnread,
}

class ThrownU8 implements Value {
  constructor(readonly error: u8) {}
}
