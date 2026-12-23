// process.stdin, stdout and stderr, and what node:tty needs.

const standardInput = require("./standardInput");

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

/** As much of "Bun.stdin.stream()" as process.stdin uses. */
function input() {
  const [fd, kind] = [$sys.openInput(), $sys.streamKind(0)];
  const { Source } = require("./pipes");
  const source = new Source(fd, kind !== FILE && kind !== TERMINAL);
  const waiting = [];
  function take(bytes, error) {
    const read = waiting.shift();
    if (kind === TERMINAL) $prelude.hurry();
    if (waiting.length) source.pull(take);
    // The pieces of a paste are better shown together. Outside of raw mode, each line is one.
    if (kind === TERMINAL && bytes?.length < 256 && bytes[bytes.length - 1] !== 10) $prelude.noteKeys();
    error ? read?.reject(error) : read?.resolve({ value: bytes });
  }
  function read() {
    if (kind === TERMINAL) $prelude.askForKeys();
    return (source.pull(take), waiting[waiting.push(Promise.withResolvers()) - 1].promise);
  }
  const releaseLock = () => (source.pull(), waiting.splice(0).forEach(({ reject }) => reject()));
  const { isClaimed } = standardInput;
  function updateRef(isHeld) {
    source.hold(isHeld);
    if (!isClaimed) ((standardInput.isHeld = isHeld), standardInput.pipe?.hold(isHeld));
  }
  return {
    get locked() {
      return !!standardInput.stream?.locked;
    },
    getReader: () => ((standardInput.wasLocked = true), { read, releaseLock }),
    // Each read of Readable.fromWeb undoes a pause.
    $bunNativePtr: { updateRef, setFlowing: () => standardInput.isClaimed || standardInput.pipe?.notePause() },
  };
}

const shared = (name, stream) => ($prelude.shareWithEngine(process, name, stream), stream);

function standardStream(name, fd) {
  if ($ofWorker?.stream) return ($prelude.noteStream(), shared(name, $ofWorker.stream(fd)));
  const { getStdinStream, getStdioWriteStream } = require("builtins/ProcessObjectInternals");
  const [kind, context] = [Math.max($sys.streamKind(fd), FILE), $sys.context()];
  let stream;
  $prelude.noteStream();
  $sys.setContext(undefined);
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
$provideLazily("process.stdin", () => standardStream("stdin", 0));
$provideLazily("process.stdout", () => standardStream("stdout", 1));
$provideLazily("process.stderr", () => standardStream("stderr", 2));
$provideLazily("console._stdout", () => process.stdout);
$provideLazily("console._stderr", () => process.stderr);
$provideLazily("Bun.stdin", () => (standardInput.blob = Bun.file(0)));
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
async function* linesOfInput() {
  const [reader, decoder] = [(consoleStream ??= Bun.stdin.stream()).getReader(), new TextDecoder()];
  try {
    for (let from = 0; ;) {
      for (let end; (end = unread?.indexOf(10, from)) >= 0; from = 0) {
        const line = unread.subarray(0, end);
        unread = unread.subarray(end + 1);
        yield decoder.decode(line);
      }
      const { value, done } = await reader.read();
      if (done) break;
      [unread, from] = unread ? [Buffer.concat([unread, value]), unread.length] : [value, 0];
    }
    if (unread) yield decoder.decode(unread);
  } finally {
    reader.releaseLock();
  }
}
$provide("console.@@asyncIterator", { [Symbol.asyncIterator]: () => linesOfInput() }[Symbol.asyncIterator]);

module.exports = { input };
