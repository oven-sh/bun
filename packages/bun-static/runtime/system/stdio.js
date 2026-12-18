// process.stdin, stdout and stderr, and what node:tty needs.

const [FILE, TERMINAL] = [0, 3];

$provideLazily("ProcessBindingTTYWrap.cpp:createBunTTYFunctions", () => ({
  isatty: fd => fd !== undefined && $sys.streamKind(fd | 0) === TERMINAL,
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
  const source = new (require("./pipes").Source)(fd, kind !== FILE && kind !== TERMINAL);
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
  return {
    locked: false,
    getReader: () => ({ read, releaseLock }),
    $bunNativePtr: { updateRef: isHeld => source.hold(isHeld) },
  };
}

function standardStream(name, fd) {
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
  return ($prelude.shareWithEngine(process, name, stream), stream);
}
$provideLazily("process.stdin", () => standardStream("stdin", 0));
$provideLazily("process.stdout", () => standardStream("stdout", 1));
$provideLazily("process.stderr", () => standardStream("stderr", 2));
$provideLazily("console._stdout", () => process.stdout);
$provideLazily("console._stderr", () => process.stderr);
$provideLazily("Bun.stdin", () => Bun.file(0));
$provide("process.openStdin", () => (process.stdin.resume(), process.stdin));
$provide("BunProcess.cpp:jsFunctionIsStandardOutputStream", x => !!x._isStdio);

module.exports = { input };
