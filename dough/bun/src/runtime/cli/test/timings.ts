"use on demand";
import { Buf, orderOfBytes } from "../../../../rust/buf.ts";
import { type Bytes, kept } from "../../../../rust/bytes.ts";
import { systemProcessNumber } from "../../../../rust/calls.ts";
import { Ref, caught, orderOf, unreachable } from "../../../../rust/core.ts";
import { Formatter, displayed, numberIsFinite, numberMin, numberRound, u32OfFloat } from "../../../../rust/formatting.ts";
import { asUtf8 } from "../../../../rust/highway.ts";
import { maxI64 } from "../../../../rust/integers.ts";
import { Vec, mappedList, pinned, roomy, vecOf } from "../../../../rust/vec.ts";
import { i64, int, letters, u64, wrapI64, wrapU64 } from "dough";
import type { Expr } from "../../../ast/expr.ts";
import { Log, Source } from "../../../ast/index.ts";
import { formatJsonStringUtf8, jsonFormatterUTF8OptionsDefault } from "../../../bun-core/fmt.ts";
import { Destination, err as outputErr, printTintedTo } from "../../../bun-core/output.ts";
import { order as stringImmutableOrder } from "../../../bun-core/string/immutable.ts";
import { type Fd, fdCwd, milliTimestamp, zBoxAsZstr, zBoxFromBytes, zBoxFromVec } from "../../../bun-core/util.ts";
import { StringArrayHashMap } from "../../../collections/array-hash-map.ts";
import { applyPermutationInPlace, identity, sortIndices, sortSliceBy, sortSliceUnstableBy } from "../../../collections/index-sort.ts";
import { SystemErrno } from "../../../errno/linux-errno.ts";
import { exit } from "../../../model/core.ts";
import { errorWriter } from "../../../model/core/output.ts";
import type { Shard } from "../../../options-types/context.ts";
import { ThrownParsersErrorError } from "../../../parsers/error.ts";
import { ParsedJson } from "../../../parsers/json.ts";
import { GenericPath } from "../../../paths/path.ts";
import { FileSystem } from "../../../resolver/index.ts";
import { runsCompiledCode } from "../run-compiled.ts";
import { ErrorKind, errorErrNameName } from "../../error.ts";
import { ThrownSysErrorError } from "../../../sys/error.ts";
import { File } from "../../../sys/file.ts";
import { CREAT, O_CLOEXEC, RemoveOnDrop, TRUNC, WRONLY } from "../../../sys/index.ts";
import { isHeavy } from "../../../test-schedule/index.ts";

export class Timings implements Value {
  constructor(
    /** The first `--timings` path; `--update-timings` writes here. */
    readonly path: Bytes,
    /** Posix-separator paths relative to the project root → milliseconds; loaded entries overlaid with this run's. */
    readonly map: Inline<Pinned<StringArrayHashMap<u32>>>,
    /** Just this run's measurements; what a `--shard` run writes. */
    readonly measured: Inline<Pinned<StringArrayHashMap<u32>>>,
    /** The same keys → the megabytes by which the file's worker grew at most while it ran the file, with what it started. */
    readonly growth: Inline<Pinned<StringArrayHashMap<u32>>>,
    readonly measuredGrowth: Inline<Pinned<StringArrayHashMap<u32>>>,
    /** How many test files ran at once while the times were taken: the most that a file read says. 0: none says. */
    public workers: u32,
    /** Cost assigned to files with no entry when packing shards. */
    readonly median: u32,
  ) {}

  /** Missing files are not an error (the first `--update-timings` run creates one); malformed ones are. */
  static load(paths: Lasting<Bytes[]>): Pinned<Timings> {
    const map = pinned(StringArrayHashMap.default2<u32>());
    const growth = pinned(StringArrayHashMap.default2<u32>());
    let workers: u32 = 0;
    for (const path of paths) {
      const ref = new Ref<u32>(workers);
      Timings.loadOne(path, map, growth, ref);
      workers = ref.value;
    }
    const known = pinned(vecOf(map.inner.getValues<u32, Vec<u32>, u32>().slice()));
    sortSliceUnstableBy<u32>(known.all(), (a, b) => orderOf(a, b));
    const at = Math.trunc(known.length / 2);
    const median = at < known.length ? known.room[at] : 0;
    return new Timings(
      kept(paths[0]),
      map.moved(),
      /* measured */ StringArrayHashMap.default2<u32>(),
      growth.moved(),
      /* measuredGrowth */ StringArrayHashMap.default2<u32>(),
      workers,
      median,
    );
  }

  static loadOne(path: Bytes, map: Pinned<StringArrayHashMap<u32>>, growth: Pinned<StringArrayHashMap<u32>>, workers: Ref<u32>): void {
    const contents = caught((): Pinned<Buf> => File.readFromFd(fdCwd(), path), ThrownSysErrorError);
    if (contents instanceof ThrownSysErrorError) {
      if (contents instanceof ThrownSysErrorError) {
        const err = contents.error;
        if (err.getErrno() === SystemErrno.ENOENT) return;
      }
      if (!(contents instanceof ThrownSysErrorError)) unreachable();
      const err = contents.error;
      printTintedTo(
        Destination.Stderr,
        c => `${c.r}${c.red}error${c.r}: failed to read --timings file ${c.b}${asUtf8(path)}${c.r}: ${displayed(err)}\n`,
      );
      exit(1);
    }
    if (contents.length === 0) return;
    const source = pinned(Source.initPathString(path, contents.bytes()));
    const log = Log.init();
    const json = ParsedJson.parseJson(source, log);
    if (json instanceof ThrownParsersErrorError) {
      log.print(errorWriter());
      printTintedTo(Destination.Stderr, c => `${c.r}${c.red}error${c.r}: --timings file ${c.b}${asUtf8(path)}${c.r} is not valid JSON\n`);
      exit(1);
    }
    const root = json.root;
    const property = root.asProperty(letters("version"));
    const x = property !== null ? property.expr.asNumber() : null;
    const files = x !== null && x === 1 ? root.getObject(letters("files")) : null;
    if (files === null) {
      printTintedTo(
        Destination.Stderr,
        c =>
          `${c.r}${c.red}error${c.r}: --timings file ${c.b}${asUtf8(path)}${c.r} must look like { "version": 1, "files": { "path": milliseconds } }\n`,
      );
      exit(1);
    }
    const all: Lasting<[Expr | null, Pinned<StringArrayHashMap<u32>>][]> = [
      [files, map],
      [root.getObject(letters("memory")), growth],
    ];
    for (const [numbers, into] of all) {
      if (numbers === null) continue;
      numbers.forEachProperty((key, given, value) => {
        const number = value.asNumber();
        if (number !== null && numberIsFinite(+number) && number >= 0) {
          into.putU32(key, u32OfFloat(numberMin(+numberRound(+number), +(0xffffffff as number))));
          return;
        }
      });
    }
    const count = root.asProperty(letters("workers"));
    const count2 = count !== null ? count.expr.asNumber() : null;
    if (count2 !== null && numberIsFinite(+count2) && count2 >= 0)
      workers.value = Math.max(workers.value, u32OfFloat(numberMin(+numberRound(+count2), +(0xffffffff as number))));
  }

  /** Only a compiled run says, and only a compiled run writes it. */
  recordWorkers(this: Pinned<Timings>, workers: u32): void {
    this.workers = workers;
  }

  isEmpty(this: Pinned<Timings>): boolean {
    return this.map.inner.count() === 0;
  }

  static keyFor(absPath: Bytes): Buf {
    const self = pinned(GenericPath.relative(FileSystem.get().topLevelDir(), absPath).intoPortable());
    return Buf.of(self.asSlice());
  }

  /** Recorded duration for a test file, if the table has one. */
  get(this: Pinned<Timings>, absPath: Bytes): u32 | null {
    "use inline";
    return this.map.getU32(Timings.keyFor(absPath).bytes());
  }

  record(this: Pinned<Timings>, absPath: Bytes, ms: u32): void {
    const key = pinned(Timings.keyFor(absPath));
    this.map.putU32(key.bytes(), ms);
    this.measured.putU32(key.bytes(), ms);
    if (runsCompiledCode()) {
      const megabytes = this.growth.getU32(key.bytes());
      if (megabytes !== null) this.measuredGrowth.putU32(key.bytes(), megabytes);
    }
  }

  growthOf(this: Pinned<Timings>, absPath: Bytes): u32 | null {
    "use inline";
    return this.growth.getU32(Timings.keyFor(absPath).bytes());
  }

  /** Its worker grew by over a gigabyte when the file was last measured. */
  isHeavy(this: Pinned<Timings>, absPath: Bytes): boolean {
    "use inline";
    const growthOf = this.growthOf(absPath);
    return growthOf !== null && isHeavy(u64(growthOf));
  }

  recordGrowth(this: Pinned<Timings>, absPath: Bytes, megabytes: u32): void {
    "use inline";
    const key = pinned(Timings.keyFor(absPath));
    this.growth.putU32(key.bytes(), megabytes);
    this.measuredGrowth.putU32(key.bytes(), megabytes);
  }

  recordSince(this: Pinned<Timings>, absPath: Bytes, startedMs: i64): void {
    "use inline";
    const elapsed = maxI64(wrapI64(milliTimestamp() - startedMs), 0n);
    this.record(absPath, elapsed <= 0xffffffffn ? int(elapsed) : 0xffffffff);
  }

  /**
   * For a file that did not run to its end: its worker crashed. How long that took says nothing about the
   * file, and a time that is too short starts it late in the next run, where it runs alone at the end. It keeps the time that
   * the table has, if any.
   */
  keep(this: Pinned<Timings>, absPath: Bytes): void {
    const key = pinned(Timings.keyFor(absPath));
    const ms = this.map.getU32(key.bytes());
    if (ms !== null) this.measured.putU32(key.bytes(), ms);
    const megabytes = this.growth.getU32(key.bytes());
    if (megabytes !== null) this.measuredGrowth.putU32(key.bytes(), megabytes);
  }

  cost(this: Pinned<Timings>, absPath: Bytes): u64 {
    "use inline";
    return u64(Math.max(this.get(absPath) ?? this.median, 1));
  }

  costs(this: Pinned<Timings>, files: Lasting<Bytes[]>): Vec<u64> {
    return mappedList<Bytes, u64>(files, item => this.cost(item)).moved();
  }

  /**
   * Cut path-sorted `files` into `k` contiguous runs of roughly equal total
   * duration. Contiguous so files that share a directory (and therefore most
   * of their imports) land in the same process and hit its module cache;
   * by duration so a directory of slow integration tests is spread over
   * several runs instead of becoming one shard's tail.
   */
  partition(this: Pinned<Timings>, files: Lasting<Bytes[]>, k: u32): Vec<[usize, usize]> {
    const costs = pinned(this.costs(files));
    const n = files.length;
    const all = costs.all();
    let sum: u64 = 0n;
    for (const item of all) sum += item;
    let remaining = sum;
    const ranges = pinned(roomy<[usize, usize]>(k));
    let i: u32 = 0;
    for (let bin = 0; bin < k; bin++) {
      // Re-aim at the average of what's left so one huge file doesn't starve the runs after it.
      const target: u64 = remaining / u64((k - bin) >>> 0);
      const lo = i;
      let load: u64 = 0n;
      while (
        i < n &&
        (bin === (k - 1) >>> 0 ||
          load === 0n ||
          (wrapU64(wrapU64(2n * load) + costs.room[i]) <= wrapU64(2n * target) && (n - i) >>> 0 > (((k - 1) >>> 0) - bin) >>> 0))
      ) {
        load = wrapU64(load + costs.room[i]);
        i = (i + 1) >>> 0;
      }
      remaining = wrapU64(remaining - load);
      ranges.push([lo, i]);
    }
    return ranges.moved();
  }

  /**
   * Keeps shard `index` of `count` (see `partition`) compacted to the
   * front of `files`; returns how many were kept.
   */
  selectShard(this: Pinned<Timings>, files: Lasting<Bytes[]>, shard: Shard): usize {
    sortSliceBy<Bytes>(files, (a, b) => stringImmutableOrder(a, b));
    const r = pinned(this.partition(files, shard.count)).room[(shard.index - 1) >>> 0];
    files.copyWithin(0, r[0], r[1]);
    return Math.max(r[1] - r[0], 0);
  }

  /**
   * Slowest first; files with no recorded duration go before everything
   * else so an unknown (possibly slow) file never becomes the tail.
   */
  sortSlowestFirst(this: Pinned<Timings>, files: Lasting<Bytes[]>): void {
    const known = pinned(new Vec<u64>());
    known.reserve(files.length);
    for (const file of files) {
      const x = this.get(file);
      known.push(x !== null ? u64(x) : 0xffffffffffffffffn);
    }
    const order = pinned(identity(files.length));
    sortIndices(order.all(), (a, b) => {
      const order2 = orderOf(known.room[b], known.room[a]);
      return order2 !== 0 ? order2 : orderOfBytes(files[a], files[b]);
    });
    applyPermutationInPlace<Bytes>(files, order.all());
  }

  /**
   * Slowest-first (ties by path) so the file doubles as a "what's slow"
   * report. `onlyMeasured` (set under `--shard`) writes just the files this
   * run ran; otherwise everything read is carried through so a local partial
   * run doesn't shrink the table.
   */
  write(this: Pinned<Timings>, onlyMeasured: boolean): void {
    const workers = runsCompiledCode() ? this.workers : 0;
    let map: Pinned<StringArrayHashMap<u32>>;
    let growth: Pinned<StringArrayHashMap<u32>>;
    if (onlyMeasured) {
      map = this.measured;
      growth = this.measuredGrowth;
    } else {
      map = this.map;
      growth = this.growth;
    }
    const out = pinned(new Buf((map.inner.count() + growth.inner.count()) * 48 + 60));
    out.addText('{\n  "version": 1');
    if (workers !== 0) {
      out.addText(',\n  "workers": ');
      out.addDigits(workers);
    }
    const all: Lasting<[string, Pinned<StringArrayHashMap<u32>>][]> = [
      ["files", map],
      ["memory", growth],
    ];
    for (const [name, numbers] of all) {
      if (name === "memory" && numbers.inner.count() === 0) continue;
      numbers.inner.sort((keys, numbers2, a, b) => {
        const order = orderOf(numbers2[b], numbers2[a]);
        return (order !== 0 ? order : stringImmutableOrder(keys[a], keys[b])) < 0;
      });
      out.addShort(0x2220200a2cn, 5);
      out.addText(name);
      out.addShort(0x7b203a22n, 4);
      const bytess = numbers.inner.keys.all();
      const numbersAll = numbers.inner.values.all();
      const count = Math.min(bytess.length, numbersAll.length);
      for (let i = 0; i < count; i++) {
        const key = bytess[i];
        const number = numbersAll[i];
        const formatter = new Formatter();
        formatJsonStringUtf8(key, jsonFormatterUTF8OptionsDefault()).fmt(formatter);
        out.addText(i > 0 ? "," : "");
        out.addShort(0x202020200an, 5);
        out.addText(formatter.text);
        out.addShort(0x203an, 2);
        out.addDigits(number);
      }
      out.add(numbers.inner.count() > 0 ? letters("\n  }") : letters("}"));
    }
    out.addShort(0xa7d0an, 3);
    const tmp = pinned(Buf.of(this.path));
    tmp.push(46);
    tmp.addDigits(systemProcessNumber() >>> 0);
    tmp.addShort(0x706d742en, 4);
    const tmpZ = RemoveOnDrop.new<Bytes, Fd, false>(fdCwd(), zBoxFromVec(tmp), false);
    let tmpZLives = true;
    try {
      const destZ = zBoxFromBytes(this.path);
      const flags = WRONLY | CREAT | TRUNC | O_CLOEXEC;
      let result: true | ThrownSysErrorError;
      try {
        const zBox = tmpZ.name;
        if (zBox === null) unreachable();
        const open = pinned(File.makeOpen(zBoxAsZstr(zBox), flags, 438));
        const f = (f2: Pinned<File>): void => {
          try {
            f2.writeAll(out.bytes());
            return;
          } finally {
            f2.drop();
          }
        };
        f(open);
        tmpZLives = false;
        tmpZ.renameTo<i32>(fdCwd(), zBoxAsZstr(destZ));
        result = true;
      } catch (e) {
        if (!(e instanceof ThrownSysErrorError)) throw e;
        result = e;
      }
      if (result instanceof ThrownSysErrorError) {
        const err = result.error;
        outputErr(errorErrNameName({ kind: ErrorKind.WriteFailed }), "Failed to write --timings file {}\n{}", [
          asUtf8(this.path),
          displayed(err),
        ]);
        return;
      }
      return;
    } finally {
      if (tmpZLives) tmpZ.drop_2();
    }
  }
}
