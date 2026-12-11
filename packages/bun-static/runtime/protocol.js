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
  /** An object that only an error message is going to mention, and whether it is an array. */
  SOME_OBJECT: 13,
};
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
};
