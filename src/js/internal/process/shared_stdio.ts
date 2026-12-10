// process.stdout and process.stderr where any thread may write to them. A FileSink belongs to one event loop.
const { exclusively } = require("internal/threads");

const writeToStandardSink: (fd: number, data: unknown) => number | Promise<never> = $newCppFunction(
  "BunProcess.cpp",
  "Process_functionWriteToStandardSink",
  2,
);

/** What internal/fs/streams asks of a FileSink. A write has ended when it returns, and no other lands inside it. */
function createSink(fd: number) {
  return {
    write: (data: unknown) => writeToStandardSink(fd, data),
    flush: () => 0,
    end: () => 0,
    _getFd: () => fd,
  };
}

/** pipe() and a Console add and remove listeners for a program that has only asked to write. */
function serializeListenerChanges(stream: any): void {
  const names = ["on", "addListener", "prependListener", "off", "removeListener", "removeAllListeners"];
  for (let i = 0; i < names.length; i++) {
    const name = names[i];
    Object.$defineProperty(stream, name, {
      __proto__: null,
      value(this: unknown, ...args: unknown[]) {
        return exclusively(() => Object.$getPrototypeOf(stream)[name].$apply(this, args));
      },
      writable: true,
      configurable: true,
    });
  }
}

export default { createSink, serializeListenerChanges };
