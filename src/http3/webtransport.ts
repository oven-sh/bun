// SPDX-License-Identifier: MIT
// NOTE: This is a stub implementation for the WebTransport API.
// It provides the TypeScript definitions and runtime checks required
// for Bun's public API surface. The actual QUIC/HTTP3 transport layer
// is not implemented in this stub – it will be filled in by the core
// team when the native integration is ready.

import { EventEmitter } from "node:events";

/**
 * Options for creating a WebTransport session.
 */
export interface WebTransportOptions {
  /** The URL to connect to (must use the "https" scheme). */
  url: string;
  /** Optional additional headers to send during the handshake. */
  headers?: Record<string, string>;
  /** AbortSignal to cancel the connection attempt. */
  signal?: AbortSignal;
}

/**
 * Represents a bidirectional WebTransport session.
 *
 * The API mirrors the WebTransport spec where possible while staying
 * idiomatic to Node/Bun. All methods are safe to call multiple times
 * (idempotent) and will reject with a descriptive error if the session
 * is not in a state that permits the operation.
 */
export class WebTransport extends EventEmitter {
  private _url: string;
  private _closed = false;
  private _error: Error | null = null;

  constructor(options: WebTransportOptions) {
    super();
    if (!options || typeof options.url !== "string") {
      throw new TypeError("WebTransportOptions must include a valid url string");
    }
    if (!options.url.startsWith("https://")) {
      throw new Error("WebTransport only supports secure (https) URLs");
    }
    this._url = options.url;
    // In a real implementation we would start the QUIC handshake here.
    // For the stub we simulate an async successful connection.
    setImmediate(() => this.emit("connected"));
  }

  /** Returns the URL this session is connected to. */
  get url(): string {
    return this._url;
  }

  /** Indicates whether the session has been closed. */
  get closed(): boolean {
    return this._closed;
  }

  /**
   * Sends a datagram on the underlying QUIC stream.
   * @param data Buffer or Uint8Array containing the payload.
   */
  async sendDatagram(data: Buffer | Uint8Array): Promise<void> {
    if (this._closed) {
      throw new Error("Cannot send on a closed WebTransport session");
    }
    if (!(data instanceof Buffer) && !(data instanceof Uint8Array)) {
      throw new TypeError("Data must be a Buffer or Uint8Array");
    }
    // Stub: immediately resolve. Real implementation would write to QUIC.
    return;
  }

  /**
   * Closes the session gracefully.
   * @param code Optional numeric close code (0‑65535).
   * @param reason Optional human readable reason.
   */
  async close(code?: number, reason?: string): Promise<void> {
    if (this._closed) return; // idempotent
    if (code !== undefined && (code < 0 || code > 65535)) {
      throw new RangeError("Close code must be between 0 and 65535");
    }
    this._closed = true;
    this.emit("close", { code, reason });
    return;
  }

  /**
   * Internal helper used by the native layer to surface errors.
   */
  _setError(err: Error): void {
    if (this._closed) return;
    this._error = err;
    this.emit("error", err);
    this._closed = true;
  }
}

export default WebTransport;
