(globalThis.watched ??= { objects: [], names: [], keys: [], calls: {}, ran: {} }).ran.other =
  (globalThis.watched.ran.other ?? 0) + 1;
export const o = "real-o";
