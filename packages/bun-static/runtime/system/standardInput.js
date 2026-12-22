// Bun.stdin, with its stream and what feeds that.
// In Bun, process.stdin reads the same stream, and says whether a read keeps the process alive.

module.exports = {
  blob: undefined,
  stream: undefined,
  source: undefined,
  pipe: undefined,
  isHeld: true,
  /** By a reader of the stream or by process.stdin. */
  wasLocked: false,
  /** Readable.fromWeb has taken the stream's handle, so a process.stdin that is made later has no say. */
  isClaimed: false,
};
