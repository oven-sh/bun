// process.stdin, stdout and stderr, and what node:tty needs.

const [FILE, TERMINAL] = [0, 3];

$provideLazily("ProcessBindingTTYWrap.cpp:createBunTTYFunctions", () => ({
  isatty: fd => fd !== undefined && $prelude.wasTerminal(fd | 0) && $sys.streamKind(fd | 0) === TERMINAL,
  rawModeStateSize: $sys.terminalStateSize(),
  setRawMode(fd, mode, state) {
    if (typeof fd !== "number") throw new TypeError("fd must be a number");
    return $sys.setTerminalMode(fd, mode, state);
  },
  getWindowSize(fd, out) {
    const size = $sys.terminalSize(fd ?? -1);
    return !!size && !!Object.assign(out, size);
  },
}));
$provide("node_process.bind.ts:setStdioBlocking", (fd, blocks) => $sys.setStreamBlocking(fd, blocks));

const shared = (name, stream) => ($prelude.shareWithEngine(process, name, stream), stream);

function standardStream(name, fd) {
  if ($ofWorker?.stream) return ($prelude.noteStream(), shared(name, $ofWorker.stream(fd)));
  const { getStdinStream, getStdioWriteStream } = require("builtins/ProcessObjectInternals");
  const [kind, context] = [Math.max($sys.streamKind(fd), FILE), $sys.context()];
  let stream;
  $prelude.noteStream();
  // The first read of stdin follows from its construction, and passes that context on to the listeners.
  if (fd) $sys.setContext(undefined);
  try {
    const made = (fd ? getStdioWriteStream : getStdinStream)(
      process,
      fd,
      kind === TERMINAL,
      kind === TERMINAL ? FILE : kind,
    );
    stream = fd ? made[0] : made;
  } finally {
    $sys.setContext(context);
  }
  return shared(name, stream);
}
$provideLazily("process.stdin", () => $prelude.claimInput() ?? standardStream("stdin", 0));
$provideLazily("process.stdout", () => standardStream("stdout", 1));
$provideLazily("process.stderr", () => standardStream("stderr", 2));
$provideLazily("console._stdout", () => process.stdout);
$provideLazily("console._stderr", () => process.stderr);
$provideLazily("Bun.stdin", () => require("./standardInput").blob);
$provideLazily("Bun.stdout", () => Bun.file(1));
$provideLazily("Bun.stderr", () => Bun.file(2));
$provide("process.openStdin", () => (process.stdin.resume(), process.stdin));
// The program may have replaced them, and the engine has its own. One that has not been made yet is not made for this.
const isStandard = (x, key, fd) =>
  $prelude.isUnmade(process, key) ? !!x?._isStdio && x.fd === fd : x === process[key];
$provide(
  "BunProcess.cpp:jsFunctionIsStandardOutputStream",
  x => isStandard(x, "stdout", 1) || isStandard(x, "stderr", 2) || ($prelude.isHost(x) && !!x._isStdio),
);

// As in ConsoleObject.ts.

let consoleSink;
$provide("console.write", function write(data, ...more) {
  if (!$isObject(this)) return $inEngine("console.write").call(this);
  let count = (consoleSink ??= Bun.stdout.writer()).write(data);
  for (const data of more) count += consoleSink.write(data);
  return (consoleSink.flush(true), count);
});

let consoleStream;
/** What has been read, but not given out. A later loop goes on from there. */
let unread;
let isInChunk = false;
async function* linesOfInput() {
  const [reader, decoder] = [(consoleStream ??= Bun.stdin.stream()).getReader(), new TextDecoder()];
  try {
    for (let from = 0, resumes = isInChunk; ; resumes = false) {
      for (let end; (end = unread?.indexOf(10, from)) >= 0; from = 0) {
        const line = unread.subarray(0, end);
        unread = unread.subarray(end + 1);
        yield decoder.decode(line);
      }
      if (resumes && !unread.length) unread = undefined;
      isInChunk = false;
      const result = reader.readMany();
      const { value, done } = result instanceof Promise ? await result : result;
      if (done) break;
      [from, isInChunk] = [unread?.length ?? 0, true];
      unread = from ? Buffer.concat([unread, ...value]) : value.length === 1 ? value[0] : Buffer.concat([...value]);
    }
    if (unread) yield decoder.decode(unread);
  } finally {
    reader.releaseLock();
  }
}
$provide("console.@@asyncIterator", { [Symbol.asyncIterator]: () => linesOfInput() }[Symbol.asyncIterator]);
