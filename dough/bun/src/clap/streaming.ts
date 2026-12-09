"use on demand";
import { Buf, stripPrefix, stripPrefixBytes } from "../../rust/buf.ts";
import { type Bytes, NOTHING, isSame, isText, startsWithText } from "../../rust/bytes.ts";
import { unreachable } from "../../rust/core.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { Vec, only } from "../../rust/vec.ts";
import { ch } from "dough";
import { Destination, printTintedTo } from "../bun-core/output.ts";
import { indexOfCharUsize } from "../bun-core/string/immutable.ts";
import { type ArgIter, type SliceIterator, argIterLastIsFromBunOptions } from "./args.ts";
import { type Diagnostic, IgnoredLongFlags, type ParamUsize, UnknownLongFlag, Values } from "./index.ts";
import { flush } from "../model/core/output.ts";

export const WARN_ON_UNRECOGNIZED_FLAG: Lasting<boolean[]> = only<boolean>(false);

/** The result returned from StreamingClap.next */
export class Arg implements Value {
  constructor(
    readonly param: Pinned<ParamUsize>,
    readonly value: Bytes | null,
  ) {}
}

class Chaining implements Value {
  constructor(
    readonly arg: Bytes,
    readonly index: usize,
  ) {}
}

export const enum StateKind {
  Normal,
  Chaining,
  RestArePositional,
}
export type State =
  | { readonly kind: StateKind.Normal }
  | { readonly kind: StateKind.Chaining; readonly value: Chaining }
  | { readonly kind: StateKind.RestArePositional };

export const enum ArgError {
  DoesntTakeValue,
  MissingValue,
  InvalidArgument,
}

const enum ArgKind {
  Long,
  Short,
  Positional,
}

class ArgInfo implements Value {
  constructor(
    readonly arg: Bytes,
    readonly kind: ArgKind,
  ) {}
}

/**
 * A command line argument parser which, given an ArgIterator, will parse arguments according
 * to the params. StreamingClap parses in an iterating manner, so you have to use a loop together with
 * StreamingClap.next to parse all the arguments of your program.
 *
 * `'p` is the borrow lifetime (params/iter/diagnostic); `'a` is the arg-data lifetime
 * yielded by `ArgIterator` (e.g. `'static` for `OsIterator`). Splitting them lets
 * callers use a locally-borrowed param table with process-lifetime argv.
 */
export class StreamingClap<ArgIterator extends { next(): Bytes | null; argIterRemain(): Lasting<Bytes[]> } & ArgIter> implements Value {
  constructor(
    public params: Lasting<Pinned<ParamUsize>[]>,
    readonly iter: ArgIterator,
    public state: State,
    public positional: Pinned<ParamUsize> | null,
    public diagnostic: Pinned<Diagnostic> | null,
    readonly shortAliases: Lasting<[Bytes, Bytes][]>,
    readonly unknownLongFlagsArePositional: boolean,
    readonly unknownLongFlagsAreErrors: boolean,
    readonly ignoredLongFlags: IgnoredLongFlags,
    public unknownLongFlags: Pinned<Vec<UnknownLongFlag>> | null,
  ) {}

  /** Get the next Arg that matches a Param. */
  next(this: Pinned<StreamingClap<ArgIterator>>): Arg | null {
    const state = this.state;
    switch (state.kind) {
      case StateKind.Normal:
        return this.normal();
      case StateKind.Chaining: {
        const state2 = state.value;
        return this.chainging(state2);
      }
      case StateKind.RestArePositional: {
        const param = this.positionalParam();
        if (param === null) unreachable();
        const value = this.iter.next();
        if (value === null) return null;
        return new Arg(param, value);
      }
    }
  }

  normal(this: Pinned<StreamingClap<ArgIterator>>): Arg | null {
    const argInfo = this.parseNextArg();
    if (argInfo === null) return null;
    const arg = argInfo.arg;
    switch (argInfo.kind) {
      case ArgKind.Long: {
        const eqlIndex = indexOfCharUsize(arg, ch("="));
        const name = eqlIndex !== null ? arg.subarray(0, eqlIndex) : arg;
        const maybeValue = eqlIndex !== null ? arg.subarray(eqlIndex + 1) : null;
        // Copy the slice ref so `&mut self` is free inside the loop.
        const params = this.params;
        for (const param of params) {
          if (!param.names.matchesLong(name)) continue;
          if (
            param.takesValue === Values.None ||
            (param.takesValue as Values) === Values.OneOptional ||
            (param.takesValue as Values) === Values.ManyOptional
          ) {
            if (param.takesValue === Values.None && maybeValue !== null)
              throw new ThrownArgError(this.err(arg, null, name, ArgError.DoesntTakeValue));
            return new Arg(param, maybeValue);
          }
          let value: Bytes;
          if (maybeValue !== null) {
            value = maybeValue;
          } else {
            const v = this.iter.next();
            if (v !== null) value = v;
            else throw new ThrownArgError(this.err(arg, null, name, ArgError.MissingValue));
          }
          return new Arg(param, value);
        }
        if (this.unknownLongFlagsAreErrors && !argIterLastIsFromBunOptions(this.iter)) {
          const all = this.iter.argIterRemain();
          const next = all.length > 0 ? all[0] : NOTHING;
          const isOwnFlag = (name: Bytes): boolean => params.some(x => x.names.matchesLong(name));
          const valueIsNextArg = this.ignoredLongFlags.valueIsNextArg(name, next, isOwnFlag);
          if (valueIsNextArg === null) throw new ThrownArgError(this.err(arg, null, name, ArgError.InvalidArgument));
          if (valueIsNextArg && maybeValue === null) this.iter.next();
          return this.next();
        }
        const unknown_ = this.unknownLongFlags;
        if (unknown_ !== null) unknown_.push(new UnknownLongFlag(name, argIterLastIsFromBunOptions(this.iter)));
        // unrecognized command
        // if flag else arg
        if ((argInfo.kind as ArgKind) === ArgKind.Long || (argInfo.kind as ArgKind) === ArgKind.Short) {
          if (WARN_ON_UNRECOGNIZED_FLAG[0]) {
            const p = (argInfo.kind as ArgKind) === ArgKind.Long ? "--" : "-";
            printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} unrecognized flag: ${p}${asUtf8(name)}\n`);
            flush();
            flush();
          }
          // continue parsing after unrecognized flag
          return this.next();
        }
        if (WARN_ON_UNRECOGNIZED_FLAG[0]) {
          printTintedTo(Destination.Stderr, c => `${c.yellow}warn${c.r}${c.d}:${c.r} unrecognized argument: ${asUtf8(name)}\n`);
          flush();
          flush();
        }
        return null;
      }
      case ArgKind.Short:
        return this.chainging(new Chaining(arg, 0));
      default: {
        const param = this.positionalParam();
        if (param !== null) {
          // If we find a positional with the value `--` then we
          // interpret the rest of the arguments as positional
          // arguments.
          if (isText(arg, "--")) {
            this.state = { kind: StateKind.RestArePositional } as State;
            // return null to terminate arg parsing
            const value = this.iter.next();
            if (value === null) return null;
            return new Arg(param, value);
          }
          return new Arg(param, arg);
        }
        throw new ThrownArgError(this.err(arg, null, null, ArgError.InvalidArgument));
      }
    }
  }

  chainging(this: Pinned<StreamingClap<ArgIterator>>, state: Chaining): Arg | null {
    const { arg, index } = state;
    const nextIndex: usize = index + 1;
    // Copy the slice ref so `&mut self` is free inside the loop.
    const params = this.params;
    for (const param of params) {
      const short = param.names.short;
      if (short === null) continue;
      if (short !== arg[index]) continue;
      // Before we return, we have to set the new state of the clap.
      // (Hoisting this above the returns is fine — every path
      // below returns, and nothing between here and those returns reads
      // `this.state`.)
      if (arg.length <= nextIndex || param.takesValue !== Values.None) this.state = { kind: StateKind.Normal } as State;
      else this.state = { kind: StateKind.Chaining, value: new Chaining(arg, nextIndex) } as State;
      const nextIsEql = nextIndex < arg.length && arg[nextIndex] === ch("=");
      if (param.takesValue === Values.None || param.takesValue === Values.OneOptional || param.takesValue === Values.ManyOptional) {
        if (nextIsEql && param.takesValue === Values.None) throw new ThrownArgError(this.err(arg, short, null, ArgError.DoesntTakeValue));
        return new Arg(param, nextIsEql ? arg.subarray(nextIndex + 1) : null);
      }
      if (arg.length <= nextIndex) {
        const value = this.iter.next();
        if (value === null) throw new ThrownArgError(this.err(arg, short, null, ArgError.MissingValue));
        return new Arg(param, value);
      }
      if (nextIsEql) return new Arg(param, arg.subarray(nextIndex + 1));
      return new Arg(param, arg.subarray(nextIndex));
    }
    throw new ThrownArgError(this.err(arg, arg[index], null, ArgError.InvalidArgument));
  }

  positionalParam(this: Pinned<StreamingClap<ArgIterator>>): Pinned<ParamUsize> | null {
    const p = this.positional;
    if (p !== null) return p;
    for (const param of this.params) {
      if (param.names.long !== null) continue;
      if (param.names.short !== null) continue;
      this.positional = param;
      return param;
    }
    return null;
  }

  parseNextArg(this: Pinned<StreamingClap<ArgIterator>>): ArgInfo | null {
    const fullArg = this.iter.next();
    if (fullArg === null) return null;
    let fullArg2 = fullArg;
    // Only flag-shaped tokens reach here (option values and `--` targets are pulled straight
    // off `iter`); restrict rewrites so a mapping never touches `-`/`--` or a positional,
    // per the contract on `ParseOptions.shortAliases`.
    if (startsWithText(fullArg2, "-") && !isText(fullArg2, "-") && !isText(fullArg2, "--")) {
      const all = this.shortAliases;
      for (const [from, to] of all) {
        const rest = stripPrefixBytes(from, fullArg2);
        const bytes = rest !== null ? stripPrefix(rest, "=") : null;
        let valueIsNextArg: boolean;
        if (bytes !== null) {
          const argIterRemain = this.iter.argIterRemain();
          valueIsNextArg = argIterRemain.length > 0 && isSame(argIterRemain[0], bytes);
        } else {
          valueIsNextArg = false;
        }
        if (valueIsNextArg) this.iter.next();
        if (valueIsNextArg || isSame(fullArg2, from)) {
          fullArg2 = to;
          break;
        }
      }
      if (fullArg2.length === 0) return this.parseNextArg();
    }
    if (isText(fullArg2, "--") || isText(fullArg2, "-")) return new ArgInfo(fullArg2, ArgKind.Positional);
    if (startsWithText(fullArg2, "--")) {
      if (this.unknownLongFlagsArePositional) {
        const name = fullArg2.subarray(2);
        const name2 = name.subarray(0, indexOfCharUsize(name, ch("=")) ?? name.length);
        if (!this.params.some(x => x.names.matchesLong(name2))) return new ArgInfo(fullArg2, ArgKind.Positional);
      }
      return new ArgInfo(fullArg2.subarray(2), ArgKind.Long);
    }
    if (startsWithText(fullArg2, "-")) return new ArgInfo(fullArg2.subarray(1), ArgKind.Short);
    return new ArgInfo(fullArg2, ArgKind.Positional);
  }

  err(this: Pinned<StreamingClap<ArgIterator>>, arg: Bytes, short: u8 | null, long: Bytes | null, e: ArgError): ArgError {
    "use inline";
    const d = this.diagnostic;
    if (d !== null) {
      // `Diagnostic` owns
      // its bytes (error path only) — see lib.rs.
      d.arg.become(Buf.of(arg));
      d.short = short;
      d.long = long !== null ? Buf.of(long) : null;
    }
    return e;
  }

  static overWords(
    params: Lasting<Pinned<ParamUsize>[]>,
    words: Pinned<SliceIterator>,
    shortAliases: Lasting<[Bytes, Bytes][]>,
  ): Pinned<StreamingClap<Pinned<SliceIterator>>> {
    "use inline";
    return new StreamingClap<Pinned<SliceIterator>>(
      params,
      /* iter */ words,
      { kind: StateKind.Normal },
      /* positional */ null,
      /* diagnostic */ null,
      shortAliases,
      /* unknownLongFlagsArePositional */ false,
      /* unknownLongFlagsAreErrors */ false,
      IgnoredLongFlags.default(),
      /* unknownLongFlags */ null,
    );
  }
}

export class ThrownArgError {
  constructor(readonly error: ArgError) {}
}
