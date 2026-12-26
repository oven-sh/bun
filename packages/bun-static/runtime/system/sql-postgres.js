// What src/js/internal/sql/postgres.ts gets from PostgresSQLConnection.rs, PostgresSQLQuery.rs, PostgresRequest.rs and CopyStream.rs,
// over sql_jsc/static_tier/postgres.rs. The steps come in the same order.
const { callBack, invalidArgument, outOfMemory } = require("./databases");
const {
  STARTING,
  READY,
  CLOSED,
  RAW,
  Connection,
  Request,
  keysOf,
  settingsOf,
  sqlError,
} = require("./sql-connections");
const {
  LIST,
  TEXT,
  DATE,
  BYTES,
  INTEGERS,
  NUMBER,
  BOOLEAN,
  OTHER,
  bytesOf,
  hasToString,
  isoTextOf,
  jsonOf,
  kindOf,
  timeOf,
} = require("./sql-values");

const NONE = -1;
/** The events of a read. */
const [FAILED, TLS_REPLY, OUTPUT, KEY, NOTIFICATION, PARAMETERS, COLUMNS, UNDECODABLE] = [0, 1, 2, 3, 4, 5, 6, 7];
const [RESULT, READY_FOR_QUERY, RETRY, REFUSED, COPY, COPY_DATA, COPY_DONE] = [8, 9, 10, 11, 12, 13, 14];
/** The bits below the slot of a request that has ended, and of the one to be written next. */
const [IS_REJECTED, KEEPS_ERROR] = [1, 2];
const [HAS_FAILED, BINDS] = [1, 2];
/** Those of postgresStage and postgresStatus. */
const [IS_AWAITED, IS_RUNNING, IS_CANCELLING] = [1, 2, 4];
const [IN_TRANSACTION, IN_SASL] = [1, 2];
const [UNQUEUED, MAY_RUN] = [1, 3];
/** How postgresBind writes a parameter. */
const [AS_NULL, AS_TEXT, AS_BYTES, AS_BOOL, AS_INT4, AS_FLOAT8, AS_TIME] = [0, 1, 2, 3, 4, 5, 6];
const [UNSPECIFIED, BOOL, BYTEA, INT8, INT4, TEXT_TYPE, FLOAT8, NUMERIC, ANY_TYPE] = [
  0, 16, 17, 20, 23, 25, 701, 1700, 0xffff,
];
const [JSON_TYPE, JSONB, TIME, TIMETZ, TIMESTAMP, TIMESTAMPTZ] = [114, 3802, 1083, 1266, 1114, 1184];
const [DISABLE, PREFER, REQUIRE] = [0, 1, 2];
const [NO_STREAM, READABLE, READABLE_OPEN, WRITABLE, WRITABLE_OPEN] = [0, 1, 2, 3, 4];
/** Messages to the server. */
const [SYNC, DONE, DATA, FAIL] = [83, 99, 100, 102];
const [MAX_PARAMETERS, MAX_PIPELINE_SIZE, CANCEL_TIMEOUT] = [0xffff, 0xffff, 5000];

const CANCELLED_ON_THE_WIRE = "The server has received the query and may still run it. Its result is discarded.";
const NOT_DECODED =
  "The query may have run on the server. The client could not decode a value in its result. Cast that column to text, or use .raw().";
const NEEDS_STREAM = "COPY ... FROM STDIN needs query.writable() and COPY ... TO STDOUT needs query.readable()";
const TOO_MANY =
  "query has too many parameters - the PostgreSQL wire protocol supports a maximum of 65535 parameters per query. Try reducing your batch size.";
const FEWER =
  "Reduce the number of rows in your batch insert so that total_rows * columns_per_row does not exceed 65535.";

let onResolve, onReject, arrayLiteral;

const errorOf = list => sqlError("PostgresError", list);
const failure = (code, message, hint) => errorOf([message, "ERR_POSTGRES_" + code, ...(hint ? ["hint", hint] : [])]);
const cancelled = hint => failure("QUERY_CANCELLED", "Query cancelled", hint);
const isInt32 = x => typeof x === "number" && Object.is(x | 0, x);
const isJSON = type => type === JSON_TYPE || type === JSONB;

/** What Parse declares for it. */
function typeOf(x) {
  if (typeof x === "string") return UNSPECIFIED;
  if (typeof x === "number") return isInt32(x) ? INT4 : x && Number.isSafeInteger(x) ? INT8 : FLOAT8;
  if (typeof x === "boolean") return BOOL;
  if (typeof x === "bigint") return BigInt.asIntN(64, x) === x ? INT8 : NUMERIC;
  if (x == null) return ANY_TYPE;
  const kind = kindOf(x);
  if (kind === NUMBER || kind === BOOLEAN)
    throw invalidArgument(
      `${kind === NUMBER ? "Number" : "Boolean"} object is ambiguous and cannot be used as a PostgreSQL type`,
    );
  if (kind === OTHER && ($prelude.partsOfProxy(x) || !(x instanceof URL)))
    throw invalidArgument("Unknown object is not a valid PostgreSQL type");
  return kind === BYTES ? BYTEA : UNSPECIFIED;
}
/** Whether the type of the parameter decides what is sent. */
function dependsOnType(x) {
  if (!$isObject(x)) return false;
  const kind = kindOf(x);
  return kind === LIST || kind === INTEGERS || (kind !== TEXT && kind !== DATE && kind !== BYTES && hasToString(x));
}
/** The text that takes its place, unless it can be sent without running any code. */
function textFor(x, type, index, isPrepared) {
  if (x == null) return;
  const kind = $isObject(x) ? kindOf(x) : undefined;
  if (typeof x === "string" || kind === TEXT) return isPrepared && isJSON(type) ? jsonOf(x) : kind && `${x}`;
  if (type === BYTEA) {
    if (kind === BYTES || kind === INTEGERS) return;
    throw invalidArgument(
      `Query parameter $${index + 1} of type bytea must be a Buffer, TypedArray, ArrayBuffer or string. Received ${require("./wording").typeText(x)}`,
    );
  }
  if (kind === undefined || kind === DATE) return;
  if (isJSON(type)) return jsonOf(x);
  if (kind !== LIST && kind !== INTEGERS) return hasToString(x) ? `${x}` : jsonOf(x);
  const form = $sys.postgresArrayForm(type);
  return form === NONE ? `${x}` : arrayLiteral(x, form);
}
function textOfDate(date, type) {
  if (Number.isNaN(timeOf(date))) return "Invalid Date";
  const text = isoTextOf(date);
  return isJSON(type) ? `"${text}"` : type === TIME || type === TIMETZ ? text.replace("T", " ") : text;
}
/** Adds how it is written, and the number, the text or the bytes for that. */
function encode(x, type, encoded) {
  let how = AS_TEXT;
  if (x == null) how = AS_NULL;
  else if (type === INT4 && isInt32(x)) how = AS_INT4;
  else if (type === FLOAT8 && typeof x === "number") how = AS_FLOAT8;
  else if (type === BOOL && typeof x === "boolean") ((how = AS_BOOL), (x = +x));
  else if (typeof x === "object") {
    const kind = kindOf(x);
    if (type === BYTEA && (kind === BYTES || kind === INTEGERS)) how = AS_BYTES;
    else if (kind !== DATE) x = `${x}`;
    else if ((type !== TIMESTAMP && type !== TIMESTAMPTZ) || Number.isNaN(timeOf(x))) x = textOfDate(x, type);
    else ((how = AS_TIME), (x = timeOf(x)));
  } else x = `${x}`;
  ($arrayPush(encoded, how), $arrayPush(encoded, how === AS_BYTES ? bytesOf(x) : x));
}

/** Whether the first keyword is COPY. Comments nest. */
function startsWithCopy(text) {
  let at = 0;
  for (let depth = 0; at < text.length;) {
    const c = text.charCodeAt(at);
    if (c === 47 && text[at + 1] === "*") (depth++, (at += 2));
    else if (depth) c === 42 && text[at + 1] === "/" ? (depth--, (at += 2)) : at++;
    else if (c === 32 || c === 59 || (c >= 9 && c <= 13)) at++;
    else if (c === 45 && text[at + 1] === "-") while (at < text.length && text[at] !== "\n" && text[at] !== "\r") at++;
    else return (c | 32) === 99 && /^copy(?![\w$\x80-\uffff])/i.test(text.slice(at, at + 5));
  }
  return false;
}

const MAX_LISTED_TYPES = 32;
const compact = types =>
  types.length <= MAX_LISTED_TYPES
    ? types
    : types.some(type => type >= 2 ** 16)
      ? new Uint32Array(types)
      : new Uint16Array(types);

class Statement {
  described = [];
  /** The name, the type, the table and the number of each column. */
  fields = [];
  #keys;
  description = undefined;
  /** A list of what the program has thrown at the name of a column. */
  thrown = undefined;
  late = undefined;

  /** "declared" is as postgresEnqueue takes it. */
  constructor(key, declared) {
    this.isNamed = key !== NONE;
    this.declared = declared;
  }
  setFields(fields) {
    this.late = undefined;
    this.fields = fields;
    this.#keys = this.description = undefined;
  }
  get keys() {
    return (this.#keys ??= keysOf(this.fields, 4));
  }
  /** The server's once it has described the statement. A value too many goes as text, and the server complains. */
  typeAt(n) {
    const { described, declared } = this;
    if (described.length) return n < described.length ? described[n] : TEXT_TYPE;
    const type = 2 * n < declared.length ? declared[2 * n] | (declared[2 * n + 1] << 8) : TEXT_TYPE;
    return type === ANY_TYPE ? UNSPECIFIED : type;
  }
}
/** A description is rarely read. Until then, the text of the query only lasts as long as a result does. */
class LateDescription {
  #description;
  #describer;

  describer(string, types, fields) {
    let describe = this.#describer?.deref();
    if (!describe)
      this.#describer = new WeakRef((describe = () => (this.#description ??= descriptionOf(string, types, fields))));
    return describe;
  }
}
function descriptionOf(string, types, fields) {
  const columns = [];
  for (let n = 0; n < fields.length; n += 4)
    $arrayPush(columns, { name: fields[n], type: fields[n + 1], table: fields[n + 2], number: fields[n + 3] });
  return { string, types: [...types], columns };
}

class PostgresSQLConnection extends Connection {
  onnotification = undefined;
  /** By their slots. */
  #requests = [];
  #freeSlots = [];
  /** The named ones, by their keys. */
  #statements = new Map();
  #isAnnounced = false;
  #isAdvancing = false;
  #staysAlive = false;
  /** What postgresStatus said before it failed. */
  #lastStatus = 0;
  /** The CancelRequest for this connection. */
  #key;
  #hasCancelled = false;
  #isCancelling = false;
  /** Of a connection that only carries a CancelRequest: { connection, request, isSent }. */
  #errand;
  /** What COPY has sent in this read. */
  #copied;
  #isPaused = false;

  constructor(id, settings, namesStatements, errand) {
    super(id, settings);
    this.namesStatements = namesStatements;
    this.#errand = errand;
  }
  error(code, message) {
    return failure(code, message);
  }
  get stage() {
    return this.phase === STARTING ? " (sent startup message, but never received response)" : "";
  }
  get hasRequests() {
    return this.#requests.length > this.#freeSlots.length || this.#isCancelling;
  }
  get canFlush() {
    return this.phase === READY && !this.hasBackpressure && this.hasOutput;
  }
  get #status() {
    return $sys.postgresStatus(this.id) ?? this.#lastStatus;
  }
  get inTransaction() {
    return !!(this.#status & IN_TRANSACTION);
  }
  get sasl() {
    return !!(this.#status & IN_SASL);
  }
  ref() {
    this.keepAlive((this.#staysAlive = true));
  }
  hold() {
    this.isCheckedOut = true;
    if (this.phase === READY) this.resetTimeout();
  }
  unhold() {
    this.isCheckedOut = false;
    if (this.phase === READY) this.resetTimeout();
    this.retireIfIdle();
  }
  /** What a paused COPY waits for is in this process. */
  #updateHold() {
    if (this.phase !== READY) return;
    this.keepAlive(
      this.#staysAlive || (!this.#isPaused && (this.hasRequests || this.hasOutput || this.hasBackpressure)),
    );
  }

  open() {
    if (this.settings.sslMode === DISABLE) return this.onSecure();
    $sys.postgresAskForTLS(this.id);
    ((this.hasOutput = true), this.send());
  }
  /** Or as secure as it gets. */
  onSecure() {
    this.beginLifetime();
    const errand = this.#errand;
    if (!errand) this.resetTimeout();
    // The backend may have gone on to another request.
    else if (errand.connection.phase === READY && !(errand.request.stage & IS_RUNNING)) return this.close();
    const error = $sys.postgresStart(this.id, errand?.connection.#key);
    if (error) return this.fail(errorOf(error[0]));
    ((this.phase = STARTING), (this.hasOutput = true), this.drain());
  }
  onWritable() {
    this.drain();
    const request = !this.hasBackpressure && this.#copying(WRITABLE_OPEN);
    if (request) callBack(request.onCopy);
  }
  drain() {
    const hadRequests = this.hasRequests;
    this.send();
    if (!this.hasBackpressure) (this.#advance(), this.send());
    if (this.hasRequests) return;
    if (hadRequests) this.resetTimeout();
    this.#updateHold();
  }
  sayGoodbye() {
    if (this.#errand) this.#errand.isSent = this.phase === STARTING && !this.hasBackpressure;
  }
  rejectAll(error) {
    for (let ended; (ended = $sys.postgresRemove(this.id, NONE)) >= 0;) this.#endRejected(ended, [error]);
    this.#lastStatus = this.#status;
    this.#errand?.connection.#onErrandDone(this.#errand);
  }

  /** Returns false if the text is too long. */
  enqueue(request, types, describesFirst) {
    const slot = this.#freeSlots.at(-1) ?? this.#requests.length;
    const key = $sys.postgresEnqueue(this.id, slot, request.query, types, request.isSimple, describesFirst);
    if (key === undefined) return false;
    this.#freeSlots.pop();
    this.#requests[(request.slot = slot)] = request;
    request.connection = this;
    request.statement = this.#statementAt(key, types);
    (this.#advance(), this.resetTimeout(), this.flush(), this.#updateHold());
    return true;
  }
  #statementAt(key, declared) {
    let statement = this.#statements.get(key);
    if (!statement && (statement = new Statement(key, declared)).isNamed) this.#statements.set(key, statement);
    return statement;
  }
  /** For one that the natives have taken out of the queue. */
  #takeOut(slot) {
    const request = this.#requests[slot];
    this.#requests[slot] = request.connection = request.statement = undefined;
    return ($arrayPush(this.#freeSlots, slot), request);
  }
  /** The error that the server has ended it with comes before the one in the list. */
  #endRejected(ended, errors) {
    const request = this.#takeOut(ended >> 2);
    if (ended & KEEPS_ERROR) request.reject(request.keptError);
    else if (errors) request.reject(errors[0]);
  }
  #rejectUnwritten(request, errors) {
    const ended = request.connection && $sys.postgresRemove(this.id, request.slot);
    if (ended >= 0) this.#endRejected(ended, errors);
  }
  /** It keeps its place until the server has answered. */
  #rejectInFlight(request, error) {
    if (request.connection && $sys.postgresReject(this.id, request.slot)) request.reject(error);
  }

  get #canWrite() {
    return this.phase === READY && !this.hasBackpressure;
  }
  /** A query that the program starts meanwhile is written by the call that is running. */
  #advance() {
    if (this.#isAdvancing || !this.hasRequests) return;
    this.#isAdvancing = true;
    try {
      for (let next; this.#canWrite && (next = $sys.postgresNext(this.id)) >= 0;) this.#write(next);
    } finally {
      this.#isAdvancing = false;
    }
  }
  /** Returns whether the program may have run, or has thrown. */
  #stage(request) {
    const { values, statement } = request;
    let hasReplaced = false;
    ((request.isStaged = true), this.flush());
    try {
      for (let n = 0, { length } = values; n < length; n++) {
        const text = textFor(values[n], statement.typeAt(n), n, statement.isNamed);
        if (text !== undefined) ((values[n] = text), (hasReplaced = true));
      }
    } catch (error) {
      return (this.#rejectUnwritten(request, [error]), true);
    }
    return hasReplaced;
  }
  #write(next) {
    const { id } = this;
    const request = this.#requests[next >> 2];
    const { values, statement } = request;
    if (next & HAS_FAILED) {
      const error = $sys.postgresFailure(id);
      return this.#rejectUnwritten(request, error && (statement.thrown ?? [errorOf(error[0])]));
    }
    const encoded = [];
    if (next & BINDS && values.length) {
      if (!request.isStaged && this.#stage(request)) return;
      try {
        for (let n = 0, { length } = values; n < length; n++) encode(values[n], statement.typeAt(n), encoded);
      } catch (error) {
        return this.fail(error);
      }
      // The program may have run, for bytes that a retry sends as text.
      if (!request.connection || !this.#canWrite || $sys.postgresNext(id) !== next) return;
    }
    const closed = $sys.postgresBegin(id, request.mode === RAW);
    if (closed) for (const key of closed) this.#statements.delete(key);
    for (let n = 0; n < encoded.length; n += 2) {
      const how = encoded[n];
      const x = encoded[n + 1];
      if ((how > AS_BYTES ? $sys.postgresBind(id, how, x) : $sys.postgresBind(id, how, 0, x)) === undefined)
        return this.fail(outOfMemory());
    }
    const error = $sys.postgresEnd(id);
    error ? this.fail(errorOf(error[0])) : (this.hasOutput = true);
  }

  onData(bytes) {
    // A server answers a CancelRequest by hanging up.
    if (this.#errand && this.phase === STARTING) return this.close();
    this.isReading = true;
    for (let event; this.phase !== CLOSED && (event = $sys.postgresRead(this.id, this.secure?.id, bytes)) !== NONE;) {
      bytes = undefined;
      typeof event === "number" ? this.#onRows(this.#requests[event]) : this.#handle(event);
    }
    this.#stopCancelledHead();
    if (!this.#deliverCopied()) this.setReading(false);
    // Only now, so that the pool hears of nothing but a failure later in the same read.
    if (this.phase === READY && !this.#isAnnounced)
      ((this.#isAnnounced = true), callBack(this.settings.onConnect, undefined, null, this));
    this.isReading = false;
    this.#updateHold();
    if (this.phase === READY) this.resetTimeout();
  }
  #handle(event) {
    const first = event[0];
    switch (event[event.length - 1]) {
      case RESULT:
        return this.#requests[first].resolve(event[1], event[2]);
      case READY_FOR_QUERY:
        return this.#onReady(event[1]);
      case FAILED:
        return this.fail(errorOf(first));
      case TLS_REPLY:
        return first ? this.startTLS() : this.onSecure();
      case OUTPUT:
        return ((this.hasOutput = true), this.send());
      case KEY:
        return void (this.#key = first);
      case NOTIFICATION:
        return event[2] && this.onnotification && callBack(this.onnotification, undefined, first, event[1]);
      case PARAMETERS:
        return void (this.#requests[first].statement.described = compact(event[1]));
      case COLUMNS:
        return this.#onColumns(this.#requests[first], event[1]);
      case UNDECODABLE:
        return this.#rejectInFlight(this.#requests[first], errorOf([...event[1], "hint", NOT_DECODED]));
      case RETRY: {
        const request = this.#requests[event[1]];
        request.statement = this.#statementAt(event[2], request.statement.declared);
        return event[3] && this.#rejectInFlight(request, cancelled());
      }
      case REFUSED:
        if (event[3]) this.#requests[event[1]].keptError = errorOf(first);
        return event[4] && this.#statements.delete(event[2]);
      case COPY:
        return this.#onCopy(this.#requests[first], event[1], event[2]);
      case COPY_DATA:
        return this.#copying(READABLE_OPEN) && (this.#copied ??= []).push(first);
      case COPY_DONE: {
        this.#deliverCopied();
        const request = this.#copying(READABLE_OPEN);
        if (request) request.stream = READABLE;
      }
    }
  }
  #onRows(request) {
    try {
      request.readRows(this.id, request.statement);
    } catch (error) {
      this.#rejectInFlight(request, error);
    }
  }
  #onReady(ended) {
    this.phase = READY;
    if (ended !== NONE) ended & IS_REJECTED ? this.#endRejected(ended) : this.#takeOut(ended >> 2).finish();
    (this.#advance(), this.retireIfIdle(), this.flush());
  }
  #onColumns(request, fields) {
    const { statement } = request;
    try {
      for (let n = 0; this.settings.transform && n < fields.length; n += 4) {
        fields[n] = this.renamed(fields[n]);
        if (this.phase !== READY) return;
      }
      statement.setFields(fields);
    } catch (error) {
      statement.thrown = [error];
      $sys.postgresDiscard(this.id);
      this.#rejectInFlight(request, error);
    }
  }

  cancel(request) {
    if (!(request.stage & IS_AWAITED)) return;
    this.#hasCancelled = true;
    // A backend that waits for room in a socket ignores a CancelRequest.
    if (request.isCopying(READABLE_OPEN)) (this.setReading(true), this.#rejectInFlight(request, cancelled()));
    const outcome = request.connection && $sys.postgresCancel(this.id, request.slot);
    if (outcome === UNQUEUED) {
      this.#takeOut(request.slot).reject(cancelled());
      (this.#advance(), this.resetTimeout(), this.flush(), this.#updateHold(), this.retireIfIdle());
    } else if (outcome) {
      this.#stopCancelledHead();
      // The backend answers the request that it is asked to stop with an error.
      if (outcome === MAY_RUN && request.stage & IS_CANCELLING) return;
      this.#rejectInFlight(request, cancelled(outcome === MAY_RUN && CANCELLED_ON_THE_WIRE));
    }
  }
  /** A CancelRequest travels on a connection of its own. */
  #stopCancelledHead() {
    if (!this.#hasCancelled || !this.#key || this.phase === CLOSED) return;
    const slot = $sys.postgresToStop(this.id);
    if (slot === NONE) return;
    const { path, tls, sslMode, connectionTimeout } = this.settings;
    // The name may lead to another server by now.
    const peer = path ? [] : $sys.socketName(this.channel.fd, true);
    if (!Array.isArray(peer)) return;
    const settings = {
      __proto__: null,
      host: peer[0],
      port: peer[2],
      path,
      tls,
      // Encrypted exactly if this is.
      sslMode: !this.secure ? DISABLE : sslMode === PREFER ? REQUIRE : sslMode,
      connectionTimeout: Math.min(connectionTimeout || CANCEL_TIMEOUT, CANCEL_TIMEOUT),
    };
    const id = $sys.postgresOpen("", "", "", "", "", path, settings.sslMode);
    const errand = { connection: this, request: this.#requests[slot], isSent: false };
    new PostgresSQLConnection(id, settings, false, errand).dial();
    $sys.postgresNoteCancel(this.id, (this.#isCancelling = true));
  }
  #onErrandDone({ request, isSent }) {
    $sys.postgresNoteCancel(this.id, (this.#isCancelling = false));
    if (this.phase !== READY) return;
    if (!isSent && request.stage & IS_RUNNING) this.#rejectInFlight(request, cancelled(CANCELLED_ON_THE_WIRE));
    (this.#stopCancelledHead(), this.drain(), this.resetTimeout(), this.#updateHold(), this.retireIfIdle());
  }

  /** The head, if its stream is in this state. */
  #copying(state) {
    const slot = $sys.postgresHead(this.id);
    return slot >= 0 && this.#requests[slot].stream === state && this.#requests[slot];
  }
  #onCopy(request, isSimple, isWritable) {
    if (isSimple && this.#copying(isWritable ? WRITABLE : READABLE)) {
      request.stream = isWritable ? WRITABLE_OPEN : READABLE_OPEN;
      return callBack(request.onCopy);
    }
    if (isWritable) {
      this.addMessage(FAIL, "no source stream");
      // The server has ignored the Sync of the batch.
      if (!isSimple) this.addMessage(SYNC);
      this.send();
    }
    this.#rejectInFlight(request, failure("COPY_NOT_SUPPORTED", NEEDS_STREAM));
  }
  /** Returns the length of the output. */
  addMessage(kind, body) {
    const size = $sys.postgresSend(this.id, kind, body);
    size >= 0 ? (this.hasOutput = true) : this.fail(outOfMemory());
    return size;
  }
  /** Returns whether the stream wants more. */
  #deliverCopied() {
    const chunks = this.#copied;
    this.#copied = undefined;
    const request = chunks && this.#copying(READABLE_OPEN);
    if (!request) return true;
    const { buffer, byteOffset, length } = chunks.length > 1 ? Buffer.concat(chunks) : chunks[0];
    const chunk = new Uint8Array(buffer, byteOffset, length);
    return callBack(request.onCopy, undefined, chunk) !== false;
  }
  setReading(isReading) {
    if (this.#isPaused !== isReading) return;
    this.channel.pause((this.#isPaused = !isReading));
    this.#updateHold();
  }
}

class PostgresSQLQuery extends Request {
  #isNew = true;
  /** These three, while it is in the queue. */
  connection = undefined;
  slot = NONE;
  statement = undefined;
  /** Whether its values have been replaced by their texts, which would pass for strings. */
  isStaged = false;
  /** What the server has answered, until it is ready for the next. */
  keptError = undefined;
  stream = NO_STREAM;
  onCopy = undefined;

  get stage() {
    return this.connection ? $sys.postgresStage(this.connection.id, this.slot) : 0;
  }
  run(connection, target) {
    if (!(connection instanceof PostgresSQLConnection))
      throw invalidArgument("connection must be an instance of PostgresSQLConnection");
    if (!$isObject(target)) throw invalidArgument("Expected query to be a Query for 'run'.");
    // The values may run code, so they come before any look at the connection.
    const { values } = this;
    const count = this.isSimple ? 0 : values.length;
    let types = new Uint8Array(2 * count);
    for (let n = 0; n < count; n++) {
      const type = typeOf(values[n]);
      ((types[2 * n] = type), (types[2 * n + 1] = type >> 8));
    }
    let describesFirst = connection.namesStatements && count > 0;
    for (let n = 0; !describesFirst && n < count; n++) describesFirst = dependsOnType(values[n]);
    // What is written behind a COPY is its data, and nothing is written behind a simple query.
    if (!this.isSimple && (this.isSimple = startsWithCopy(this.query))) types = new Uint8Array(0);
    if (types.length > 2 * MAX_PARAMETERS) throw failure("TOO_MANY_PARAMETERS", TOO_MANY, FEWER);
    if (!this.#isNew) throw cancelled();
    if (connection.phase === CLOSED) throw failure("CONNECTION_CLOSED", "Connection closed");
    ((this.#isNew = false), (this.target = target));
    if (!connection.enqueue(this, types, describesFirst)) throw outOfMemory();
  }
  cancel() {
    this.#isNew = false;
    this.connection?.cancel(this);
  }

  #describe() {
    const { query, statement } = this;
    const { described, fields } = statement;
    // With many parameters, it would be the largest part of the statement.
    if (statement.isNamed && described.length > MAX_LISTED_TYPES)
      return this.describeLater((statement.late ??= new LateDescription()).describer(query, described, fields));
    if (statement.isNamed) return (statement.description ??= descriptionOf(query, described, fields));
    // A command without rows describes none.
    ((statement.described = []), statement.setFields([]));
    return this.describeLater(() => descriptionOf(query, described, fields));
  }
  resolve(tag, count) {
    const { target, rows } = this;
    const description = this.#describe();
    this.rows = undefined;
    if (target) callBack(onResolve, this, target, rows, tag, count, false, description);
  }
  finish() {
    const { target, rows } = this;
    this.target = this.rows = undefined;
    if (target) callBack(onResolve, this, target, rows, "", 0, true, null);
    ((this.rows = undefined), (this.values = []), (this.query = ""));
  }
  reject(error) {
    const { target } = this;
    this.target = undefined;
    if (target) callBack(onReject, this, target, error);
  }

  isCopying(state) {
    return this.stream === state && (this.stage & (IS_AWAITED | IS_RUNNING)) === (IS_AWAITED | IS_RUNNING);
  }
  setCopy(callback, isWritable) {
    this.onCopy = callback;
    this.stream = typeof callback !== "function" ? NO_STREAM : isWritable ? WRITABLE : READABLE;
  }
  /** Returns false if the socket is full. The callback says when it has drained. */
  copyWrite(chunk) {
    const kind = typeof chunk === "object" && chunk ? kindOf(chunk) : undefined;
    if (kind === BYTES || kind === INTEGERS) chunk = bytesOf(chunk);
    else if (kind === TEXT) chunk = `${chunk}`;
    else if (typeof chunk !== "string")
      throw invalidArgument(
        `The "chunk" argument must be one of type string, TypedArray, DataView, or ArrayBuffer. Received ${require("./wording").typeText(chunk)}`,
      );
    if (!this.isCopying(WRITABLE_OPEN)) return true;
    const { connection } = this;
    connection.addMessage(DATA, chunk) < MAX_PIPELINE_SIZE ? connection.flush() : connection.send();
    return !connection.hasBackpressure;
  }
  #endCopy(kind, body) {
    if (!this.isCopying(WRITABLE_OPEN)) return;
    const { connection } = this;
    this.stream = NO_STREAM;
    (connection.addMessage(kind, body), connection.send());
  }
  copyDone() {
    this.#endCopy(DONE);
  }
  copyFail(message) {
    this.#endCopy(FAIL, `${message}`);
  }
  copyResume() {
    if (this.isCopying(READABLE_OPEN)) this.connection.setReading(true);
  }
}
$hidesFields(PostgresSQLConnection, "PostgresSQLConnection");
$hidesFields(PostgresSQLQuery, "PostgresSQLQuery");

module.exports = {
  init(...callbacks) {
    [onResolve, onReject, arrayLiteral] = callbacks;
  },
  createQuery: (query, values, rows, hasBigInts, isSimple) =>
    new PostgresSQLQuery(query, values, rows, hasBigInts, isSimple),
  createConnection(...args) {
    const { 7: query, 14: leavesUnnamed, 18: channelBinding, 20: scramPassword } = args;
    const settings = settingsOf("postgres.bind.ts:binding", args);
    const { user, password, database, path, sslMode } = settings;
    const id = $sys.postgresOpen(
      user,
      password,
      `${scramPassword}`,
      database,
      `${query}`,
      path,
      sslMode,
      channelBinding,
      !leavesUnnamed,
    );
    return new PostgresSQLConnection(id, settings, !leavesUnnamed).dial();
  },
};
