"use on demand";
"use among threads";
import { Buf, concat, stripPrefix, twoBytes } from "../../../rust/buf.ts";
import { type Bytes, NOTHING, cut, isAsciiAlphanumeric, isAsciiDigit, isAsciiLetter, isSame, isText } from "../../../rust/bytes.ts";
import { orderOf } from "../../../rust/core.ts";
import { Vec, pinned } from "../../../rust/vec.ts";
import { ch, letters, subarray } from "dough";
import { editDistance_U8CopiedIterU8, immutableCountChar } from "../../bun-core/string/immutable.ts";
import { type ParamHelp, Values } from "../../clap/index.ts";
import { ThrownUsageError } from "../../common/records.ts";

/** The flags under one heading in `--help --all`. */
export class Group implements Value {
  constructor(
    readonly title: string,
    readonly params: Lasting<Pinned<ParamHelp>[]>,
  ) {}
}

/** A command's flags, as `--help` lists them. */
export class Help implements Value {
  constructor(
    /** `--help --all` shows all of them. */
    readonly groups: Lasting<Group[]>,
    /** Long names of the flags that plain `--help` shows, in display order. */
    readonly common: Lasting<Bytes[]>,
  ) {}

  getCommon(): Vec<Pinned<ParamHelp>> {
    const all = this.common;
    const vec = pinned(new Vec<Pinned<ParamHelp>>());
    for (const item of all) {
      const groups = this.groups;
      let found: Pinned<ParamHelp> | null = null;
      outer2: for (const part of groups) {
        for (const param of part.params) {
          if (param.names.long !== null && isSame(param.names.long, item)) {
            found = param;
            break outer2;
          }
        }
      }
      if (found === null) continue;
      vec.push(found);
    }
    return vec.moved();
  }
}

export function error<U>(parts: Lasting<Bytes[]>): U {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  throw new ThrownUsageError(all);
}

export function error_Unit(parts: Lasting<Bytes[]>): void {
  "use inline";
  const all = pinned(new Buf());
  for (const part of parts) all.add(part);
  throw new ThrownUsageError(all);
}

/** One parsed command-line argument. */
export const enum ArgumentKind {
  Flag,
  Positional,
}
export type Argument =
  | { readonly kind: ArgumentKind.Flag; readonly name: Bytes; readonly value: Bytes | null; readonly isOn: boolean }
  | { readonly kind: ArgumentKind.Positional; readonly value: Bytes };

/** Calls `take` with each parsed argument, in order. */
export function parse(params: Lasting<Pinned<ParamHelp>[]>, args: Lasting<Bytes[]>, take: (a: Argument) => void): void {
  // The flag whose value is the next argument.
  let awaited: Pinned<ParamHelp> | null = null;
  const restIsPositional = pinned(new Vec<Bytes>());
  let args2 = args;
  for (;;) {
    const left = args2;
    if (left.length > 0) args2 = subarray(left, 1);
    if (left.length === 0) break;
    const arg = left[0];
    if (isText(arg, "--")) {
      for (;;) {
        const left = args2;
        if (left.length === 0) break;
        args2 = subarray(left, 1);
        restIsPositional.push(left[0]);
      }
      break;
    }
    // `/^(--?)([a-zA-Z][-a-zA-Z0-9]*)(=)?(.*)?$/`
    let count = 0;
    for (const item of arg) {
      if (item !== ch("-")) break;
      count++;
    }
    const dashes = Math.min(count, 2);
    const rest = cut(arg, dashes);
    let count2 = 0;
    for (const item of rest) {
      if (!(isAsciiAlphanumeric(item) || item === ch("-"))) break;
      count2++;
    }
    if (dashes > 0 && rest.length > 0 && isAsciiLetter(rest[0])) {
      const param = awaited;
      if (param !== null) {
        error_Unit([letters("Value for '"), param.names.long ?? NOTHING, letters("' of type '"), param.id.value, letters("' required.")]);
        return;
      }
      const name = cut(rest, 0, count2);
      const value = stripPrefix(cut(rest, count2), "=");
      if (dashes === 1) {
        for (let at = 0; at < name.length; at++) {
          const short = name[at];
          const param = params.find(item => item.names.short === short) ?? null;
          if (param === null) {
            const optionText = twoBytes(ch("-"), short);
            const name2 = cut(name, at, at + 1);
            let best: Bytes | null = null;
            let top: usize | null = null;
            for (const param of params) {
              const long = param.names.long;
              if (long === null) continue;
              const key = editDistance_U8CopiedIterU8(name2, long);
              if (top === null || orderOf(key, top) < 0) {
                best = long;
                top = key;
              }
            }
            if (best !== null) {
              error_Unit([letters("Invalid option '"), optionText, letters("' - perhaps you meant '--"), best, letters("'?")]);
            } else {
              error_Unit([letters("Invalid option '"), optionText, letters("'.")]);
            }
            return;
          }
          const x = at + 1 === name.length;
          const paramX = param.takesValue === Values.None;
          if (x && paramX && value !== null) {
            const name = param.names.long ?? NOTHING;
            const isOn =
              isText(value, "true") ||
              (!isText(value, "false") &&
                error<boolean>([
                  letters("Invalid value for option '"),
                  name,
                  letters("' - expected type Boolean, received value: "),
                  value,
                  letters("."),
                ]));
            take({ kind: ArgumentKind.Flag, name: param.names.long ?? NOTHING, value: null, isOn });
          } else if (x && !paramX && value !== null) {
            const value2 = value as Bytes | null;
            take({ kind: ArgumentKind.Flag, name: param.names.long ?? NOTHING, value: value2, isOn: true });
          } else if (x && !paramX && value === null) {
            awaited = param as Pinned<ParamHelp> | null;
          } else if (paramX) {
            take({ kind: ArgumentKind.Flag, name: param.names.long ?? NOTHING, value: null, isOn: true });
          } else {
            error_Unit([
              letters("Can't set argument '"),
              cut(name, at, at + 1),
              letters("' when not last flag in a group of short flags."),
            ]);
            return;
          }
        }
        continue;
      }
      const positive2 = stripPrefix(name, "no-");
      let positive: Bytes;
      let isNegated: boolean;
      if (positive2 !== null && positive2.length !== 0) {
        positive = positive2;
        isNegated = true;
      } else {
        positive = name;
        isNegated = false;
      }
      let param2: Pinned<ParamHelp> | null = null as Pinned<ParamHelp> | null;
      for (const param of params) {
        if (
          (param.names.long !== null && isSame(param.names.long, positive)) ||
          param.names.longAliases.some(other => isSame(other, positive))
        ) {
          param2 = param;
          break;
        }
      }
      if (param2 === null) {
        const optionText = concat(letters("--"), name).bytes();
        let best: Bytes | null = null;
        let top: usize | null = null;
        for (const param of params) {
          const long = param.names.long;
          if (long === null) continue;
          const key = editDistance_U8CopiedIterU8(positive, long);
          if (top === null || orderOf(key, top) < 0) {
            best = long;
            top = key;
          }
        }
        if (best !== null) error_Unit([letters("Invalid option '"), optionText, letters("' - perhaps you meant '--"), best, letters("'?")]);
        else error_Unit([letters("Invalid option '"), optionText, letters("'.")]);
        return;
      }
      const x = param2.takesValue === Values.None;
      if (x && value !== null) {
        const isOn =
          (isText(value, "true") ||
            (!isText(value, "false") &&
              error<boolean>([
                letters("Invalid value for option '"),
                positive,
                letters("' - expected type Boolean, received value: "),
                value,
                letters("."),
              ]))) !== isNegated;
        take({ kind: ArgumentKind.Flag, name: param2.names.long ?? NOTHING, value: null, isOn });
      } else if (x && value === null) {
        take({ kind: ArgumentKind.Flag, name: param2.names.long ?? NOTHING, value: null, isOn: !isNegated });
      } else {
        if (!x && isNegated) {
          error_Unit([letters("Only use 'no-' prefix for Boolean options, not with '"), positive, letters("'.")]);
          return;
        }
        if (!x && value !== null) {
          const value2 = value as Bytes | null;
          take({ kind: ArgumentKind.Flag, name: param2.names.long ?? NOTHING, value: value2, isOn: true });
        } else if (!x && value === null && (param2.takesValue as Values) === Values.OneOptional) {
          take({ kind: ArgumentKind.Flag, name: param2.names.long ?? NOTHING, value: null, isOn: true });
        } else {
          awaited = param2 as Pinned<ParamHelp> | null;
        }
      }
    } else {
      if (arg.length >= 1 && arg[0] === ch("-")) {
        const number = cut(arg, 1);
        if (
          number.length > 0 &&
          isAsciiDigit(number[0]) &&
          number.length > 0 &&
          isAsciiDigit(number[number.length - 1]) &&
          number.every(x => isAsciiDigit(x) || x === ch(".")) &&
          immutableCountChar(number, ch(".")) <= 1
        ) {
          error_Unit([letters("No -NUM option defined.")]);
          return;
        }
      }
      const param = awaited;
      awaited = null;
      if (param !== null) {
        const value = arg as Bytes | null;
        take({ kind: ArgumentKind.Flag, name: param.names.long ?? NOTHING, value, isOn: true });
      } else {
        take({ kind: ArgumentKind.Positional, value: arg });
      }
    }
  }
  if (awaited !== null) {
    error_Unit([letters("Value for '"), awaited.names.long ?? NOTHING, letters("' of type '"), awaited.id.value, letters("' required.")]);
    return;
  }
  for (const item of restIsPositional.all()) take({ kind: ArgumentKind.Positional, value: item });
}
