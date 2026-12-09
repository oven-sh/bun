"use on demand";
import { type Bytes, isSame } from "../../../rust/bytes.ts";
import { Ref } from "../../../rust/core.ts";
import { positionFrom } from "../../../rust/lists.ts";
import { boxed } from "../../../rust/pointers.ts";
import { Vec } from "../../../rust/vec.ts";
import { u64 } from "dough";
import type { HTTPContext, PeerVerification } from "../httpcontext.ts";
import type { InFlightRequest } from "../index.ts";
import type { SSLConfig } from "../ssl-config.ts";

export class PendingConnect implements Value {
  constructor(
    readonly hostname: Bytes,
    readonly port: u16,
    readonly sslConfig: Pinned<SSLConfig> | null,
    /**
     * How the client that initiated this in-flight TLS connect will verify
     * the peer. The eventual `ClientSession` records the same value; mirroring
     * it here lets the coalescing path apply the guard *before* the session
     * exists, so a strict caller never waits on a connect started by a lax one.
     */
    readonly verification: PeerVerification,
    readonly poolId: u64,
    readonly waiters: Pinned<Vec<Pinned<InFlightRequest>>>,
  ) {}

  static new(init: PendingConnect): Gc<Ref<PendingConnect>> {
    return boxed<PendingConnect>(init);
  }

  matches(hostname: Bytes, port: u16, sslConfig: Pinned<SSLConfig> | null, poolId: u64): boolean {
    "use inline";
    return (
      this.port === port &&
      this.poolId === poolId &&
      (this.sslConfig === null || sslConfig === null ? this.sslConfig === null && sslConfig === null : this.sslConfig === sslConfig) &&
      isSame(this.hostname, hostname)
    );
  }

  /**
   * Remove `this` from `ctx.pendingH2Connects` and hand the owning
   * `Box<Self>` back to the caller. Associated fn (not `&mut self`) because
   * the list owns `Box<Self>` — `swapRemove` would otherwise drop the very
   * allocation `&mut self` borrows from (UAF). Caller holds the returned
   * Box until scope exit.
   */
  static unregisterFrom(this_: Gc<Ref<PendingConnect>> | null, ctx: Pinned<HTTPContext<true>>): Gc<Ref<PendingConnect>> | null {
    const list = ctx.pendingH2Connects;
    const all = list.all();
    const x = positionFrom(0, all.length, i => {
      const box = all[i];
      return box === this_;
    });
    return x !== null ? list.swapRemove(x) : null;
  }
}
