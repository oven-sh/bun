// Fuzzes the management of memory against plain Bun. It finds more behind ../sanitized.sh, or with another target that has stress.h.
// [MODES=default,open,dynamic,parts,profiled,sealed,records] [JOBS=16] [MINUTES=10] bun test/fuzzers/memory/run.ts <first seed> <count> [lifetimes | extremes | graphs | loans | leaks | mixes | images]
// A finding is a line with its cause, the mode, BUN_STATIC_STRESS and the arguments of the run, and a file with what is left of it.

import { extremes } from "./extremes";
import { graphs } from "./graphs";
import { finish, inParallel } from "./harness";
import { leaks } from "./leaks";
import { lifetimes } from "./lifetimes";
import { loans } from "./loans";
import { images, mixes } from "./mixes";

const [first, count] = process.argv.slice(2).map(Number);
const fuzzers = [lifetimes, extremes, graphs, loans, loans, leaks, mixes, images].filter(
  f => f.name === (process.argv[4] ?? f.name),
);
await inParallel(
  Array.from({ length: count }, (_, n) => first + n),
  (seed, cwd) => fuzzers[seed % fuzzers.length](seed, cwd),
);
finish();
