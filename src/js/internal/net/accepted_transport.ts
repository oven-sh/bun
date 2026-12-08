// The handle of the net.Socket that a TLS server emits as 'connection'. The TLSSocket's own handle has the descriptor, and all its reads.
const AsyncContextFrame = require("internal/async_context_frame");
const writeBypassingTLS = $bindgen("socket_body.bind.ts", "writeBypassingTLS");
const { UV_EBADF, UV_ECANCELED, UV_ENOBUFS, UV_EPIPE } = process.binding("uv");

const US_PLAINTEXT_CLOSED = -1;
const statusOf = (failure: number) => (failure === US_PLAINTEXT_CLOSED ? UV_EPIPE : UV_ENOBUFS);

class TCP {
  #tlsSocket: any;
  #unsent: { req: any; data: Uint8Array; frame: unknown; onClose: () => void } | undefined;
  #isUnrefed = false;
  reading = false;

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
  readStop() {
    return 0;
  }

  writeBuffer(req: any, data: Uint8Array) {
    const tlsSocket = this.#tlsSocket;
    if (!tlsSocket._handle) return UV_EBADF;
    const written = writeBypassingTLS(tlsSocket._handle, data);
    if (written < 0) return statusOf(written);
    if (written < data.length) {
      req.async = true;
      const onClose = () => process.nextTick(() => this.#cancelWrite());
      // A copy, because the program can transfer or shrink its buffer.
      this.#unsent = { req, data: new Uint8Array(data.subarray(written)), frame: AsyncContextFrame.current(), onClose };
      tlsSocket.prependListener("close", onClose);
      if (this.#isUnrefed) tlsSocket.ref();
    }
    return 0;
  }
  resumeWrite() {
    const unsent = this.#unsent;
    const handle = this.#tlsSocket._handle;
    if (!unsent || !handle) return;
    const written = writeBypassingTLS(handle, unsent.data);
    if (written < 0) return this.#completeWrite(statusOf(written));
    if (written === unsent.data.length) return this.#completeWrite(0);
    unsent.data = unsent.data.subarray(written);
    if (written > 0) this.#tlsSocket._parent._unrefTimer();
  }
  #cancelWrite() {
    if (this.#unsent) this.#completeWrite(UV_ECANCELED);
  }
  #completeWrite(status: number) {
    const { req, frame, onClose } = this.#unsent!;
    this.#unsent = undefined;
    this.#tlsSocket.removeListener("close", onClose);
    if (this.#isUnrefed) this.#tlsSocket.unref();
    AsyncContextFrame.run(frame, req.oncomplete, req, status);
  }
  writeUtf8String(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "utf8"));
  }
  writeLatin1String(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "latin1"));
  }
  writeAsciiString(req: unknown, data: string) {
    return this.writeBuffer(req, Buffer.from(data, "ascii"));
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
    this.#finishClose(callback);
  }
  reset(callback: () => void) {
    this.#tlsSocket._reset();
    this.#finishClose(callback);
    return 0;
  }
  #finishClose(callback: () => void) {
    if (this.#unsent) setImmediate(() => this.#cancelWrite());
    setImmediate(callback);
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
