#include "config.h"
#include "Py.h"

#include "AllowingThreads.h"
#include "sqlite3_local.h"

extern "C" void Bun__initializeSQLite();

namespace JSC::Py {

enum ErrorKind { Warning, Error, InterfaceError, DatabaseError, DataError, OperationalError, IntegrityError, InternalError, ProgrammingError, NotSupportedError };
static PyList* makeErrorTypes()
{
    PyList* types = newList();
    for (const char* name : { "sqlite3.Warning", "sqlite3.Error", "sqlite3.InterfaceError", "sqlite3.DatabaseError", "sqlite3.DataError", "sqlite3.OperationalError", "sqlite3.IntegrityError", "sqlite3.InternalError", "sqlite3.ProgrammingError", "sqlite3.NotSupportedError" })
        types->append(newExceptionType(name, types->size() < 2 ? JSValue() : types->at(types->size() < 4 ? Error : DatabaseError)));
    return types;
}
template<int kind> static JSValue errorType(JSValue = { }) { return kind ? as<PyList>(errorType<0>())->at(kind - 1) : STATE(makeErrorTypes()); }
template<typename... Arguments> static Failure fail(ErrorKind kind, const char* text, const Arguments&... arguments) { return raise(as<PyList>(errorType<0>())->at(kind), text, arguments...); }
static PyDict* errorNames() { return as<PyDict>(STATE(newDict())); }
static PyDict* adapters() { return as<PyDict>(STATE(newDict())); }
static PyDict* converters() { return as<PyDict>(STATE(newDict())); }
static JSValue cacheDecorator() { return STATE(importAttr(ID(functools), ID(lru_cache))); }
PY_STATIC(showsTracebacks)
PY_STATIC(adaptsBasicTypes)
static Failure failWith(int code, const char* message)
{
    TRY(!hasError() && ((code & 255) != SQLITE_NOMEM || memoryError()));
    JSValue type = as<PyList>(errorType<0>())->at("357555555553755555466233323333"[std::min(code & 255, 28)] - '0'), error = TRY(call(type, newStr(message)));
    TRY(setAttr(error, ID(sqlite_errorcode), pyInt(code)) && setAttr(error, ID(sqlite_errorname), TRY(getOptionalItem(errorNames(), pyInt(code))) ?: ID(SQLITE_UNKNOWN)));
    return raiseObject(type, error);
}

struct Database {
    ~Database() { close(); }
    void closeBlobs()
    {
        for (sqlite3_blob** blob : std::exchange(blobs, { }))
            sqlite3_blob_close(std::exchange(*blob, nullptr));
    }
    void close()
    {
        closeBlobs();
        while (auto* statement = db ? sqlite3_next_stmt(db, nullptr) : nullptr)
            sqlite3_finalize(statement);
        sqlite3_close_v2(std::exchange(db, nullptr));
    }
    sqlite3* db { nullptr };
    Vector<sqlite3_blob**> blobs;
};
struct PyStatement : PyObject {
    PY_CELL(PyStatement, PyObject)
    void willDie() { database->db ? sqlite3_finalize(handle) : 0; }
    std::shared_ptr<Database> database;
    sqlite3_stmt* handle { nullptr };
    bool modifies { false };
};
PY_TYPE(statement, "sqlite3.Statement", PyStatement, object)
struct PyConnection : PyObject {
    PY_CELL(PyConnection, PyObject)
    PY_FIELDS(JSValue, rowFactory, JSValue, textFactory, JSValue, cache, PyDict*, kept, Untraversed<PyDict*>, functions)
    static PyType* pythonType();
    operator sqlite3*() { return database->db; }
    bool isOnItsThread() { return !thread || thread == currentThreadIdent() || fail(ProgrammingError, "SQLite objects created in a thread can only be used in that same thread. The object was created in thread id %lu and this is thread id %lu.", thread, currentThreadIdent()); }
    bool isInitialized() { return database || fail(ProgrammingError, "Base Connection.__init__ not called."); }
    bool isOpen() { return isInitialized() && (database->db || fail(ProgrammingError, "Cannot operate on a closed database.")); }
    bool isUsable() { return isOnItsThread() && isOpen(); }
    bool check(int code) { return !code || failWith(sqlite3_extended_errcode(*this), sqlite3_errmsg(*this)); }
    bool run(const char* sql) { return SetForScope(depth, depth + 1), check(allowingThreads([&] { return sqlite3_exec(*this, sql, nullptr, nullptr, nullptr); })); }
    bool finish(const char* sql) { return autocommit < 0 ? sqlite3_get_autocommit(*this) || run(sql) : autocommit || (run(sql) && run("BEGIN")); }
    int step(sqlite3_stmt* statement)
    {
        SetForScope scope(depth, depth + 1);
        return allowingThreads([&] { return sqlite3_step(statement); });
    }
    PyTuple* wrap(JSValue function) { return tupleOf(function, pyInt(std::bit_cast<intptr_t>(this))); }
    PyTuple* keep(JSValue key, JSValue value) { return setItem(kept.get(), key, value = wrap(value)), as<PyTuple>(value); }
    int keepUnless(int code, const CString& name, int count, PyTuple* data) { return code ?: !functions->set(tupleOf(callMethod(newBytes(name.view()), ID(lower)), pyInt(count)), data); }
    PyStatement* prepare(JSValue);
    bool close(bool keepsFunctions = false);
    std::shared_ptr<Database> database;
    const char* isolation { nullptr };
    uint64_t thread { 0 };
    int detectTypes { 0 }, autocommit { -1 }, depth { 0 };
};
static const char* skipBlanks(const char* sql) // Null if nothing is left.
{
    for (; sql && *sql; ++sql) {
        if (*sql == '-' && sql[1] == '-')
            sql = TRY(strchr(sql, '\n'));
        else if (*sql == '/' && sql[1] == '*')
            sql = TRY(strstr(sql + 2, "*/")) + 1;
        else if (!strchr(" \t\f\n\r", *sql))
            return sql;
    }
    return nullptr;
}
PyStatement* PyConnection::prepare(JSValue text)
{
    CString sql = TRY(utf8(text));
    if (static_cast<ssize>(sql.length()) > sqlite3_limit(*this, SQLITE_LIMIT_SQL_LENGTH, -1) || strlen(sql.data()) != sql.length())
        return strlen(sql.data()) == sql.length() ? fail(DataError, "query string is too large") : fail(ProgrammingError, "the query contains a null character");
    auto* result = make<PyStatement>(TYPE(statement));
    const char *tail, *start = skipBlanks(sql.data());
    result->database = database, result->modifies = start && (!strncasecmp(start, "insert", 6) || !strncasecmp(start, "update", 6) || !strncasecmp(start, "delete", 6) || !strncasecmp(start, "replace", 7));
    SetForScope scope(depth, depth + 1);
    TRY(check(allowingThreads([&] { return sqlite3_prepare_v2(*this, sql.data(), sql.length() + 1, &result->handle, &tail); })));
    return skipBlanks(tail) ? fail(ProgrammingError, "You can only execute one statement at a time.") : result;
}

PY_TYPE(protocol, "sqlite3.PrepareProtocol", PyObject, object)
SLOT(protocol, tp_init)(JSValue, const Args&) { return true; }
DEF(sqlite, adapt)(JSValue object, JSValue protocol /* = TYPE(protocol) */, JSValue fallback)
{
    if (JSValue adapter = TRY(getOptionalItem(adapters(), tupleOf(typeOf(object), protocol))))
        return call(adapter, object);
    for (auto [owner, name, argument] : tidily(std::array { std::tuple { protocol, ID(__adapt__), object }, std::tuple { object, ID(__conform__), protocol } })) {
        JSValue method = TRY(getOptionalAttr(owner, name)), result = method ? callOnce(method, argument) : None;
        if (result ? !isNone(result) : !swallow(ty().TypeError))
            return result;
    }
    return fallback ?: fail(ProgrammingError, "can't adapt");
}
// Hands a value to the functions for null, int64, double, text and blob.
static bool store(JSValue value, auto* null, auto* integer, auto* real, auto* text, auto* blob, auto... target)
{
    if (isNone(value) || isFloat(value))
        return isNone(value) ? null(target...) : real(target..., *toDouble(value)), true;
    if (isInt(value))
        return integer(target..., TRY_OR(return overflowError("Python int too large to convert to SQLite INTEGER"), int64IfFits(value))), true;
    Buffer buffer;
    TRY((isStr(value) || hasBuffer(value)) && buffer.acquire(isStr(value) ? TRY(encodeUTF8(value)) : value) && (buffer.length <= INT_MAX || overflowError("%s longer than INT_MAX bytes", isStr(value) ? "string" : "BLOB")));
    return isStr(value) ? text(target..., buffer.chars(), buffer.length, SQLITE_TRANSIENT) : blob(target..., buffer.chars() ?: "", buffer.length, SQLITE_TRANSIENT), true;
}
static Bytes bytesIn(sqlite3_value* value) { return { static_cast<const uint8_t*>(sqlite3_value_blob(value)), static_cast<size_t>(sqlite3_value_bytes(value)) }; }
static JSValue load(sqlite3_value* value)
{
    int type = sqlite3_value_type(value);
    return type == SQLITE_INTEGER ? pyInt(sqlite3_value_int64(value)) : type == SQLITE_FLOAT ? pyFloat(sqlite3_value_double(value)) : type == SQLITE_NULL ? None : type == SQLITE_BLOB ? JSValue(newBytes(bytesIn(value))) : (sqlite3_value_text(value), decodeUTF8(bytesIn(value)));
}

struct PyCursor : PyObject {
    PY_CELL(PyCursor, PyObject)
    PY_FIELDS(PyConnection*, connection, JSValue, description, JSValue, lastRow, JSValue, rowFactory, PyStatement*, statement, PyList*, casts)
    static PyType* pythonType();
    bool isUnlocked() { return !isLocked || fail(ProgrammingError, "Recursive use of cursors not allowed."); }
    bool isInitialized() { return connection || fail(ProgrammingError, "Base Cursor.__init__ not called."); }
    bool isUsable() { return isInitialized() && (!isClosed || fail(ProgrammingError, "Cannot operate on a closed cursor.")) && connection->isUsable() && isUnlocked(); }
    void reset()
    {
        if (statement && statement->database->db)
            sqlite3_reset(statement->handle);
        statement = nullptr;
    }
    bool needsFinalizing() { return !!statement; }
    void willDie() { reset(); }
    bool bind(JSValue parameters)
    {
        int count = sqlite3_bind_parameter_count(statement->handle);
        bool isPositional = !isDict(parameters) && isSequence(parameters);
        if (isPositional ? TRY(length(parameters)) != count : !isDict(parameters))
            return isPositional ? fail(ProgrammingError, "Incorrect number of bindings supplied. The current statement uses %d, and there are %zd supplied.", count, TRY(length(parameters))) : fail(ProgrammingError, "parameters are of unsupported type");
        for (int i = 1, mark = pool.size; i <= count; ++i, drainPool(mark)) {
            const char* name = sqlite3_bind_parameter_name(statement->handle, i);
            if (isPositional ? name && *name != '?' : !name)
                return name ? fail(ProgrammingError, "Binding %d ('%s') is a named parameter, but you supplied a sequence which requires nameless (qmark) placeholders.", i, name) : fail(ProgrammingError, "Binding %d has no name, but you supplied a dictionary (which has only names).", i);
            JSValue value = isPositional ? TRY(sequenceItem(parameters, i - 1)) : getItem(parameters, newStr(name + 1));
            if (!value)
                return swallow(ty().LookupError) && fail(ProgrammingError, "You did not supply a value for binding parameter :%s.", name + 1);
            if (adaptsBasicTypes() || value.isObject())
                value = TRY(sqlite_adapt(value, TYPE(protocol), value));
            TRY(connection->isOpen() && (store(value, sqlite3_bind_null, sqlite3_bind_int64, sqlite3_bind_double, sqlite3_bind_text, sqlite3_bind_blob, statement->handle, i) || (!hasError() && fail(ProgrammingError, "Error binding parameter %d: type '%s' is not supported", i, value))));
            TRY(connection->check(sqlite3_errcode(*connection) == SQLITE_TOOBIG));
        }
        return true;
    }
    bool describe()
    {
        PyList* columns = newList();
        casts = connection->detectTypes ? newList() : nullptr;
        auto converter = [](std::string_view name) { return converters()->get(asStr(callMethod(newStr(name), ID(upper)))); };
        for (int i = 0, mark = pool.size; i < sqlite3_column_count(statement->handle); ++i, drainPool(mark)) {
            std::string_view name = sqlite3_column_name(statement->handle, i), declared = sqlite3_column_decltype(statement->handle, i) ?: "";
            size_t open = connection->detectTypes & 2 ? name.find('[') : name.npos, close = name.find(']', open), last = name.rfind('[', close);
            columns->append(tupleOf(TRY(decodeUTF8(bytesOf(name.substr(0, open - (open + 1 > 1 && name[open - 1] == ' '))))), None, None, None, None, None, None));
            if (casts)
                casts->append((close != name.npos ? converter(name.substr(last + 1, close - last - 1)) : JSValue()) ?: (connection->detectTypes & 1 ? converter(declared.substr(0, declared.find_first_of(" ("))) : JSValue()) ?: None);
        }
        return description = columns->size() ? JSValue(newTuple(columns->span())) : None, true;
    }
    bool run(JSValue sql, JSValue iterator, bool isMany)
    {
        JSValue cached = TRY(call(connection->cache, sql));
        statement = TRY(isExactly(cached, TYPE(statement)) ? as<PyStatement>(cached) : typeError("expected a statement, got %T", cached));
        if (isMany && sqlite3_stmt_readonly(statement->handle))
            return fail(ProgrammingError, "executemany() can only execute DML statements.");
        if (sqlite3_stmt_busy(statement->handle))
            statement = TRY(connection->prepare(sql));
        rowCount = statement->modifies - 1;
        TRY(connection->autocommit >= 0 || !connection->isolation || !statement->modifies || !sqlite3_get_autocommit(*connection) || connection->run(("BEGIN " + std::string(connection->isolation)).c_str()));
        for (PoolMark mark; JSValue parameters = isMany ? TRY(next(iterator)) : std::exchange(iterator, { }); mark.reset()) {
            TRY_OR(return true, TRY(connection->isOpen() && bind(parameters)) && statement->handle);
            int result = connection->step(statement->handle);
            TRY((result == SQLITE_DONE || result == SQLITE_ROW || connection->check(result)) && !hasError() && describe());
            if (result == SQLITE_DONE || isMany)
                rowCount += statement->modifies && result == SQLITE_DONE ? sqlite3_changes(*connection) : 0, sqlite3_reset(statement->handle);
        }
        return isMany || (lastRow = pyInt(sqlite3_last_insert_rowid(*connection)), true);
    }
    JSValue execute(JSValue sql, JSValue parameters, bool isMany)
    {
        SetForScope scope(isLocked, TRY(isUsable()));
        if (!(parameters = isMany && !isIterator(parameters) ? iter(parameters) : parameters) || (description = None, reset(), !run(sql, parameters, isMany)))
            return reset(), rowCount = -1, JSValue();
        return connection->database->db && sqlite3_stmt_busy(statement->handle) ? watch(this) : reset(), this;
    }
    JSValue currentRow()
    {
        MarkedArgumentBuffer values;
        for (int i = 0; TRY(connection->isOpen()) && i < sqlite3_data_count(statement->handle); ++i) {
            auto* value = sqlite3_column_value(statement->handle, i);
            JSValue cast = casts && i < casts->size() && !isNone(casts->at(i)) ? casts->at(i) : sqlite3_value_type(value) == SQLITE_TEXT ? connection->textFactory.get() : ty().str;
            values.append(cast == ty().str || sqlite3_value_type(value) == SQLITE_NULL ? load(value) : cast != connection->textFactory && !sqlite3_value_blob(value) ? None : TRY(call(cast, TRY(newBytes(bytesIn(value))))));
            TRY(!hasError() || (swallow(ty().UnicodeDecodeError) && fail(OperationalError, "Could not decode to UTF-8 column '%s' with text '%.150U'", sqlite3_column_name(statement->handle, i), decodeASCII(bytesIn(value), "replace"))));
        }
        return newTuple(spanOf(values));
    }
    JSValue advance()
    {
        SetForScope scope(isLocked, true);
        JSValue row = TRY(currentRow());
        int result = connection->step(statement->handle);
        if (result == SQLITE_DONE && statement->modifies)
            rowCount = sqlite3_changes(*connection);
        if (result != SQLITE_ROW)
            connection->check(result != SQLITE_DONE), reset();
        return hasError() ? JSValue() : row;
    }
    int64_t rowCount { 0 };
    unsigned arraySize { 0 };
    bool isLocked { false }, isClosed { false };
};
PY_TYPE(cursor, "sqlite3.Cursor", PyCursor, object)
PyType* PyCursor::pythonType() { return TYPE(cursor); }
INIT(cursor, "(connection, /)")(PyCursor* self, PyConnection* connection)
{
    TRY(self->isUnlocked() && connection->isOnItsThread());
    self->reset(), self->connection = connection, self->description = None, self->lastRow = None, self->rowFactory = None;
    return self->arraySize = 1, self->rowCount = -1, self->isClosed = false, true;
}
USE_SLOT(cursor, tp_iter, selfIter)
SLOT(cursor, tp_iternext)(PyCursor* self)
{
    JSValue row = TRY(TRY(self->isUsable()) && self->statement ? self->advance() : JSValue());
    return isNone(self->rowFactory) ? row : call(self->rowFactory, self, row);
}
DEF(cursor, close)(PyCursor* self) { return TRY(self->isUnlocked() && self->isInitialized() && self->connection->isUsable()), self->reset(), self->isClosed = true, None; }
DEF(cursor, execute)(PyCursor* self, StrObject sql, JSValue parameters) { return self->execute(sql, parameters, false); }
DEF(cursor, executemany)(PyCursor* self, StrObject sql, JSValue parameters) { return self->execute(sql, parameters, true); }
DEF(cursor, executescript)(PyCursor* self, CString& sql)
{
    TRY(self->isUsable() && (static_cast<ssize>(sql.length()) <= sqlite3_limit(*self->connection, SQLITE_LIMIT_SQL_LENGTH, -1) || fail(DataError, "query string is too large")));
    return TRY((self->connection->autocommit >= 0 || self->connection->finish("COMMIT")) && self->connection->run(sql.data())), self;
}
static JSValue fetch(PyCursor* self, ssize count)
{
    PyList* rows = newList();
    for (PoolMark mark; rows->size() < count; mark.reset())
        rows->append(TRY_OR(break, cursor_tp_iternext(self)));
    return hasError() ? nullptr : rows;
}
static Size rowCountFrom(JSValue value)
{
    uint64_t count = TRY(toUnsignedArgument(value, "uint32_t"));
    return count >> 32 ? overflowError("Python int too large for C uint32_t") : Size(count);
}
DEF(cursor, fetchall)(PyCursor* self) { return fetch(self, ssizeMax); }
DEF(cursor, fetchmany)(PyCursor* self, JSValue size /* = { } */) { return fetch(self, size ? TRY(rowCountFrom(size)) : self->arraySize); }
DEF(cursor, fetchone)(PyCursor* self) { return cursor_tp_iternext(self) ?: hasError() ? JSValue() : None; }
DEF(cursor, setinputsizes)(PyCursor*, JSValue) { return None; }
DEF(cursor, setoutputsize)(PyCursor*, JSValue, JSValue) { return None; }
MEMBER(cursor, connection, connection)
MEMBER(cursor, description, description)
MEMBER(cursor, lastrowid, lastRow)
MEMBER(cursor, rowcount, rowCount)
GETTER(cursor, arraysize)(PyCursor* self) { return pyInt(self->arraySize); }
SETTER(cursor, arraysize)(PyCursor* self, Given value) { return self->arraySize = TRY(rowCountFrom(value)), true; }
GETTER(cursor, row_factory)(PyCursor* self) { return self->rowFactory ? self->rowFactory : None; }
SETTER(cursor, row_factory)(PyCursor* self, JSValue value) { return value ? self->rowFactory = value, true : attributeError("cannot delete row_factory attribute"); }

struct PyRow : PyObject {
    PY_CELL(PyRow, PyObject)
    PY_FIELDS(PyTuple*, data, JSValue, description)
};
PY_TYPE(row, "sqlite3.Row", PyRow, object)
NEW(row, "(cursor, data, /)")(PyType* type, PyCursor* cursor, PyTuple* data)
{
    auto* self = make<PyRow>(type);
    return self->data = data, self->description = cursor->description ? cursor->description : None, self;
}
DEF(row, keys)(PyRow* self)
{
    PyList* keys = newList();
    for (JSValue column : isNone(self->description) ? Values() : as<PyTuple>(self->description)->span())
        keys->append(as<PyTuple>(column)->at(0));
    return keys;
}
SLOT(row, sq_length)(PyRow* self) { return self->data->size(); }
USE_SLOT(row, mp_length, row_sq_length)
SLOT(row, sq_item)(PyRow* self, ssize index) { return index < 0 ? indexError("tuple index out of range") : sequenceItem(self->data.get(), index); }
SLOT(row, mp_subscript)(PyRow* self, JSValue key)
{
    if (!isStr(key))
        return isInt(key) || isSlice(key) ? getItem(self->data.get(), key) : indexError("Index must be int or string");
    for (ssize i = 0; JSValue column : isNone(self->description) ? Values() : as<PyTuple>(self->description)->span()) {
        if (JSString* name = asStr(as<PyTuple>(column)->at(0)); ++i, isASCII(name) ? equalIgnoringASCIICase(view(name), view(asStr(key))) : equalStrings(name, asStr(key)))
            return sequenceItem(self->data.get(), i - 1);
    }
    return isNone(self->description) ? indexError("No item with key %R", key) : indexError("No item with that key");
}
SLOT(row, tp_iter)(PyRow* self) { return iter(self->data.get()); }
SLOT(row, tp_hash)(PyRow* self) { return hash(tupleOf(self->description, self->data)); }
SLOT(row, tp_richcompare)(PyRow* self, JSValue other, CompareOp op) { return (op == EQ || op == NE) && typeOf(other)->isSubtypeOf(TYPE(row)) ? richCompare(tupleOf(self->description, self->data), tupleOf(as<PyRow>(other)->description, as<PyRow>(other)->data), op) : NotImplemented; }

struct Range : PySlice::Range { ssize count { 1 }; };
struct PyBlob : PyObject {
    PY_CELL(PyBlob, PyObject)
    PY_FIELDS(PyConnection*, connection)
    void willDie() { blob && database->blobs.removeFirst(&blob), sqlite3_blob_close(std::exchange(blob, nullptr)); }
    bool isUsable() { return connection->isUsable() && (blob || fail(ProgrammingError, "Cannot operate on a closed blob.")); }
    ssize size() { return sqlite3_blob_bytes(blob); }
    PyBytes* read(ssize start, ssize count)
    {
        PyBytes* result = TRY(newBytes(count));
        return TRY(!count || connection->check(sqlite3_blob_read(blob, result->data(), count, start))), result;
    }
    bool write(ssize start, Bytes data) { return std::ssize(data) > size() - start ? valueError("data longer than blob length") : connection->check(sqlite3_blob_write(blob, data.data(), data.size(), start)); }
    std::optional<Range> locate(JSValue key)
    {
        TRY(isUsable() && (isSlice(key) || hasIndex(key) || typeError("Blob indices must be integers")));
        Range range { isSlice(key) ? TRY(as<PySlice>(key)->unpack()) : PySlice::Range { TRY(toSize(key, ty().IndexError)), 0, 1 } };
        if (TRY(isUsable()) && isSlice(key))
            return range.count = range.adjust(size()), range.step < 0 && range.count ? valueError("Blob doesn't support slices with a negative step") : std::optional(range);
        range.start += range.start < 0 ? size() : 0, range.stop = range.start + 1;
        return isValidIndex(range.start, size()) ? std::optional(range) : indexError("Blob index out of range");
    }
    sqlite3_blob* blob { nullptr };
    std::shared_ptr<Database> database;
    ssize offset { 0 };
};
PY_TYPE(blob, "sqlite3.Blob", PyBlob, object)
DEF(blob, close)(PyBlob* self) { return TRY(self->connection->isUsable()), self->willDie(), None; }
DEF(blob, __enter__)(PyBlob* self) { return TRY(self->isUsable()), self; }
DEF(blob, __exit__)(PyBlob* self, JSValue, JSValue, JSValue) { return TRY(self->isUsable()), self->willDie(), False; }
DEF(blob, tell)(PyBlob* self) { return TRY(self->isUsable()), pyInt(self->offset); }
DEF(blob, read)(PyBlob* self, int count)
{
    PyBytes* result = TRY(self->isUsable() ? self->read(self->offset, std::min<size_t>(count, self->size() - self->offset)) : nullptr);
    return self->offset += result->size(), result;
}
DEF(blob, write)(PyBlob* self, Buffer& data) { return TRY(self->isUsable() && self->write(self->offset, data.span())), self->offset += data.length, None; }
DEF(blob, seek)(PyBlob* self, int offset, int origin)
{
    TRY(self->isUsable() && ((origin >= 0 && origin <= 2) || valueError("'origin' should be os.SEEK_SET, os.SEEK_CUR, or os.SEEK_END")));
    ssize target = offset + (origin == 1 ? self->offset : origin / 2 * self->size());
    return target > INT_MAX ? overflowError("seek offset results in overflow") : target < 0 || target > self->size() ? valueError("offset out of blob range") : (self->offset = target, None);
}
SLOT(blob, mp_length)(PyBlob* self) { return TRY(self->isUsable()), self->size(); }
SLOT(blob, mp_subscript)(PyBlob* self, JSValue key)
{
    Range range = TRY(self->locate(key));
    return getItem(TRY(self->read(range.start, range.count ? range.stop - range.start : 0)), isSlice(key) ? newSlice(None, None, pyInt(range.step)) : pyInt(0));
}
SLOT(blob, mp_ass_subscript)(PyBlob* self, JSValue key, JSValue value)
{
    Range range = TRY(self->locate(key));
    Buffer data;
    if (!value || !(isSlice(key) || isInt(value)))
        return value ? typeError("'%T' object cannot be interpreted as an integer", value) : typeError("Blob doesn't support %s deletion", isSlice(key) ? "slice" : "item");
    TRY(data.acquire(isSlice(key) ? value : newBytes(std::array { TRY(toByte(value)) })) && (data.length == range.count || indexError("Blob slice assignment is wrong size")));
    PyBytes* whole = TRY(self->read(range.start, range.count ? range.stop - range.start : 0));
    for (ssize i = 0; i < range.count; ++i)
        whole->data()[i * range.step] = data.data[i];
    return !range.count || self->write(range.start, whole->span());
}

static JSValue callbackOf(void* data) { return static_cast<PyTuple*>(data)->at(0); }
static int discardError(void* data) { return showsTracebacks() ? reportUnraisable("Exception ignored on sqlite3 callback %R", callbackOf(data)) : clearError(), 1; }
static void reportTo(sqlite3_context* context, std::string message)
{
    errorMatches(ty().MemoryError) ? sqlite3_result_error_nomem(context) : errorMatches(ty().OverflowError) ? sqlite3_result_error_toobig(context) : sqlite3_result_error(context, message.c_str(), -1);
    discardError(sqlite3_user_data(context));
}
static JSValue callWith(JSValue function, int count, sqlite3_value** arguments)
{
    PoolMark mark;
    MarkedArgumentBuffer values;
    for (auto* argument : std::span(arguments, count))
        values.append(TRY(load(argument)));
    return mark.returning(Py::apply(function, Args(spanOf(values))));
}
static bool setResult(sqlite3_context* context, JSValue value)
{
    return value && (store(value, sqlite3_result_null, sqlite3_result_int64, sqlite3_result_double, sqlite3_result_text, sqlite3_result_blob, context) || (!hasError() && fail(ProgrammingError, "User-defined functions cannot return '%T' values to SQLite", value)));
}
template<char kind> static void aggregate(sqlite3_context* context, int count, sqlite3_value** arguments)
{
    Attached attached;
    ErrorSaver saver;
    std::string name = kind == 's' ? "step" : kind == 'i' ? "inverse" : kind == 'v' ? "value" : "finalize";
    auto* instance = TRY_VOID(static_cast<JSValue*>(sqlite3_aggregate_context(context, kind == 'f' ? 0 : sizeof(JSValue))));
    JSValue kept = std::bit_cast<PyConnection*>(*int64IfFits(static_cast<PyTuple*>(sqlite3_user_data(context))->at(1)))->functions.get(), key = pyInt(std::bit_cast<intptr_t>(instance));
    if (!*instance && kind != 'f')
        setItem(kept, key, *instance = TRY_OR(return reportTo(context, "user-defined aggregate's '__init__' method raised error"), call(callbackOf(sqlite3_user_data(context)))));
    JSValue method = getAttr(TRY_VOID(*instance), intern(name.c_str())), result = method ? afterUsing(method, callWith(method, count, arguments)) : JSValue();
    if (kind == 's' || kind == 'i' ? !result : !setResult(context, result))
        reportTo(context, result && kind == 'v' ? "unable to set result from user-defined aggregate's 'value' method" : "user-defined aggregate's '" + name + (method && (kind == 's' || kind == 'i' || !errorMatches(ty().AttributeError)) ? "' method raised error" : "' method not defined"));
    if (kind == 'f')
        delItem(kept, key);
}
template<char kind> static void aggregate(sqlite3_context* context) { aggregate<kind>(context, 0, nullptr); }

PY_TYPE(connection, "sqlite3.Connection", PyConnection, object)
PyType* PyConnection::pythonType() { return TYPE(connection); }
bool PyConnection::close(bool keepsFunctions)
{
    TRY(!depth || fail(ProgrammingError, "Cannot close the database connection from within a callback function."));
    database->closeBlobs();
    bool succeeded = !database->db || autocommit || sqlite3_get_autocommit(*this) || run("ROLLBACK");
    return database->close(), functions = keepsFunctions ? functions.get() : newDict(), kept = newDict(), succeeded;
}
static bool parseIsolation(JSValue value, const char*& result)
{
    for (const char* level : { "", "DEFERRED", "IMMEDIATE", "EXCLUSIVE" }) {
        if (isNone(value) || (isStr(value) && equalIgnoringASCIICase(view(asStr(value)), StringView::fromLatin1(level))))
            return result = isNone(value) ? nullptr : level, true;
    }
    return isStr(value) ? TRY(utf8WithoutNulls(value)), valueError("isolation_level string must be '', 'DEFERRED', 'IMMEDIATE', or 'EXCLUSIVE'") : typeError("isolation_level must be str or None");
}
struct Isolation { const char* level { "" }; };
static bool convert(JSValue value, Isolation& result, Parameter) { return parseIsolation(value, result.level); }
static std::optional<int> parseAutocommit(JSValue value) { return value.isBoolean() || (isInt(value) && clampToInt64(value) == -1) ? toCInt(value) : valueError("autocommit must be True, False, or sqlite3.LEGACY_TRANSACTION_CONTROL"); }
INIT(connection, "(database, *, timeout=5.0, detect_types=0, isolation_level='', check_same_thread=True, factory=None, cached_statements=128, uri=False, autocommit=-1)")(PyConnection* self, JSValue path, double timeout, int detectTypes, Isolation isolation /* = { } */, bool checksThread, JSValue, int cacheSize, bool isURI, JSValue autocommit)
{
    int mode = TRY(parseAutocommit(autocommit));
    PyBytes* name = TRY(AUDIT("sqlite3.connect", path) ? realFile(fsConvert(path)) : nullptr);
    TRY(!self->depth || self->close());
    self->database = std::make_shared<Database>();
    if (!self->check(sqlite3_open_v2(name->chars(), &self->database->db, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX | (isURI ? SQLITE_OPEN_URI : 0), nullptr)))
        return self->database = nullptr, false;
    auto database = std::exchange(self->database, nullptr);
    self->cache = TRY(call(call(cacheDecorator(), pyInt(cacheSize)), self)), self->database = database;
    self->detectTypes = detectTypes, self->isolation = isolation.level, self->autocommit = mode, self->thread = checksThread ? currentThreadIdent() : 0;
    self->rowFactory = None, self->textFactory = ty().str, self->functions = newDict(), self->kept = newDict();
    sqlite3_busy_timeout(*self, std::min(timeout, 2e6) * 1000);
    return AUDIT("sqlite3.connect/handle", self) && (mode || self->run("BEGIN"));
}
SLOT(connection, tp_finalize)(PyConnection* self)
{
    ErrorSaver saver;
    TRY_VOID(self->database && self->database->db);
    if (!warn(ty().ResourceWarning, format("unclosed database in %R", self), 1, self))
        errorMatches(ty().Warning) ? reportUnraisable("Exception ignored while finalizing database connection %R", self) : clearError();
    if (!self->close(sqlite3_next_stmt(*self, nullptr)))
        reportUnraisable("Exception ignored while closing database %R", self);
}
SLOT(connection, tp_call)(PyConnection* self, const Args& args)
{
    StrObject sql;
    return self->isUsable() && noKeywords("sqlite3.Connection", args) && parseTuple(nullptr, args, 1, sql) ? self->prepare(sql) : nullptr;
}
DEF(connection, close)(PyConnection* self) { return TRY(self->isOnItsThread() && self->isInitialized() && self->close()), self->cache.clear(), None; }
DEF(connection, commit)(PyConnection* self) { return TRY(self->isUsable() && self->finish("COMMIT")), None; }
DEF(connection, rollback)(PyConnection* self) { return TRY(self->isUsable() && self->finish("ROLLBACK")), None; }
DEF(connection, cursor)(PyConnection* self, JSValue factory)
{
    JSValue cursor = TRY(self->isUsable() ? call(factory ?: TYPE(cursor), self) : JSValue());
    TRY(typeOf(cursor)->isSubtypeOf(TYPE(cursor)) || typeError("factory must return a cursor, not %T", cursor));
    return isNone(self->rowFactory) || cursor_set_row_factory(as<PyCursor>(cursor), self->rowFactory), cursor;
}
DEF(connection, __enter__)(PyConnection* self) { return TRY(self->isUsable()), self; }
DEF(connection, __exit__)(PyConnection* self, JSValue type, JSValue value, JSValue traceback)
{
    TRY_OR(return False, !isNone(type) || !isNone(value) || !isNone(traceback) || !connection_commit(self));
    PyException* error = takeError();
    return connection_rollback(self) && !error ? False : chainError(error);
}
DEF(connection, execute)(PyConnection* self, StrObject sql, JSValue parameters) { return as<PyCursor>(TRY(connection_cursor(self, { })))->execute(sql, parameters, false); }
DEF(connection, executemany)(PyConnection* self, StrObject sql, JSValue parameters) { return as<PyCursor>(TRY(connection_cursor(self, { })))->execute(sql, parameters, true); }
DEF(connection, executescript)(PyConnection* self, JSValue sql) { return callMethod(TRY(connection_cursor(self, { })), ID(executescript), sql); }
DEF(connection, interrupt)(PyConnection* self) { return TRY(self->isOpen()), sqlite3_interrupt(*self), None; }
DEF(connection, iterdump)(PyConnection* self, JSValue filter)
{
    PyDict* keywords = TRY(self->isOpen() ? newDict() : nullptr);
    return keywords->set(ID(filter), filter), Py::apply(TRY(importAttr(STR("sqlite3.dump"), ID(_iterdump))), std::array { JSValue(self) }, keywords);
}
static PyTuple* keepFunction(PyConnection* self, int count, const char* parameter, JSValue function)
{
    int limit = TRY(self->isUsable()) * sqlite3_limit(*self, SQLITE_LIMIT_FUNCTION_ARG, -1);
    return count < -1 || count > limit ? fail(ProgrammingError, "'%s' must be between -1 and %d, not %d", parameter, limit, count) : self->wrap(function);
}
DEF(connection, create_function)(PyConnection* self, CString& name, int count, JSValue function, bool isDeterministic)
{
    auto* data = TRY(keepFunction(self, count, "narg", function));
    return self->keepUnless(sqlite3_create_function(*self, name.data(), count, SQLITE_UTF8 | (isDeterministic ? SQLITE_DETERMINISTIC : 0), data, [](sqlite3_context* context, int count, sqlite3_value** arguments) {
        if (Attached attached; !setResult(context, callWith(callbackOf(sqlite3_user_data(context)), count, arguments)))
            reportTo(context, "user-defined function raised exception");
    }, nullptr, nullptr), name, count, data) ? fail(OperationalError, "Error creating function") : None;
}
DEF(connection, create_aggregate)(PyConnection* self, CString& name, int count, JSValue type)
{
    auto* data = TRY(keepFunction(self, count, "n_arg", type));
    return self->keepUnless(sqlite3_create_function(*self, name.data(), count, SQLITE_UTF8, data, nullptr, aggregate<'s'>, aggregate<'f'>), name, count, data) ? fail(OperationalError, "Error creating aggregate") : None;
}
DEF(connection, create_window_function)(PyConnection* self, CString& name, int count, JSValue type)
{
    auto* data = TRY(keepFunction(self, count, "num_params", type));
    int code = isNone(type) ? sqlite3_create_function(*self, name.data(), count, SQLITE_UTF8, nullptr, nullptr, nullptr, nullptr) : sqlite3_create_window_function(*self, name.data(), count, SQLITE_UTF8, data, aggregate<'s'>, aggregate<'f'>, aggregate<'v'>, aggregate<'i'>, nullptr);
    return self->keepUnless(code, name, count, data) ? fail(ProgrammingError, "%s", sqlite3_errstr(code)) : None;
}
DEF(connection, create_collation)(PyConnection* self, CString& name, JSValue function)
{
    TRY(self->isUsable() && (isNone(function) || isCallable(function) || typeError("parameter must be callable")));
    PyTuple* data = self->wrap(function);
    return TRY(self->check(self->keepUnless(sqlite3_create_collation(*self, name.data(), SQLITE_UTF8, data, isNone(function) ? nullptr : +[](void* data, int aSize, const void* a, int bSize, const void* b) -> int {
        Attached attached;
        JSValue result = TRY(hasError() ? JSValue() : call(callbackOf(data), TRY(decodeUTF8(Bytes(static_cast<const uint8_t*>(a), aSize))), TRY(decodeUTF8(Bytes(static_cast<const uint8_t*>(b), bSize)))));
        return intSign(TRY_OR(return (clearError(), 0), toIndex(result)));
    }), name, -2, data))), None;
}
DEF(connection, set_authorizer)(PyConnection* self, JSValue function)
{
    return TRY(self->isUsable()), sqlite3_set_authorizer(*self, isNone(function) ? nullptr : +[](void* data, int action, const char* a, const char* b, const char* c, const char* d) -> int {
        Attached attached;
        JSValue result = TRY_OR(return discardError(data), call(callbackOf(data), pyInt(action), newStrOrNone(a), newStrOrNone(b), newStrOrNone(c), newStrOrNone(d)));
        return isInt(result) ? TRY_OR(return discardError(data), toCInt(result)) : SQLITE_DENY;
    }, self->keep(ID(authorizer), function)), None;
}
DEF(connection, set_progress_handler)(PyConnection* self, JSValue function, int interval)
{
    return TRY(self->isUsable()), sqlite3_progress_handler(*self, isNone(function) ? 0 : interval, [](void* data) -> int {
        Attached attached;
        return TRY_OR(return discardError(data), TIDY(isTrue(TRY_OR(return discardError(data), call(callbackOf(data))))));
    }, self->keep(ID(progress), function)), None;
}
DEF(connection, set_trace_callback)(PyConnection* self, JSValue function)
{
    return TRY(self->isUsable()), sqlite3_trace_v2(*self, isNone(function) ? 0 : SQLITE_TRACE_STMT, [](unsigned, void* data, void* statement, void* sql) -> int {
        Attached attached;
        char* expanded = sqlite3_expanded_sql(static_cast<sqlite3_stmt*>(statement));
        if (!expanded)
            fail(DataError, "Expanded SQL string exceeds the maximum string length"), discardError(data);
        JSString* text = newStr(expanded ?: static_cast<char*>(sql));
        return sqlite3_free(expanded), !(SUCCEEDS(call(callbackOf(data), text)) || discardError(data));
    }, self->keep(ID(trace), function)), None;
}
DEF(connection, setlimit)(PyConnection* self, int category, int limit) { return TRY(self->isUsable()), (limit = sqlite3_limit(*self, category, limit)) < 0 ? fail(ProgrammingError, "'category' is out of bounds") : pyInt(limit); }
DEF(connection, getlimit)(PyConnection* self, int category) { return connection_setlimit(self, category, -1); }
static JSValue configure(PyConnection* self, int option, int value)
{
    TRY(self->isUsable() && ((option >= SQLITE_DBCONFIG_ENABLE_FKEY && option <= SQLITE_DBCONFIG_TRUSTED_SCHEMA) || valueError("unknown config 'op': %d", option)) && self->check(sqlite3_db_config(*self, option, value, &option)));
    return value < 0 ? pyBool(option) : value == option ? None : fail(OperationalError, "Unable to set config");
}
DEF(connection, setconfig)(PyConnection* self, int option, bool value) { return configure(self, option, value); }
DEF(connection, getconfig)(PyConnection* self, int option) { return configure(self, option, -1); }
DEF(connection, serialize)(PyConnection* self, CString& name)
{
    sqlite3_int64 size;
    uint8_t* data = TRY(self->isUsable() ? sqlite3_serialize(*self, name.data(), &size, 0) ?: fail(OperationalError, "unable to serialize '%s'", name.data()) : nullptr);
    PyBytes* result = newBytes(Bytes(data, size));
    return sqlite3_free(data), result;
}
DEF(connection, deserialize)(PyConnection* self, TextOrBuffer& data, CString& name)
{
    void* copy = TRY(self->isUsable() ? sqlite3_malloc64(data.length) ?: memoryError() : nullptr);
    return TRY(self->check(sqlite3_deserialize(*self, name.data(), static_cast<uint8_t*>(memcpy(copy, data.data, data.length)), data.length, data.length, SQLITE_DESERIALIZE_FREEONCLOSE | SQLITE_DESERIALIZE_RESIZEABLE))), None;
}
DEF(connection, blobopen)(PyConnection* self, CString& table, CString& column, JSValue row, bool isReadOnly, CString& name)
{
    auto* blob = make<PyBlob>(TYPE(blob));
    int64_t id = TRY(isInt(row) ? toInt64(row) : typeError("expected 'int'"));
    TRY(self->isUsable() && self->check(sqlite3_blob_open(*self, name.data(), table.data(), column.data(), id, !isReadOnly, &blob->blob)));
    return blob->connection = self, (blob->database = self->database)->blobs.append(&blob->blob), blob;
}
DEF(connection, backup)(PyConnection* self, PyConnection* target, int pages, JSValue progress, CString& name, double pause)
{
    TRY(self->isUsable() && target->isOpen() && (target != self || valueError("target cannot be the same connection instance")) && (isNone(progress) || isCallable(progress) || typeError("progress argument must be a callable")));
    auto* backup = sqlite3_backup_init(*target, "main", *self, name.data());
    for (int result = !backup, mark = pool.size; !hasError() && (!result || result == SQLITE_BUSY || result == SQLITE_LOCKED); drainPool(mark)) {
        result = allowingThreads([&] { return sqlite3_sleep(result ? pause * 1000 : 0), sqlite3_backup_step(backup, pages ?: -1); });
        isNone(progress) || call(progress, pyInt(result), pyInt(sqlite3_backup_remaining(backup)), pyInt(sqlite3_backup_pagecount(backup)));
    }
    return TRY(target->check(!backup || sqlite3_backup_finish(backup) || hasError())), None;
}
template<int kind> static JSValue errorTypeOf(JSValue self) { return as<PyConnection>(self)->textFactory ? errorType<kind>() : None; }
USE_GETSET(connection, Warning, errorTypeOf<Warning + 1>, nullptr)
USE_GETSET(connection, Error, errorTypeOf<Error + 1>, nullptr)
USE_GETSET(connection, InterfaceError, errorTypeOf<InterfaceError + 1>, nullptr)
USE_GETSET(connection, DatabaseError, errorTypeOf<DatabaseError + 1>, nullptr)
USE_GETSET(connection, DataError, errorTypeOf<DataError + 1>, nullptr)
USE_GETSET(connection, OperationalError, errorTypeOf<OperationalError + 1>, nullptr)
USE_GETSET(connection, IntegrityError, errorTypeOf<IntegrityError + 1>, nullptr)
USE_GETSET(connection, InternalError, errorTypeOf<InternalError + 1>, nullptr)
USE_GETSET(connection, ProgrammingError, errorTypeOf<ProgrammingError + 1>, nullptr)
USE_GETSET(connection, NotSupportedError, errorTypeOf<NotSupportedError + 1>, nullptr)
GETTER(connection, isolation_level)(PyConnection* self) { return TRY(self->isOpen()), newStrOrNone(self->isolation); }
SETTER(connection, isolation_level)(PyConnection* self, JSValue value) { return !value ? attributeError("cannot delete attribute") : parseIsolation(value, self->isolation) && (self->isolation || connection_commit(self)); }
GETTER(connection, total_changes)(PyConnection* self) { return TRY(self->isOpen()), pyInt(sqlite3_total_changes(*self)); }
GETTER(connection, in_transaction)(PyConnection* self) { return TRY(self->isOpen()), pyBool(!sqlite3_get_autocommit(*self)); }
GETTER(connection, autocommit)(PyConnection* self) { return TRY(self->isUsable()), self->autocommit < 0 ? pyInt(-1) : pyBool(self->autocommit); }
SETTER(connection, autocommit)(PyConnection* self, JSValue value)
{
    int mode = TRY(!value ? attributeError("cannot delete autocommit attribute") : self->isUsable() ? parseAutocommit(value) : std::nullopt);
    return (mode < 0 || mode == sqlite3_get_autocommit(*self) || self->run(mode ? "COMMIT" : "BEGIN")) && (self->autocommit = mode, true);
}
GETTER(connection, __text_signature__)(PyConnection*) { return STR("(sql, /)"); }
GETTER(connection, row_factory)(PyConnection* self) { return self->rowFactory ? self->rowFactory : None; }
SETTER(connection, row_factory)(PyConnection* self, JSValue value) { return value ? self->rowFactory = value, true : attributeError("cannot delete row_factory attribute"); }
GETTER(connection, text_factory)(PyConnection* self) { return self->textFactory ? self->textFactory : None; }
SETTER(connection, text_factory)(PyConnection* self, JSValue value) { return value ? self->textFactory = value, true : attributeError("cannot delete text_factory attribute"); }

DEF(sqlite, connect)(const Args& args) { return args.size() > 1 ? typeError("connect() takes at most 1 positional arguments (%zd given)", args.size()) : Py::apply(args.keyword(ID(factory)) ?: TYPE(connection), args); }
DEF(sqlite, complete_statement)(CString& sql) { return pyBool(sqlite3_complete(sql.data())); }
DEF(sqlite, enable_callback_tracebacks)(int isOn) { return showsTracebacks() = isOn ? True : JSValue(), None; }
DEF(sqlite, register_adapter)(JSValue type, JSValue adapter)
{
    if (type == ty().int_ || type == ty().float_ || type == ty().str || type == ty().bool_ || type == typeOf(None))
        adaptsBasicTypes() = True;
    return TRY(setItem(adapters(), tupleOf(type, TYPE(protocol)), adapter)), None;
}
DEF(sqlite, register_converter)(StrObject name, JSValue converter) { return TRY(setItem(converters(), callMethod(name, ID(upper)), converter)), None; }
PY_MODULE(sqlite, "_sqlite3")(PyModule* module)
{
    ADD_CONSTANTS(module, SQLITE_ABORT, SQLITE_AUTH, SQLITE_BUSY, SQLITE_CANTOPEN, SQLITE_CONSTRAINT, SQLITE_CORRUPT, SQLITE_DONE, SQLITE_EMPTY, SQLITE_ERROR, SQLITE_FORMAT, SQLITE_FULL, SQLITE_INTERNAL, SQLITE_INTERRUPT,
        SQLITE_IOERR, SQLITE_LOCKED, SQLITE_MISMATCH, SQLITE_MISUSE, SQLITE_NOLFS, SQLITE_NOMEM, SQLITE_NOTADB, SQLITE_NOTFOUND, SQLITE_OK, SQLITE_PERM, SQLITE_PROTOCOL, SQLITE_RANGE, SQLITE_READONLY,
        SQLITE_ROW, SQLITE_SCHEMA, SQLITE_TOOBIG, SQLITE_NOTICE, SQLITE_WARNING, SQLITE_ABORT_ROLLBACK, SQLITE_BUSY_RECOVERY, SQLITE_CANTOPEN_FULLPATH, SQLITE_CANTOPEN_ISDIR, SQLITE_CANTOPEN_NOTEMPDIR,
        SQLITE_CORRUPT_VTAB, SQLITE_IOERR_ACCESS, SQLITE_IOERR_BLOCKED, SQLITE_IOERR_CHECKRESERVEDLOCK, SQLITE_IOERR_CLOSE, SQLITE_IOERR_DELETE, SQLITE_IOERR_DELETE_NOENT, SQLITE_IOERR_DIR_CLOSE,
        SQLITE_IOERR_DIR_FSYNC, SQLITE_IOERR_FSTAT, SQLITE_IOERR_FSYNC, SQLITE_IOERR_LOCK, SQLITE_IOERR_NOMEM, SQLITE_IOERR_RDLOCK, SQLITE_IOERR_READ, SQLITE_IOERR_SEEK, SQLITE_IOERR_SHMLOCK,
        SQLITE_IOERR_SHMMAP, SQLITE_IOERR_SHMOPEN, SQLITE_IOERR_SHMSIZE, SQLITE_IOERR_SHORT_READ, SQLITE_IOERR_TRUNCATE, SQLITE_IOERR_UNLOCK, SQLITE_IOERR_WRITE, SQLITE_LOCKED_SHAREDCACHE,
        SQLITE_READONLY_CANTLOCK, SQLITE_READONLY_RECOVERY, SQLITE_CONSTRAINT_CHECK, SQLITE_CONSTRAINT_COMMITHOOK, SQLITE_CONSTRAINT_FOREIGNKEY, SQLITE_CONSTRAINT_FUNCTION, SQLITE_CONSTRAINT_NOTNULL,
        SQLITE_CONSTRAINT_PRIMARYKEY, SQLITE_CONSTRAINT_TRIGGER, SQLITE_CONSTRAINT_UNIQUE, SQLITE_CONSTRAINT_VTAB, SQLITE_READONLY_ROLLBACK, SQLITE_IOERR_MMAP, SQLITE_NOTICE_RECOVER_ROLLBACK,
        SQLITE_NOTICE_RECOVER_WAL, SQLITE_BUSY_SNAPSHOT, SQLITE_IOERR_GETTEMPPATH, SQLITE_WARNING_AUTOINDEX, SQLITE_CANTOPEN_CONVPATH, SQLITE_IOERR_CONVPATH, SQLITE_CONSTRAINT_ROWID, SQLITE_READONLY_DBMOVED,
        SQLITE_AUTH_USER, SQLITE_IOERR_VNODE, SQLITE_IOERR_AUTH, SQLITE_OK_LOAD_PERMANENTLY, SQLITE_IOERR_BEGIN_ATOMIC, SQLITE_IOERR_COMMIT_ATOMIC, SQLITE_IOERR_ROLLBACK_ATOMIC, SQLITE_ERROR_MISSING_COLLSEQ,
        SQLITE_ERROR_RETRY, SQLITE_READONLY_CANTINIT, SQLITE_READONLY_DIRECTORY, SQLITE_CORRUPT_SEQUENCE, SQLITE_LOCKED_VTAB, SQLITE_CANTOPEN_DIRTYWAL, SQLITE_ERROR_SNAPSHOT, SQLITE_CANTOPEN_SYMLINK,
        SQLITE_CONSTRAINT_PINNED, SQLITE_OK_SYMLINK, SQLITE_BUSY_TIMEOUT, SQLITE_CORRUPT_INDEX, SQLITE_IOERR_DATA, SQLITE_IOERR_CORRUPTFS);
    for (JSValue name : mappingKeys(module->dict.get())->span())
        isInt(module->dict->get(asStr(name))) && setItem(errorNames(), module->dict->get(asStr(name)), name);
    for (JSValue type : as<PyList>(errorType<0>())->span())
        module->add(as<PyType>(type));
    Bun__initializeSQLite();
    PyList* keywords = newList();
    const char* keyword;
    for (int size; !sqlite3_keyword_name(keywords->size(), &keyword, &size);)
        keywords->append(newStr(std::string_view(keyword, size)));
    return cacheDecorator() && module->add(TYPE(blob)) && module->add(TYPE(connection)) && module->add(TYPE(cursor)) && module->add(TYPE(protocol)) && module->add(TYPE(row)) && module->add("adapters", adapters()) && module->add("converters", converters())
        && module->add("SQLITE_KEYWORDS", newTuple(keywords->span())) && module->add("sqlite_version", newStr(sqlite3_libversion())) && addConstants(module, "PARSE_DECLTYPES, PARSE_COLNAMES, LEGACY_TRANSACTION_CONTROL, threadsafety", { 1, 2, -1, 3 })
        && ADD_CONSTANTS(module, SQLITE_DENY, SQLITE_IGNORE, SQLITE_CREATE_INDEX, SQLITE_CREATE_TABLE, SQLITE_CREATE_TEMP_INDEX, SQLITE_CREATE_TEMP_TABLE, SQLITE_CREATE_TEMP_TRIGGER, SQLITE_CREATE_TEMP_VIEW, SQLITE_CREATE_TRIGGER,
        SQLITE_CREATE_VIEW, SQLITE_DELETE, SQLITE_DROP_INDEX, SQLITE_DROP_TABLE, SQLITE_DROP_TEMP_INDEX, SQLITE_DROP_TEMP_TABLE, SQLITE_DROP_TEMP_TRIGGER, SQLITE_DROP_TEMP_VIEW, SQLITE_DROP_TRIGGER,
        SQLITE_DROP_VIEW, SQLITE_INSERT, SQLITE_PRAGMA, SQLITE_READ, SQLITE_SELECT, SQLITE_TRANSACTION, SQLITE_UPDATE, SQLITE_ATTACH, SQLITE_DETACH, SQLITE_ALTER_TABLE, SQLITE_REINDEX, SQLITE_ANALYZE,
        SQLITE_CREATE_VTABLE, SQLITE_DROP_VTABLE, SQLITE_FUNCTION, SQLITE_SAVEPOINT, SQLITE_RECURSIVE, SQLITE_LIMIT_LENGTH, SQLITE_LIMIT_SQL_LENGTH, SQLITE_LIMIT_COLUMN, SQLITE_LIMIT_EXPR_DEPTH,
        SQLITE_LIMIT_COMPOUND_SELECT, SQLITE_LIMIT_VDBE_OP, SQLITE_LIMIT_FUNCTION_ARG, SQLITE_LIMIT_ATTACHED, SQLITE_LIMIT_LIKE_PATTERN_LENGTH, SQLITE_LIMIT_VARIABLE_NUMBER, SQLITE_LIMIT_TRIGGER_DEPTH,
        SQLITE_LIMIT_WORKER_THREADS, SQLITE_DBCONFIG_ENABLE_FKEY, SQLITE_DBCONFIG_ENABLE_TRIGGER, SQLITE_DBCONFIG_ENABLE_FTS3_TOKENIZER, SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION,
        SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, SQLITE_DBCONFIG_ENABLE_QPSG, SQLITE_DBCONFIG_TRIGGER_EQP, SQLITE_DBCONFIG_RESET_DATABASE, SQLITE_DBCONFIG_DEFENSIVE, SQLITE_DBCONFIG_WRITABLE_SCHEMA,
        SQLITE_DBCONFIG_DQS_DDL, SQLITE_DBCONFIG_DQS_DML, SQLITE_DBCONFIG_LEGACY_ALTER_TABLE, SQLITE_DBCONFIG_ENABLE_VIEW, SQLITE_DBCONFIG_LEGACY_FILE_FORMAT, SQLITE_DBCONFIG_TRUSTED_SCHEMA);
}

#include "SQLite.inc"

} // namespace JSC::Py
