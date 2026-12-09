"use on demand";
import { unreachable } from "../../../rust/core.ts";
import { AnyServer } from "../../model/runtime/server.ts";
import { BackRef, type RefPtr } from "../../ptr/index.ts";
import { backRefServedBy } from "../bake/dev-server/index.ts";
import type { DevServer } from "../bake/dev-server/render.ts";
import { dropPendingRequestRefPtrHtmlBundleRoute } from "../members.ts";
import { OfHtmlBundleRoute, type Route, refPtrServedBy } from "./htmlbundle.ts";

function servedServedBy<T extends Served>(self: T): AnyServer | null {
  "use inline";
  if (self instanceof AnyServer) return anyServerServedBy(self);
  if (self instanceof BackRef) return backRefServedBy(self);
  unreachable();
}

type Served = AnyServer | BackRef<DevServer, DevServer>;

function anyServerServedBy(self: AnyServer): AnyServer | null {
  return self;
}

/** Counts in the server's `pending_requests`, so the server stays open until this drops. */
export class PendingRequest<T_ extends Served> implements Value {
  unused: u8 = 0;

  constructor(readonly value: T_) {}

  static new<T_ extends Served>(served: T_): Pinned<PendingRequest<T_>> {
    "use inline";
    const server = servedServedBy(served);
    if (server !== null) server.onPendingRequest();
    return new PendingRequest<T_>(served);
  }

  drop(this: Pinned<PendingRequest<T_>>): void {
    "use inline";
    const server = servedServedBy(this.value);
    if (server !== null) server.onRequestComplete();
  }

  [Symbol.dispose](this: Pinned<PendingRequest<T_>>): void {
    "use inline";
    this.drop();
  }
}

/** Counts in the server's `pending_requests`, so the server stays open until this drops. */
export class PendingRequestRefPtrHtmlBundleRoute implements Value {
  constructor(readonly value: Inline<Pinned<RefPtr<Pinned<Route>>>>) {}

  [Symbol.dispose](this: Pinned<PendingRequestRefPtrHtmlBundleRoute>): void {
    "use inline";
    dropPendingRequestRefPtrHtmlBundleRoute(this);
  }

  static new(served: Pinned<RefPtr<Pinned<Route>>>): Pinned<PendingRequestRefPtrHtmlBundleRoute> {
    let servedLives = true;
    try {
      const server = refPtrServedBy(served);
      if (server !== null) server.onPendingRequest();
      servedLives = false;
      return new PendingRequestRefPtrHtmlBundleRoute(served.moved());
    } finally {
      if (servedLives) served.drop(OfHtmlBundleRoute);
    }
  }

  dropSelf(this: Pinned<PendingRequestRefPtrHtmlBundleRoute>): void {
    "use inline";
    const server = refPtrServedBy(this.value);
    if (server !== null) server.onRequestComplete();
  }
}
