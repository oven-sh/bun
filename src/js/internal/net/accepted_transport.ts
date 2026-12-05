// The handle of the net.Socket that a TLS server emits as 'connection'. The TLSSocket's own handle has the descriptor, and all its reads.
const writeBypassingTLS = $bindgen("socket_body.bind.ts", "writeBypassingTLS");
const { UV_EBADF, UV_ENOBUFS } = process.binding("uv");

class TCP {
  #tlsSocket: any;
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

  writeBuffer(_req: unknown, data: Uint8Array) {
    const handle = this.#tlsSocket._handle;
    if (!handle) return UV_EBADF;
    return writeBypassingTLS(handle, data) ? 0 : UV_ENOBUFS;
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
    setImmediate(callback);
    this.#tlsSocket.destroy();
  }
  reset(callback: () => void) {
    setImmediate(callback);
    this.#tlsSocket._reset();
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
    this.#tlsSocket.ref();
  }
  unref() {
    this.#tlsSocket.unref();
  }
  hasRef() {
    return this.#tlsSocket._handle?.hasRef() ?? false;
  }
}

export default { TCP };
