"use on demand";

export type ConnectionFlags = u16;

/** PostgreSQL: the socket is not read until the consumer of a COPY TO STDOUT wants more. */
export const CONNECTION_FLAGS_COPY_OUT_PAUSED: ConnectionFlags = 1 << 10;

export const CONNECTION_FLAGS_HAS_BACKPRESSURE: ConnectionFlags = 1 << 4;
export const CONNECTION_FLAGS_IS_PROCESSING_DATA: ConnectionFlags = 1 << 1;

/** `ref()` was called; `onData` must not unref the idle connection. */
export const CONNECTION_FLAGS_KEEP_ALIVE_REQUESTED: ConnectionFlags = 1 << 5;

export const CONNECTION_FLAGS_USE_UNNAMED_PREPARED_STATEMENTS: ConnectionFlags = 1 << 2;
