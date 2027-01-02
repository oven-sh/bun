// The instructions of static_tier/evaluator.h, and the unit that collects those of a function.

// The operands in brackets are registers, those in capitals are plain numbers, and the others may also be constants.
// prettier-ignore
const [
  MOVE,          // [to] value
  FAR_CONSTANT,  // [to] LOW HIGH
  NEW_RECORD,    // [to] outer COUNT UNINITIALIZED
  COPY_RECORD,   // [record]
  LOAD,          // [to] [record] DEPTH POSITION
  STORE,         // value [record] DEPTH POSITION, which has to be initialized
  INITIALIZE,    // likewise, but it need not be
  BIND_THIS,     // likewise, but it must not be
  GLOBAL,        // [to] name
  LIST,          // [to] [first] COUNT
  PUSH,          // [list] value
  GIVEN,         // [to] FIRST: a list of the arguments. It has to come first
  OBJECT,        // [to] ROOM
  OBJECT_OF,     // [to] [first] names CACHE
  CLOSURE,       // [to] unit record
  GET,           // [to] object key
  GET_NAMED,     // [to] object name CACHE. The name is a constant
  GET_LENGTH,    // [to] object
  SET, SET_LOOSELY, // object key value
  SET_NAMED, SET_NAMED_LOOSELY, // object name value CACHE. Likewise
  DEFINE,        // object key value
  NONNULL,       // value
  CALL_0, , , , CALL_4, // [to] f this ...arguments
  CALL,          // [to] f this [first] COUNT
  APPLY,         // [to] f this [list]
  NEW,           // [to] f target [first] COUNT
  NEW_WITH_LIST, // [to] f target [list]
  JUMP,          // label
  IF, UNLESS, IF_NULLISH, IF_PRESENT, // value label
  IF_OWN,        // object key label. Unless the key is private, it only finds that of an ordinary object
  IF_IN_SCOPE,   // object name label
  IF_TYPE,       // OUTCOME value TYPE label
  IF_IDENTICAL, IF_SAME, , , , , , // OUTCOME a b label, for each comparison from SAME on
  VISIT,         // [position] label: notes where to go back to
  GO_BACK,       // [position]
  RETURN, THROW, // value
  CATCH,         // [to]
  ITERATE,       // [steps] iterable. The next register counts the steps
  STEP,          // [to] [steps] SKIPS label: jumps at the end
  CLOSE,         // [steps] HOW
  NEW_FRAME,     // [to] promise
  HAND,          // [frame] CAPTURE value
  SUSPEND,       // result [frame] KEPT: returns, and later goes on with two values behind the kept registers
  AWAIT,         // [frame] value isStep
  AWAITED,       // [to] [frame]
  NOT, TYPEOF, LOOSE_THIS, TO_KEY, TO_TEXT, TO_NUMERIC, INCREASE, DECREASE, NEGATE, TO_NUMBER, INVERT, // [to] value
  SAME,          // [to] a b, for each of the OPERATORS
] = Array(99).keys();
const OPERATORS = wordTable(..."=== == < <= > >= + - * / % & | ^ << >> >>> ** in instanceof".split(" "));
const COMPARISONS = OPERATORS[">="];
const numberOfOperator = text => (numberOnly(OPERATORS[text]) - 1) | 0;

const [RECEIVER, CALLEE, TARGET, OUTER_RECORD, FIRST_PARAMETER] = Array(5).keys();
const [FRAME_RESULT, FRAME_VALUE] = [1, 2];
/** As in static_tier/wording.h. */
const [PLAIN_SITE, CALL_SITE, TAIL_CALL_SITE, NEW_SITE, SPREAD_SITE, KEY_SITE, UPDATE_SITE, IMPLIED_SUPER_SITE] =
  Array(8).keys();
const MAX_OPERAND = 32767;
/** The first constant is undefined. */
const NOTHING = -1;
/** In place of the register for a result. */
const ANYWHERE = MAX_OPERAND + 1;

class Unit {
  constructor({ fn, parent }, from) {
    this.fn = fn;
    /** The scope that the function is made in. */
    this.outerScope = parent.parent;
    this.code = [];
    this.constants = [undefined];
    /** The position of each label. There is no label 0. */
    this.labels = [0];
    /** The positions that have a label until the unit is finished. */
    this.jumps = [];
    /** The registers in use, and the most that have been. */
    this.top = this.registers = 0;
    /** The label that an exception leads to, and for each change of that, the position and the label. */
    this.handler = 0;
    this.handlers = [];
    /** The bytes of the table, and the position and the start in the source of its last row. */
    this.quotes = [];
    this.quotedAt = 0;
    this.quotedFrom = from;
    /** The three numbers of each Bookmark of evaluator.h. */
    this.bookmarks = [];
    /** The innermost Exit. */
    this.exit = undefined;
    /** The registers of a coroutine's frame, and of its promise or its generator. */
    this.frame = this.owner = 0;
    /** Unless the function simply returns, the register for its result and the label that deals with that. */
    this.result = this.end = 0;
    /** The registers with a list of all arguments, and with that of a rest parameter. */
    this.given = this.rest = 0;
    /** In a script, the register with the value of the statements so far. */
    this.completion = 0;
  }
}
let unit;
/** As evaluator.h has it. */
let sharedSource;

function reserve(count) {
  const { top } = unit;
  need((unit.top = (top + count) | 0) <= MAX_OPERAND);
  unit.registers = $max(unit.registers, unit.top);
  return top;
}
const addWord = word => addTo(unit.code, word | 0);
function emit(op, a, b, c, d, e) {
  addWord(op);
  if (a !== undefined) addWord(a);
  if (b !== undefined) addWord(b);
  if (c !== undefined) addWord(c);
  if (d !== undefined) addWord(d);
  if (e !== undefined) addWord(e);
}
/** Of an instruction with a result. Returns the register of that. */
function give(op, to, b, c, d, e) {
  const register = to === ANYWHERE ? reserve(1) : to | 0;
  emit(op, register, b, c, d, e);
  return register;
}
/** An empty one of evaluator.h. Returns what it is given. */
function withCache(result) {
  emit(-1, -1, 0);
  return result;
}
const move = (to, from) => (to === from ? to : give(MOVE, to, from));

const RECENT_CONSTANTS = 16;
function positionOfConstant(value) {
  const { constants } = unit;
  let n = $max(constants.length - RECENT_CONSTANTS, 0);
  while (n < constants.length && !Object.is($at(constants, n), value)) n++;
  if (n === constants.length) $push(constants, value);
  return n;
}
const constantAt = n => (n < MAX_OPERAND ? ~n : give(FAR_CONSTANT, ANYWHERE, ~n & 0xffff, ~n >> 16));
const constant = value => (value === undefined ? NOTHING : constantAt(positionOfConstant(value)));
/** The names of members in the text. One string for each makes them quick to compare. */
const keys = new Map();
/** What an instruction takes as a name has to be the program's own string, if that has an equal one. */
function keyOfName(name) {
  const key = $c_key_slice(name, 0, name.length);
  return keys.getOrInsert(key, key);
}
function nameConstant(name) {
  const key = keyOfName(name);
  const n = positionOfConstant(key);
  unit.constants[n] = key;
  return constantAt(n);
}
/** Calls a function of support.js. */
function helper(f, a, b, c, d) {
  const count = +(a !== undefined) + +(b !== undefined) + +(c !== undefined) + +(d !== undefined);
  const register = give(CALL_0 + count, ANYWHERE, constant(f), NOTHING, a, b);
  if (c !== undefined) addWord(c);
  if (d !== undefined) addWord(d);
  return register;
}

function label() {
  addTo(unit.labels, 0);
  return (unit.labels.length - 1) | 0;
}
const place = target => void (unit.labels[target] = unit.code.length);
function jump(target, op, a, b, c) {
  emit(op, a, b, c);
  addTo(unit.jumps, unit.code.length);
  addWord(target);
  addWord(0);
}
const goTo = target => jump(target, JUMP);
function setHandler(target) {
  if (target === unit.handler) return;
  addTo(unit.handlers, unit.code.length);
  addTo(unit.handlers, (unit.handler = target));
}

/** Seven bits to a byte. */
function addNumber(bytes, number) {
  let rest = number >>> 0;
  for (; rest > 127; rest >>>= 7) addTo(bytes, (rest & 127) | 128);
  addTo(bytes, rest & 127);
}
const BYTES_PER_BOOKMARK = 256;
/** Says what part of the source an error of the next instructions is about. */
function quoteRange(from, to, site) {
  const { quotes, code, bookmarks } = unit;
  if (quotes.length >= (bookmarks.length / 3 + 1) * BYTES_PER_BOOKMARK) {
    // A search from the bookmark before must not go on.
    addNumber(quotes, MAX_WORDS);
    addTo(bookmarks, (unit.quotedAt = code.length));
    addTo(bookmarks, unit.quotedFrom);
    addTo(bookmarks, quotes.length);
  }
  const step = (from - unit.quotedFrom) | 0;
  addNumber(quotes, code.length - unit.quotedAt);
  addNumber(quotes, (step << 1) ^ (step >> 31));
  addNumber(quotes, 8 * (to - from) + site);
  [unit.quotedAt, unit.quotedFrom] = [code.length, from];
}
const quote = n => quoteRange(n.from, n.to, PLAIN_SITE);
const quoteNothing = site => quoteRange(unit.quotedFrom, unit.quotedFrom, site);

/** Of a Routine of evaluator.h, up to its code. */
const HEADER_WORDS = 15;
/** A position has to fit into a key of a stack trace. */
const MAX_WORDS = 2 ** 28;
/** `cleared` is how many registers from the first parameter on must not start with just anything. */
function finishUnit(n, form, length, parameters, cleared) {
  const { code, labels, constants, handlers, bookmarks, quotes } = unit;
  need(code.length < MAX_WORDS);
  for (const position of unit.jumps) {
    const distance = (labels[code[position]] - position) | 0;
    [code[position], code[position + 1]] = [distance, distance >> 16];
  }
  for (let k = 1; k < handlers.length; k += 2) handlers[k] = labels[handlers[k]] | 0;
  // They end with a row beyond the code.
  addNumber(quotes, code.length);

  const handlersAt = (2 * (HEADER_WORDS + code.length)) | 0;
  const bookmarksAt = (handlersAt + 4 * handlers.length) | 0;
  const quotesAt = (bookmarksAt + 4 * bookmarks.length) | 0;
  const bytes = new Uint8Array((quotesAt + quotes.length) >>> 0);
  let written = 0;
  const putByte = byte => void (bytes[written++] = byte & 255);
  const putWord = word => (putByte(word), putByte(word >> 8));
  const putWide = wide => (putWord(wide), putWord(wide >> 16));
  for (const wide of [n.from, n.to, handlersAt, bookmarksAt, quotesAt]) putWide(wide);
  for (const word of [form, length, parameters, cleared, unit.registers]) putWord(word);
  for (const word of code) putWord(word);
  for (const wide of handlers) putWide(wide);
  for (const wide of bookmarks) putWide(wide);
  for (const byte of quotes) putByte(byte);

  const made = [
    bytes,
    (sharedSource ??= [source, undefined, sourceName ? namedFile(utf8Of(sourceName)) : undefined]),
    n.text,
  ];
  $reserve(made, made.length + constants.length);
  for (let k = constants.length; k > 0; k--) $push(made, $at(constants, k - 1));
  return made;
}
