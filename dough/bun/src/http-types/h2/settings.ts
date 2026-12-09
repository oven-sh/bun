"use on demand";
import { bytesOf16, bytesOf32, fourBytes, listed, twoBytes } from "../../../rust/buf.ts";
import type { Bytes } from "../../../rust/bytes.ts";
import { reversed } from "../../../rust/formatting.ts";
import { piecesOf, swapped16, swapped32 } from "../../../rust/rare.ts";
import { pinned } from "../../../rust/vec.ts";
import { load16, load32, subarray } from "dough";
import { MAX_WINDOW_SIZE } from "./flow-control.ts";
import {
  ERROR_CODE_ENHANCE_YOUR_CALM,
  ERROR_CODE_FLOW_CONTROL_ERROR,
  ERROR_CODE_FRAME_SIZE_ERROR,
  ERROR_CODE_PROTOCOL_ERROR,
  type ErrorCode,
  FrameError,
  ThrownFrameError,
} from "./frame.ts";

export const DEFAULT_MAX_FRAME_SIZE: u32 = 0x4000;
const MAX_MAX_FRAME_SIZE: u32 = 0xffffff;

export const enum SettingId {
  HeaderTableSize = 1,
  EnablePush,
  MaxConcurrentStreams,
  InitialWindowSize,
  MaxFrameSize,
  MaxHeaderListSize,
  /** RFC 8441 §3 */
  EnableConnectProtocol = 8,
  /** RFC 9218 §2.1 */
  NoRfc7540Priorities,
}

/** `null` for an id outside the registry, which §6.5.2 says to ignore. */
export function settingIdFromU16(value: u16): SettingId | null {
  switch (value) {
    case 1:
      return SettingId.HeaderTableSize;
    case 2:
      return SettingId.EnablePush;
    case 3:
      return SettingId.MaxConcurrentStreams;
    case 4:
      return SettingId.InitialWindowSize;
    case 5:
      return SettingId.MaxFrameSize;
    case 6:
      return SettingId.MaxHeaderListSize;
    case 8:
      return SettingId.EnableConnectProtocol;
    case 9:
      return SettingId.NoRfc7540Priorities;
    default:
      return null;
  }
}

/** The connection error for a value outside its range (§6.5.2). */
function rangeError(id: u16, value: u32): ErrorCode | null {
  const settingId = settingIdFromU16(id);
  if (settingId === null) return null;
  switch (settingId) {
    case SettingId.EnablePush:
    case SettingId.EnableConnectProtocol:
    case SettingId.NoRfc7540Priorities:
      if (value > 1) return ERROR_CODE_PROTOCOL_ERROR;
      break;
    case SettingId.InitialWindowSize:
      if (value > MAX_WINDOW_SIZE) return ERROR_CODE_FLOW_CONTROL_ERROR;
      break;
    case SettingId.MaxFrameSize:
      if (!(value >= DEFAULT_MAX_FRAME_SIZE && value <= MAX_MAX_FRAME_SIZE)) return ERROR_CODE_PROTOCOL_ERROR;
      break;
  }
  return null;
}

export function entry(id: u16, value: u32): Bytes {
  const [i0, i1]: Bytes = reversed(bytesOf16(id));
  const [v, v2, v3, v4]: Bytes = reversed(bytesOf32(value));
  return listed([i0, i1, v, v2, v3, v4]);
}

/** The `(id, value)` entries of a SETTINGS payload, in wire order. Every value is in range. */
export class Entries implements Value {
  constructor(public value: Lasting<Bytes[]>) {}

  copy(): Entries {
    return new Entries(this.value);
  }

  static parse(payload: Bytes, maxEntries: usize): Pinned<Entries> {
    const length = payload.length;
    const count = Math.trunc(length / 6);
    const rest = payload.subarray(length - (length % 6));
    if (rest.length !== 0)
      throw new ThrownFrameError(FrameError.connection(ERROR_CODE_FRAME_SIZE_ERROR, "SETTINGS length is not a multiple of 6"));
    if (count > maxEntries)
      throw new ThrownFrameError(FrameError.connection(ERROR_CODE_ENHANCE_YOUR_CALM, "SETTINGS: too many settings entries"));
    const entries = pinned(new Entries(piecesOf(payload, 0, count, 6)));
    const unchecked = pinned(entries.copy());
    let code: u32 | null = null;
    for (let next = unchecked.next(); next !== null; next = unchecked.next()) {
      const error = rangeError(next[0], next[1]);
      if (error !== null) {
        code = error;
        break;
      }
    }
    if (code !== null) throw new ThrownFrameError(FrameError.connection(code, "SETTINGS value out of range"));
    return entries.copy();
  }

  next(this: Pinned<Entries>): [u16, u32] | null {
    if (this.value.length === 0) return null;
    const [i0, i1, v, v2, v3, v4] = this.value[0];
    const rest = subarray(this.value, 1);
    this.value = rest;
    return [swapped16(load16(twoBytes(i0, i1), 0)), swapped32(load32(fourBytes(v, v2, v3, v4), 0))];
  }
}
