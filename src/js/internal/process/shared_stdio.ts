// process.stdout and process.stderr where any thread may write to them. A FileSink belongs to one event loop.

type Write = (data: unknown) => number | Promise<number>;
const writeOutput: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardOutputWithoutSink", 1);
const writeError: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardErrorWithoutSink", 1);

/** What internal/fs/streams asks of a FileSink. No other write lands inside one. */
function createSink(fd: number): any {
  const write = (data: unknown) => (fd === 1 ? writeOutput(data) : writeError(data));
  const flush = () => write("");
  return { write, flush, end: flush, _getFd: () => fd };
}

/** console.write() answers a number of bytes, also for those that are queued. */
function createSinkOfConsole(): any {
  function write(data: any) {
    const written = writeOutput(data);
    return typeof written === "number" ? written : Buffer.byteLength(data);
  }
  return { write, flush() {} };
}

/** The stream of a node:worker_threads Worker writes to a MessagePort, so its threads hand it their chunks. */
function forwardWrites(stream: $Node.Writable): void {
  const { isOfAnotherThread, callOnThreadOf, lock, unlock } = require("internal/threads");
  const write: Function = stream.write;
  let pending: Uint8Array[] = [];

  function flush() {
    const none: Uint8Array[] = [];
    lock(stream);
    const chunks = pending;
    pending = none;
    unlock(stream);
    for (let i = 0; i < chunks.length; i++) write.$call(stream, chunks[i]);
  }
  process.on("exit", flush);

  stream.write = function (this: unknown, chunk: any, encoding?: any, callback?: any) {
    if (!isOfAnotherThread(stream)) {
      flush();
      return write.$call(this, chunk, encoding, callback);
    }
    if (typeof encoding === "function") {
      callback = encoding;
      encoding = undefined;
    }
    let copy: Uint8Array;
    if (typeof chunk === "string") copy = Buffer.from(chunk, encoding);
    else if (ArrayBuffer.isView(chunk))
      copy = Buffer.from(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    else throw $ERR_INVALID_ARG_TYPE("chunk", ["string", "Buffer", "TypedArray", "DataView"], chunk);
    lock(stream);
    try {
      if (pending.length === 0) callOnThreadOf(stream, flush);
      $arrayPush(pending, copy);
    } finally {
      unlock(stream);
    }
    if (typeof callback === "function") process.nextTick(callback, null);
    return true;
  };
}

export default { createSink, createSinkOfConsole, forwardWrites };
