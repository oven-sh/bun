// What src/js/internal/sql/mysql.ts gets from JSMySQLConnection.rs, JSMySQLQuery.rs, MySQLRequestQueue.rs and MySQLValue.rs,
// over sql_jsc/static_tier/mysql.rs. The steps come in the same order.
const { callBack, invalidArgument, outOfMemory } = require("./databases");
const { codedError } = require("./errors");
const { STARTING, READY, CLOSED, Connection, Request, keysOf, settingsOf, sqlError } = require("./sql-connections");
const {
  TEXT,
  DATE,
  BYTES,
  INTEGERS,
  NUMBER,
  BOOLEAN,
  FUNCTION,
  OTHER,
  bytesOf,
  isoTextOf,
  jsonOf,
  kindOf,
  timeOf,
} = require("./sql-values");

const NONE = -1;
/** The events of a read. */
const [FAILED, OUTPUT, START_TLS, CONNECTED, ROWS, UNDECODABLE] = [0, 1, 2, 3, 4, 5];
const [COLUMNS, RENAMED, RESULT, HAS_PREPARED, REFUSED] = [6, 7, 8, 9, 10];
/** The states of a request. While it is BINDING, its parameters are being read. */
const [NEW, QUEUED, BINDING, PREPARING, PREPARED, RUNNING, DONE] = [0, 1, 2, 3, 4, 5, 6];
/** The bits of mysqlStatus. */
const [IN_TRANSACTION, IN_SETUP] = [1, 2];
/** For mysqlMessage. */
const [IS_CLOSED, IS_CANCELLED, WRONG_COUNT] = [0, 1, 2];
/** What mysqlBind is given. */
const [AS_NULL, AS_TEXT, AS_BYTES, AS_BOOL, AS_NUMBER, AS_BIGINT, AS_DATE] = [0, 1, 2, 3, 4, 5, 6];

let onResolve, onReject;

const errorOf = list => sqlError("MySQLError", list);
const usualError = which => errorOf($sys.mysqlMessage(which)[0]);
const outOfRange = message => codedError(RangeError, "ERR_OUT_OF_RANGE", message);
const cannotBind = (what, advice = "") => invalidArgument(`Cannot bind ${what} to query parameter${advice}`);

function textOfBigInt(x) {
  if (BigInt.asIntN(64, x) === x || BigInt.asUintN(64, x) === x) return `${x}`;
  throw outOfRange("The value is out of range. It must be >= -9223372036854775808 and <= 18446744073709551615.");
}
function textOfDate(date) {
  if (Number.isNaN(timeOf(date)))
    throw codedError(TypeError, "ERR_INVALID_ARG_VALUE", "Cannot bind an Invalid Date to query parameter");
  const text = isoTextOf(date);
  if (text.length > 24) throw outOfRange("MySQL DATETIME value must be between 0000-01-01 and 9999-12-31");
  return text.slice(0, -1).replace("T", " ");
}
/** How it is written, and what for. A later parameter may still detach or resize bytes. */
function encode(x) {
  if (x == null) return [AS_NULL, undefined];
  if (typeof x === "string") return [AS_TEXT, x];
  if (typeof x === "number") return [AS_NUMBER, x];
  if (typeof x === "boolean") return [AS_BOOL, +x];
  if (typeof x === "bigint") return [AS_BIGINT, textOfBigInt(x)];
  const kind = kindOf(x);
  if (kind === TEXT) return [AS_TEXT, `${x}`];
  if (kind === DATE) return [AS_DATE, textOfDate(x)];
  if (kind === BYTES || kind === INTEGERS) return [AS_BYTES, x];
  if (kind === NUMBER) throw cannotBind("NumberObject", ". Use a primitive number instead.");
  if (kind === BOOLEAN) throw cannotBind("BooleanObject", ". Use a primitive boolean instead.");
  if (kind === FUNCTION) throw cannotBind("a function");
  if (kind === OTHER) throw cannotBind("this type");
  const json = jsonOf(x);
  if (!json) throw cannotBind("an object whose JSON is undefined");
  return [AS_TEXT, json];
}

function descriptionOf(string, types, fields) {
  const columns = [];
  for (let n = 0; n < fields.length; n += 5) {
    const [name, table] = [fields[n], fields[n + 2]];
    $arrayPush(columns, { name, type: fields[n + 1], table, length: fields[n + 3], flags: fields[n + 4] });
  }
  return { string, types, columns };
}
const newStatement = key => ({ key, keys: undefined, description: undefined, hasColumns: false });

class MySQLConnection extends Connection {
  /** The requests are linked in the order in which they go on the wire, and the server answers in that order. */
  #first;
  #last;
  /** The last of those at the front that are written and can be followed. */
  #lastWritten;
  #statements = new Map();
  #isAnnounced = false;

  error(code, message) {
    return errorOf([message, "ERR_MYSQL_" + code]);
  }
  get stage() {
    if (this.phase !== STARTING) return "";
    return $sys.mysqlStatus(this.id) & IN_SETUP ? " (during session setup)" : " (during authentication)";
  }
  get hasRequests() {
    return !!this.#first || this.hasOutput || this.hasBackpressure;
  }
  get canFlush() {
    return this.phase === READY && !this.hasBackpressure && (this.hasOutput || this.#canWrite(this.#next));
  }
  get inTransaction() {
    return !!($sys.mysqlStatus(this.id) & IN_TRANSACTION);
  }
  hold() {
    ((this.isCheckedOut = true), this.resetTimeout());
  }
  unhold() {
    ((this.isCheckedOut = false), this.#onQueueChanged());
  }
  #onQueueChanged() {
    if (this.retireIfIdle() || this.phase !== READY) return;
    (this.resetTimeout(), this.keepAlive(this.hasRequests), this.flush());
  }

  open() {
    ((this.phase = STARTING), this.resetTimeout());
  }
  onSecure() {
    const error = $sys.mysqlLogIn(this.id);
    error ? this.fail(errorOf(error[0])) : this.#sendNow();
  }
  #sendNow() {
    ((this.hasOutput = true), this.send());
  }
  #flushQueue() {
    (this.send(), this.#advance(), this.send());
  }
  onWritable() {
    this.drain();
  }
  drain() {
    (this.#flushQueue(), this.#onQueueChanged());
  }
  /** Without a COM_QUIT the server counts an aborted client. */
  sayGoodbye() {
    const state = this.#first?.state;
    if (this.phase !== READY || this.hasOutput || this.hasBackpressure) return;
    if (state !== BINDING && state !== PREPARING && state !== RUNNING) ($sys.mysqlQuit(this.id), this.#sendNow());
  }
  rejectAll(error) {
    let request = this.#first;
    this.#first = this.#last = this.#lastWritten = undefined;
    for (; request; request = request.next) request.fail(error);
  }

  enqueue(request) {
    this.#last = this.#last ? (this.#last.next = request) : (this.#first = request);
    (this.#advance(), this.#onQueueChanged());
  }
  #remove(request, previous) {
    previous ? (previous.next = request.next) : (this.#first = request.next);
    if (this.#last === request) this.#last = previous;
    if (this.#lastWritten === request) this.#lastWritten = previous;
    request.next = undefined;
  }
  get #next() {
    return this.#lastWritten ? this.#lastWritten.next : this.#first;
  }
  #canWrite(request) {
    if (request?.state !== QUEUED && request?.state !== PREPARED) return false;
    return this.phase === READY && !this.hasBackpressure && !!$sys.mysqlHasRoom(this.id);
  }
  #advance() {
    for (;;) {
      while (this.#lastWritten && this.#first.state === DONE) this.#remove(this.#first);
      const request = this.#next;
      if (request?.state === DONE) this.#remove(request, this.#lastWritten);
      else if (request?.state === RUNNING && !request.hasSeveral) this.#lastWritten = request;
      else if (!this.#canWrite(request)) return;
      else
        try {
          this.#write(request);
        } catch (error) {
          request.fail(error);
        }
    }
  }
  #write(request) {
    const { id } = this;
    const { state, query } = request;
    request.state = BINDING;
    if (state !== PREPARED && !request.isSimple) return this.#execute(request);
    if (state === PREPARED) {
      if (!$sys.mysqlResume(id)) throw usualError(WRONG_COUNT);
    } else {
      if ($sys.mysqlQuery(id, query) === undefined) throw outOfMemory();
      ((request.statement = newStatement(NONE)), (request.hasSeveral = query.includes(";")));
    }
    ((request.state = RUNNING), (this.hasOutput = true));
  }
  #execute(request) {
    const { id } = this;
    const { values } = request;
    const encoded = [];
    for (let n = 0, { length } = values; n < length; n++) $arrayPush(encoded, encode(values[n]));
    for (const pair of encoded) if (pair[0] === AS_BYTES) pair[1] = bytesOf(pair[1]);
    // The program may have ended it meanwhile.
    if (request.state !== BINDING) return;
    let [at, longest] = [NONE, ""];
    for (let n = 0; n < encoded.length; n++) {
      const { 0: how, 1: x } = encoded[n];
      if ((how === AS_TEXT || how === AS_BYTES) && x.length > longest.length) ((at = n), (longest = x));
    }
    if (at !== NONE) encoded[at][1] = "";
    for (const { 0: how, 1: x } of encoded)
      if ((typeof x === "number" ? $sys.mysqlBind(id, how, x) : $sys.mysqlBind(id, how, 0, x)) === undefined)
        return this.fail(outOfMemory());
    const outcome = $sys.mysqlExecute(id, request.query, at, longest);
    if (!outcome) return this.fail(outOfMemory());
    const { 0: key, 1: isNew, 2: evicted } = outcome;
    if (isNew) (this.#statements.delete(evicted), this.#statements.set(key, newStatement(key)));
    request.statement = this.#statements.get(key);
    request.state = isNew ? PREPARING : RUNNING;
    this.hasOutput = true;
  }

  onData(bytes) {
    this.isReading = true;
    for (let event; this.phase !== CLOSED && (event = $sys.mysqlRead(this.id, bytes)) !== NONE; bytes = undefined)
      this.#handle(event, this.#first);
    this.isReading = false;
    if (this.phase === READY && !this.#isAnnounced) {
      ((this.#isAnnounced = true), this.beginLifetime());
      callBack(this.settings.onConnect, undefined, null, this);
    }
    this.#onQueueChanged();
  }
  #handle(event, request) {
    switch (event[event.length - 1]) {
      case ROWS:
        return request.isRejected || this.#onRows(request);
      case RESULT:
        return (request.resolve(this.id, event), this.#flushQueue());
      case FAILED:
        return this.fail(errorOf(event[0]));
      case OUTPUT:
        return this.#sendNow();
      case START_TLS:
        return (this.#sendNow(), this.startTLS());
      case CONNECTED:
        return ((this.phase = READY), this.#advance());
      case UNDECODABLE:
        return request.discard(errorOf(event[0]));
      case COLUMNS:
      case RENAMED:
        request.statement.keys = request.statement.description = undefined;
        return event.length > 1 && this.settings.transform && this.#rename(request, event[0], event[1]);
      case HAS_PREPARED:
        // It has other parameters than it was given values, and is being closed.
        if (!event[0]) (this.#statements.delete(request.statement.key), (this.hasOutput = true));
        request.state = request.isRejected ? DONE : PREPARED;
        return this.#advance();
      case REFUSED:
        if (request.state === PREPARING) this.#statements.delete(request.statement.key);
        request.fail(errorOf(event[0]));
        return event[1] ? this.fail(usualError(IS_CLOSED)) : this.#flushQueue();
    }
  }
  #onRows(request) {
    const { statement } = request;
    try {
      statement.keys ??= keysOf($sys.mysqlDescribe(this.id)[1], 5);
      request.readRows(this.id, statement);
    } catch (error) {
      request.discard(error);
    }
  }
  #rename(request, index, name) {
    if (request.isRejected) return $sys.mysqlRename(this.id, index, false);
    try {
      $sys.mysqlRename(this.id, index, true, this.renamed(name));
    } catch (error) {
      ($sys.mysqlRename(this.id, index, false), request.discard(error));
    }
  }
}

class MySQLQuery extends Request {
  state = NEW;
  next = undefined;
  statement = undefined;
  /** The program has its answer. The rest of the server's is read and dropped. */
  isRejected = false;
  /** KILL QUERY between two statements ends the text silently, so nothing is written behind it. */
  hasSeveral = false;

  run(connection, target) {
    if (connection.phase === CLOSED) throw connection.error("CONNECTION_CLOSED", "Connection closed");
    if (this.state !== NEW) return;
    ((this.state = QUEUED), (this.target = target), connection.enqueue(this));
  }
  /** The server runs a query that it has to its end. */
  cancel() {
    if (this.state !== RUNNING) this.discard(usualError(IS_CANCELLED));
  }

  #describe(id, hasColumns) {
    const { query, statement } = this;
    if (statement.description && (hasColumns || !statement.hasColumns)) return statement.description;
    // Without columns of its own, these are an earlier result's.
    const { 0: types, 1: fields } = $sys.mysqlDescribe(id);
    if (this.isSimple) return this.describeLater(() => descriptionOf(query, [], hasColumns ? fields : []));
    if (!hasColumns && fields.length) return descriptionOf(query, types, []);
    statement.hasColumns = fields.length > 0;
    return (statement.description = descriptionOf(query, types, fields));
  }
  resolve(id, { 0: count, 1: isLast, 2: insertId, 3: affected, 4: hasColumns }) {
    if (isLast) this.state = DONE;
    if (this.isRejected) return;
    const { target, rows } = this;
    this.rows = undefined;
    if (typeof insertId === "string" && this.hasBigInts) insertId = BigInt(insertId);
    callBack(onResolve, this, target, rows, count, !!isLast, insertId, affected, this.#describe(id, hasColumns));
  }
  #reject(error) {
    if (this.isRejected) return;
    this.isRejected = true;
    if (this.target) callBack(onReject, this, this.target, error);
  }
  fail(error) {
    if (this.state !== DONE) ((this.state = DONE), this.#reject(error));
  }
  /** One that is in flight stays so, or the rest of the answer would go to the next request. */
  discard(error) {
    this.state === PREPARING || this.state === RUNNING ? this.#reject(error) : this.fail(error);
  }
}
$hidesFields(MySQLConnection, "MySQLConnection");
$hidesFields(MySQLQuery, "MySQLQuery");

module.exports = {
  init(...callbacks) {
    [onResolve, onReject] = callbacks;
  },
  createQuery: (query, values, rows, hasBigInts, isSimple) => new MySQLQuery(query, values, rows, hasBigInts, isSimple),
  createConnection(...args) {
    const { 15: mayAskForKey, 17: countsFoundRows } = args;
    const settings = settingsOf("mysql.bind.ts:binding", args);
    const { user, password, database, path, sslMode } = settings;
    const id = $sys.mysqlOpen(user, password, database, sslMode, !!mayAskForKey, !!countsFoundRows, !!path);
    return new MySQLConnection(id, settings).dial();
  },
};
