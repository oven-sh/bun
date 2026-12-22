// Bun.stdin, with its stream and what feeds that.
// In Bun, process.stdin reads the same stream, and says whether a read keeps the process alive.

module.exports = { blob: undefined, stream: undefined, source: undefined, pipe: undefined, isHeld: true };
