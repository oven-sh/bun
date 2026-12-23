// Compiled into both halves of the bridge.

const Tag = {
  UNDEFINED: 0,
  NULL: 1,
  FALSE: 2,
  TRUE: 3,
  NUMBER: 4,
  STRING: 5,
  BIGINT: 6,
  SYMBOL: 7,
  HOST: 8,
  HOST_FUNCTION: 9,
  STATIC: 10,
  SHARED: 11,
  /** As HOST, and enough bytes have come since the last one that it is time to let go of unused objects. */
  HOST_LARGE: 12,
  /** An object that only an error message is going to mention, and 1 for an array or 2 and the name for a function. */
  SOME_OBJECT: 13,
  /** In an open program: the position of a built-in, and towards the engine also its path. */
  BUILTIN: 14,
  /** Behind the values from which the engine makes an object of its own. */
  END: 15,
  /** What the engine has just made and does not keep, so that static code can have a copy instead. A Gift follows. */
  GIFT: 31,
  /** A new object or array, and how many of the values behind it are for it. See `literalSender`. */
  RECORD: 40,
  LIST: 41,
};
const Gift = { LIST: 0, RECORD: 1, FULFILLED: 2, PROMISE: 3, BUFFER: 4, BYTES: 5, ARRAY_BUFFER: 6 };
/** What the engine says to the static program. */
const Op = {
  RETURN: 0,
  THROW: 1,
  JOB: 2,
  REJECTIONS: 3,
  RELEASE: 4,
  VARIABLE: 5,
  FAIL: 6,
  THEN: 7,
  CALL: 8,
  NEW: 9,
  PROTOTYPE: 10,
  FREEZE: 11,
  IS_CLOSED: 12,
  KEYS: 13,
  METHOD: 14,
  FLAGS: 15,
  GET: 16,
  SET: 17,
  DEFINE: 18,
  DELETE: 19,
  INSPECT: 20,
  NOW: 21,
  CONVERT: 22,
  ACCESSOR: 23,
  SOURCE: 24,
  RESTRICT: 25,
  DETACH: 26,
  /** These two follow the static prototypes. If that does not settle it, the reply is the first prototype that is the engine's. */
  LOOKUP: 27,
  STORE: 28,
  TRACE: 29,
  SWEEP: 30,
  TICK: 31,
  TIMER: 32,
  SETTLED: 33,
  FRAMES: 70,
  /** Which of the engine's classes an object would have, and what that would hold. */
  KIND: 50,
  CONTENTS: 51,
  LEND: 52,
  ANCHOR: 53,
  RENEW: 54,
  COPY: 55,
  JSON: 56,
  /** The prototype, and for each property of a copy its key, its flags, and its value or its two accessors. */
  DECORATIONS: 57,
  /** Reads or stores a data property of the object itself. See getOwn in engine.js. */
  OWN: 58,
  /** Whether a transfer has to leave a buffer attached. */
  STAYS: 59,
  /** The engine's code has changed a member of an object that static code has its own copy of. Takes the path of that. */
  MIRROR: 60,
};
/** The methods of the engine's arrays that static code runs itself. */
const Walk = { forEach: 1, map: 2, filter: 3, some: 4, every: 5, find: 6, findIndex: 7, reduce: 8 };
