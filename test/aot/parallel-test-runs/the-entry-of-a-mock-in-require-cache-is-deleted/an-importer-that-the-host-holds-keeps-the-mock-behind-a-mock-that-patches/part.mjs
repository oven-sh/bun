(globalThis.watched ??= { objects: [], names: [], keys: [], calls: {}, ran: {} }).ran.part =
  (globalThis.watched.ran.part ?? 0) + 1;
export const x = "real";
