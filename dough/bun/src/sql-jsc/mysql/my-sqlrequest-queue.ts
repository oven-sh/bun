"use on demand";
import { failureOf } from "../../../rust/core.ts";
import { pinned } from "../../../rust/vec.ts";
import { BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING } from "../../bun-core/env-var.ts";
import { VecDeque } from "../../model/alloc/collections/vec-deque.ts";
import type { JSValue } from "../../model/jsc/js-value.ts";
import { type RefPtr, newJsCell_VecDequeRefPtrJSMySQLQuery } from "../../ptr/index.ts";
import type { JSMySQLConnection } from "./jsmy-sqlconnection.ts";
import { JSMySQLQuery } from "./jsmy-sqlquery.ts";
import { ThrownAnyMysqlErrorError } from "../../sql/mysql/protocol/any-my-sqlerror.ts";

/** Requests in the order they go on the wire. The server answers in that order: its next packet is for the head. */
export class MySQLRequestQueue implements Value {
  constructor(
    readonly requests: Inline<Pinned<VecDeque<Pinned<RefPtr<JSMySQLQuery>>>>>,
    /** How many requests at the front are written and can be followed: the one behind them is next to write. */
    public written: usize,
  ) {}

  moved(): MySQLRequestQueue {
    return new MySQLRequestQueue(this.requests.moved(), this.written);
  }

  static canPipeline(): boolean {
    "use inline";
    return !(BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING.get() ?? false);
  }

  advance(this: Pinned<MySQLRequestQueue>, connection: JSMySQLConnection): void {
    for (;;) {
      const written = this.written;
      if (written > 0 && this.requests.all.room[this.requests.head + 0].value.isCompleted()) {
        const gone = this.requests.popFrontRefPtr();
        if (gone !== null) gone.drop(JSMySQLQuery);
        this.written = written - 1;
        continue;
      }
      const at = this.requests.head + written;
      const request = at < this.requests.all.length ? this.requests.all.room[at].clone(JSMySQLQuery) : null;
      if (request === null) return;
      let requestLives = true;
      try {
        if (request.value.isCompleted()) {
          const q = this.requests;
          const gone = written < q.all.length - q.head ? q.all.remove(q.head + written) : null;
          if (gone !== null) gone.drop(JSMySQLQuery);
          continue;
        }
        if (request.value.canBeFollowed()) {
          this.written = written + 1;
          continue;
        }
        if (!this.isWaitingToWrite() || !connection.isAbleToWrite()) return;
        const result = failureOf(() => request.value.run(connection), ThrownAnyMysqlErrorError);
        if (result instanceof ThrownAnyMysqlErrorError) {
          const err = result.error;
          requestLives = false;
          JSMySQLQuery.reject(request, err);
        }
      } finally {
        if (requestLives) request.drop(JSMySQLQuery);
      }
    }
  }

  isWaitingToWrite(this: Pinned<MySQLRequestQueue>): boolean {
    const written = this.written;
    const at = this.requests.head + written;
    return (
      at < this.requests.all.length && this.requests.all.room[at].value.isPending() && (written === 0 || MySQLRequestQueue.canPipeline())
    );
  }

  static init(): Pinned<MySQLRequestQueue> {
    return new MySQLRequestQueue(newJsCell_VecDequeRefPtrJSMySQLQuery(VecDeque.default()).moved(), 0);
  }

  add(this: Pinned<MySQLRequestQueue>, request: Pinned<RefPtr<JSMySQLQuery>>): void {
    this.requests.pushBackRefPtr(request);
  }

  isEmpty(this: Pinned<MySQLRequestQueue>): boolean {
    return this.requests.all.length === this.requests.head;
  }

  isHeadInFlight(this: Pinned<MySQLRequestQueue>): boolean {
    const at = this.requests.head;
    return at < this.requests.all.length && this.requests.all.room[at].value.isInFlight();
  }

  current(this: Pinned<MySQLRequestQueue>): Pinned<RefPtr<JSMySQLQuery>> | null {
    "use inline";
    const at = this.requests.head;
    return at < this.requests.all.length ? this.requests.all.room[at].clone(JSMySQLQuery) : null;
  }

  clean(this: Pinned<MySQLRequestQueue>, reason: JSValue): void {
    // Rejecting runs JS, which can fail the connection again: that call finds an empty queue.
    this.written = 0;
    const value = pinned(VecDeque.default<Pinned<RefPtr<JSMySQLQuery>>>());
    const slot = this.requests;
    slot.swapWith(value);
    for (const request of value.intoIter()) JSMySQLQuery.rejectWithJsValue(request, reason);
  }
}
