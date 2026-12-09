// Made by tools/from-rust/bun.sh.
import type { Bytes } from "../rust/bytes.ts";
import { ReldatefmtStyle } from "./records-8.ts";
import {
  SuccessorsReldatefmtStyleFn,
  SuccessorsU32Fn,
  SuccessorsU8sFn,
  SuccessorsUResourceDataEntryFn,
  SuccessorsUsizeFn,
  UResourceDataEntry,
} from "./records-10.ts";

export function successorsNext_ReldatefmtStyleFn(successors: Pinned<SuccessorsReldatefmtStyleFn>): ReldatefmtStyle | null {
  "use inline";
  const old = successors.next;
  successors.next = null as ReldatefmtStyle | null;
  if (old === null) return null;
  successors.next = successors.succ(old);
  return old;
}

export function successorsNext_U32Fn(successors: Pinned<SuccessorsU32Fn>): u32 | null {
  "use inline";
  const old = successors.next;
  successors.next = null as u32 | null;
  if (old === null) return null;
  successors.next = successors.succ(old);
  return old;
}

export function successorsNext_U8sFn(successors: Pinned<SuccessorsU8sFn>): Bytes | null {
  "use inline";
  const old = successors.next;
  successors.next = null as Bytes | null;
  if (old === null) return null;
  successors.next = successors.succ(old);
  return old;
}

export function successorsNext_UResourceDataEntryFn(successors: Pinned<SuccessorsUResourceDataEntryFn>): Pinned<UResourceDataEntry> | null {
  "use inline";
  const old = successors.next;
  successors.next = null as Pinned<UResourceDataEntry> | null;
  if (old === null) return null;
  successors.next = successors.succ(old);
  return old;
}

export function successorsNext_UsizeFn(successors: Pinned<SuccessorsUsizeFn>): usize | null {
  "use inline";
  const old = successors.next;
  successors.next = null as usize | null;
  if (old === null) return null;
  successors.next = successors.succ(old);
  return old;
}
