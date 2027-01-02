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
  /** A copy of a small chunk. See static_tier/stepping.h. */
  BYTES: 42,
  /** Only static_tier/borrowers.h writes this. */
  BORROWER: 43,
  /** Only static_tier/records.h writes this. */
  BARE: 44,
};
const Gift = {
  LIST: 0,
  RECORD: 1,
  FULFILLED: 2,
  PROMISE: 3,
  BUFFER: 4,
  BYTES: 5,
  ARRAY_BUFFER: 6,
  MORE: 7,
  DEEP: 8,
  STARTED: 9,
};
/**
 * What Op.COPY is to send: the members, all that a printer looks at, all of data that has no object twice, or all that the serializer looks at.
 * A wide tree is not much more than its widest parts. A small one, besides, has no more values than one portion of an array. It answers with what it has sent.
 */
const Copy = { SHALLOW: 1, PRINTED: 2, TREE: 3, SERIALIZED: 4, SMALL_TREE: 5, WIDE_TREE: 6 };
/** A shallow copy of an array has at most so many elements. A negated index in place of a Copy asks for the next ones. */
const COPIED_ELEMENTS = 2 ** 20;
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
  SWEEP: 30,
  TICK: 31,
  /** With -2, it only tells of a look for dropped data. See tell_of_look in static_tier/targets.h. */
  TIMER: 32,
  SETTLED: 33,
  FRAMES: 70,
  /** Which of the engine's classes an object would have, and what that would hold. */
  KIND: 50,
  CONTENTS: 51,
  /** Takes so many steps of an iterator. For an array, returns the first index of a range that is no hole. */
  SKIP: 59,
  LEND: 52,
  ANCHOR: 53,
  RENEW: 54,
  COPY: 55,
  JSON: 56,
  /** The prototype, and for each property of a copy its key, its flags, and its value or its two accessors. */
  DECORATIONS: 57,
  /** Reads or stores a data property of the object itself. See getOwn in engine.js. */
  OWN: 58,
  /** The engine's code has changed a member of MIRRORED. Takes the object or its path, the key, and the fields of the change. */
  MIRROR: 60,
  /** The object of a copy crosses again, which renews the copy. */
  ORIGINAL: 61,
  /** The engine is about to run code other than its own. */
  SHARE: 80,
  /** The engine's version of a built-in has changed, or its process.env has. */
  CHANGED: 81,
  CHANGED_VARIABLE: 82,
  /** What static code has at that place of a module. */
  OWN_VERSION: 83,
  /** The engine's code has changed a setting of a module. */
  REPEAT: 84,
  /** The engine has made a standard stream. */
  STREAM: 85,
  /** Static code has called the replacement of a function for timers, which calls the original. With a number, whether that names a static timer, or with true behind it, that it has been read. */
  PASS_TIMER: 86,
  /** A function of a module has been replaced, and will return objects of the engine's classes. */
  ACCEPT: 87,
  /** Other code has the engine's version of a module or a class, and is to hear of what the program does to its own. */
  PAIR: 88,
  /** The engine is about to make the namespace of a built-in module. Gives what has changed since the program has imported that. With a third value, it is for settleImports. */
  IMPORTED: 89,
  /** Other code has frozen or sealed a built-in, or has prevented its extension. Without the answers to the first two, whether the program has.
   * With a key behind them, they only concern that member. */
  FREEZE_BUILTIN: 90,
  /** Whether core-js has made a function pass for a built-in. */
  IS_POLYFILL: 91,
  /** As CALL, by Bun's server. If the result is a promise, the server asks for it with RESULT once the microtasks have run. */
  HANDLE: 92,
  RESULT: 93,
};
/** What a member was before such a change. */
const Former = { ABSENT: 0, LAZY: 1, ACCESSOR: 2, DATA: 3 };
/** These are added to that. The first is for a new value that the engine has made itself, the second if static code may have heard of it,
 * and the third for a new name of a built-in function, which either the engine or other code may have added. Static code cannot take one with the fourth.
 * With the last, AOT has locked the member, so only its attributes have changed. */
const Change = {
  IS_ORIGINAL: 4,
  IS_REPEATED: 8,
  IS_ALIAS: 16,
  IS_UNSEEN: 32,
  IS_UNSEEN_BY_LIBRARY: 64,
  IS_LOCKED: 128,
};
/** What the program has put into its version of an object of Op.PAIR. The last is another function of the system library. */
const Member = { CHANGED: 0, ORIGINAL: 1, OF_LIBRARY: 2 };
/** What static code has made of it. After the last, each tier has its own value again. */
const Taken = { NOT: 0, AS_GIVEN: 1, BACK: 2 };
const TIMER_NAMES = "setTimeout setInterval setImmediate clearTimeout clearInterval clearImmediate";
/**
 * Each tier has its own version of these objects, and a member that decides how to connect has to be the same in both.
 * A line has the paths of objects and then their keys. No keys stand for all.
 * A change has the fields of a descriptor, none for a deletion, or "setting" for what a setter is given.
 * With "isOriginal", the value is the one that the tier itself began with.
 */
const MIRRORED = `net: connect createConnection
net.Socket.prototype: connect emit blockList
net.Server.prototype: listen
tls: connect createSecureContext checkServerIdentity
tls.TLSSocket.prototype: connect emit _start
http: request get ClientRequest Agent
http.ClientRequest.prototype: onSocket emit
https: request get globalAgent Agent
_http_agent: globalAgent
_http_agent.Agent: defaultMaxSockets
_http_agent.Agent.prototype https.Agent.prototype: createConnection getName addRequest createSocket removeSocket keepSocketAlive reuseSocket
_http_agent.globalAgent https.globalAgent: createConnection getName addRequest createSocket removeSocket keepSocketAlive reuseSocket \
options protocol defaultPort keepAlive keepAliveMsecs maxSockets maxFreeSockets maxTotalSockets maxCachedSessions scheduling
_http_agent.globalAgent.options https.globalAgent.options:
http2: connect
dgram: createSocket
dns dns/promises: lookup lookupService resolve resolve4 resolve6`;
/** What is known of the hooks that are not in MIRRORED. See host_has_finding. */
const Hooks = { UNKNOWN: 0, ALL_IN_PROGRAM: 1, ALL_IN_BOTH: 2 };
/** The names that Bun's own functions have if they call one of the program's. As in system/mirrors.js. */
const WRAPS_FUNCTION = /^(bound|deprecated|timerified|runBound|runIntercepted)\b|Callbackified$/;
/** The pattern of system/identity.js. */
const COMPARES_TLS_SOCKET =
  "\\bTLSSocket\\b((?<=\\bconstructor\\s*[!=]==?\\s*([^\\s;,]{1,60}\\.)?TLSSocket)|\\s*[!=]==?\\s*[\\w$.?]*\\.constructor\\b|\\.prototype(\\.isPrototypeOf\\b|\\s*[!=]=|(?![\\w.[])(?<=([!=]=\\s*|isPrototypeOf\\.call\\()([^\\s;,]{1,60}\\.)?TLSSocket\\.prototype)))";
/** The methods of the engine's arrays that static code runs itself. */
const Walk = { forEach: 1, map: 2, filter: 3, some: 4, every: 5, find: 6, findIndex: 7, reduce: 8 };
/** What a URL or a query and its copy tell each other of. As in DOMURL.rs. The last two replace a long query. */
const TextChange = { WHOLE: 0, APPEND: 1, DELETE: 2, DELETE_PAIR: 3, SET: 4, SORT: 5, NO_PAIRS: 6, PAIR: 7 };
/** The key of the private symbol under which a function has the names of its results. */
const PROMISIFY_KEY = "%promisify customPromisifyArgs";
/** What a closed program answers to Op.FLAGS for an export: permanent data that seems writable, and yet takes no change. */
const EXPORT_FLAGS = 4 | 32;
