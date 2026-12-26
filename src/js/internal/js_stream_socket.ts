// A net.Socket over any Duplex. Packages (http2-wrapper) take the class from the `_handle._parentWrap` of a TLSSocket.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/js_stream_socket.js
// https://github.com/nodejs/node/blob/v26.12.1/src/js_stream.cc
const { Socket } = require("node:net");
const AsyncContextFrame = require("internal/async_context_frame");
const { asyncWrap, reportUncaughtException } = require("internal/shared");
const {
  kArrayBufferOffset,
  kBytesWritten,
  kLastWriteWasAsync,
  kReadBytesOrError,
  streamBaseState,
} = require("internal/stream_wrap");
const uv = process.binding("uv");
const markAsHostObject = $newCppFunction("ObjectBindings.cpp", "jsFunctionMarkAsHostObject", 1);

/** A WriteWrap or a ShutdownWrap, and the async context that it was made in. */
type Request = { req: any; frame: any };

function complete({ req, frame }: Request, status: number) {
  AsyncContextFrame.run(frame, req.oncomplete, req, status);
}

class JSStream {
  #stream: any;
  #isReadByTLS: boolean;
  #frame = AsyncContextFrame.current();
  #write: Request | undefined = undefined;
  #shutdown: Request | undefined = undefined;
  #isClosed = false;
  bytesRead = 0;
  bytesWritten = 0;
  reading = false;
  onread: any = undefined;

  constructor(stream: any, isReadByTLS: boolean) {
    markAsHostObject(this);
    this.#stream = stream;
    this.#isReadByTLS = isReadByTLS;
    if (!isReadByTLS) asyncWrap.hooks?.initHandle(this, "JSSTREAM");
  }

  get fd() {
    return -1;
  }

  asyncReset(resource: object) {
    this.#frame = AsyncContextFrame.current();
    asyncWrap.hooks?.resetHandle(this, "JSSTREAM", resource);
  }

  #makeCallback(fn: any, thisArg: unknown, ...args: unknown[]) {
    const { hooks } = asyncWrap;
    if (hooks === undefined) AsyncContextFrame.run(this.#frame, fn, thisArg, ...args);
    else AsyncContextFrame.run(this.#frame, hooks.callInResource, undefined, this, fn, thisArg, args);
  }

  #callStream(fn: any, thisArg: unknown, ...args: unknown[]): number {
    try {
      this.#makeCallback(fn, thisArg, ...args);
      return 0;
    } catch (error) {
      reportUncaughtException(error);
      return uv.UV_EPROTO;
    }
  }

  readStart() {
    return this.#isReadByTLS ? 0 : this.#callStream(this.#stream.resume, this.#stream);
  }

  readStop() {
    return this.#isReadByTLS ? 0 : this.#callStream(this.#stream.pause, this.#stream);
  }

  #emitRead(nread: number, bytes?: Uint8Array) {
    streamBaseState[kReadBytesOrError] = nread;
    streamBaseState[kArrayBufferOffset] = 0;
    this.onread(bytes?.buffer);
  }

  readBuffer(chunk: Uint8Array) {
    const { length } = chunk;
    if (length === 0) return;
    this.bytesRead += length;
    // Both directions copy, as in Node: whoever gave the bytes may reuse their buffer.
    this.#makeCallback(this.#emitRead, this, length, new Uint8Array(chunk));
  }

  emitEOF() {
    this.#makeCallback(this.#emitRead, this, uv.UV_EOF);
  }

  writeBuffer(req: object, data: Uint8Array) {
    return this.#startWrite(req, [Buffer.from(data)]);
  }

  writeUtf8String(req: object, data: string) {
    return this.#startWrite(req, [Buffer.from(data, "utf8")]);
  }

  writeLatin1String(req: object, data: string) {
    return this.#startWrite(req, [Buffer.from(data, "latin1")]);
  }

  writeAsciiString(req: object, data: string) {
    return this.#startWrite(req, [Buffer.from(data, "ascii")]);
  }

  writeUcs2String(req: object, data: string) {
    return this.#startWrite(req, [Buffer.from(data, "ucs2")]);
  }

  writev(req: object, chunks: any[], allBuffers: boolean) {
    const buffers: Buffer[] = [];
    for (let i = 0; i < chunks.length; i += allBuffers ? 1 : 2) {
      const chunk = chunks[i];
      $arrayPush(buffers, typeof chunk === "string" ? Buffer.from(chunk, chunks[i + 1]) : Buffer.from(chunk));
    }
    return this.#startWrite(req, buffers);
  }

  #startWrite(req: object, buffers: Buffer[]) {
    let bytes = 0;
    for (let i = 0; i < buffers.length; i++) bytes += buffers[i].length;
    this.bytesWritten += bytes;
    const request = { req, frame: AsyncContextFrame.current() };
    const err = this.#isClosed ? 0 : this.#callStream(this.#writeToStream, this, buffers);
    if (err === 0) this.#write = request;
    streamBaseState[kBytesWritten] = bytes;
    streamBaseState[kLastWriteWasAsync] = err === 0 ? 1 : 0;
    return err;
  }

  #writeToStream(buffers: Buffer[]) {
    const stream = this.#stream;
    let pending = buffers.length;
    const done = (err?: NodeJS.ErrnoException | null) => {
      if (pending === 0 || (!err && --pending !== 0)) return;
      pending = 0;
      const status = err ? uv[`UV_${err.code}`] || uv.UV_EPIPE : 0;
      setImmediate(() => this.#finishWrite(status));
    };
    stream.cork();
    for (let i = 0; i < buffers.length; i++) stream.write(buffers[i], done);
    stream.uncork();
  }

  #finishWrite(status: number) {
    const request = this.#write;
    if (request === undefined) return;
    this.#write = undefined;
    const shutdownWaits = this.#shutdown !== undefined;
    complete(request, status);
    if (shutdownWaits) this.#endStream();
  }

  shutdown(req: object) {
    this.#shutdown = { req, frame: AsyncContextFrame.current() };
    return this.#callStream(this.#endStream, this);
  }

  #endStream() {
    if (this.#write !== undefined || this.#isClosed) return;
    process.nextTick(() => this.#stream.end(() => this.#finishShutdown(0)));
  }

  #finishShutdown(status: number) {
    const request = this.#shutdown;
    if (request === undefined) return;
    this.#shutdown = undefined;
    complete(request, status);
  }

  close(callback: () => void) {
    this.#isClosed = true;
    this.#stream.destroy();
    setImmediate(() => {
      this.#finishWrite(uv.UV_ECANCELED);
      this.#finishShutdown(uv.UV_ECANCELED);
      callback();
      asyncWrap.hooks?.destroyResource(this);
    });
  }
}

const kReadByTLS = Symbol("kReadByTLS");

class JSStreamSocket extends (Socket as any) {
  declare stream: any;

  constructor(stream: any, reader: unknown = undefined) {
    const handle = new JSStream(stream, reader === kReadByTLS);
    super({ handle, manualStart: true });
    this.stream = stream;
    if (reader === kReadByTLS) return;
    asyncWrap.hooks?.attachSocket(this, handle);

    stream.pause();
    stream.on("error", (err: Error) => this.emit("error", err));
    const ondata = (chunk: any) => {
      if (typeof chunk === "string" || stream.readableObjectMode === true) {
        stream.pause();
        stream.removeListener("data", ondata);
        this.emit("error", $ERR_STREAM_WRAP("Stream has StringDecoder set or is in objectMode"));
      } else if (this._handle) {
        handle.readBuffer(chunk);
      }
    };
    stream.on("data", ondata);
    stream.once("end", () => {
      if (this._handle) handle.emitEOF();
    });
    stream.once("close", () => this.destroy());

    this.readable = stream.readable;
    this.writable = stream.writable;
    this.read(0);
  }

  static get StreamWrap() {
    return JSStreamSocket;
  }

  /** The TLS engine listens to `stream` itself, so this socket does not. */
  static underTLS(stream: unknown) {
    return new JSStreamSocket(stream, kReadByTLS);
  }

  resetAndDestroy() {
    if (this._handle) throw $ERR_INVALID_HANDLE_TYPE();
    return super.resetAndDestroy();
  }

  isClosing() {
    return !this.readable || !this.writable;
  }

  readStart() {
    return this._handle?.readStart() ?? 0;
  }

  readStop() {
    return this._handle?.readStop() ?? 0;
  }
}

export default JSStreamSocket;
