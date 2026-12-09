"use on demand";
import { Buf, stripPrefix, utf8Of, zeros } from "../../rust/buf.ts";
import { type Bytes, NOTHING, bytesOf, isSame, isText, startsWith, startsWithText } from "../../rust/bytes.ts";
import { unfailing, unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, madeTimes, pinned } from "../../rust/vec.ts";
import { ch } from "dough";
import { ComptimeClap } from "../ahead.ts";
import { Destination, enableAnsiColorsStdout, enableColorFor, prettyFmtRuntime, printTintedTo, printTo } from "../bun-core/output.ts";
import { OsIterator } from "./args.ts";
import type { ConvertedTable } from "./comptime.ts";
import { ClapErrorError, ThrownClapErrorError } from "./error.ts";
import { type Cow, CowKind, cowDeref_U8s } from "../model/alloc/borrow.ts";
import { flush } from "../model/core/output.ts";
import type { Writer } from "../model/core/util/io.ts";

export function paramSlicesConcat_10(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(10, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 10) unreachable();
  return out.slice();
}

export function paramSlicesConcat_107(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(107, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 107) unreachable();
  return out.slice();
}

export function paramSlicesConcat_112(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(112, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 112) unreachable();
  return out.slice();
}

export function paramSlicesConcat_114(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(114, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 114) unreachable();
  return out.slice();
}

export function paramSlicesConcat_12(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(12, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 12) unreachable();
  return out.slice();
}

export function paramSlicesConcat_121(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(121, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 121) unreachable();
  return out.slice();
}

export function paramSlicesConcat_122(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(122, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 122) unreachable();
  return out.slice();
}

export function paramSlicesConcat_123(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(123, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 123) unreachable();
  return out.slice();
}

export function paramSlicesConcat_124(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(124, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 124) unreachable();
  return out.slice();
}

export function paramSlicesConcat_149(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(149, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 149) unreachable();
  return out.slice();
}

export function paramSlicesConcat_17(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(17, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 17) unreachable();
  return out.slice();
}

export function paramSlicesConcat_18(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(18, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 18) unreachable();
  return out.slice();
}

export function paramSlicesConcat(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(45, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 45) unreachable();
  return out.slice();
}

export function paramSlicesConcat_83(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(83, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 83) unreachable();
  return out.slice();
}

export function paramSlicesConcat_9(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(9, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 9) unreachable();
  return out.slice();
}

export function paramSlicesConcat_96(parts: Lasting<Lasting<Pinned<ParamHelp>[]>[]>): Lasting<Pinned<ParamHelp>[]> {
  // Placeholder element for the pre-fill; every slot is overwritten below.
  const out = madeTimes(96, () => DUMMY);
  let idx: usize = 0;
  let i: usize = 0;
  while (i < parts.length) {
    const part = parts[i];
    let j: usize = 0;
    while (j < part.length) {
      out[idx] = part[j];
      idx++;
      j++;
    }
    i++;
  }
  // Const-eval panic (build error) if the caller's `N` undercounts.
  if (idx !== 96) unreachable();
  return out.slice();
}

/**
 * Represents a parameter for the command line.
 * Parameters come in three kinds:
 *   * Short ("-a"): Should be used for the most commonly used parameters in your program.
 *     * They can take a value three different ways.
 *       * "-a value"
 *       * "-a=value"
 *       * "-avalue"
 *     * They chain if they don't take values: "-abc".
 *       * The last given parameter can take a value in the same way that a single parameter can:
 *         * "-abc value"
 *         * "-abc=value"
 *         * "-abcvalue"
 *   * Long ("--long-param"): Should be used for less common parameters, or when no single
 *     character can describe the paramter.
 *     * They can take a value two different ways.
 *       * "--long-param value"
 *       * "--long-param=value"
 *   * Positional: Should be used as the primary parameter of the program, like a filename or
 *     an expression to parse.
 *     * Positional parameters have both names.long and names.short == None.
 *     * Positional parameters must take a value.
 */
export class ParamHelp implements Value {
  unused: u8 = 0;

  constructor(
    readonly id: Help,
    readonly names: Names,
    readonly takesValue: Values,
  ) {}

  clone(this: Pinned<ParamHelp>): ParamHelp {
    return new ParamHelp(this.id, this.names, this.takesValue);
  }
}

export class Help implements Value {
  constructor(
    /**
     * The description text exactly as written in the param spec — may still
     * contain `<tag>` colour markup. Source for the ANSI form built lazily
     * by `prettyHelpDesc` on the `bun --help` colour path.
     */
    readonly msg: Bytes,
    /**
     * `msg` with `<tag>` colour markup stripped — the non-TTY / piped help form.
     * Precomputed at compile time by `parse_param!` (the strip is the only
     * transform that needs to be ready without a TTY); the ANSI-coloured form is
     * derived from `msg` on demand instead of being baked into rodata.
     */
    readonly msgPlain: Bytes,
    readonly value: Bytes,
  ) {}
}

/** The names a `Param` can have. */
export class Names implements Value {
  constructor(
    /** '-' prefix */
    readonly short: u8 | null,
    /** '--' prefix (primary name, used for display/help) */
    readonly long: Bytes | null,
    /** Additional '--' prefixed aliases (e.g., --grep as alias for --test-name-pattern) */
    readonly longAliases: Lasting<Bytes[]>,
  ) {}

  /** Check if the given name matches the primary long name or any alias */
  matchesLong(name: Bytes): boolean {
    const l = this.long;
    if (l !== null) {
      if (isSame(name, l)) return true;
    }
    for (const alias of this.longAliases) if (isSame(name, alias)) return true;
    return false;
  }
}

/** Whether a param takes no value (a flag), one value, or can be specified multiple times. */
export const enum Values {
  None,
  One,
  Many,
  OneOptional,
  ManyOptional,
}

const DUMMY: Pinned<ParamHelp> = new ParamHelp(new Help(NOTHING, NOTHING, NOTHING), new Names(null, null, []), Values.None);

/**
 * Represents a parameter for the command line.
 * Parameters come in three kinds:
 *   * Short ("-a"): Should be used for the most commonly used parameters in your program.
 *     * They can take a value three different ways.
 *       * "-a value"
 *       * "-a=value"
 *       * "-avalue"
 *     * They chain if they don't take values: "-abc".
 *       * The last given parameter can take a value in the same way that a single parameter can:
 *         * "-abc value"
 *         * "-abc=value"
 *         * "-abcvalue"
 *   * Long ("--long-param"): Should be used for less common parameters, or when no single
 *     character can describe the paramter.
 *     * They can take a value two different ways.
 *       * "--long-param value"
 *       * "--long-param=value"
 *   * Positional: Should be used as the primary parameter of the program, like a filename or
 *     an expression to parse.
 *     * Positional parameters have both names.long and names.short == None.
 *     * Positional parameters must take a value.
 */
export class ParamUsize implements Value {
  constructor(
    public id: usize,
    readonly names: Names,
    readonly takesValue: Values,
  ) {}
}

/** Optional diagnostics used for reporting useful errors */
export class Diagnostic implements Value {
  constructor(
    readonly arg: Inline<Pinned<Buf>>,
    public short: u8 | null,
    public long: Pinned<Buf> | null,
  ) {}

  static default(): Pinned<Diagnostic> {
    return new Diagnostic(new Buf(), null, null);
  }

  /** Without the dashes. */
  getLong(this: Pinned<Diagnostic>): Bytes | null {
    "use inline";
    const long2 = this.long;
    return long2 !== null ? long2.bytes() : null;
  }

  /**
   * Default diagnostics reporter when all you want is English with no colors.
   * Use this as a reference for implementing your own if needed.
   *
   * Error path only — never reached on the trivial-script / `bun -p` cold
   * start. `#[cold]` + `#[inline(never)]` so the formatting machinery lands
   * in `.text.unlikely`, away from the cold-start working set.
   */
  report(this: Pinned<Diagnostic>, stream: Pinned<Writer>, err: ClapErrorError): void {
    "use cold";
    const nameBuf = zeros(1024);
    const s = this.short;
    let name: Bytes;
    if (s !== null) {
      nameBuf[0] = ch("-");
      nameBuf[1] = s;
      nameBuf[2] = 0;
      name = nameBuf.subarray(0, 2);
    } else {
      const long = this.long;
      if (long !== null) {
        const l = long.bytes();
        nameBuf[0] = ch("-");
        nameBuf[1] = ch("-");
        const long2 = l.subarray(0, Math.min(l.length, 1022));
        nameBuf.set(long2, 2);
        name = nameBuf.subarray(0, 2 + long2.length);
      } else {
        name = this.arg.bytes();
      }
    }
    const name2 = name;
    switch (err) {
      case ClapErrorError.DoesntTakeValue:
        printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}${c.d}:${c.r} The argument '${asUtf8(name2)}' does not take a value.\n`);
        break;
      case ClapErrorError.MissingValue:
        printTintedTo(
          Destination.Stderr,
          c => `${c.red}error${c.r}${c.d}:${c.r} The argument '${asUtf8(name2)}' requires a value but none was supplied.\n`,
        );
        break;
      default:
        printTintedTo(Destination.Stderr, c => `${c.red}error${c.r}${c.d}:${c.r} Invalid Argument '${asUtf8(name2)}'\n`);
        break;
    }
    flush();
  }
}

export class UnknownLongFlag implements Value {
  constructor(
    readonly name: Bytes,
    readonly isFromBunOptions: boolean,
  ) {}
}

/** Options that can be set to customize the behavior of parsing. */
export class ParseOptions implements Value {
  constructor(
    public diagnostic: Pinned<Diagnostic> | null,
    readonly stopAfterPositionalAt: usize,
    /**
     * Whole-token rewrites applied only where a token is being classified as a
     * flag, never to an option's value or a `--` target. Node keeps its own
     * aliases on exactly that branch (node_options-inl.h).
     * An alias written as `--name=value` also matches the two tokens `--name value`. An empty
     * replacement removes the flag from the arguments.
     */
    readonly shortAliases: Lasting<[Bytes, Bytes][]>,
    /**
     * A `--flag` or `--flag=value` that no param names is a positional, with its dashes, in its
     * place among the others. For a command that hands flags on: `bun check --strict`. Otherwise
     * such a flag is skipped.
     */
    readonly unknownLongFlagsArePositional: boolean,
    /**
     * Such a flag fails the parse, unless it comes from `BUN_OPTIONS`, which applies to every
     * command.
     */
    readonly unknownLongFlagsAreErrors: boolean,
    readonly ignoredLongFlags: IgnoredLongFlags,
    readonly unknownLongFlags: Pinned<Vec<UnknownLongFlag>> | null,
  ) {}
}

/**
 * Long flags, written without the dashes, that are skipped instead of failing the parse when
 * `unknownLongFlagsAreErrors` is set.
 */
export class IgnoredLongFlags implements Value {
  constructor(
    /** Skips `--name`, `--no-name`, `--name=value`, `--name true` and `--name false`. */
    readonly flags: Lasting<Bytes[]>,
    /**
     * Skips `--name=value` and `--name value`, unless `value` starts with a dash. Also skips
     * `--no-name`, like for the command's own flags.
     */
    readonly options: Lasting<Bytes[]>,
    /** Skips every `--name` and `--name=value` whose name starts with one of these. */
    readonly prefixes: Lasting<Bytes[]>,
  ) {}

  static default(): IgnoredLongFlags {
    return new IgnoredLongFlags([], [], []);
  }

  /**
   * Returns `null` if `--name` isn't skipped. Otherwise returns whether `next`, the argument
   * after it, is its value. `isOwnFlag` tells whether the command has a flag of that name.
   */
  valueIsNextArg(name: Bytes, next: Bytes, isOwnFlag: (a: Bytes) => boolean): boolean | null {
    if (this.options.some(other => isSame(other, name))) return !startsWithText(next, "-");
    let some = this.flags.some(other => isSame(other, name));
    if (!some) {
      const positive = stripPrefix(name, "no-");
      some =
        positive !== null &&
        (this.flags.some(other => isSame(other, positive)) ||
          this.options.some(other => isSame(other, positive)) ||
          (this.flags.length !== 0 && isOwnFlag(positive)));
    }
    if (some) return isText(next, "true") || isText(next, "false");
    return this.prefixes.some(x => startsWith(name, x)) ? false : null;
  }
}

function getHelpSimple(param: Pinned<ParamHelp>): Bytes {
  "use cold";
  return param.id.msg;
}

/**
 * The param description with `<tag>` colour markup resolved — ANSI escapes when
 * stdout is a colour-capable TTY, stripped otherwise.
 *
 * The tag-stripped form (`Help.msgPlain`) is precomputed in rodata; the
 * ANSI form is *not* — it is rewritten from `Help.msg` here, only when colour
 * output is actually requested. That `<tag>`→ANSI rewrite only ever runs on
 * `bun --help` / `bun run --help`; `--print` and ordinary runs never reach this
 * path, so they pay neither the per-invocation reparse nor the extra rodata a
 * baked-in `msg_ansi` array would cost on every flag and subcommand. (The
 * colour case is rare enough that doing the rewrite
 * lazily at runtime is the better trade for binary size.)
 */
function prettyHelpDesc(param: Pinned<ParamHelp>): Cow<Bytes, Pinned<Buf>> {
  "use cold";
  if (enableAnsiColorsStdout()) return { kind: CowKind.Owned, value: prettyFmtRuntime(param.id.msg, true) };
  return { kind: CowKind.Borrowed, value: param.id.msgPlain };
}

export class Args implements Value {
  constructor(readonly clap: Pinned<ComptimeClap>) {}

  flag(name: Bytes): boolean {
    return this.clap.flag(name);
  }

  option(name: Bytes): Bytes | null {
    return this.clap.option(name);
  }

  options(name: Bytes): Lasting<Bytes[]> {
    return this.clap.options(name);
  }

  /**
   * Returns true if the parameter was passed. Works for flags and for parameters that take
   * values.
   */
  has(name: Bytes): boolean {
    return this.clap.has(name);
  }

  positionals(): Lasting<Bytes[]> {
    return this.clap.pos;
  }

  remaining(): Lasting<Bytes[]> {
    return this.clap.passthroughPositionals;
  }
}

/**
 * Same as `parseEx` but uses the `args::OsIterator` by default.
 *
 * **Cold path** — the startup hot set uses `parseWithTable` against a
 * rodata `comptime_table!`. This entry point performs a runtime conversion
 * (`ConvertedTable.forParams`) and is only used by non-startup commands
 * (`bun install`, `bun create`), so it's `#[cold]` + `#[inline(never)]`.
 */
export function parse(params: Lasting<Pinned<ParamHelp>[]>, opt: Pinned<ParseOptions>): Args {
  "use cold";
  const iter = OsIterator.init();
  const clap = parseEx(
    params,
    iter,
    new ParseOptions(
      opt.diagnostic,
      opt.stopAfterPositionalAt,
      opt.shortAliases,
      opt.unknownLongFlagsArePositional,
      opt.unknownLongFlagsAreErrors,
      opt.ignoredLongFlags,
      opt.unknownLongFlags,
    ),
  );
  return new Args(clap);
}

/**
 * Same as `parse` but takes a pre-converted rodata `ConvertedTable`
 * (built via `comptime_table!`). This is the zero-runtime-conversion entry
 * point — no Vec/sort/lock on the startup path.
 */
export function parseWithTable(table: Pinned<ConvertedTable>, opt: Pinned<ParseOptions>): Args {
  "use inline";
  const iter = OsIterator.init();
  const clap = ComptimeClap.parseWithTable(
    table,
    iter,
    new ParseOptions(
      opt.diagnostic,
      opt.stopAfterPositionalAt,
      opt.shortAliases,
      opt.unknownLongFlagsArePositional,
      opt.unknownLongFlagsAreErrors,
      opt.ignoredLongFlags,
      opt.unknownLongFlags,
    ),
  );
  return new Args(clap);
}

/**
 * Parses the command line arguments passed into the program based on an
 * array of `Param`s.
 *
 * **Cold path** — see `parse`; the startup hot path is `parseWithTable`.
 */
function parseEx(params: Lasting<Pinned<ParamHelp>[]>, iter: Pinned<OsIterator>, opt: Pinned<ParseOptions>): Pinned<ComptimeClap> {
  "use cold";
  return ComptimeClap.parse(params, iter, opt);
}

function simplePrintParam(param: Pinned<ParamHelp>): void {
  "use cold";
  printTo(Destination.Stdout, "\n");
  const s = param.names.short;
  if (s !== null) {
    if (param.takesValue !== Values.None && param.names.long === null) {
      printTintedTo(Destination.Stdout, c => `  ${c.cyan}-${utf8Of(s)}${c.r}${c.d}${c.cyan}=<val>${c.r}`);
    } else if (enableColorFor(Destination.Stdout)) {
      printTo(Destination.Stdout, `  \u001b[36m-${utf8Of(s)}\u001b[0m`);
    } else {
      printTo(Destination.Stdout, `  -${utf8Of(s)}`);
    }
  } else if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, "    ");
  } else {
    printTo(Destination.Stdout, "    ");
  }
  const l = param.names.long;
  if (l !== null) {
    if (param.names.short !== null) printTo(Destination.Stdout, ", ");
    else if (enableColorFor(Destination.Stdout)) printTo(Destination.Stdout, "  ");
    else printTo(Destination.Stdout, "  ");
    if (param.takesValue !== Values.None) {
      printTintedTo(Destination.Stdout, c => `${c.cyan}--${asUtf8(l)}${c.r}${c.d}${c.cyan}=<val>${c.r}`);
    } else {
      printTintedTo(Destination.Stdout, c => `${c.cyan}--${asUtf8(l)}${c.r}`);
    }
  } else if (enableColorFor(Destination.Stdout)) {
    printTo(Destination.Stdout, "    ");
  } else {
    printTo(Destination.Stdout, "    ");
  }
}

/**
 * Display width of a single param's flag column: `--long` plus the literal
 * `=<val>` suffix (6 bytes) when it takes a value. Kept in lockstep with
 * `simplePrintParam`'s `"=<val>"` literal — change both together.
 */
function paramDisplayWidth(param: Pinned<ParamHelp>): usize {
  "use cold";
  const long = param.names.long;
  const flagsLen = long !== null ? long.length : 0;
  const valueLen = param.takesValue !== Values.None ? 6 : 0;
  return flagsLen + valueLen;
}

function computeMaxHelpSpacing(params: Lasting<Pinned<ParamHelp>[]>): usize {
  "use cold";
  let res: usize = 2;
  for (const param of params) {
    // Params with no help text are hidden (skipped by `simpleHelp` /
    // `simpleHelpBunTopLevel`), so they must not widen the column.
    if (getHelpSimple(param).length === 0) continue;
    res = Math.max(res, paramDisplayWidth(param));
  }
  return res;
}

export function simpleHelp(params: Lasting<Pinned<ParamHelp>[]>): void {
  "use cold";
  const maxSpacing = computeMaxHelpSpacing(params);
  for (const param of params) {
    if (param.names.short === null && param.names.long === null) continue;
    const descText = getHelpSimple(param);
    if (descText.length === 0) continue;
    // create a string with spaces_len spaces
    const totalLen = paramDisplayWidth(param);
    const numSpacesAfter = maxSpacing - totalLen;
    const spacesAfter = pinned(Buf.filled(numSpacesAfter, ch(" ")));
    unfailing(() => simplePrintParam(param), ThrownClapErrorError);
    // `prettyHelpDesc` resolves the `<tag>` markup
    // (ANSI on a colour TTY, stripped otherwise) so `--help` output is
    // tag-clean regardless of which helper a command uses.
    const desc = prettyHelpDesc(param);
    const all = cowDeref_U8s(desc);
    const p = spacesAfter.bytes();
    printTo(Destination.Stdout, `  ${asUtf8(p)}  ${asUtf8(all)}`);
  }
}

export function simpleHelpBunTopLevel(params: Lasting<Pinned<ParamHelp>[]>): void {
  "use cold";
  // `computed_max_spacing` is not const-evaluable over a
  // slice param, so the overflow check is a runtime debug_assert below.
  computeMaxHelpSpacing(params);
  for (const param of params) {
    if (!(param.names.short === null && param.names.long === null)) {
      const descText = getHelpSimple(param);
      if (descText.length !== 0) {
        unfailing(() => simplePrintParam(param), ThrownClapErrorError);
        const totalLen = paramDisplayWidth(param);
        const numSpacesAfter = MAX_SPACING - totalLen;
        // `prettyHelpDesc`
        // resolves the markup (ANSI on a colour TTY, stripped otherwise).
        const desc = prettyHelpDesc(param);
        const p = SPACE_BUF.subarray(0, numSpacesAfter);
        const p2 = cowDeref_U8s(desc);
        printTo(Destination.Stdout, `${asUtf8(p)}${asUtf8(p2)}`);
      }
    }
  }
}

const MAX_SPACING: usize = 30;
const SPACE_BUF: Bytes = bytesOf("                              ");

export class ThrownArgsHelp {
  constructor(readonly error: Args) {}
}
