// The part of StaticDatabases.cpp that only runtime/system/node-sqlite.js needs. That has the rest of what NodeSqlite.cpp does.
// Not every failure leaves its message on the connection.
static int checked(sqlite3* db, int code) { return code == SQLITE_OK ? 0 : fail((sqlite3_errcode(db) & 0xff) == (code & 0xff) ? Failure::of(db) : Failure::of(code)); }
static Value textOrNothing(const char* text) { return text ? Value(sqliteText(text)) : Value(); }
static double ask(std::initializer_list<Value> values) { return callBack(std::span(values)); }

// Connections

static int64_t sqliteOpenForNode(std::string path, bool isReadOnly, bool hasQuotedStrings, bool hasForeignKeys, int timeout)
{
    Bun__initializeSQLite();
    SqlitePtr<sqlite3> db;
    if (int code = sqlite3_open_v2(path.c_str(), outPtr(db), SQLITE_OPEN_URI | (isReadOnly ? SQLITE_OPEN_READONLY : SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE), nullptr); code != SQLITE_OK)
        return fail(db ? Failure::of(db.get()) : Failure::of(code));
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DQS_DML, +hasQuotedStrings, nullptr);
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DQS_DDL, +hasQuotedStrings, nullptr);
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_ENABLE_FKEY, +hasForeignKeys, nullptr);
    sqlite3_busy_timeout(db.get(), timeout);
    int64_t id = addConnection(std::move(db));
    connectionAt(id)->isReentrant = true;
    return id;
}
static void sqliteBeDefensive(int64_t id, bool isOn) { sqlite3_db_config(dbAt(id), SQLITE_DBCONFIG_DEFENSIVE, +isOn, nullptr); }
static void sqliteAllowExtensions(int64_t id, bool isOn) { sqlite3_db_config(dbAt(id), SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, +isOn, nullptr); }
static int sqliteLimit(int64_t id, int which, int value) { return sqlite3_limit(dbAt(id), which, value); }
static String sqliteLocation(int64_t id, std::string name) { return sqliteText(sqlite3_db_filename(dbAt(id), name.c_str())); }
static int sqliteExecute(int64_t id, std::string sql)
{
    auto* db = dbAt(id);
    return sqlite3_exec(db, sql.c_str(), nullptr, nullptr, nullptr) == SQLITE_OK ? 0 : fail(Failure::of(db));
}
static int authorize(void* connection, int action, const char* a, const char* b, const char* c, const char* d)
{
    Calling calling(*static_cast<Connection*>(connection));
    double answer = ask({ static_cast<int>(Occasion::Authorize), action, textOrNothing(a), textOrNothing(b), textOrNothing(c), textOrNothing(d) });
    return std::isnan(answer) ? SQLITE_DENY : clampTo<int>(answer);
}
static void sqliteAuthorize(int64_t id, bool isOn) { sqlite3_set_authorizer(dbAt(id), isOn ? authorize : nullptr, connectionAt(id).get()); }
// Of the staged bytes.
static int sqliteDeserialize(int64_t id, std::string name)
{
    Database connection = connectionAt(id);
    RELEASE_ASSERT(!connection->calls);
    Bytes image = std::exchange(staged, {});
    auto* db = connection->db.get();
    if (checked(db, sqlite3_deserialize(db, name.c_str(), image.data(), image.size(), image.size(), SQLITE_DESERIALIZE_FREEONCLOSE | SQLITE_DESERIALIZE_RESIZEABLE)) < 0)
        return -1;
    return connection->sessions.clear(), 0;
}
// "names" has the path and the names of the source and the target, with a zero between them. Returns how many pages there are.
static int sqliteBackUp(int64_t id, std::string names, int rate)
{
    RELEASE_ASSERT(std::ranges::count(names, 0) == 2);
    const char *path = names.c_str(), *source = path + strlen(path) + 1, *target = source + strlen(source) + 1;
    Database connection = connectionAt(id);
    Calling calling(*connection);
    SqlitePtr<sqlite3> db;
    if (int code = sqlite3_open_v2(path, outPtr(db), SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_URI, nullptr); code != SQLITE_OK)
        return fail(db ? Failure::of(db.get()) : Failure::of(code));
    SqlitePtr<sqlite3_backup> backup { sqlite3_backup_init(db.get(), target, connection->db.get(), source) };
    while (backup) {
        int code = sqlite3_backup_step(backup.get(), rate);
        bool isLocked = code == SQLITE_BUSY || code == SQLITE_LOCKED;
        if (code != SQLITE_OK && code != SQLITE_DONE && !isLocked)
            return fail(Failure::of(code));
        int total = sqlite3_backup_pagecount(backup.get()), remaining = sqlite3_backup_remaining(backup.get());
        if (!remaining) {
            if (code != SQLITE_DONE)
                break;
            code = sqlite3_backup_finish(backup.release());
            return code == SQLITE_OK ? total : fail(Failure::of(code));
        }
        if (!tell(Occasion::Progress, total, remaining))
            return -1;
        if (isLocked)
            sqlite3_sleep(25);
    }
    return fail(Failure::of(db.get()));
}

// Sessions. Each has a position in its connection.

static int64_t sqliteOpenSession(int64_t id, std::string name, std::string table)
{
    auto* db = dbAt(id);
    SqlitePtr<sqlite3_session> session;
    if (checked(db, sqlite3session_create(db, name.c_str(), outPtr(session))) < 0)
        return -1;
    if (checked(db, sqlite3session_attach(session.get(), table.empty() ? nullptr : table.c_str())) < 0)
        return -1;
    auto& sessions = connectionAt(id)->sessions;
    size_t at = std::ranges::find(sessions, nullptr, &SqlitePtr<sqlite3_session>::get) - sessions.begin();
    sessions.resize(std::max(sessions.size(), at + 1));
    return sessions[at] = std::move(session), at;
}
static void sqliteCloseSession(int64_t id, size_t at)
{
    RELEASE_ASSERT(!connectionAt(id)->calls);
    connectionAt(id)->sessions[at] = nullptr;
}
// Stages them, and returns their size.
static int sqliteChangesOfSession(int64_t id, size_t at, bool isPatch)
{
    auto* session = connectionAt(id)->sessions[at].get();
    RELEASE_ASSERT(session);
    int size = 0;
    SqlitePtr<void> bytes;
    int code = (isPatch ? sqlite3session_patchset : sqlite3session_changeset)(session, &size, outPtr(bytes));
    return checked(dbAt(id), code) < 0 ? -1 : (stage(bytes.release(), size), size);
}
// Of the staged bytes. Returns whether it has not been aborted.
static int sqliteApplyChanges(int64_t id)
{
    Database connection = connectionAt(id);
    Calling calling(*connection);
    Bytes changes = std::exchange(staged, {});
    SqlitePtr<uint8_t> owner(changes.data());
    auto filter = [](void*, const char* table) -> int { return ask({ static_cast<int>(Occasion::Filter), sqliteText(table) }) == 1; };
    auto onConflict = [](void*, int kind, sqlite3_changeset_iter*) {
        double answer = ask({ static_cast<int>(Occasion::Conflict), kind });
        return std::isnan(answer) ? SQLITE_CHANGESET_ABORT : clampTo<int>(answer);
    };
    int code = sqlite3changeset_apply(connection->db.get(), changes.size(), changes.data(), filter, onConflict, nullptr);
    return code == SQLITE_OK || code == SQLITE_ABORT ? code == SQLITE_OK : fail(Failure::of(code));
}

// Statements

static bool sqliteBindReal(int64_t id, int index, double x) { return *setParameter(id, index, x); }
static void sqliteRefuseResult(std::string message)
{
    RELEASE_ASSERT(innermostCall && innermostCall->context);
    sqlite3_result_error(innermostCall->context, message.c_str(), -1);
}
// Returns how many rows the last write has changed.
static int64_t sqliteStepOnce(int64_t id)
{
    Running running(id);
    auto* stmt = running.statement.stmt.get();
    int code = sqlite3_step(stmt);
    if (code == SQLITE_ROW && (code = sqlite3_reset(stmt)) == SQLITE_OK)
        code = SQLITE_DONE;
    if (endRun(stmt, code) < 0)
        return -1;
    lastRowid = sqlite3_last_insert_rowid(sqlite3_db_handle(stmt));
    return sqlite3_changes64(sqlite3_db_handle(stmt));
}
// These two also work while it runs.
static String sqliteSource(int64_t id) { return sqliteText(sqlite3_sql(existing(id).stmt.get())); }
static List sqliteOrigins(int64_t id)
{
    auto* stmt = existing(id).stmt.get();
    List list;
    for (int n = 0; n < sqlite3_column_count(stmt); n++) {
        for (auto read : { sqlite3_column_origin_name, sqlite3_column_database_name, sqlite3_column_name, sqlite3_column_table_name, sqlite3_column_decltype })
            list.push_back(textOrNothing(read(stmt, n)));
    }
    return list;
}
