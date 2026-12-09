"use strict";
const byPorts = { __proto__: null };

function overPort(fd) {
  const { makeEndedReadable, makePortReadable, makePortWritable } = require("internal/bun/worker/stdio");
  const port = binding.stdioPorts[["stdin", "stdout", "stderr"][fd]];
  return fd > 0 ? makePortWritable(port) : port ? makePortReadable(port, true) : makeEndedReadable();
}

/** The streams and the console of a worker of Node are made when they are asked for. */
exports.usePorts = function (p) {
  const { kFlushSync } = require("internal/bun/worker/stdio");
  binding.openQueueOfTicks();
  for (const fd of [1, 2]) {
    p.on("exit", function onAck() {
      byPorts[fd]?.[kFlushSync]();
    });
  }
  binding.consoleForPorts = () => binding.asAtFirst(() => new (require("internal/console"))(exports.stream(1, p), exports.stream(2, p)));
  if (!binding.isDeferred(globalThis, "console")) globalThis.console = binding.consoleForPorts();
};

function make(fd, p) {
  if (binding.stdioPorts) return (byPorts[fd] ??= binding.asAtFirst(() => overPort(fd)));
  const { getStdinStream, getStdioWriteStream } = require("internal/bun/process-internals");
  if (fd === 0) return getStdinStream(p, fd, binding.isatty(fd), binding.kindOfStandard(fd));
  const [stream, sink] = getStdioWriteStream(p, fd, binding.isatty(fd), binding.kindOfStandard(fd));
  binding.net().stopBuffering(sink, stream, fd);
  return stream;
}

exports.stream = function (fd, p) {
  try {
    return make(fd, p);
  } catch (e) {
    binding.reportError(e);
  }
};

function ask(question) {
  binding.print(1, question);
  const bytes = [];
  try {
    for (const one = Buffer.alloc(1); binding.read(0, one, 0, 1, null) === 1; bytes.push(one[0])) {
      if (one[0] === 10) return Buffer.from(bytes).toString().replace(/\r$/, "");
    }
  } catch {}
  return null;
}

exports.alert = function alert(message) {
  ask(`${arguments.length > 0 ? message : "Alert"} [Enter] `);
};

exports.confirm = function confirm(message) {
  return /^y$/i.test(ask(`${arguments.length > 0 ? message : "Confirm"} [y/N] `));
};

exports.prompt = function prompt(message, ...otherwise) {
  const line = ask(`${arguments.length > 0 ? message : "Prompt"} ${otherwise.length > 0 ? `[${otherwise[0]}] ` : ""}`);
  return line === "" ? (otherwise.length > 0 ? otherwise[0] : null) : line;
};

exports.lines = function () {
  const stream = Bun.stdin.stream();
  const decoder = new TextDecoder();
  let chunk = new Uint8Array(0);
  let last = 0;
  async function* ConsoleAsyncIterator() {
    const reader = stream.getReader();
    try {
      for (;;) {
        for (let i; (i = binding.indexOfLine(chunk, last)) !== -1; ) {
          const line = chunk.subarray(last, i);
          last = i + 1;
          yield decoder.decode(line);
        }
        const { done, value } = await reader.readMany();
        if (done) break;
        chunk = Buffer.concat([chunk.subarray(last), ...value]);
        last = 0;
      }
      const rest = chunk.subarray(last);
      last = chunk.length;
      if (chunk.length > 0) yield decoder.decode(rest);
    } finally {
      reader.releaseLock();
    }
  }
  this[Symbol.asyncIterator] = ConsoleAsyncIterator;
  return ConsoleAsyncIterator();
};

const writers = new WeakMap();

exports.write = function write(input) {
  if (Object(this) !== this) throw require("internal/errors").ERR_INVALID_THIS("Console");
  let writer = writers.get(this);
  if (writer === undefined) writers.set(this, (writer = Bun.stdout.writer({ highWaterMark: Math.max(input?.length || 0, 65536) })));
  let wrote = writer.write(input);
  for (let i = 1; i < arguments.length; i++) wrote += writer.write(arguments[i]);
  writer.flush(true);
  return wrote;
};
