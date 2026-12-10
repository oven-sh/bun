// process.stdout and process.stderr where any thread may write to them. A FileSink belongs to one event loop.

type Write = (data: unknown) => number | Promise<never>;
const writeOutput: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardOutputWithoutSink", 1);
const writeError: Write = $newCppFunction("BunProcess.cpp", "Process_functionWriteToStandardErrorWithoutSink", 1);

/** What internal/fs/streams asks of a FileSink. A write has ended when it returns, and no other lands inside it. */
function createSink(fd: number): any {
  return {
    write: (data: unknown) => (fd === 1 ? writeOutput(data) : writeError(data)),
    flush: () => 0,
    end: () => 0,
    _getFd: () => fd,
  };
}

export default { createSink };
