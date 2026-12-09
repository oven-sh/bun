"use on demand";
import type { Bytes } from "../../rust/bytes.ts";
import { numberIsFinite } from "../../rust/formatting.ts";
import { ThrownInvalidDate } from "../common/records.ts";
import { Bun__parseDateTimeString } from "../model/core/wtf.ts";

/** JS `Date.parse(buf)` with no VM, except that a date-time with no time zone reads as UTC. */
export function parseDate(buf: Bytes): number {
  "use inline";
  if (buf.length === 0) throw new ThrownInvalidDate(true);
  const ms = Bun__parseDateTimeString(buf, buf.length);
  if (numberIsFinite(+ms)) return ms;
  throw new ThrownInvalidDate(true);
}
