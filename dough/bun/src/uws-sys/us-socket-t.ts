"use on demand";

/**
 * Which of the three codes a close uses decides whether the close callback
 * has run by the time `close()` returns. Only `failure` guarantees that: for
 * the other two, `us_internal_ssl_close` (crypto/openssl.cpp) keeps a TLS
 * socket open while it still owns the loop's ciphertext spill, i.e. when the
 * last batch flush hit a full kernel buffer, and finishes the close from the
 * next writable event or the peer's FIN, which a peer that stopped reading
 * never produces.
 */
export const enum CloseCode {
  /** TLS: send close_notify and defer fd close until peer replies. TCP: FIN. */
  normal,
  /**
   * Closes now, whatever the peer does: TLS sends no close_notify (abortive);
   * TCP SO_LINGER{1,0} → RST, dropping any unflushed send buffer.
   * For `terminate()` / GC abort, and for a protocol client that has given
   * up on the connection and rejected everything on it (the valkey client's
   * `fail()`, and its `close()` once a `fast_shutdown` came back deferred),
   * whose callers rely on the close callback having run.
   */
  failure,
  /**
   * TLS: fast-shutdown, but still deferred while a spill is pending. TCP:
   * FIN. For `_handle.close()` where the JS wrapper detaches immediately so
   * `.normal`'s deferral would orphan the `us_socket_t`, but already-written
   * data must still drain.
   */
  fast_shutdown,
}

/**
 * What a socket's read side holds right now. The peek behind it consumes
 * nothing, so the normal read path still gets the same bytes.
 */
export const enum QueuedInput {
  /** A read would block: the peer has written nothing since the last read. */
  None,
  /** At least one byte is readable. */
  Data,
  /** The peer sent a FIN. */
  Eof,
  /** The read side failed, for example a reset. */
  Error,
}
