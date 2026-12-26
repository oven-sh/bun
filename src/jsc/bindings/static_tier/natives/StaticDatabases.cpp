// For runtime/system/sqlite.js, which has the rest of what JSSQLStatement.cpp does.
//
// Only what is called through "$sys.callingFromSQL" can run the program's functions. Elsewhere they fail, as in the engine's collector.
#include "Databases.h"

#ifdef HAS_STATIC_TIER

#include "BunString.h"
#ifndef SQLITE_ENABLE_SESSION
#define SQLITE_ENABLE_SESSION 1
#endif
#include "sqlite/sqlite3_local.h"
#include "sqlite/sqlite3_error_codes.h"
#include "sqlite/SqliteUserFunction.h"
#include <unistd.h>
#include <wtf/Scope.h>

extern "C" void Bun__sqliteCheckpointForTermination(sqlite3*);
extern "C" void Bun__atexit(void (*)(void));

namespace Bun::StaticTier::Natives::Databases {

struct Connection {
    SqlitePtr<sqlite3> db;
    // SQLite is calling the program. To use the connection or a statement now could free what that returns to.
    bool isCalling { false };
    // The program has the value of each running aggregate at one of these positions, which start at 1.
    uint32_t accumulators { 0 };
    Vector<uint32_t> freeAccumulators;
    // One of node:sqlite is never "calling". During these calls, the program may do all but close it or use a statement that runs.
    bool isReentrant { false };
    uint32_t calls { 0 };
    Vector<SqlitePtr<sqlite3_session>> sessions;
};
struct Calling : SetForScope<uint32_t> {
    explicit Calling(Connection& connection)
        : SetForScope(connection.calls, connection.calls + 1)
    {
    }
};
// Its statements may outlast it.
using Database = std::shared_ptr<Connection>;

struct Statement {
    Database connection;
    SqlitePtr<sqlite3_stmt> stmt;
    SqliteColumnNames names;
    Row row;
    bool isRunning { false };
};

// Most calls are for the same one as the last.
static std::pair<int64_t, Statement*> latest;
static Statement* statementAt(int64_t id)
{
    if (latest.first != id || !latest.second)
        latest = { id, Handles<Statement>::get(id) };
    return latest.second;
}
// The library has thrown an error before it gets to any of these assertions.
static Statement& existing(int64_t id)
{
    auto* statement = statementAt(id);
    RELEASE_ASSERT(statement);
    return *statement;
}
static Statement& use(int64_t id)
{
    auto& statement = existing(id);
    RELEASE_ASSERT(!statement.connection->isCalling && !statement.isRunning);
    return statement;
}
struct Running {
    Statement& statement;
    explicit Running(int64_t id)
        : statement(use(id))
    {
        statement.isRunning = true;
    }
    ~Running() { statement.isRunning = false; }
};
static sqlite3_stmt* stmtAt(int64_t id) { return use(id).stmt.get(); }
static const Database& connectionAt(int64_t id)
{
    auto* database = Handles<Database>::get(id);
    RELEASE_ASSERT(database && !(*database)->isCalling);
    return *database;
}
static sqlite3* dbAt(int64_t id) { return connectionAt(id)->db.get(); }

// Failures. A function that has one returns -1.

struct Failure {
    int code { 0 };
    String message;
    int64_t offset { -1 };

    // "start" is where the statement begins in the text that the program has passed.
    static Failure of(sqlite3* db, int64_t start = 0)
    {
        int64_t offset = sqlite3_error_offset(db);
        return { sqlite3_extended_errcode(db), sqliteText(sqlite3_errmsg(db)), offset < 0 ? offset : start + offset };
    }
    static Failure of(int code) { return { code, sqliteText(sqlite3_errstr(code)) }; }
    static Failure& last()
    {
        static NeverDestroyed<Failure> failure;
        return failure;
    }
};
static int fail(Failure failure) { return Failure::last() = std::move(failure), -1; }
static String nameOf(int code)
{
    switch (code) {
#define X(name) \
    case name:  \
        return #name ""_s;
        FOR_EACH_SQLITE_ERROR(X)
#undef X
    }
    return {};
}
static List sqliteFailure()
{
    auto [code, message, offset] = std::exchange(Failure::last(), {});
    return { message, nameOf(code), code, offset, sqliteText(sqlite3_errstr(code)) };
}

// Values

static void readColumn(Column& column, sqlite3_value* value)
{
    switch (column.type = static_cast<Column::Type>(sqlite3_value_type(value))) {
    case Column::Type::Integer:
        column.size = 8, column.integer = sqlite3_value_int64(value);
        break;
    case Column::Type::Float:
        column.size = 8, column.real = sqlite3_value_double(value);
        break;
    case Column::Type::Text:
    case Column::Type::Blob:
        column.bytes = column.type == Column::Type::Text ? sqlite3_value_text(value) : static_cast<const uint8_t*>(sqlite3_value_blob(value));
        column.size = column.bytes ? sqlite3_value_bytes(value) : 0;
        break;
    case Column::Type::Null:
        column.size = 0;
    }
}
static std::optional<int> give(auto sink, const Parameter& value)
{
    if (auto* x = std::get_if<int64_t>(&value))
        return sink.int64(*x);
    if (auto* x = std::get_if<double>(&value))
        return sink.real(*x);
    if (auto* x = std::get_if<StringView>(&value)) {
        auto utf8 = UTF8View::tryCreate(*x);
        if (!utf8) [[unlikely]]
            return std::nullopt;
        return sink.text(utf8->span());
    }
    if (auto* x = std::get_if<std::span<const uint8_t>>(&value))
        return sink.blob(*x);
    return sink.null();
}

static struct Call {
    sqlite3_context* context;
    Row arguments;
}* innermostCall;

Row* rowOf(int64_t id)
{
    if (id == currentCall)
        return innermostCall ? &innermostCall->arguments : nullptr;
    auto& statement = use(id);
    auto& columns = statement.row.columns;
    columns.resize(sqlite3_data_count(statement.stmt.get()));
    for (size_t n = 0; n < columns.size(); n++)
        readColumn(columns[n], sqlite3_column_value(statement.stmt.get(), n));
    // The rows of PRAGMA incremental_vacuum have no columns.
    return columns.isEmpty() && !sqlite3_stmt_busy(statement.stmt.get()) ? nullptr : &statement.row;
}
std::optional<bool> setParameter(int64_t id, int index, const Parameter& value)
{
    if (id == currentCall) {
        RELEASE_ASSERT(innermostCall && innermostCall->context);
        return give(SqliteResult { innermostCall->context }, value) ? std::optional(true) : std::nullopt;
    }
    auto* stmt = stmtAt(id);
    auto code = give(SqliteParameter { stmt, index }, value);
    if (code == SQLITE_OK) [[likely]]
        return true;
    if (!code)
        return std::nullopt;
    return fail(Failure::of(sqlite3_db_handle(stmt))), false;
}

// An array that is the engine's, or too large for the static heap, goes through these bytes in pieces.
static Bytes staged;
static void stage(void* bytes, size_t size) { sqlite3_free(std::exchange(staged, { static_cast<uint8_t*>(bytes), size }).data()); }
// SQLite can read a few bytes past the end of a malformed image.
constexpr size_t slack = 20;
static bool sqliteStage(size_t size)
{
    Bun__initializeSQLite();
    void* bytes = sqlite3_malloc64(size + slack);
    if (bytes)
        stage(memset(bytes, 0, size + slack), size);
    return bytes;
}
static void sqliteUnstage() { stage(nullptr, 0); }
static void sqliteCopy(Bytes piece, size_t at, bool isToSQLite)
{
    RELEASE_ASSERT(at <= staged.size() && piece.size() <= staged.size() - at);
    isToSQLite ? memcpySpan(staged.subspan(at), piece) : memcpySpan(piece, staged.subspan(at, piece.size()));
}
// Returns its size, or -1 if it is to be a string.
static double sqliteStageColumn(int64_t id, unsigned index, bool isRaw)
{
    auto& column = rowOf(id)->columns[index];
    if ((column.type != Column::Type::Blob && (column.type != Column::Type::Text || !isRaw)) || !sqliteStage(column.size))
        return -1;
    return memcpy(staged.data(), column.bytes, column.size), column.size;
}
static bool sqliteBindStaged(int64_t id, int index)
{
    auto unstage = makeScopeExit(sqliteUnstage);
    return *setParameter(id, index, std::span<const uint8_t>(staged));
}

// Calls of the program's functions

// As in sqlite.js.
enum class Occasion { Bind,
    Change,
    Function,
    Start,
    Step,
    Inverse,
    Result,
    End,
    // Only in node-sqlite.js.
    Authorize,
    Filter,
    Conflict,
    Progress };
// False if there is no function, or if it has thrown.
static bool tell(Occasion occasion, double subject, double accumulator)
{
    Value values[] = { static_cast<int>(occasion), subject, accumulator };
    return !std::isnan(callBack(values));
}
static bool callProgram(Connection& connection, Call&& call, Occasion occasion, double subject, double accumulator = 0)
{
    SetForScope isCalling { connection.isCalling, !connection.isReentrant };
    Calling calling(connection);
    SetForScope innermost { innermostCall, &call };
    return tell(occasion, subject, accumulator);
}

// As SqliteUserFunction and SqliteUserAggregate.
struct UserFunction {
    Connection& connection;
    double number;

    static UserFunction& of(sqlite3_context* context) { return *static_cast<UserFunction*>(sqlite3_user_data(context)); }
    static bool run(sqlite3_context* context, Occasion occasion, uint32_t accumulator, int count = 0, sqlite3_value** values = nullptr)
    {
        Call call { context, {} };
        call.arguments.columns.grow(count);
        for (int n = 0; n < count; n++)
            readColumn(call.arguments.columns[n], values[n]);
        if (callProgram(of(context).connection, std::move(call), occasion, of(context).number, accumulator))
            return true;
        return sqlite3_result_error(context, "", 0), false;
    }
    static void scalar(sqlite3_context* context, int count, sqlite3_value** values) { run(context, Occasion::Function, 0, count, values); }

    // It starts as zeroes.
    struct Group {
        uint32_t accumulator;
        bool isWindow;
    };
    static Group* groupOf(sqlite3_context* context)
    {
        auto* group = static_cast<Group*>(sqlite3_aggregate_context(context, sizeof(Group)));
        if (!group || group->accumulator)
            return group;
        auto& connection = of(context).connection;
        group->accumulator = connection.freeAccumulators.isEmpty() ? ++connection.accumulators : connection.freeAccumulators.takeLast();
        return run(context, Occasion::Start, group->accumulator) ? group : nullptr;
    }
    template<Occasion occasion> static void step(sqlite3_context* context, int count, sqlite3_value** values)
    {
        if (auto* group = groupOf(context))
            run(context, occasion, group->accumulator, count, values);
    }
    static void value(sqlite3_context* context)
    {
        if (auto* group = groupOf(context))
            group->isWindow = true, run(context, Occasion::Result, group->accumulator);
    }
    static void end(sqlite3_context* context)
    {
        // A window has given its results already.
        if (auto* group = groupOf(context); group && !group->isWindow)
            run(context, Occasion::Result, group->accumulator);
        if (auto* group = static_cast<Group*>(sqlite3_aggregate_context(context, 0)); group && group->accumulator) {
            callProgram(of(context).connection, {}, Occasion::End, 0, group->accumulator);
            of(context).connection.freeAccumulators.append(std::exchange(*group, {}).accumulator);
        }
    }
    static void destroy(void* self) { delete static_cast<UserFunction*>(self); }
};
static int sqliteDefine(int64_t id, std::string name, int count, int flags, double number, bool isAggregate, bool hasInverse)
{
    using F = UserFunction;
    auto* db = dbAt(id);
    auto* f = new F { *connectionAt(id), number };
    flags = SQLITE_UTF8 | (flags & (SQLITE_DETERMINISTIC | SQLITE_DIRECTONLY));
    int code = isAggregate
        ? sqlite3_create_window_function(db, name.c_str(), count, flags, f, F::step<Occasion::Step>, F::end, hasInverse ? F::value : nullptr, hasInverse ? F::step<Occasion::Inverse> : nullptr, F::destroy)
        : sqlite3_create_function_v2(db, name.c_str(), count, flags, f, F::scalar, nullptr, nullptr, F::destroy);
    // SQLITE_MISUSE leaves no message on the connection.
    return code == SQLITE_OK ? 0 : fail((sqlite3_errcode(db) & 0xff) == (code & 0xff) ? Failure::of(db) : Failure::of(code));
}

static void reportChange(void* connection, int operation, const char* schema, const char* table, sqlite3_int64 rowid)
{
    auto text = [](const char* name) { return Column { Column::Type::Text, static_cast<uint32_t>(strlen(name)), { .bytes = reinterpret_cast<const uint8_t*>(name) } }; };
    Row arguments { { text(table), { Column::Type::Integer, 8, { .integer = rowid } }, text(schema) } };
    callProgram(*static_cast<Connection*>(connection), { nullptr, std::move(arguments) }, Occasion::Change, operation);
}
static void sqliteReportChanges(int64_t id, bool isWanted) { sqlite3_update_hook(dbAt(id), isWanted ? reportChange : nullptr, connectionAt(id).get()); }
static bool sqliteIsCalling(int64_t id)
{
    auto* database = Handles<Database>::get(id);
    return database && (*database)->isCalling;
}

// Connections

// As Bun__closeAllSQLiteDatabasesForTermination.
static void closeAll()
{
    if (gettid() != getpid())
        return;
    for (auto& [id, database] : Handles<Database>::all()) {
        if (!(*database)->calls)
            Bun__sqliteCheckpointForTermination((*database)->db.get());
    }
    latest = {};
    std::erase_if(Handles<Statement>::all(), [](auto& entry) { return !entry.second->connection->calls; });
    std::erase_if(Handles<Database>::all(), [](auto& entry) { return !(*entry.second)->calls; });
}
static int64_t addConnection(SqlitePtr<sqlite3> db)
{
    // Either tier may end the process.
    if (!std::exchange(Processes::closeDatabases, closeAll))
        Bun__atexit(closeAll);
    return Handles<Database>::add(std::make_unique<Database>(std::make_shared<Connection>(std::move(db))));
}
static int64_t adopt(SqlitePtr<sqlite3> db)
{
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, 1, nullptr);
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DEFENSIVE, 1, nullptr);
    return addConnection(std::move(db));
}
static int64_t sqliteOpen(std::string path, int flags)
{
    Bun__initializeSQLite();
    SqlitePtr<sqlite3> db;
    if (int code = sqlite3_open_v2(path.c_str(), outPtr(db), flags, nullptr); code != SQLITE_OK)
        return fail(Failure::of(db.get()));
    sqlite3_extended_result_codes(db.get(), 1);
    return adopt(std::move(db));
}
// Of the staged bytes.
static int64_t sqliteOpenImage(int flags)
{
    Bytes image = std::exchange(staged, {});
    SqlitePtr<uint8_t> owner(image.data());
    // SQLite opens no image in WAL mode. Its manual says to set both versions of the format to 1.
    static constexpr char magic[] = "SQLite format 3";
    if (image.size() > 19 && !memcmp(image.data(), magic, sizeof magic))
        std::ranges::replace(image.subspan(18, 2), 2, 1);
    SqlitePtr<sqlite3> db;
    int code = sqlite3_open_v2(":memory:", outPtr(db), SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE, nullptr);
    if (code == SQLITE_OK)
        code = sqlite3_deserialize(db.get(), "main", owner.release(), image.size(), image.size() + slack, flags | SQLITE_DESERIALIZE_FREEONCLOSE | SQLITE_DESERIALIZE_RESIZEABLE);
    return code == SQLITE_OK ? adopt(std::move(db)) : fail(Failure::of(code));
}
static void sqliteClose(int64_t id)
{
    RELEASE_ASSERT(!connectionAt(id)->calls);
    connectionAt(id)->sessions.clear();
    connectionAt(id)->db = nullptr;
    Handles<Database>::remove(id);
}
// Stages the image, and returns its size.
static int64_t sqliteSerialize(int64_t id, std::string name)
{
    sqlite3_int64 size = -1;
    auto* bytes = sqlite3_serialize(dbAt(id), name.c_str(), &size, 0);
    if (!bytes && size)
        return fail(Failure::of(dbAt(id)));
    return stage(bytes, size), size;
}
static bool sqliteIsInTransaction(int64_t id) { return !sqlite3_get_autocommit(dbAt(id)); }
static int sqliteLoadExtension(int64_t id, std::string path, std::string entry)
{
    auto* db = dbAt(id);
    SqlitePtr<char> error;
    Processes::keepEnvironment();
    int code = sqlite3_load_extension(db, path.c_str(), entry.empty() ? nullptr : entry.c_str(), outPtr(error));
    return code == SQLITE_OK ? 0 : fail({ code, String::fromUTF8(error ? error.get() : sqlite3_errmsg(db)) });
}
// The operand is a number or at least 8 bytes.
static int sqliteControlFile(int64_t id, Argument name, int operation, bool hasOperand, Argument operand)
{
    auto* db = dbAt(id);
    auto control = [&](void* pointer) { return sqlite3_file_control(db, name.text.isNull() ? nullptr : name.utf8().c_str(), operation, pointer); };
    int64_t number = hasOperand ? operand.as<int>() : -1;
    SqlitePtr<char> text;
    int code;
    if (operand.bytes.size() >= sizeof number)
        code = control(operand.bytes.data());
    else if (operation == SQLITE_FCNTL_VFSNAME || operation == SQLITE_FCNTL_TEMPFILENAME)
        code = control(outPtr(text));
    else
        code = control(operation == SQLITE_FCNTL_SET_LOCKPROXYFILE && !hasOperand ? nullptr : &number);
    return code == SQLITE_ERROR ? fail(Failure::of(db)) : code;
}

// Statements

static int64_t addStatement(const Database& connection, SqlitePtr<sqlite3_stmt> stmt) { return Handles<Statement>::add(std::make_unique<Statement>(connection, std::move(stmt))); }
// Returns 0 if the text has no statement.
static int64_t sqlitePrepare(int64_t id, std::string sql, unsigned flags)
{
    Database connection = connectionAt(id);
    SqlitePtr<sqlite3_stmt> stmt;
    if (int code = sqlite3_prepare_v3(connection->db.get(), sql.c_str(), -1, flags, outPtr(stmt), nullptr); code != SQLITE_OK)
        return fail(Failure::of(connection->db.get()));
    return stmt ? addStatement(connection, std::move(stmt)) : 0;
}
static void sqliteFinalize(int64_t id)
{
    // What this calls may add other statements to the table.
    sqlite3_finalize(Running(id).statement.stmt.release());
    latest = {};
    Handles<Statement>::remove(id);
}
bool reset(int64_t id)
{
    Running running(id);
    auto* stmt = running.statement.stmt.get();
    return sqlite3_reset(stmt) == SQLITE_OK || (fail(Failure::of(sqlite3_db_handle(stmt))), false);
}
static int sqliteReset(int64_t id) { return reset(id) ? 0 : -1; }
uint32_t clearParameters(int64_t id)
{
    auto* stmt = stmtAt(id);
    return sqlite3_clear_bindings(stmt), sqlite3_bind_parameter_count(stmt);
}
static void sqliteUnbind(int64_t id) { clearParameters(id); }
static int endRun(sqlite3_stmt* stmt, int code, int64_t start = 0)
{
    if (code == SQLITE_DONE) [[likely]]
        return sqlite3_reset(stmt), 0;
    auto failure = Failure::of(sqlite3_db_handle(stmt), start);
    sqlite3_reset(stmt);
    return fail(std::move(failure));
}
Step takeStep(int64_t id)
{
    Running running(id);
    auto& statement = running.statement;
    auto* stmt = statement.stmt.get();
    bool isFirst = !sqlite3_stmt_busy(stmt);
    if (int code = sqlite3_step(stmt); code != SQLITE_ROW)
        return static_cast<Step>(endRun(stmt, code));
    return isFirst && statement.names.changed(stmt) ? Step::RowWithOtherNames : Step::Row;
}
String nameOfColumn(int64_t id, int index)
{
    return sqliteText(sqlite3_column_name(stmtAt(id), index));
}

static int64_t lastRowid;
// A BigInt is made from its digits.
static Value sqliteLastRowid(bool isExact) { return isExact ? Value(String::number(lastRowid)) : Value(lastRowid); }
// Returns how many rows the statement itself has changed.
static int64_t runToEnd(sqlite3_stmt* stmt, int64_t start)
{
    auto* db = sqlite3_db_handle(stmt);
    // COMMIT is read-only, but may flush a full-text index.
    bool canWrite = !sqlite3_stmt_readonly(stmt);
    int64_t before = sqlite3_total_changes64(db);
    int code;
    while ((code = sqlite3_step(stmt)) == SQLITE_ROW) {
    }
    if (endRun(stmt, code, start) < 0)
        return -1;
    lastRowid = sqlite3_last_insert_rowid(db);
    return canWrite && sqlite3_total_changes64(db) != before ? sqlite3_changes64(db) : 0;
}
static int64_t sqliteRun(int64_t id) { return runToEnd(stmtAt(id), 0); }
// Runs all statements of the text. Returns how many rows they have changed, or -2 if there are none.
static int64_t runText(int64_t id, const std::string& sql, size_t start, bool hasValues)
{
    Database connection = connectionAt(id);
    std::optional<int64_t> changes;
    for (const char *head = sql.c_str() + start, *tail; *(head += strspn(head, " ;\t\n\v\f\r")); head = tail) {
        SqlitePtr<sqlite3_stmt> prepared;
        if (int code = sqlite3_prepare_v3(connection->db.get(), head, -1, 0, outPtr(prepared), &tail); code != SQLITE_OK)
            return fail(Failure::of(connection->db.get(), head - sql.c_str()));
        if (!prepared)
            continue;
        if (start && sqlite3_bind_parameter_count(prepared.get()))
            return -3;
        int64_t statement = addStatement(connection, std::move(prepared));
        auto finalize = makeScopeExit([=] { sqliteFinalize(statement); });
        // It throws if that closes the connection.
        if (hasValues && !changes && !tell(Occasion::Bind, statement, 0))
            return -1;
        int64_t count = runToEnd(stmtAt(statement), head - sql.c_str());
        if (count < 0)
            return -1;
        changes = changes.value_or(0) + count;
    }
    return changes.value_or(-2);
}
static int64_t sqliteRunText(int64_t id, std::string sql, bool hasValues) { return runText(id, sql, 0, hasValues); }
// The same for the rest of the text that a statement was prepared from. Returns -3 if that has parameters.
static int64_t sqliteRunTail(int64_t id, std::string sql, int64_t statement)
{
    return runText(id, sql, std::min(strlen(sqlite3_sql(stmtAt(statement))), sql.size()), false);
}

static int sqliteStatementSize(int64_t id) { return sqlite3_stmt_status(stmtAt(id), SQLITE_STMTSTATUS_MEMUSED, 0); }
static int sqliteRunCount(int64_t id) { return sqlite3_stmt_status(stmtAt(id), SQLITE_STMTSTATUS_RUN, 0); }
static bool sqliteIsOnRow(int64_t id) { return sqlite3_stmt_busy(stmtAt(id)); }
static bool sqliteIsReadOnly(int64_t id) { return sqlite3_stmt_readonly(stmtAt(id)); }
static int sqliteParameterCount(int64_t id) { return sqlite3_bind_parameter_count(stmtAt(id)); }
static String sqliteParameterName(int64_t id, int index) { return sqliteText(sqlite3_bind_parameter_name(stmtAt(id), index)); }
static int sqliteColumnCount(int64_t id) { return sqlite3_column_count(stmtAt(id)); }
// Their names, or their declared types, which an expression does not have.
static List sqliteColumns(int64_t id, bool wantsTypes)
{
    auto* stmt = stmtAt(id);
    List list(sqlite3_column_count(stmt));
    for (size_t n = 0; n < list.size(); n++) {
        if (const char* text = wantsTypes ? sqlite3_column_decltype(stmt, n) : sqlite3_column_name(stmt, n); text || !wantsTypes)
            list[n] = sqliteText(text);
    }
    return list;
}
// Also while SQLite is calling the program.
static String sqliteExpand(int64_t id)
{
    auto* statement = statementAt(id);
    SqlitePtr<char> text(statement ? sqlite3_expanded_sql(statement->stmt.get()) : nullptr);
    return sqliteText(text.get());
}

#include "NodeDatabases.h"

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(sqliteFailure), STATIC_NATIVE(sqliteStage), STATIC_NATIVE(sqliteUnstage), STATIC_NATIVE(sqliteCopy),
        STATIC_NATIVE(sqliteStageColumn), STATIC_NATIVE(sqliteBindStaged), STATIC_NATIVE(sqliteDefine), STATIC_NATIVE(sqliteReportChanges),
        STATIC_NATIVE(sqliteIsCalling), STATIC_NATIVE(sqliteOpen), STATIC_NATIVE(sqliteOpenImage), STATIC_NATIVE(sqliteClose), STATIC_NATIVE(sqliteSerialize),
        STATIC_NATIVE(sqliteIsInTransaction), STATIC_NATIVE(sqliteLoadExtension), STATIC_NATIVE(sqliteControlFile), STATIC_NATIVE(sqlitePrepare),
        STATIC_NATIVE(sqliteFinalize), STATIC_NATIVE(sqliteReset), STATIC_NATIVE(sqliteUnbind), STATIC_NATIVE(sqliteLastRowid),
        STATIC_NATIVE(sqliteRun), STATIC_NATIVE(sqliteRunText),
        STATIC_NATIVE(sqliteRunTail), STATIC_NATIVE(sqliteStatementSize), STATIC_NATIVE(sqliteRunCount), STATIC_NATIVE(sqliteIsOnRow),
        STATIC_NATIVE(sqliteIsReadOnly), STATIC_NATIVE(sqliteParameterCount), STATIC_NATIVE(sqliteParameterName), STATIC_NATIVE(sqliteColumnCount),
        STATIC_NATIVE(sqliteColumns), STATIC_NATIVE(sqliteExpand),
        STATIC_NATIVE(sqliteOpenForNode), STATIC_NATIVE(sqliteBeDefensive), STATIC_NATIVE(sqliteAllowExtensions), STATIC_NATIVE(sqliteLimit),
        STATIC_NATIVE(sqliteLocation), STATIC_NATIVE(sqliteExecute), STATIC_NATIVE(sqliteAuthorize), STATIC_NATIVE(sqliteDeserialize),
        STATIC_NATIVE(sqliteBackUp), STATIC_NATIVE(sqliteOpenSession), STATIC_NATIVE(sqliteCloseSession), STATIC_NATIVE(sqliteChangesOfSession),
        STATIC_NATIVE(sqliteApplyChanges), STATIC_NATIVE(sqliteBindReal), STATIC_NATIVE(sqliteRefuseResult), STATIC_NATIVE(sqliteStepOnce),
        STATIC_NATIVE(sqliteSource), STATIC_NATIVE(sqliteOrigins) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Databases

#endif
