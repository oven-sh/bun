"use on demand";
import { Buf } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { nanoseconds } from "../../../rust/system.ts";
import { OF_TEXT_TABLE } from "../../common/tables.ts";
import { Headers } from "../../http-types/etag.ts";
import { RecvWindow, type SendWindow } from "../../http-types/h2/flow-control.ts";
import { Event, State, ThrownTransitionError, stateCanReceive, stateCanSend, transition } from "../../http-types/h2/stream.ts";
import type { HttpErrorError } from "../error.ts";
import { LOCAL_INITIAL_WINDOW_SIZE } from "../h2-client.ts";
import type { ClientSession } from "./client-session.ts";
import type { InFlightRequest } from "../index.ts";
import type { Instant } from "../../model/std/time.ts";

export class Stream implements Value {
  constructor(
    readonly id: u32,
    readonly session: ClientSession,
    public client: Pinned<InFlightRequest> | null,
    readonly openedAt: Instant,
    /** DATA payload accumulated across one onData() pass. */
    readonly bodyBuffer: Inline<Pinned<Buf>>,
    /**
     * HPACK is decoded eagerly at parse time so the dynamic table stays
     * consistent across multiple HEADERS in one read; the resulting strings
     * land here until `deliverStream` hands them to handleResponseMetadata.
     */
    readonly decodedHeaders: Inline<Pinned<Headers>>,
    /** Final (non-1xx) status code; 0 until the response HEADERS arrive. */
    public statusCode: u32,
    /** A `Stream` is created by sending HEADERS, so it starts `Open`. */
    public state: State,
    /**
     * `.closed` was reached via RST_STREAM (sent or received). Kept distinct
     * from `state` so `rst()` stays idempotent (never answers an inbound RST,
     * per §5.4.2) and so RST(NO_ERROR) can be told apart from a clean close.
     */
    public rstDone: boolean,
    /**
     * Set once a non-1xx HEADERS block has been decoded and is awaiting
     * delivery. Subsequent HEADERS are trailers and decoded-then-dropped.
     */
    public headersReady: boolean,
    public headersEndStream: boolean,
    /**
     * Expect: 100-continue is in effect: hold the request body until a 1xx
     * or final status arrives.
     */
    public awaitingContinue: boolean,
    public fatalError: HttpErrorError | null,
    /** The server refused the stream with HTTP_1_1_REQUIRED. Separate from `fatalError` because a later GOAWAY overwrites that. */
    public http1Required: boolean,
    public recvWindow: RecvWindow,
    public sendWindow: SendWindow,
    /**
     * Unsent suffix of a `.bytes` request body, parked while the send
     * window is exhausted. Borrows from `client.state.requestBody`.
     */
    public pendingBody: Bytes,
  ) {}

  static new(id: u32, session: ClientSession, sendWindow: SendWindow): Pinned<Stream> {
    return new Stream(
      id,
      session,
      /* client */ null,
      /* openedAt */ nanoseconds(true),
      new Buf(),
      /* decodedHeaders */ Headers.default().moved(),
      /* statusCode */ 0,
      State.Open,
      /* rstDone */ false,
      /* headersReady */ false,
      /* headersEndStream */ false,
      /* awaitingContinue */ false,
      /* fatalError */ null,
      /* http1Required */ false,
      RecvWindow.new(LOCAL_INITIAL_WINDOW_SIZE),
      sendWindow,
      /* pendingBody */ OF_TEXT_TABLE,
    );
  }

  sentEndStream(this: Pinned<Stream>): void {
    "use inline";
    const state = this.state;
    let result: State;
    try {
      result = transition(this.state, Event.SendEndStream);
    } catch (e) {
      if (!(e instanceof ThrownTransitionError)) throw e;
      result = state;
    }
    this.state = result;
  }

  recvEndStream(this: Pinned<Stream>): void {
    "use inline";
    const state = this.state;
    let result: State;
    try {
      result = transition(this.state, Event.RecvEndStream);
    } catch (e) {
      if (!(e instanceof ThrownTransitionError)) throw e;
      result = state;
    }
    this.state = result;
  }

  /** We have sent END_STREAM (or RST): no more request DATA may be queued. */
  localClosed(this: Pinned<Stream>): boolean {
    return !stateCanSend(this.state);
  }

  /**
   * Peer has sent END_STREAM (or RST): the response body is complete and
   * further inbound DATA is a protocol error.
   */
  remoteClosed(this: Pinned<Stream>): boolean {
    return !stateCanReceive(this.state);
  }
}
