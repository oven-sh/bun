"use dough";
// What the host asks of bridge.ts. The operands are on the stack from where it was in use up to, and the first gets the result.

export const enum Ask {
  /** See nucleus/bun.h. */
  CallAtOnce, Returned, Thrown,
  Key, Get, Set, Define, GetAt, SetAt, Has, Global, Imported, IsInstance, Call, Invoke, Apply, Construct, IsList,
  TextOf, NumberOf, Operate, Compare, Negate, Complement, WellKnown, AreSame, LooksAtThis, TakesAtMost,
  Peek, IsOrdinary, Inherits, DataOf, PutData, LengthIn, ItemAt, ReplaceItem, PushTo, PopFrom, Shorten, HasOwn, AfterKey, EndsAt, IsTable, Entries, NewTable, Enter, Clear, Replace, PutField, Pin, GiveUp, CanBeLent, EndLoans,
  KindOfTyped, BytesOf, Borrow, GiveBack, CanStay, Detach, TypedOf, SharerOf,
  NewClass, AddMethod, AddAccessor, AddStaticField, Declare, Error, KindOf,
  Later, NewPromise, IsPromise, Resolve, Reject, AwaitFor, NewIterator,
}

/** What `describe` says of a cell, in the lowest bits. The others have its number, or its length. */
export const enum Is {
  Narrow, Wide, Theirs, NewFunction, NewInstance, NewList, NewObject, NewRecord, Unsigned, Signed, Nothing,
}

/** What bridge.ts says of an object when it comes over. */
export const enum Trait {
  Function = 1,
  Symbol = 2,
  Pinned = 4,
}

/** So much of the heap is not used. */
export const UNUSED = 768 << 20;
export const SCRATCH = 65536;
/** The last bytes of it say whether that is so. */
export const HAS_CHANGED = SCRATCH - 1, HAS_FAILED = SCRATCH - 2, IS_WATCHING = SCRATCH - 3;
export const NOTED = 1 << 20;
export const SLOTS = 1 << 18;
/** So many items go over at a time. */
export const BATCH = 1024;
export const BUFFERS = 1 << 22;
