// Port of https://github.com/nodejs/node/blob/v26.12.1/lib/internal/vfs/stats.js

const { BigInt, DateNow, MathCeil, MathFloor } = require("internal/node_primordials");
const { kEmptyObject } = require("internal/shared");
const { Stats, BigIntStats } = require("internal/fs/binding");
const { S_IFDIR, S_IFREG, S_IFLNK } = $processBindingConstants.fs;

const kDefaultBlockSize = 4096;
const kVfsDev = 4085;

let inoCounter = 1;

const toNumber = value => +value;
// Node passes a time through seconds and nanoseconds, which decides how it is rounded.
const toMs = ms => MathFloor(ms / 1000) * 1000 + ((ms % 1000) * 1_000_000) / 1_000_000;
const toNs = ms => BigInt(MathFloor(ms / 1000)) * 1_000_000_000n + BigInt((ms % 1000) * 1_000_000);

function createStats(mode, nlink, size, options) {
  const now = DateNow();
  const { bigint } = options;
  const field = bigint ? BigInt : toNumber;
  const time = bigint ? toNs : toMs;
  return new (bigint ? BigIntStats : Stats)(
    field(kVfsDev),
    field(mode),
    field(nlink),
    field(options.uid ?? process.getuid?.() ?? 0),
    field(options.gid ?? process.getgid?.() ?? 0),
    field(0), // rdev
    field(kDefaultBlockSize),
    field(inoCounter++),
    field(size),
    field(MathCeil(size / 512)), // blocks
    time(options.atimeMs ?? now),
    time(options.mtimeMs ?? now),
    time(options.ctimeMs ?? now),
    time(options.birthtimeMs ?? now),
  );
}

function createFileStats(size, options = kEmptyObject) {
  return createStats((options.mode ?? 0o644) | S_IFREG, options.nlink ?? 1, size, options);
}

function createDirectoryStats(options = kEmptyObject) {
  return createStats((options.mode ?? 0o755) | S_IFDIR, 1, kDefaultBlockSize, options);
}

function createSymlinkStats(size, options = kEmptyObject) {
  return createStats((options.mode ?? 0o777) | S_IFLNK, 1, size, options);
}

// What fs.watchFile() reports for a missing file.
function createZeroStats(options) {
  return options?.bigint
    ? new BigIntStats(0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n, 0n)
    : new Stats(0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
}

export default {
  createFileStats,
  createDirectoryStats,
  createSymlinkStats,
  createZeroStats,
};
