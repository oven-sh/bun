"use on demand";
import { pinned } from "../../../../rust/vec.ts";
import { letters } from "dough";
import { HiveRefHandle } from "../../../collections/index.ts";
import type { Method } from "../../../http-types/method.ts";
import { Successors } from "../../../model/core/iter/sources/successors.ts";
import type { SavedRequest } from "../../../model/runtime/server.ts";
import {
  anyRequestContextDetachResponse,
  anyRequestContextEndWithInternalServerError,
} from "../../../model/runtime/server/any-request-context.ts";
import type { Reply } from "../../../model/uws-sys/response.ts";
import { BundleQueueType } from "./ensure-route.ts";
import type { DevServer } from "./render.ts";

/**
 * When requests are waiting on a bundle, the relevant request information is
 * prepared and stored in a linked list.
 */
export class DeferredRequest implements Value {
  constructor(
    public routeBundleIndex: u32,
    public handler: Handler,
    /** Set when the request is made, and taken by `List.popFirst`. */
    public next: HiveRefHandle | null,
  ) {}

  moved(): DeferredRequest {
    return new DeferredRequest(this.routeBundleIndex, this.handler, this.next);
  }

  /** Leaves `Handler.Aborted`. */
  takeHandler(this: Pinned<DeferredRequest>): Handler {
    "use inline";
    const old = this.handler;
    this.handler = { kind: DeferredRequestHandlerKind.Aborted } as Handler;
    return old;
  }

  onAbort(this: Pinned<DeferredRequest>): void {
    "use inline";
    handlerAbort(this.takeHandler());
  }
}

export class List implements Value {
  constructor(public first: HiveRefHandle | null) {}

  moved(): List {
    return new List(this.first);
  }

  become(this: Pinned<List>, other: List): void {
    this.first = other.first;
  }

  static default(): Pinned<List> {
    return new List(null);
  }

  getFirst(this: Pinned<List>): Pinned<DeferredRequest> | null {
    "use inline";
    const hiveRefHandle = this.first;
    return hiveRefHandle !== null ? hiveRefHandle.slot().value : null;
  }

  popFirst(this: Pinned<List>): HiveRefHandle | null {
    const first = this.first;
    this.first = null as HiveRefHandle | null;
    if (first === null) return null;
    const deferredrequest = first.slot().value;
    const old = deferredrequest.next;
    deferredrequest.next = null;
    this.first = old;
    return first;
  }

  iter(this: Pinned<List>): Pinned<Successors<Pinned<DeferredRequest>>> {
    return new Successors<Pinned<DeferredRequest>>(this.getFirst(), request => {
      const hiveRefHandle = request.next;
      return hiveRefHandle !== null ? hiveRefHandle.slot().value : null;
    });
  }
}

export function queueRequest(self: DevServer, queue: BundleQueueType, routeBundleIndex: u32, handler: Handler): HiveRefHandle {
  const list = queue === BundleQueueType.CurrentBundle ? self.currentBundle!.requests : self.nextBundle.requests;
  const old = list.first;
  list.first = null as HiveRefHandle | null;
  const request = pinned(new DeferredRequest(routeBundleIndex, handler, old));
  list.first = HiveRefHandle.new(request, true);
  return list.first;
}

export const enum DeferredRequestHandlerKind {
  /** For a .framework route. This says to call and render the page. */
  ServerHandler,
  /** For a .html route. Serve the bundled HTML page. */
  BundledHtmlPage,
  /**
   * Do nothing and free this node. To simplify lifetimes,
   * the `DeferredRequest` is not freed upon abortion. Which
   * is okay since most requests do not abort.
   */
  Aborted,
}
export type Handler =
  | { readonly kind: DeferredRequestHandlerKind.ServerHandler; readonly value: SavedRequest }
  | { readonly kind: DeferredRequestHandlerKind.BundledHtmlPage; readonly value: ResponseAndMethod }
  | { readonly kind: DeferredRequestHandlerKind.Aborted };

/**
 * Does not include `aborted` because branching on that value
 * has no meaningful purpose, so it is excluded.
 */
export const enum HandlerKind {
  ServerHandler,
  BundledHtmlPage,
}

/** Dropping `self` completes the request, so the caller responds first. */
export function handlerDetachResponseForErrorPage(self: Handler): Pinned<Reply> | null {
  switch (self.kind) {
    case DeferredRequestHandlerKind.Aborted:
      return null;
    case DeferredRequestHandlerKind.ServerHandler: {
      const saved = self.value;
      anyRequestContextDetachResponse(saved.ctx);
      return saved.response;
    }
    case DeferredRequestHandlerKind.BundledHtmlPage:
      return self.value.response;
  }
}

/** Ends the response, which removes the abort callback that points to the request. */
export function handlerFail(self: Handler): void {
  "use inline";
  if (self.kind === DeferredRequestHandlerKind.ServerHandler) {
    const saved = self.value;
    anyRequestContextEndWithInternalServerError(saved.ctx);
    return;
  }
  handlerAbort(self);
}

/** Deinitializes state by aborting the connection. */
function handlerAbort(self: Handler): void {
  switch (self.kind) {
    case DeferredRequestHandlerKind.ServerHandler:
      return;
    case DeferredRequestHandlerKind.BundledHtmlPage: {
      const r = self.value;
      // Reached from JS event-loop tasks (on_plugins_rejected, the
      // bundle-completion OOM cleanup), so end_without_body
      // alone cannot close the socket; write Content-Length so the
      // client has framing.
      r.response.writeStatus(letters("500 Internal Server Error"));
      r.response.writeHeaderInt(letters("Content-Length"), 0n);
      r.response.endWithoutBody(true);
      return;
    }
    case DeferredRequestHandlerKind.Aborted:
      return;
  }
}

export class ResponseAndMethod implements Value {
  constructor(
    readonly response: Pinned<Reply>,
    readonly method: Method,
  ) {}
}

/** A client script request waiting for the in-flight bundle to finish, even if that bundle doesn't include its route. */
export class DeferredScriptRequest implements Value {
  constructor(
    public refCount: u32,
    readonly routeBundleIndex: u32,
    /** Parsed from the request URL. */
    readonly generation: u32,
    /** `null` once the client has disconnected. */
    public response: ResponseAndMethod | null,
  ) {}

  static rcRef(this_: Pinned<DeferredScriptRequest> | null): void {
    this_!.refCount = (this_!.refCount + 1) >>> 0;
  }
}
