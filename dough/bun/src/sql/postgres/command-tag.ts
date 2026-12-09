"use on demand";
import { type Bytes, isText } from "../../../rust/bytes.ts";
import { caught } from "../../../rust/core.ts";
import { ch, u64 } from "dough";
import { ThrownParseIntError, parseInt } from "../../bun-core/fmt.ts";
import { immutableIndexOfChar } from "../../bun-core/string/immutable.ts";
import { u64TryFromTryFrom, u64TryFromWide } from "../../common/answers.ts";

export const enum CommandTagKind {
  Insert,
  Delete,
  Update,
  Merge,
  Select,
  Move,
  Fetch,
  Copy,
  Other,
}
export type CommandTag =
  | { readonly kind: CommandTagKind.Insert; readonly value: u64 }
  | { readonly kind: CommandTagKind.Delete; readonly value: u64 }
  | { readonly kind: CommandTagKind.Update; readonly value: u64 }
  | { readonly kind: CommandTagKind.Merge; readonly value: u64 }
  | { readonly kind: CommandTagKind.Select; readonly value: u64 }
  | { readonly kind: CommandTagKind.Move; readonly value: u64 }
  | { readonly kind: CommandTagKind.Fetch; readonly value: u64 }
  | { readonly kind: CommandTagKind.Copy; readonly value: u64 }
  | { readonly kind: CommandTagKind.Other; readonly value: Bytes };

const enum KnownCommand {
  Insert,
  Delete,
  Update,
  Merge,
  Select,
  Move,
  Fetch,
  Copy,
}

function knownCommandFromBytes(bytes: Bytes): KnownCommand | null {
  return knowncommandsGet(bytes);
}

export function commandTagInit(tag: Bytes): CommandTag {
  const firstSpaceIndex = immutableIndexOfChar(tag, ch(" "));
  if (firstSpaceIndex === null) return { kind: CommandTagKind.Other, value: tag };
  const cmd = knownCommandFromBytes(tag.subarray(0, firstSpaceIndex));
  if (cmd === null) return { kind: CommandTagKind.Other, value: tag };
  let number2: u64;
  block: {
    if (cmd === KnownCommand.Insert) {
      let remaining = tag.subarray(firstSpaceIndex + 1);
      const secondSpace = immutableIndexOfChar(remaining, ch(" "));
      if (secondSpace === null) return { kind: CommandTagKind.Other, value: tag };
      remaining = remaining.subarray(secondSpace + 1);
      // Postgres wire is pure base-10 ASCII so radix-0/`_`/sign
      // widening is unreachable.
      let n: u64 | ThrownParseIntError;
      try {
        n = parseInt<u64>(remaining, 0, u64TryFromTryFrom, u64TryFromWide);
      } catch (e) {
        if (!(e instanceof ThrownParseIntError)) throw e;
        n = e;
      }
      if (!(n instanceof ThrownParseIntError)) {
        number2 = n;
        break block;
      }
      return { kind: CommandTagKind.Other, value: tag };
    }
    const afterTag = tag.subarray(firstSpaceIndex + 1);
    const n = caught(() => parseInt(afterTag, 0, u64TryFromTryFrom, u64TryFromWide), ThrownParseIntError);
    if (!(n instanceof ThrownParseIntError)) {
      number2 = n;
      break block;
    }
    return { kind: CommandTagKind.Other, value: tag };
  }
  switch (cmd) {
    case KnownCommand.Insert:
      return { kind: CommandTagKind.Insert, value: number2 };
    case KnownCommand.Delete:
      return { kind: CommandTagKind.Delete, value: number2 };
    case KnownCommand.Update:
      return { kind: CommandTagKind.Update, value: number2 };
    case KnownCommand.Merge:
      return { kind: CommandTagKind.Merge, value: number2 };
    case KnownCommand.Select:
      return { kind: CommandTagKind.Select, value: number2 };
    case KnownCommand.Move:
      return { kind: CommandTagKind.Move, value: number2 };
    case KnownCommand.Fetch:
      return { kind: CommandTagKind.Fetch, value: number2 };
    default:
      return { kind: CommandTagKind.Copy, value: number2 };
  }
}

function knowncommandsGet(key: Bytes): KnownCommand | null {
  switch (key.length) {
    case 4:
      if (isText(key, "COPY")) return KnownCommand.Copy;
      if (isText(key, "MOVE")) return KnownCommand.Move;
      return null;
    case 5:
      if (isText(key, "FETCH")) return KnownCommand.Fetch;
      if (isText(key, "MERGE")) return KnownCommand.Merge;
      return null;
    case 6:
      if (isText(key, "DELETE")) return KnownCommand.Delete;
      if (isText(key, "INSERT")) return KnownCommand.Insert;
      if (isText(key, "SELECT")) return KnownCommand.Select;
      if (isText(key, "UPDATE")) return KnownCommand.Update;
      return null;
    default:
      return null;
  }
}
