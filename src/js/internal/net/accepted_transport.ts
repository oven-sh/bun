// The handle of the net.Socket that a TLS server emits as 'connection'. The TLSSocket's own handle has the descriptor, and all its reads.
const AsyncContextFrame = require("internal/async_context_frame");
const writeBypassingTLS = $bindgen("socket_body.bind.ts", "writeBypassingTLS");
const { owner_symbol } = require("internal/async_hooks_tick").symbols;
const { kAcceptedTLS, kResumeHandshake } = require("internal/net/symbols");
const { UV_EBADF, UV_ECANCELED, UV_ENOBUFS, UV_EPIPE } = process.binding("uv");

const US_PLAINTEXT_CLOSED = -1;

class TCP {
  #tlsSocket: any;
  #unsent: { req: any; data: Uint8Array; frame: unknown; onClose: () => void } | undefined;
  #isUnrefed = false;
  // withholdHandshake() sets it, to continue once the pending write has finished.
  afterPendingWrite: (() => void) | undefined = undefined;
  reading = false;
  readStop = this.readStart;
  writeAsciiString = this.writeLatin1String;
  hasWritten = false;

  constructor(tlsSocket: any) {
    this.#tlsSocket = tlsSocket;
  }

  get fd() {
    return this.#tlsSocket._handle?.fd ?? UV_EBADF;
  }
  get bytesRead() {
    return this.#tlsSocket.bytesRead;
  }
  get bytesWritten() {
    return this.#tlsSocket.bytesWritten;
  }

  readStart() {
    return 0;
  }

  get hasPendingWrite() {
    return this.#unsent !== undefined;
  }

  writeBuffer(req: any, data: Uint8Array) {
    const tlsSocket = this.#tlsSocket;
    if (!tlsSocket._handle) return UV_EBADF;
    if (data.length > 0) this.hasWritten = true;
    const written = writeBypassingTLS(tlsSocket._handle, data);
    if (written < 0) return written === US_PLAINTEXT_CLOSED ? UV_EPIPE : UV_ENOBUFS;
    if (written < data.length) {
      req.async = true;
      const onClose = () => process.nextTick(TCP.resumeWrite, this, UV_ECANCELED);
      // A copy, because the program can transfer or shrink its buffer.
      this.#unsent = { req, data: new Uint8Array(data.subarray(written)), frame: AsyncContextFrame.current(), onClose };
      tlsSocket.prependListener("close", onClose);
      if (this.#isUnrefed) tlsSocket.ref();
    }
    return 0;
  }
  // Writes more, unless `status` ends the write.
  static resumeWrite(handle: TCP, status?: number) {
    const unsent = handle.#unsent;
    if (!unsent) return;
    const tlsSocket = handle.#tlsSocket;
    if (status === undefined) {
      if (!tlsSocket._handle) return;
      const { data } = unsent;
      const written = writeBypassingTLS(tlsSocket._handle, data);
      if (written >= 0 && written < data.length) {
        unsent.data = data.subarray(written);
        if (written > 0) tlsSocket._parent._unrefTimer();
        return;
      }
      status = written >= 0 ? 0 : written === US_PLAINTEXT_CLOSED ? UV_EPIPE : UV_ENOBUFS;
    }
    const { req, frame, onClose } = unsent;
    handle.#unsent = undefined;
    tlsSocket.removeListener("close", onClose);
    if (handle.#isUnrefed) tlsSocket.unref();
    // afterPendingWrite() frees the SSL, and native code is still inside a callback of that.
    if (status === 0 && handle.afterPendingWrite) setImmediate(TCP.#finishWrite, handle, req, frame, status);
    else TCP.#finishWrite(handle, req, frame, status!);
  }
  static #finishWrite(handle: TCP, req: any, frame: unknown, status: number) {
    const { afterPendingWrite } = handle;
    handle.afterPendingWrite = undefined;
    const socket = (handle as any)[owner_symbol];
    // Ahead of the callback, so that the next write already goes to the plain handle.
    if (status === 0 && !socket.destroyed && socket[kAcceptedTLS]) afterPendingWrite?.();
    AsyncContextFrame.run(frame, req.oncomplete, req, status);
    // withholdHandshake() paused it, and the server's own listener got the socket while this write waited.
    const wasHandedOff = socket[kResumeHandshake] && !socket[kAcceptedTLS];
    if (status === 0 && wasHandedOff && !handle.hasPendingWrite && !socket.destroyed)
      handle.#tlsSocket._handle?.resume();
  }
  writeUtf8String(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "utf8"));
  }
  writeLatin1String(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "latin1"));
  }
  writeUcs2String(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "ucs2"));
  }
  writev(req: unknown, chunks: any[], allBuffers: boolean) {
    if (allBuffers) return this.writeBuffer(req, Buffer.concat(chunks));
    const buffers: Uint8Array[] = [];
    for (let i = 0; i < chunks.length; i += 2) {
      const chunk = chunks[i];
      buffers.push(typeof chunk === "string" ? Buffer.from(chunk, chunks[i + 1]) : chunk);
    }
    return this.writeBuffer(req, Buffer.concat(buffers));
  }

  shutdown() {
    this.#tlsSocket._handle?.shutdown();
    return 1;
  }
  close(callback: () => void) {
    this.#tlsSocket.destroy();
    if (this.#unsent) setImmediate(TCP.resumeWrite, this, UV_ECANCELED);
    setImmediate(callback);
  }
  reset(callback: () => void) {
    this.#tlsSocket._reset();
    if (this.#unsent) setImmediate(TCP.resumeWrite, this, UV_ECANCELED);
    setImmediate(callback);
    return 0;
  }

  getpeername(out: object) {
    Object.assign(out, this.#tlsSocket._getpeername());
    return 0;
  }
  getsockname(out: object) {
    Object.assign(out, this.#tlsSocket._getsockname());
    return 0;
  }
  setNoDelay(enable: boolean) {
    return this.#tlsSocket._handle?.setNoDelay(enable);
  }
  setKeepAlive(enable: boolean, delay: number, interval: number, count: number) {
    return this.#tlsSocket._handle?.setKeepAlive(enable, delay, interval, count);
  }
  setTypeOfService(tos: number) {
    return this.#tlsSocket._handle?.setTypeOfService(tos);
  }
  getTypeOfService() {
    return this.#tlsSocket._handle?.getTypeOfService();
  }
  ref() {
    this.#isUnrefed = false;
    this.#tlsSocket.ref();
  }
  unref() {
    this.#isUnrefed = true;
    if (!this.#unsent) this.#tlsSocket.unref();
  }
  hasRef() {
    return !!this.#tlsSocket._handle && !this.#isUnrefed;
  }
}

export default { TCP };
