"use on demand";
import { unreachable } from "../../../rust/core.ts";

/** The values are nghttp2's `nghttp2_stream_proto_state`, which node:http2 reports as `stream.state.state`. */
export const enum State {
  Idle = 1,
  Open,
  ReservedLocal,
  ReservedRemote,
  HalfClosedLocal,
  HalfClosedRemote,
  Closed,
}

/** Returns true while the peer's half is open. */
export function stateCanReceive(self: State): boolean {
  "use inline";
  if (self === State.Open || self === State.HalfClosedLocal) return true;
  return false;
}

/** Returns true while our half is open. */
export function stateCanSend(self: State): boolean {
  "use inline";
  if (self === State.Open || self === State.HalfClosedRemote) return true;
  return false;
}

/** `Send*` is a frame we wrote, `Recv*` one the peer sent. END_STREAM is its own event after the frame that carried it. */
export const enum Event {
  SendHeaders,
  RecvHeaders,
  SendEndStream,
  RecvEndStream,
  SendPushPromise,
  RecvPushPromise,
  Reset,
}

const enum TransitionError {
  /** The state doesn't allow the frame. */
  Protocol,
  /** The half the frame belongs to is already closed. */
  StreamClosed,
}

export function transition(state: State, event: Event): State {
  switch (state) {
    case State.Idle:
      if (event === Event.SendHeaders || event === Event.RecvHeaders) return State.Open;
      if (event === Event.SendPushPromise) return State.ReservedLocal;
      if (event === Event.RecvPushPromise) return State.ReservedRemote;
      throw new ThrownTransitionError(TransitionError.Protocol);
  }
  if (event === Event.Reset) return State.Closed;
  switch (state) {
    case State.ReservedLocal:
      if (event === Event.SendHeaders) return State.HalfClosedRemote;
      throw new ThrownTransitionError(TransitionError.Protocol);
    case State.ReservedRemote:
      if (event === Event.RecvHeaders) return State.HalfClosedLocal;
      throw new ThrownTransitionError(TransitionError.Protocol);
    case State.Open:
      if (event === Event.SendHeaders || event === Event.RecvHeaders) return State.Open;
      if (event === Event.SendEndStream) return State.HalfClosedLocal;
      if (event === Event.RecvEndStream) return State.HalfClosedRemote;
      break;
    case State.HalfClosedLocal:
      if (event === Event.RecvHeaders) return State.HalfClosedLocal;
      if (event === Event.RecvEndStream) return State.Closed;
      if (event === Event.SendHeaders || event === Event.SendEndStream) throw new ThrownTransitionError(TransitionError.StreamClosed);
      break;
    case State.HalfClosedRemote:
      if (event === Event.SendHeaders) return State.HalfClosedRemote;
      if (event === Event.SendEndStream) return State.Closed;
      if (event === Event.RecvHeaders || event === Event.RecvEndStream) throw new ThrownTransitionError(TransitionError.StreamClosed);
      break;
    case State.Closed:
      if (event === Event.RecvHeaders || event === Event.RecvEndStream) throw new ThrownTransitionError(TransitionError.StreamClosed);
      if (event === Event.SendHeaders || event === Event.SendEndStream) throw new ThrownTransitionError(TransitionError.StreamClosed);
      break;
  }
  if (event === Event.SendPushPromise || event === Event.RecvPushPromise) throw new ThrownTransitionError(TransitionError.Protocol);
  unreachable();
}

export class ThrownTransitionError {
  constructor(readonly error: TransitionError) {}
}
