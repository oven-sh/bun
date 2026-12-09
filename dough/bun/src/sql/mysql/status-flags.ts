"use on demand";

export const enum StatusFlag {
  SERVER_STATUS_IN_TRANS = 1,
  /** Indicates there are more result sets from this query */
  SERVER_MORE_RESULTS_EXISTS = 8,
}

export type StatusFlags = u16;

export function statusFlagsHas(self: StatusFlags, flag: StatusFlag): boolean {
  return (self & flag) !== 0;
}

export function statusFlagsFromInt(flags: u16): StatusFlags {
  return flags;
}
