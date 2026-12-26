// The part of StaticNetwork.cpp for Postgres and MySQL, over sql_jsc/static_tier.rs. That says what each function does.
#pragma once

extern "C" void* Bun__StaticSQL__postgresOpen(const Slice texts[6], uint32_t sslMode, uint32_t channelBinding, bool namesStatements);
extern "C" void* Bun__StaticSQL__mysqlOpen(const Slice texts[3], uint32_t sslMode, bool mayAskForKey, bool countsFoundRows, bool hasPath);
extern "C" int32_t Bun__StaticSQL__postgresArrayForm(uint32_t type);
extern "C" void Bun__StaticSQL__free(void*);
extern "C" void Bun__StaticSQL__rows(void*, const RowSink&);
extern "C" int32_t Bun__StaticSQL__mysqlMessage(RustResults, uint32_t which);

using SQLSession = RustSession<Bun__StaticSQL__free>;

static uint64_t postgresOpen(std::string user, std::string password, std::string scramPassword, std::string database, std::string query, std::string path, uint32_t sslMode, uint32_t channelBinding, bool namesStatements)
{
    auto of = SQLSession::sliceOf;
    const Slice texts[] = { of(user), of(password), of(scramPassword), of(database), of(query), of(path) };
    return SQLSession::add(Bun__StaticSQL__postgresOpen(texts, sslMode, channelBinding, namesStatements));
}
static uint64_t mysqlOpen(std::string user, std::string password, std::string database, uint32_t sslMode, bool mayAskForKey, bool countsFoundRows, bool hasPath)
{
    auto of = SQLSession::sliceOf;
    const Slice texts[] = { of(user), of(password), of(database) };
    return SQLSession::add(Bun__StaticSQL__mysqlOpen(texts, sslMode, mayAskForKey, countsFoundRows, hasPath));
}
static int32_t postgresArrayForm(uint32_t type) { return Bun__StaticSQL__postgresArrayForm(type); }
static void sqlFree(uint64_t id) { SQLSession::remove(id); }
static Value mysqlMessage(uint32_t which)
{
    return RustResults::of([=](RustResults results) { return Bun__StaticSQL__mysqlMessage(results, which); });
}

void readRows(uint64_t id, const RowSink& sink)
{
    if (auto* session = SQLSession::find(id))
        Bun__StaticSQL__rows(session->state.get(), sink);
}

#define STATIC_SQL_NATIVES(X)                             \
    X(sqlOutput, int32_t)                                 \
    X(sqlTimeoutText, uint32_t, uint32_t)                 \
    X(postgresRead, SSL*, Slice)                          \
    X(postgresAskForTLS)                                  \
    X(postgresStart, Slice)                               \
    X(postgresStatus)                                     \
    X(postgresEnqueue, int32_t, Slice, Slice, bool, bool) \
    X(postgresNext)                                       \
    X(postgresFailure)                                    \
    X(postgresBegin, bool)                                \
    X(postgresBind, uint32_t, double, Slice)              \
    X(postgresEnd)                                        \
    X(postgresSend, uint8_t, Slice)                       \
    X(postgresRemove, int32_t)                            \
    X(postgresReject, uint32_t)                           \
    X(postgresDiscard)                                    \
    X(postgresHead)                                       \
    X(postgresStage, uint32_t)                            \
    X(postgresCancel, uint32_t)                           \
    X(postgresToStop)                                     \
    X(postgresNoteCancel, bool)                           \
    X(mysqlRead, Slice)                                   \
    X(mysqlLogIn)                                         \
    X(mysqlQuit)                                          \
    X(mysqlStatus)                                        \
    X(mysqlHasRoom)                                       \
    X(mysqlQuery, Slice)                                  \
    X(mysqlBind, uint32_t, double, Slice)                 \
    X(mysqlExecute, Slice, int32_t, Slice)                \
    X(mysqlResume)                                        \
    X(mysqlDescribe)                                      \
    X(mysqlRename, uint32_t, bool, Slice)

#define X(name, ...)                                                                          \
    extern "C" int32_t Bun__StaticSQL__##name(void*, RustResults __VA_OPT__(, ) __VA_ARGS__); \
    static constexpr auto name = OfSession<SQLSession, Bun__StaticSQL__##name>::native;
STATIC_SQL_NATIVES(X)
#undef X
