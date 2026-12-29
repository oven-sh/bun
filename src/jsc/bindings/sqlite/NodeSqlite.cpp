// node:sqlite — native implementation of Node.js's `node:sqlite` module.
// See header for overview.

// Use the same SQLite library bun:sqlite uses so both APIs share one POSIX-
// lock inode map (howtocorrupt.html §2.2.1). On macOS that is the dlopen'd
// system libsqlite3.dylib (LAZY_LOAD_SQLITE=1); Apple's build lacks
// sqlite3_load_extension and older releases lack the session extension, so
// those APIs runtime-gate on the dlsym result and point at
// Database.setCustomSQLite(). On Linux/Windows the bundled amalgamation is
// linked.
#ifndef LAZY_LOAD_SQLITE
#define LAZY_LOAD_SQLITE 0
#endif

// The bundled amalgamation's version, for process.versions.sqlite before any
// library is loaded. On the LAZY_LOAD_SQLITE (macOS) branch SQLITE_VERSION
// comes from the SDK's <sqlite3.h> — the CI build machine's, not what runs
// — so use this deterministic constant instead. The static_assert on the
// !LAZY branch below fails the Linux/Windows build if it drifts from
// sqlite3_local.h.
#define BUN_SQLITE_BUNDLED_VERSION "3.54.1"
#define BUN_SQLITE_BUNDLED_VERSION_NUMBER 3054001

#if LAZY_LOAD_SQLITE
#include "lazy_sqlite3.h"
#define LAZY_SQLITE_HAS_LOAD_EXTENSION() (lazy_sqlite3_load_extension != nullptr)
#else
#ifndef SQLITE_ENABLE_SESSION
#define SQLITE_ENABLE_SESSION 1
#endif
#ifndef SQLITE_ENABLE_PREUPDATE_HOOK
#define SQLITE_ENABLE_PREUPDATE_HOOK 1
#endif
#ifndef SQLITE_ENABLE_COLUMN_METADATA
#define SQLITE_ENABLE_COLUMN_METADATA 1
#endif
#include "sqlite3_local.h"
static_assert(BUN_SQLITE_BUNDLED_VERSION_NUMBER == SQLITE_VERSION_NUMBER,
    "update BUN_SQLITE_BUNDLED_VERSION to match sqlite3_local.h");
static constexpr bool lazy_sqlite3_has_session = true;
#define LAZY_SQLITE_HAS_LOAD_EXTENSION() true
#endif

#include "NodeSqlite.h"
#include "BunPermission.h"
#include "SqliteUserFunction.h"

#include "ZigGlobalObject.h"
#include "ErrorCode.h"
#include "BunString.h"
#include "JSDOMBinding.h"
#include "JSDOMGlobalObjectInlines.h"
#include "DOMIsoSubspaces.h"
#include "DOMClientIsoSubspaces.h"
#include "BunClientData.h"
#include "DecodedString.h"

#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSCast.h>
#include <JavaScriptCore/JSObjectInlines.h>
#include <JavaScriptCore/JSCellInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSBigInt.h>
#include <JavaScriptCore/LazyClassStructureInlines.h>
#include <JavaScriptCore/LazyPropertyInlines.h>
#include <JavaScriptCore/JSCJSValueInlines.h>
#include <JavaScriptCore/IteratorOperations.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/TypedArrayInlines.h>
#include <JavaScriptCore/JSArrayBufferViewInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <JavaScriptCore/JSDestructibleObjectHeapCellType.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/JSIteratorPrototype.h>
#include <wtf/Lock.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/StdLibExtras.h>
#include <wtf/URL.h>
#include <wtf/text/MakeString.h>
#include <charconv>
#include <limits>
#include <string>

// The SQLite session-extension constants (SQLITE_CHANGESET_*) are only
// defined in the amalgamation header when SQLITE_ENABLE_SESSION is set at
// compile time. node:sqlite exposes them unconditionally, so fall back to
// the documented values when the macros are unavailable.
#ifndef SQLITE_CHANGESET_OMIT
#define SQLITE_CHANGESET_OMIT 0
#define SQLITE_CHANGESET_REPLACE 1
#define SQLITE_CHANGESET_ABORT 2
#define SQLITE_CHANGESET_DATA 1
#define SQLITE_CHANGESET_NOTFOUND 2
#define SQLITE_CHANGESET_CONFLICT 3
#define SQLITE_CHANGESET_CONSTRAINT 4
#define SQLITE_CHANGESET_FOREIGN_KEY 5
#endif

// Defined in JSSQLStatement.cpp so bun:sqlite (which does not depend on this file) owns it.
extern "C" void Bun__sqliteCheckpointForTermination(sqlite3*);
extern "C" bool Bun__canLoadLibrary(const char*);

// process.versions.sqlite — the loaded library's version if a library has
// been loaded. Otherwise probe the library that WOULD be loaded via a
// throwaway dlopen and cache the result, WITHOUT assigning the global
// sqlite3_handle — so reading process.versions still doesn't defeat
// Database.setCustomSQLite(), and callers who read it before the first
// open see the version the runtime actually uses (not the bundled
// constant, which on macOS isn't linked into the binary at all).
#if LAZY_LOAD_SQLITE && !OS(WINDOWS)
static const char* probeSqliteVersion()
{
    void* h = dlopen(sqliteLibraryToLoad(), RTLD_LAZY | RTLD_LOCAL);
    if (!h) return nullptr;
    auto fn = reinterpret_cast<const char* (*)()>(dlsym(h, "sqlite3_libversion"));
    const char* out = nullptr;
    if (fn) {
        static char buf[24];
        const char* v = fn();
        size_t n = v ? strnlen(v, sizeof(buf) - 1) : 0;
        memcpy(buf, v, n);
        buf[n] = '\0';
        out = buf;
    }
    dlclose(h);
    return out;
}
#endif

extern "C" const char* Bun__sqlite3_version()
{
#if LAZY_LOAD_SQLITE
    if (sqlite3_handle && lazy_sqlite3_libversion)
        return lazy_sqlite3_libversion();
#if !OS(WINDOWS)
    static const char* probed = JSC::callRemovable<Bun::Feature::ProcessInformation, JSC::RemovedFeatureStub::ReturnDefault, probeSqliteVersion>();
    if (probed) return probed;
#endif
#endif
    return BUN_SQLITE_BUNDLED_VERSION;
}

namespace Bun {

using namespace JSC;
using namespace WebCore;

// Adopt a sqlite3_malloc'd buffer (serialize/changeset/patchset output) as a
// Uint8Array without a copy; the ArrayBuffer destructor runs sqlite3_free.
// Same technique bun:sqlite's serialize() uses (JSSQLStatement.cpp).
static JSC::JSUint8Array* adoptSqliteBuffer(JSGlobalObject* globalObject, SqlitePtr<void>&& data, size_t len)
{
    auto* structure = globalObject->typedArrayStructureWithTypedArrayType<JSC::TypeUint8>();
    if (!data || !len)
        return JSC::JSUint8Array::create(globalObject, structure, 0);
    auto buffer = ArrayBuffer::createFromBytes({ static_cast<uint8_t*>(data.release()), len },
        createSharedTask<void(void*)>([](void* p) { sqlite3_free(p); }));
    return JSC::JSUint8Array::create(globalObject, structure, WTF::move(buffer), 0, len);
}

// ─────────────────────────────────────────────────────────────────────────────
// Error helpers (match Node.js node_sqlite.cc shapes)
// ─────────────────────────────────────────────────────────────────────────────

// `errcode` is the extended result code and `errstr` its canonical English text, as in
// node_sqlite.cc, where applyChangeset() is the one caller that sets no `errstr`.
static JSObject* createNodeSqliteError(JSGlobalObject* globalObject, int errcode, const WTF::String& message, bool withErrstr = true)
{
    auto& vm = getVM(globalObject);
    auto* zigGlobal = defaultGlobalObject(globalObject);
    JSObject* error = createError(zigGlobal, ErrorCode::ERR_SQLITE_ERROR, message);
    Bun::putDirectNamed(vm, error, "errcode"_s, jsNumber(errcode));
    if (withErrstr)
        Bun::putDirectNamed(vm, error, "errstr"_s, jsString(vm, WTF::String::fromUTF8(sqlite3_errstr(errcode)).releaseImpl()));
    return error;
}

static void throwSqliteError(JSGlobalObject* globalObject, ThrowScope& scope, sqlite3* db)
{
    scope.throwException(globalObject,
        createNodeSqliteError(globalObject, sqlite3_extended_errcode(db), sqliteText(sqlite3_errmsg(db))));
}

static void throwSqliteMessage(JSGlobalObject* globalObject, ThrowScope& scope, int errcode, const WTF::String& message)
{
    scope.throwException(globalObject, createNodeSqliteError(globalObject, errcode, message));
}

// The session extension, sqlite3_deserialize, sqlite3_db_config, and friends
// report failure only in their RETURN code, so `r` is truth. Use the handle's
// richer extended code/message only when its primary code AGREES with `r`.
static void throwSqliteReturnCodeError(JSGlobalObject* globalObject, ThrowScope& scope, sqlite3* db, int r)
{
    // A stale prior error or a benign SQLITE_ROW/DONE left on the handle
    // never matches `r`, so neither can ever be reported in place of it.
    int onHandle = db ? sqlite3_extended_errcode(db) : SQLITE_OK;
    if ((onHandle & 0xff) == (r & 0xff)) {
        throwSqliteError(globalObject, scope, db);
        return;
    }
    throwSqliteMessage(globalObject, scope, r, sqliteText(sqlite3_errstr(r)));
}

// Node's THROW_ERR_INVALID_STATE(...) emits the message verbatim; Bun's
// generic helper prepends "Invalid state: ". Several upstream tests
// (test-sqlite-session.js, test-sqlite-template-tag.js, …) assert the
// exact message string, so use a local throw that matches Node's format.
static EncodedJSValue throwNodeState(JSGlobalObject* globalObject, ThrowScope& scope, const WTF::String& message)
{
    auto* zigGlobal = defaultGlobalObject(globalObject);
    scope.throwException(globalObject, createError(zigGlobal, ErrorCode::ERR_INVALID_STATE, message));
    return {};
}

// Node.js installs these getters via InstanceTemplate()->SetAccessorProperty
// (DontDelete), so they are OWN properties — Object.keys(db) lists them and
// {...db} copies them. Install in each finishCreation rather than on the
// prototype; subsequent instances follow the cached structure transitions.
static ALWAYS_INLINE void putNodeInstanceGetter(VM& vm, JSObject* target, ASCIILiteral name, JSC::GetValueFunc getter)
{
    target->putDirectCustomAccessor(vm, Identifier::fromString(vm, name),
        CustomGetterSetter::create(vm, getter, nullptr),
        PropertyAttribute::CustomAccessor | PropertyAttribute::DontDelete);
}

#define REQUIRE_DB_OPEN(db)                                                       \
    do {                                                                          \
        if ((db)->connection() == nullptr) {                                      \
            return throwNodeState(globalObject, scope, "database is not open"_s); \
        }                                                                         \
    } while (0)

static constexpr ASCIILiteral inAuthorizerMessage = "database cannot be accessed from an authorizer callback"_s;

// https://www.sqlite.org/c3ref/set_authorizer.html: the callback must not modify its connection.
#define REQUIRE_NOT_IN_AUTHORIZER(db)                                        \
    do {                                                                     \
        if ((db)->isInAuthorizer()) [[unlikely]]                             \
            return throwNodeState(globalObject, scope, inAuthorizerMessage); \
    } while (0)

#define REQUIRE_STMT(self)                                                                \
    do {                                                                                  \
        if ((self)->isFinalized()) {                                                      \
            return throwNodeState(globalObject, scope, "statement has been finalized"_s); \
        }                                                                                 \
    } while (0)

// run()/get()/all()/iterate() call sqlite3_reset before stepping. If a UDF
// invoked from this statement's own step() re-enters that path,
// sqlite3_reset corrupts the running VDBE and sqlite3_step segfaults (Node
// v26.3.0 crashes here too). Refuse before touching the handle.
#define REQUIRE_STMT_IDLE(self)                                                                  \
    do {                                                                                         \
        if ((self)->isStepping()) [[unlikely]]                                                   \
            return throwNodeState(globalObject, scope, "statement is already being executed"_s); \
    } while (0)

// Pin the owning database for the duration of a StatementSync call that
// may re-enter JS (bindParams getters, UDFs, aggregate callbacks). It
// goes before REQUIRE_STMT because entering the scope can run a callback.
#define BUSY_SCOPE_STMT(self) \
    JSDatabaseSync::BusyScope busy__ { (self)->database(), (self) }

// Node.js's node_sqlite.cc validation errors use a fixed phrasing that the
// upstream test suite asserts on verbatim. Bun's generic ERR_INVALID_ARG_TYPE
// helper produces a slightly different sentence, so emit Node's form here.
static EncodedJSValue throwNodeArgType(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral argName, ASCIILiteral typeName)
{
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
        makeString("The \""_s, argName, "\" argument must be "_s, typeName, "."_s));
}

// `db.limits` property-name → SQLITE_LIMIT_* mapping. The ids are
// contiguous (0..10) and equal their array index; DatabaseSyncOpen-
// Configuration::initialLimits relies on that. static_assert picks up
// any drift if the amalgamation ever renumbers them.
struct NodeSqliteLimitInfo {
    ASCIILiteral name;
    int id;
};
static constexpr std::array<NodeSqliteLimitInfo, kNodeSqliteLimitCount> kLimitMapping { {
    { "length"_s, SQLITE_LIMIT_LENGTH },
    { "sqlLength"_s, SQLITE_LIMIT_SQL_LENGTH },
    { "column"_s, SQLITE_LIMIT_COLUMN },
    { "exprDepth"_s, SQLITE_LIMIT_EXPR_DEPTH },
    { "compoundSelect"_s, SQLITE_LIMIT_COMPOUND_SELECT },
    { "vdbeOp"_s, SQLITE_LIMIT_VDBE_OP },
    { "functionArg"_s, SQLITE_LIMIT_FUNCTION_ARG },
    { "attach"_s, SQLITE_LIMIT_ATTACHED },
    { "likePatternLength"_s, SQLITE_LIMIT_LIKE_PATTERN_LENGTH },
    { "variableNumber"_s, SQLITE_LIMIT_VARIABLE_NUMBER },
    { "triggerDepth"_s, SQLITE_LIMIT_TRIGGER_DEPTH },
} };
static_assert(SQLITE_LIMIT_LENGTH == 0 && SQLITE_LIMIT_TRIGGER_DEPTH == 10,
    "kLimitMapping / DatabaseSyncOpenConfiguration::initialLimits assume contiguous SQLITE_LIMIT_* ids");

static inline int findLimitId(const WTF::String& name)
{
    for (const auto& info : kLimitMapping) {
        if (name == info.name) return info.id;
    }
    return -1;
}

// V8's IsInt32().
static std::optional<int32_t> exactInt32(JSValue value)
{
    if (value.isInt32())
        return value.asInt32();
    if (!value.isNumber())
        return std::nullopt;
    double number = value.asNumber();
    if (std::trunc(number) != number || number < INT32_MIN || number > INT32_MAX || (!number && std::signbit(number)))
        return std::nullopt;
    return static_cast<int32_t>(number);
}

static std::optional<int32_t> readFunctionLength(JSGlobalObject* globalObject, ThrowScope& scope, JSObject* function, ASCIILiteral name)
{
    JSValue length = function->get(globalObject, JSC::Identifiers::lengthAtom());
    RETURN_IF_EXCEPTION(scope, std::nullopt);
    auto result = exactInt32(length);
    if (!result)
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, makeString("The \""_s, name, ".length\" property must be an integer."_s));
    return result;
}

static JSValue sqliteIntegerToJS(JSGlobalObject* globalObject, int64_t value, bool useBigInts)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    if (useBigInts)
        RELEASE_AND_RETURN(scope, JSBigInt::createFrom(globalObject, value));
    if (value > JSC::maxSafeInteger() || value < -JSC::maxSafeInteger()) {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE,
            makeString("Value is too large to be represented as a JavaScript number: "_s, value));
        return {};
    }
    return jsNumber(static_cast<double>(value));
}

static bool readBoolOption(JSGlobalObject* globalObject, ThrowScope& scope, JSObject* options, ASCIILiteral name, bool& out)
{
    auto& vm = getVM(globalObject);
    JSValue v = options->get(globalObject, Identifier::fromString(vm, name));
    RETURN_IF_EXCEPTION(scope, false);
    if (v.isUndefined()) return true;
    if (!v.isBoolean()) {
        // Match Node.js's node_sqlite.cc error text exactly — the upstream
        // tests assert on the message string, not just the code.
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            makeString("The \"options."_s, name, "\" argument must be a boolean."_s));
        return false;
    }
    out = v.asBoolean();
    return true;
}

// After a sqlite3_step/sqlite3_exec that may have re-entered JS via a
// user-defined function: if the JS callback threw, the pending exception
// on the VM is the real error and any SQLITE_ERROR from sqlite is just
// the "user function raised an exception" wrapper — propagate it instead.
// Node's m_ignoreNextSqliteError flag is unnecessary; the pending
// exception IS the signal.
#define CHECK_UDF_EXCEPTION(scope) RETURN_IF_EXCEPTION(scope, {})

// A statement that failed for a reason of its own reports that, not what the cleanup after it threw.
#define CHECK_STEP_EXCEPTION(scope, db, r)                                                                          \
    do {                                                                                                            \
        if (std::exchange((db)->m_didCleanupThrow, false) && r != SQLITE_OK && r != SQLITE_ROW && r != SQLITE_DONE) \
            (void)scope.tryClearException();                                                                        \
        CHECK_UDF_EXCEPTION(scope);                                                                                 \
    } while (0)

template<typename Source>
static inline JSValue sqliteToJS(JSGlobalObject* globalObject, Source source, bool useBigInts)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    switch (source.type()) {
    case SQLITE_INTEGER:
        RELEASE_AND_RETURN(scope, sqliteIntegerToJS(globalObject, source.int64(), useBigInts));
    case SQLITE_FLOAT:
        return jsDoubleNumber(source.real());
    case SQLITE_TEXT: {
        size_t len = source.bytes();
        const unsigned char* text = source.text();
        if (len == 0 || text == nullptr) return jsEmptyString(vm);
        return jsDecodedString(vm, sqliteText(reinterpret_cast<const char*>(text), len));
    }
    case SQLITE_BLOB: {
        size_t len = source.bytes();
        RELEASE_AND_RETURN(scope, sqliteBytes(globalObject, source.blob(), len));
    }
    default:
        return jsNull();
    }
}

enum class SqliteFromJS : uint8_t {
    // Also with an exception pending.
    Done,
    BigIntTooLarge,
    Unsupported,
};

// `r` is SQLite's result code.
template<typename Sink>
static SqliteFromJS sqliteFromJS(JSGlobalObject* globalObject, ThrowScope& scope, Sink sink, JSValue value, int& r)
{
    if (value.isNumber()) {
        // Always REAL, as in Node. isInt32() is a tag-bit check: literal 42 and
        // Float64Array[0] = 42 would get different storage classes.
        r = sink.real(value.asNumber());
    } else if (value.isString()) {
        auto str = value.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, SqliteFromJS::Done);
        auto utf8 = Bun::UTF8View::tryCreate(globalObject, scope, str);
        RETURN_IF_EXCEPTION(scope, SqliteFromJS::Done);
        r = sink.text(utf8->span());
    } else if (value.isUndefinedOrNull()) {
        r = sink.null();
    } else if (value.isBigInt()) {
        // toBigInt64 truncates; detect loss by round-tripping.
        int64_t v = JSBigInt::toBigInt64(value);
        JSValue roundTrip = JSBigInt::createFrom(globalObject, v);
        RETURN_IF_EXCEPTION(scope, SqliteFromJS::Done);
        if (JSBigInt::compare(value, roundTrip) != JSBigInt::ComparisonResult::Equal)
            return SqliteFromJS::BigIntTooLarge;
        r = sink.int64(v);
    } else if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value)) {
        r = sink.blob(view->span());
    } else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(value)) {
        r = sink.blob(buffer->impl()->span());
    } else {
        return SqliteFromJS::Unsupported;
    }
    return SqliteFromJS::Done;
}

// What function() and aggregate() give to SqliteUserFunction.h.
struct NodeSqliteCallbacks {
    JSGlobalObject* globalObject;
    JSDatabaseSync* database;
    bool useBigInts;

    JSValue toJS(sqlite3_value* value) const { return sqliteToJS(globalObject, SqliteArgument { value }, useBigInts); }

    // The messages are Node's; sqlite3_step() makes an ERR_SQLITE_ERROR of them.
    void setResult(sqlite3_context* ctx, JSValue value) const
    {
        auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
        int r;
        switch (sqliteFromJS(globalObject, scope, SqliteResult { ctx }, value, r)) {
        case SqliteFromJS::Done:
            break;
        case SqliteFromJS::BigIntTooLarge:
            sqlite3_result_error(ctx, "BigInt value is too large for SQLite", -1);
            break;
        case SqliteFromJS::Unsupported:
            sqlite3_result_error(ctx, value.inherits<JSPromise>() ? "Asynchronous user-defined functions are not supported" : "Returned JavaScript value cannot be converted to a SQLite value", -1);
            break;
        }
    }

    struct CallbackScope : JSDatabaseSync::CallbackScope {
        explicit CallbackScope(const NodeSqliteCallbacks& callbacks)
            : JSDatabaseSync::CallbackScope(callbacks.database)
        {
        }
    };
    static constexpr bool undefinedKeepsAccumulator = false;
    static JSValue thisOfStartAndResult() { return jsNull(); }
};

// Generic (uncached) null-prototype row builder. Used when no
// JSStatementSync owner is available to hold the cached Structure, or
// when the column set is too wide for the inline-capacity fast path.
static JSValue rowToObject(JSGlobalObject* globalObject, ThrowScope& scope, sqlite3_stmt* stmt, int numCols, bool useBigInts)
{
    auto& vm = getVM(globalObject);
    JSObject* row = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    RETURN_IF_EXCEPTION(scope, {});
    for (int i = 0; i < numCols; ++i) {
        JSValue v = sqliteToJS(globalObject, SqliteColumn { stmt, i }, useBigInts);
        RETURN_IF_EXCEPTION(scope, {});
        const char* name = sqlite3_column_name(stmt, i);
        // Column names are user-controlled (`SELECT 1 AS "0"`); an
        // index-string key must go to indexed storage, not through
        // putDirect's named-property path (which asserts !parseIndex).
        row->putDirectMayBeIndex(globalObject, Identifier::fromString(vm, sqliteText(name)), v);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return row;
}

// Fast-path row builder that reuses a precomputed null-prototype
// Structure. Every row from the same statement has identical column
// names, so instead of re-hashing each name per row we build the shape
// once (JSStatementSync::ensureRowStructure) and then place values
// directly at their known inline-offset. This is the same technique
// bun:sqlite's constructResultObject() uses and is what makes .all()
// on wide result sets competitive.
static JSValue rowToObjectCached(JSGlobalObject* globalObject, ThrowScope& scope, JSStatementSync* owner, int numCols, bool useBigInts)
{
    auto& vm = getVM(globalObject);
    sqlite3_stmt* stmt = owner->statement();
    Structure* structure = owner->ensureRowStructure(globalObject);
    if (!structure) {
        // Too many columns for inline storage or pathological names —
        // fall back to the generic path.
        return rowToObject(globalObject, scope, stmt, numCols, useBigInts);
    }
    JSObject* row = JSC::constructEmptyObject(vm, structure);
    const auto& offsets = owner->columnOffsets();
    // The offsets were checked after this run's first step() and all
    // callers pass a post-step numCols, so these agree. The min()
    // is a belt-and-suspenders bound so any future caller that
    // passes a stale count can't walk past the offsets vector.
    int limit = std::min(numCols, static_cast<int>(offsets.size()));
    for (int i = 0; i < limit; ++i) {
        JSValue v = sqliteToJS(globalObject, SqliteColumn { stmt, i }, useBigInts);
        RETURN_IF_EXCEPTION(scope, {});
        int8_t off = offsets[static_cast<size_t>(i)];
        // Duplicate names map to the same offset, so a later column
        // overwrites the earlier one — last-wins, matching Node's
        // V8 Object::Set() loop and the generic rowToObject() path.
        row->putDirectOffset(vm, static_cast<PropertyOffset>(off), v);
    }
    return row;
}

static JSValue rowToArray(JSGlobalObject* globalObject, ThrowScope& scope, sqlite3_stmt* stmt, int numCols, bool useBigInts)
{
    auto& vm = getVM(globalObject);
    (void)vm;
    JSArray* row = constructEmptyArray(globalObject, nullptr, numCols);
    RETURN_IF_EXCEPTION(scope, {});
    for (int i = 0; i < numCols; ++i) {
        JSValue v = sqliteToJS(globalObject, SqliteColumn { stmt, i }, useBigInts);
        RETURN_IF_EXCEPTION(scope, {});
        row->putDirectIndex(globalObject, i, v);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return row;
}

// ─────────────────────────────────────────────────────────────────────────────
// JSDatabaseSync
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSDatabaseSync::s_info = { "Database"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDatabaseSync) };
const ClassInfo JSDatabaseSyncPrototype::s_info = { "Database"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDatabaseSyncPrototype) };
const ClassInfo JSDatabaseSyncConstructor::s_info = { "Database"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDatabaseSyncConstructor) };

JSDatabaseSync* JSDatabaseSync::create(VM& vm, Structure* structure, WTF::String&& location, DatabaseSyncOpenConfiguration&& config)
{
    auto* ptr = new (NotNull, allocateCell<JSDatabaseSync>(vm)) JSDatabaseSync(vm, structure);
    ptr->finishCreation(vm);
    ptr->m_location = std::move(location);
    ptr->m_config = std::move(config);
    ptr->m_enableLoadExtension = ptr->m_config.allowExtension;
    return ptr;
}

JSC_DECLARE_CUSTOM_GETTER(jsDatabaseSyncIsOpen);
JSC_DECLARE_CUSTOM_GETTER(jsDatabaseSyncIsTransaction);
JSC_DECLARE_CUSTOM_GETTER(jsDatabaseSyncLimits);

void JSDatabaseSync::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    putNodeInstanceGetter(vm, this, "isOpen"_s, jsDatabaseSyncIsOpen);
    putNodeInstanceGetter(vm, this, "isTransaction"_s, jsDatabaseSyncIsTransaction);
    putNodeInstanceGetter(vm, this, "limits"_s, jsDatabaseSyncLimits);
}

// DatabaseSync handles are GC cells and the VM is not destructed on a normal
// exit, so an unclosed file-backed database would never reach
// sqlite3_close_v2(); Node closes them on environment teardown.
static WTF::Lock openDatabasesLock;
// Keyed by the owning VM, captured while the cell is provably alive: the exit
// walk filters on the stored pointer instead of dereferencing cells that
// another thread's heap may be sweeping. Entries are not GC roots.
struct OpenDatabaseOwner {
    JSC::VM* vm;
    // The Bun.ModuleGraph context whose script opened it (0: none): closed when that graph is disposed.
    WebCore::ScriptExecutionContextIdentifier graphContext;
};
static WTF::HashMap<JSDatabaseSync*, OpenDatabaseOwner>& openDatabases()
{
    static WTF::NeverDestroyed<WTF::HashMap<JSDatabaseSync*, OpenDatabaseOwner>> map;
    return map;
}

static void registerOpenDatabase(JSDatabaseSync* db, JSC::JSGlobalObject* globalObject)
{
    // The destructor is what removes the raw pointer again (via
    // closeInternal), so it must run before the cell's memory is reused.
    static_assert(JSDatabaseSync::needsDestruction == JSC::NeedsDestruction);
    WTF::Locker locker { openDatabasesLock };
    openDatabases().set(db, OpenDatabaseOwner { &globalObject->vm(), WebCore::ScriptExecutionContext::ownerOfSQLiteDatabase(globalObject) });
}

static void unregisterOpenDatabase(JSDatabaseSync* db)
{
    WTF::Locker locker { openDatabasesLock };
    openDatabases().remove(db);
}

JSDatabaseSync::~JSDatabaseSync()
{
    // Reachable with a BusyScope still on the stack only when process.exit()
    // was called from inside a UDF/authorizer and the heap is destructed on
    // exit; closing the connection mid-sqlite3_step is a use-after-free.
    if (!isBusy()) {
        closeInternal(false);
        return;
    }
    // Nothing here calls into SQLite: the handles are left to the exit.
    (void)m_db.release();
    (void)m_deferredClose.release();
    for (auto& stmt : m_orphanedStatements)
        (void)stmt.release();
    for (auto& record : m_sessions)
        (void)record->handle.release();
    // Neither a statement nor the registry may keep a pointer into this cell.
    while (!m_statements.isEmpty())
        m_statements.begin()->remove();
    unregisterOpenDatabase(this);
}

void JSDatabaseSync::closeInternal(bool mayCallScript)
{
    if (!m_db) return;
    m_deferredClose = WTF::move(m_db);
    if (!isBusy())
        finishDeferredClose(mayCallScript);
}

void JSDatabaseSync::finishDeferredClose(bool mayCallScript)
{
    ASSERT(!isBusy());
    // open() refuses while m_deferredClose is set, so m_db is still null and
    // m_sessions / m_callbacks belong to the deferred handle.
    ASSERT(!m_db);
    // sqlite3_finalize() can call an aggregate's xFinal, which runs script:
    // the depth keeps a BusyScope it takes from coming back here.
    ++m_busyDepth;
    finalizeStatements(mayCallScript);
    --m_busyDepth;
    // Sessions must go before close_v2: the preupdate hook they install
    // keeps a back-pointer into the connection, and close_v2 does NOT
    // tear them down.
    deleteTrackedSessions();
    m_deferredClose = nullptr;
    m_isTraced = false;
    unregisterOpenDatabase(this);
    m_callbacks.clear(this);
}

void JSDatabaseSync::trackStatement(JSStatementSync& statement)
{
    m_statements.append(&statement);
}

void JSDatabaseSync::finalizeStatement(JSStatementSync& statement)
{
    WTF::SetForScope finalizing { m_isFinalizingStatements, true };
    statement.finalizeStatement();
}

void JSDatabaseSync::finalizeStatements(bool mayCallScript)
{
    WTF::SetForScope finalizing { m_isFinalizingStatements, true };
    // From the head each time: xFinal can run script, so a GC can sweep
    // (and unlink) any other statement in between.
    while (!m_statements.isEmpty())
        m_statements.begin()->finalizeStatement(mayCallScript);
    while (!m_orphanedStatements.isEmpty())
        sqliteFinalize(m_orphanedStatements.takeLast(), mayCallScript);
}

void JSDatabaseSync::finalizeOrphanedStatements()
{
    auto* globalObject = this->globalObject();
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    WTF::SetForScope finalizing { m_isFinalizingStatements, true };
    while (!m_orphanedStatements.isEmpty()) {
        sqlite3_finalize(m_orphanedStatements.takeLast().release());
        // An exception from a callback is unrelated to the current call, so report it instead of throwing it.
        if (auto* exception = scope.exception(); exception && !vm.hasPendingTerminationException()) [[unlikely]] {
            scope.clearException();
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        }
    }
}

void JSDatabaseSync::traceIfSubscribed()
{
    bool isSubscribed = defaultGlobalObject(globalObject())->diagnosticsHook(DiagnosticsHook::SqliteQuery);
    if (isSubscribed == m_isTraced || !m_db) [[likely]]
        return;
    m_isTraced = isSubscribed;
    sqlite3_trace_v2(m_db.get(), isSubscribed ? SQLITE_TRACE_PROFILE : 0, didFinishQuery, this);
}

int JSDatabaseSync::didFinishQuery(unsigned, void* database, void* statement, void* nanoseconds)
{
    // A statement that is finalized before its last row has not finished.
    if (sqliteScriptIsForbidden)
        return 0;
    auto* db = static_cast<JSDatabaseSync*>(database);
    if (db->m_isFinalizingStatements)
        return 0;

    auto* stmt = static_cast<sqlite3_stmt*>(statement);
    SqlitePtr<char> expanded { sqlite3_expanded_sql(stmt) };
    if (const char* sql = expanded ? expanded.get() : sqlite3_sql(stmt))
        db->m_finishedQueries.append({ sqliteText(sql), *static_cast<sqlite3_int64*>(nanoseconds) });
    return 0;
}

void JSDatabaseSync::publishFinishedQueries(JSStatementSync* statement)
{
    auto* globalObject = defaultGlobalObject(this->globalObject());
    auto& vm = getVM(globalObject);
    auto queries = std::exchange(m_finishedQueries, {});

    // The call that ran them is about to return, maybe with an exception. That one waits.
    (void)vm.hasExceptionsAfterHandlingTraps();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    auto* pending = scope.exception();
    if (!scope.tryClearException())
        return;

    CallbackScope publishing { this };
    std::optional<JSStatementSync::SteppingScope> stepping;
    if (statement)
        stepping.emplace(statement);

    for (auto& query : queries) {
        JSObject* hook = globalObject->diagnosticsHook(DiagnosticsHook::SqliteQuery);
        if (!hook)
            break;
        MarkedArgumentBuffer args;
        args.append(jsString(vm, query.sql.impl()));
        args.append(this);
        args.append(jsNumber(static_cast<double>(query.nanoseconds)));
        JSC::call(globalObject, hook, JSC::getCallData(hook), jsUndefined(), args);
        if (auto* exception = scope.exception()) [[unlikely]] {
            if (!scope.tryClearException())
                return;
            Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
        }
    }

    if (pending) {
        {
            auto throwScope = DECLARE_THROW_SCOPE(vm);
            throwScope.throwException(globalObject, pending);
        }
        (void)scope.exception();
    }
}

// Called from the exiting VM's teardown once script is forbidden and its child workers are
// joined: closes that VM's entries; others are skipped by the stored-VM comparison without
// touching the foreign cell.
// Not inlined: the link cuts the Sqlite feature at this call, and link-time optimization would copy the body into the caller's guard.
extern "C" NEVER_INLINE void Bun__closeAllNodeSqliteDatabasesForTermination(JSC::JSGlobalObject* globalObject)
{
    JSC::VM* exitingVM = &globalObject->vm();
    WTF::Vector<JSDatabaseSync*> toClose;
    {
        WTF::Locker locker { openDatabasesLock };
        for (auto& entry : openDatabases()) {
            if (entry.value.vm == exitingVM)
                toClose.append(entry.key);
        }
    }
    for (auto* db : toClose) {
        // process.exit() inside a UDF/authorizer reaches here with
        // sqlite3_step() still on the C stack; closing that connection is
        // the same use-after-free a busy close() refuses. Leave it alone.
        if (db->isBusy())
            continue;
        if (sqlite3* handle = db->connection())
            Bun__sqliteCheckpointForTermination(handle);
        // closeInternal() re-takes openDatabasesLock to unregister, so the
        // snapshot lock above must already be dropped; it also nulls m_db,
        // making a later GC destructor a no-op rather than a double close.
        db->closeInternal(false);
    }
}

// The databases script of a Bun.ModuleGraph opened, when that graph is disposed.
extern "C" void Bun__closeNodeSqliteDatabasesOfGraphContext(WebCore::ScriptExecutionContextIdentifier graphContext)
{
    WTF::Vector<JSDatabaseSync*> toClose;
    {
        WTF::Locker locker { openDatabasesLock };
        for (auto& entry : openDatabases()) {
            if (entry.value.graphContext == graphContext)
                toClose.append(entry.key);
        }
    }
    // (dispose() from inside a UDF/authorizer: closeInternal() leaves the connection to the
    // outermost BusyScope, which unwinds here, unlike at process exit.)
    for (auto* db : toClose)
        db->closeInternal(false);
}

void JSDatabaseSync::deleteTrackedSessions()
{
    for (auto& record : m_sessions) {
        // Every caller enters with m_busyDepth == 0 (deserialize() checks
        // isBusy() before taking its own BusyScope), and inUse is only set
        // inside a nested BusyScope that completes synchronously, so this
        // can never see a live changeset().
        ASSERT(!record->inUse);
        record->handle = nullptr;
    }
    m_sessions.clear();
}

void JSDatabaseSync::sweepOrphanedSessions()
{
    // Deferred cleanup for sessions whose JS wrapper was GC'd without
    // close(): the wrapper's destructor cannot call into SQLite (it can run
    // mid-sqlite3_step), so it only drops its ref. Skip while busy — a
    // UDF callback can re-enter exec()/prepare() while the connection is
    // inside sqlite3_step and the preupdate hook may be iterating sessions.
    if (m_sessions.isEmpty() || m_busyDepth > 0)
        return;
    m_sessions.removeAllMatching([](auto& record) { return record->hasOneRef(); });
}

static int nodeSqliteAuthorizerCallback(void* userData, int actionCode, const char*, const char*, const char*, const char*);

bool JSDatabaseSync::open(JSGlobalObject* globalObject, ThrowScope& scope)
{
    // m_deferredClose: close() from inside a UDF/authorizer stashed the old
    // handle and its close_v2 runs when the outermost BusyScope unwinds.
    // Opening now would orphan that handle (a second close overwrites the
    // single slot) and put new-connection sessions into the vector
    // finishDeferredClose() is about to sweep, so refuse until it completes.
    if (m_db || m_deferredClose) {
        throwNodeState(globalObject, scope, "database is already open"_s);
        return false;
    }

    if (!loadSQLite(globalObject, scope)) [[unlikely]]
        return false;

    // SQLITE_OPEN_URI mirrors Node's `default_flags = SQLITE_OPEN_URI`
    // (node_sqlite.cc). Strings, Uint8Arrays, and URL objects all reach
    // sqlite3ParseUri verbatim (validateDatabasePath passes a URL's raw
    // href through), so a `file:…?mode=ro` / `?cache=shared` query is
    // honoured on any of those input types.
    int flags = SQLITE_OPEN_URI | (m_config.readOnly ? SQLITE_OPEN_READONLY : (SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE));

    auto utf8 = tryUTF8(globalObject, scope, m_location);
    RETURN_IF_EXCEPTION(scope, false);
    Bun::Permission::checkSQLiteLocation(globalObject, utf8, m_config.readOnly);
    RETURN_IF_EXCEPTION(scope, false);

    SqlitePtr<sqlite3> db;
    int r = sqlite3_open_v2(utf8.legacyCStringPointer(), outPtr(db), flags, nullptr);
    if (r != SQLITE_OK) {
        if (db) {
            throwSqliteError(globalObject, scope, db.get());
        } else {
            throwSqliteMessage(globalObject, scope, r, WTF::String::fromUTF8(sqlite3_errstr(r)));
        }
        return false;
    }

#if LAZY_LOAD_SQLITE
    // Apple's system libsqlite3 defaults SQLITE_FCNTL_PERSIST_WAL on;
    // clear it so the last close() unlinks the -wal/-shm sidecars like
    // Node.js's bundled build does. Only covers the "main" schema — a later
    // ATTACH picks up Apple's default per-unixFile in unixOpen and its
    // sidecars persist; addressing that needs sqlite3_db_name at close time.
    int off = 0;
    sqlite3_file_control(db.get(), nullptr, SQLITE_FCNTL_PERSIST_WAL, &off);
#endif

    int v = m_config.enableDoubleQuotedStringLiterals ? 1 : 0;
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DQS_DML, v, nullptr);
    sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DQS_DDL, v, nullptr);

    v = m_config.enableForeignKeyConstraints ? 1 : 0;
    if (int r = sqlite3_db_config(db.get(), SQLITE_DBCONFIG_ENABLE_FKEY, v, nullptr); r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, db.get(), r);
        return false;
    }

    v = m_config.enableDefensive ? 1 : 0;
    if (int r = sqlite3_db_config(db.get(), SQLITE_DBCONFIG_DEFENSIVE, v, nullptr); r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, db.get(), r);
        return false;
    }

    for (const auto& info : kLimitMapping) {
        int initial = m_config.initialLimits[static_cast<size_t>(info.id)];
        if (initial >= 0) sqlite3_limit(db.get(), info.id, initial);
    }

    if (int r = sqlite3_busy_timeout(db.get(), m_config.timeout); r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, db.get(), r);
        return false;
    }

    if (m_enableLoadExtension) {
        if (Bun__Permission__isEnabled()) [[unlikely]] {
            Bun::throwError(globalObject, scope, ErrorCode::ERR_LOAD_SQLITE_EXTENSION, "Cannot load SQLite extensions when the permission model is enabled."_s);
            return false;
        }
        if (!LAZY_SQLITE_HAS_LOAD_EXTENSION()) [[unlikely]] {
            Bun::throwError(globalObject, scope, ErrorCode::ERR_LOAD_SQLITE_EXTENSION,
                "the loaded SQLite library was built with SQLITE_OMIT_LOAD_EXTENSION.\n"
                "note: on macOS, install a full SQLite (e.g. `brew install sqlite`) and call "
                "`require(\"bun:sqlite\").Database.setCustomSQLite(path)` before opening a database."_s);
            return false;
        }
        if (int r = sqlite3_db_config(db.get(), SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, 1, nullptr); r != SQLITE_OK) {
            throwSqliteReturnCodeError(globalObject, scope, db.get(), r);
            return false;
        }
    }

    if (m_authorizer || Bun__Permission__isEnabled())
        sqlite3_set_authorizer(db.get(), nodeSqliteAuthorizerCallback, this);

    m_db = WTF::move(db);
    registerOpenDatabase(this, globalObject);
    return true;
}

template<typename Visitor>
void JSDatabaseSync::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSDatabaseSync>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_authorizer);
    visitor.append(thisObject->m_limits);
    thisObject->m_callbacks.visit(thisObject, visitor);
}
DEFINE_VISIT_CHILDREN(JSDatabaseSync);

GCClient::IsoSubspace* JSDatabaseSync::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSDatabaseSync, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteDatabaseSync, m_subspaceForNodeSqliteDatabaseSync));
}

// ─── DatabaseSync prototype functions ───────────────────────────────────────

JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncOpen);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncClose);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncExec);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncPrepare);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncLocation);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncEnableLoadExtension);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncLoadExtension);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncFunction);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncAggregate);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncCreateModule);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncCreateSession);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncApplyChangeset);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncEnableDefensive);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncSetAuthorizer);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncSerialize);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncDeserialize);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncCreateTagStore);
JSC_DECLARE_HOST_FUNCTION(jsDatabaseSyncDispose);

#define THIS_DATABASE()                                                                   \
    auto& vm = JSC::getVM(globalObject);                                                  \
    auto scope = DECLARE_THROW_SCOPE(vm);                                                 \
    JSDatabaseSync* self = dynamicDowncast<JSDatabaseSync>(callFrame->thisValue());       \
    if (!self) [[unlikely]] {                                                             \
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "Database"_s); \
        return {};                                                                        \
    }

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncOpen, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    self->open(globalObject, scope);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncClose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    if (self->isInCallback()) [[unlikely]]
        return throwNodeState(globalObject, scope, "database cannot be closed while in a callback"_s);
    self->closeInternal();
    CHECK_UDF_EXCEPTION(scope);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncDispose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSDatabaseSync* self = dynamicDowncast<JSDatabaseSync>(callFrame->thisValue());
    if (self && self->isOpen() && !self->isInCallback()) {
        self->closeInternal();
        CHECK_UDF_EXCEPTION(scope);
    }
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncExec, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    JSDatabaseSync::BusyScope busy { self };
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue sqlVal = callFrame->argument(0);
    if (!sqlVal.isString()) {
        return throwNodeArgType(globalObject, scope, "sql"_s, "a string"_s);
    }
    WTF::String sql = sqlVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto utf8 = tryUTF8(globalObject, scope, sql);
    RETURN_IF_EXCEPTION(scope, {});
    // Capture before the call: a UDF/authorizer re-entering close() nulls
    // m_db (deferred close) but the handle itself stays valid until this
    // frame's BusyScope unwinds, so read the error from it.
    sqlite3* conn = self->connection();
    int r = sqlite3_exec(conn, utf8.legacyCStringPointer(), nullptr, nullptr, nullptr);
    CHECK_STEP_EXCEPTION(scope, self, r);
    if (r != SQLITE_OK) {
        throwSqliteError(globalObject, scope, conn);
        return {};
    }
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncPrepare, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    JSDatabaseSync::BusyScope busy { self };
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue sqlVal = callFrame->argument(0);
    if (!sqlVal.isString()) {
        return throwNodeArgType(globalObject, scope, "sql"_s, "a string"_s);
    }
    WTF::String sql = sqlVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // Read options BEFORE prepare so error precedence matches Node
    // (bad option → ERR_INVALID_ARG_TYPE, never a SQLite error) and no
    // option-read failure needs a compensating sqlite3_finalize.
    const auto& cfg = self->config();
    bool readBigInts = cfg.readBigInts;
    bool returnArrays = cfg.returnArrays;
    bool allowBare = cfg.allowBareNamedParameters;
    bool allowUnknown = cfg.allowUnknownNamedParameters;
    bool persistent = false;

    JSValue optsVal = callFrame->argument(1);
    if (!optsVal.isUndefined()) {
        if (!optsVal.isObject()) {
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
                "The \"options\" argument must be an object."_s);
        }
        JSObject* opts = optsVal.getObject();
        if (!readBoolOption(globalObject, scope, opts, "returnArrays"_s, returnArrays)) return {};
        if (!readBoolOption(globalObject, scope, opts, "readBigInts"_s, readBigInts)) return {};
        if (!readBoolOption(globalObject, scope, opts, "allowBareNamedParameters"_s, allowBare)) return {};
        if (!readBoolOption(globalObject, scope, opts, "allowUnknownNamedParameters"_s, allowUnknown)) return {};
        if (!readBoolOption(globalObject, scope, opts, "persistent"_s, persistent)) return {};
        // An options getter above may have re-entered close(); re-check
        // before handing SQLite the connection.
        REQUIRE_DB_OPEN(self);
    }

    auto utf8 = tryUTF8(globalObject, scope, sql);
    RETURN_IF_EXCEPTION(scope, {});
    SqlitePtr<sqlite3_stmt> stmt;
    // utf8.data() is NUL-terminated (CString); -1 lets SQLite compute the
    // length and avoids narrowing a size_t into int. Capture the connection
    // before the call for the error path (see jsDatabaseSyncExec).
    sqlite3* conn = self->connection();
    int r = sqlite3_prepare_v3(conn, utf8.legacyCStringPointer(), -1, persistent ? SQLITE_PREPARE_PERSISTENT : 0, outPtr(stmt), nullptr);
    // prepare() runs the authorizer callback (if any), which may
    // throw — surface that over SQLite's generic "not authorized".
    CHECK_UDF_EXCEPTION(scope);
    if (r != SQLITE_OK) {
        throwSqliteError(globalObject, scope, conn);
        return {};
    }
    if (!stmt)
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The SQL query contains no statements."_s);

    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSStatementSyncClassStructure.get(zigGlobal);
    auto* stmtObj = JSStatementSync::create(vm, structure, self, WTF::move(stmt));
    stmtObj->setUseBigInts(readBigInts);
    stmtObj->setReturnArrays(returnArrays);
    stmtObj->setAllowBareNamedParams(allowBare);
    stmtObj->setAllowUnknownNamedParams(allowUnknown);
    return JSValue::encode(stmtObj);
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncLocation, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    WTF::String dbName = "main"_s;
    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isUndefined()) {
        if (!arg0.isString()) {
            return throwNodeArgType(globalObject, scope, "dbName"_s, "a string"_s);
        }
        dbName = arg0.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto utf8 = tryUTF8(globalObject, scope, dbName);
    RETURN_IF_EXCEPTION(scope, {});
    const char* filename = sqlite3_db_filename(self->connection(), utf8.legacyCStringPointer());
    if (filename == nullptr || filename[0] == '\0') {
        return JSValue::encode(jsNull());
    }
    return JSValue::encode(jsString(vm, sqliteText(filename).releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncEnableLoadExtension, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isBoolean()) {
        return throwNodeArgType(globalObject, scope, "allow"_s, "a boolean"_s);
    }
    bool allow = arg0.asBoolean();
    if (allow && !self->allowLoadExtension()) {
        return throwNodeState(globalObject, scope,
            "Cannot enable extension loading because it was disabled at database creation."_s);
    }
    // Apple's OMIT_LOAD_EXTENSION build rejects this db_config op; silently
    // succeed for `false` (extensions were never enabled) — `true` is caught
    // by the allowExtension constructor gate above.
    if (LAZY_SQLITE_HAS_LOAD_EXTENSION()) {
        int r = sqlite3_db_config(self->connection(), SQLITE_DBCONFIG_ENABLE_LOAD_EXTENSION, allow ? 1 : 0, nullptr);
        if (r != SQLITE_OK) {
            throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
            return {};
        }
    }
    self->setEnableLoadExtension(allow);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncLoadExtension, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    // The extension's entry point can run SQL, which calls the authorizer.
    JSDatabaseSync::BusyScope busy { self };
    REQUIRE_DB_OPEN(self);
    if (!self->allowLoadExtension() || !self->enableLoadExtensionIsOn()) {
        return throwNodeState(globalObject, scope, "extension loading is not allowed"_s);
    }
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue pathVal = callFrame->argument(0);
    if (!pathVal.isString()) {
        return throwNodeArgType(globalObject, scope, "path"_s, "a string"_s);
    }
    WTF::String path = pathVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto pathUtf8 = tryUTF8(globalObject, scope, path);
    RETURN_IF_EXCEPTION(scope, {});
    if (!Bun__canLoadLibrary(pathUtf8.legacyCStringPointer())) [[unlikely]]
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_LOAD_SQLITE_EXTENSION, "The path of a library must be absolute under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set"_s);

    WTF::UTF8CString entryUtf8;
    const char* entryPtr = nullptr;
    JSValue entryVal = callFrame->argument(1);
    if (!entryVal.isUndefined()) {
        if (!entryVal.isString()) {
            return throwNodeArgType(globalObject, scope, "entryPoint"_s, "a string"_s);
        }
        WTF::String entry = entryVal.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        entryUtf8 = tryUTF8(globalObject, scope, entry);
        RETURN_IF_EXCEPTION(scope, {});
        entryPtr = entryUtf8.legacyCStringPointer();
    }

    SqlitePtr<char> errmsg;
    int r = sqlite3_load_extension(self->connection(), pathUtf8.legacyCStringPointer(), entryPtr, outPtr(errmsg));
    if (r != SQLITE_OK) {
        WTF::String message = errmsg ? sqliteText(errmsg.get()) : WTF::String::fromUTF8(sqlite3_errstr(r));
        CHECK_UDF_EXCEPTION(scope);
        Bun::throwError(globalObject, scope, ErrorCode::ERR_LOAD_SQLITE_EXTENSION, message);
        return {};
    }
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncFunction, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSDatabaseSync::BusyScope busy { self };

    JSValue nameVal = callFrame->argument(0);
    if (!nameVal.isString()) {
        return throwNodeArgType(globalObject, scope, "name"_s, "a string"_s);
    }
    WTF::String name = nameVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    // function(name, func) or function(name, options, func)
    size_t fnIndex = callFrame->argumentCount() < 3 ? 1 : 2;
    JSValue fnVal = callFrame->argument(fnIndex);

    bool useBigIntArgs = false;
    bool varargs = false;
    bool deterministic = false;
    bool directOnly = false;
    // Node validates on arity: with three arguments the middle one MUST be an
    // object, so `function(name, undefined, fn)` throws.
    if (fnIndex == 2) {
        JSValue optsVal = callFrame->uncheckedArgument(1);
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        if (!readBoolOption(globalObject, scope, opts, "useBigIntArguments"_s, useBigIntArgs)) return {};
        if (!readBoolOption(globalObject, scope, opts, "varargs"_s, varargs)) return {};
        if (!readBoolOption(globalObject, scope, opts, "deterministic"_s, deterministic)) return {};
        if (!readBoolOption(globalObject, scope, opts, "directOnly"_s, directOnly)) return {};
    }

    if (!fnVal.isCallable()) {
        return throwNodeArgType(globalObject, scope, "function"_s, "a function"_s);
    }
    JSObject* fn = fnVal.getObject();

    int argc = -1;
    if (!varargs) {
        auto length = readFunctionLength(globalObject, scope, fn, "function"_s);
        RETURN_IF_EXCEPTION(scope, {});
        argc = *length;
    }

    int textRep = SQLITE_UTF8;
    if (deterministic) textRep |= SQLITE_DETERMINISTIC;
    if (directOnly) textRep |= SQLITE_DIRECTONLY;

    // An options getter above may have re-entered close(); re-check before
    // handing SQLite the connection (Node segfaults here — Bun throws).
    REQUIRE_DB_OPEN(self);
    auto nameUtf8 = tryUTF8(globalObject, scope, name);
    RETURN_IF_EXCEPTION(scope, {});
    int r = SqliteUserFunction<NodeSqliteCallbacks>::create(self->connection(), nameUtf8.legacyCStringPointer(), argc, textRep, { globalObject, self, useBigIntArgs }, fn);
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    self->m_callbacks.set(vm, self, name, argc, { fn });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsDatabaseSyncAggregate, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSDatabaseSync::BusyScope busy { self };

    JSValue nameVal = callFrame->argument(0);
    if (!nameVal.isString()) {
        return throwNodeArgType(globalObject, scope, "name"_s, "a string"_s);
    }
    WTF::String name = nameVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    JSValue optsVal = callFrame->argument(1);
    if (!optsVal.isObject()) {
        return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
    }
    JSObject* opts = optsVal.getObject();

    JSValue startV = opts->get(globalObject, Identifier::fromString(vm, "start"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (startV.isUndefined()) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            "The \"options.start\" argument must be a function or a primitive value."_s);
    }
    JSValue stepV = opts->get(globalObject, Identifier::fromString(vm, "step"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (!stepV.isCallable()) {
        return throwNodeArgType(globalObject, scope, "options.step"_s, "a function"_s);
    }
    JSValue resultV = opts->get(globalObject, Identifier::fromString(vm, "result"_s));
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* resultFn = nullptr;
    if (!resultV.isUndefined()) {
        if (!resultV.isCallable()) {
            return throwNodeArgType(globalObject, scope, "options.result"_s, "a function"_s);
        }
        resultFn = resultV.getObject();
    }

    bool useBigIntArgs = false;
    bool varargs = false;
    bool directOnly = false;
    if (!readBoolOption(globalObject, scope, opts, "useBigIntArguments"_s, useBigIntArgs)) return {};
    if (!readBoolOption(globalObject, scope, opts, "varargs"_s, varargs)) return {};
    if (!readBoolOption(globalObject, scope, opts, "directOnly"_s, directOnly)) return {};

    JSValue inverseV = opts->get(globalObject, Identifier::fromString(vm, "inverse"_s));
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* inverseFn = nullptr;
    if (!inverseV.isUndefined()) {
        if (!inverseV.isCallable()) {
            return throwNodeArgType(globalObject, scope, "options.inverse"_s, "a function"_s);
        }
        inverseFn = inverseV.getObject();
    }

    JSObject* stepFn = stepV.getObject();
    int argc = -1;
    if (!varargs) {
        auto stepLength = readFunctionLength(globalObject, scope, stepFn, "options.step"_s);
        RETURN_IF_EXCEPTION(scope, {});
        // First parameter of step() is the accumulator, not a SQL argument.
        argc = std::max(1, *stepLength) - 1;
        if (inverseFn) {
            auto inverseLength = readFunctionLength(globalObject, scope, inverseFn, "options.inverse"_s);
            RETURN_IF_EXCEPTION(scope, {});
            argc = std::max(argc, std::max(1, *inverseLength) - 1);
        }
    }

    int textRep = SQLITE_UTF8;
    if (directOnly) textRep |= SQLITE_DIRECTONLY;

    // An options getter above may have re-entered close().
    REQUIRE_DB_OPEN(self);
    auto nameUtf8 = tryUTF8(globalObject, scope, name);
    RETURN_IF_EXCEPTION(scope, {});
    int r = SqliteUserAggregate<NodeSqliteCallbacks>::create(self->connection(), nameUtf8.legacyCStringPointer(), argc, textRep, { globalObject, self, useBigIntArgs }, startV, stepFn, inverseFn, resultFn);
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    self->m_callbacks.set(vm, self, name, argc, { startV, stepFn, inverseFn, resultFn });
    return JSValue::encode(jsUndefined());
}

// What createModule() registers: a read-only table whose rows come from an iterator. Its hidden columns are the arguments of `rows`.
struct NodeSqliteVirtualTableModule {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(NodeSqliteVirtualTableModule);

    NodeSqliteCallbacks callbacks;
    // In the SqliteCallbackRoots of the database.
    JSObject* rows;
    std::string schema;
    WTF::Vector<int> hiddenColumns;
    // For each column its index in a row, or -1 if it is hidden.
    WTF::Vector<int> indexInRow;
    bool directOnly;

    static int create(sqlite3* db, const char* name, std::unique_ptr<NodeSqliteVirtualTableModule>&& module)
    {
        static constexpr sqlite3_module methods {
            .iVersion = 1,
            .xCreate = xCreate,
            .xConnect = xCreate,
            .xBestIndex = xBestIndex,
            .xDisconnect = xDisconnect,
            .xDestroy = xDisconnect,
            .xOpen = xOpen,
            .xClose = xClose,
            .xFilter = xFilter,
            .xNext = xNext,
            .xEof = xEof,
            .xColumn = xColumn,
            .xRowid = xRowid,
        };
        return sqlite3_create_module_v2(db, name, &methods, module.release(), [](void* module) { delete static_cast<NodeSqliteVirtualTableModule*>(module); });
    }

private:
    struct Table : sqlite3_vtab {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Table);
        NodeSqliteVirtualTableModule* module;
    };

    struct Cursor : sqlite3_vtab_cursor {
        WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(Cursor);
        Strong<JSObject> iterator;
        Strong<Unknown> row;
        // What the query constrained each hidden column to.
        WTF::Vector<sqlite3_value*> hiddenValues;
        sqlite3_int64 rowid { 0 };
        bool done { true };

        NodeSqliteVirtualTableModule& module() const { return *static_cast<Table*>(pVtab)->module; }
        void releaseHiddenValues()
        {
            for (auto& value : hiddenValues)
                sqlite3_value_free(std::exchange(value, nullptr));
        }
        int fail(const char* message)
        {
            sqlite3_free(pVtab->zErrMsg);
            pVtab->zErrMsg = sqlite3_mprintf("%s", message);
            return SQLITE_ERROR;
        }
        // So that the `finally` blocks of a generator run when SQLite stops early.
        // True if that threw.
        bool closeIterator()
        {
            if (!iterator || sqliteScriptIsForbidden)
                return false;
            auto* globalObject = module().callbacks.globalObject;
            auto& vm = getVM(globalObject);
            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            if (scope.exception())
                return false;
            NodeSqliteCallbacks::CallbackScope inCallback { module().callbacks };
            JSValue method = iterator->get(globalObject, JSC::Identifiers::returnAtom());
            if (!scope.exception() && method.isCallable())
                JSC::call(globalObject, method, JSC::getCallData(method), iterator.get(), ArgList());
            return scope.exception();
        }
    };

    static int xCreate(sqlite3* db, void* module, int, const char* const*, sqlite3_vtab** out, char** error)
    {
        auto* self = static_cast<NodeSqliteVirtualTableModule*>(module);
        if (int r = sqlite3_declare_vtab(db, self->schema.c_str()); r != SQLITE_OK) {
            *error = sqlite3_mprintf("%s", sqlite3_errmsg(db));
            return r;
        }
        if (self->directOnly)
            sqlite3_vtab_config(db, SQLITE_VTAB_DIRECTONLY);
        *out = new Table { {}, self };
        return SQLITE_OK;
    }

    static int xBestIndex(sqlite3_vtab* table, sqlite3_index_info* info)
    {
        auto& self = *static_cast<Table*>(table)->module;
        int argumentCount = 0;
        // The arguments of `rows` that xFilter gets a value for, in the order of its argv.
        std::string arguments;
        for (size_t argument = 0; argument < self.hiddenColumns.size(); argument++) {
            bool isConstrained = false;
            bool isUsable = false;
            for (int i = 0; i < info->nConstraint && !isUsable; i++) {
                auto& constraint = info->aConstraint[i];
                if (constraint.iColumn != self.hiddenColumns[argument] || constraint.op != SQLITE_INDEX_CONSTRAINT_EQ)
                    continue;
                isConstrained = true;
                if (!constraint.usable)
                    continue;
                isUsable = true;
                info->aConstraintUsage[i].argvIndex = ++argumentCount;
                info->aConstraintUsage[i].omit = 1;
                if (!arguments.empty())
                    arguments += ',';
                arguments += std::to_string(argument);
            }
            // https://www.sqlite.org/vtab.html#enforcing_required_parameters_on_table_valued_functions
            if (isConstrained && !isUsable)
                return SQLITE_CONSTRAINT;
        }
        if (!arguments.empty()) {
            info->idxStr = sqlite3_mprintf("%s", arguments.c_str());
            if (!info->idxStr)
                return SQLITE_NOMEM;
            info->needToFreeIdxStr = 1;
        }
        info->idxNum = argumentCount;
        // Each argument has to make the plan cheaper, or the planner may choose the one without any.
        double estimatedRows = std::max(1000.0 / std::pow(10.0, argumentCount), 1.0);
        info->estimatedRows = static_cast<sqlite3_int64>(estimatedRows);
        info->estimatedCost = estimatedRows;
        return SQLITE_OK;
    }

    static int xDisconnect(sqlite3_vtab* table)
    {
        delete static_cast<Table*>(table);
        return SQLITE_OK;
    }

    static int xOpen(sqlite3_vtab* table, sqlite3_vtab_cursor** out)
    {
        auto* cursor = new Cursor {};
        cursor->hiddenValues.fill(nullptr, static_cast<Table*>(table)->module->indexInRow.size());
        *out = cursor;
        return SQLITE_OK;
    }

    static int xClose(sqlite3_vtab_cursor* base)
    {
        auto* cursor = static_cast<Cursor*>(base);
        // SQLite no longer keeps the table for this cursor, so the script may drop it.
        auto* database = cursor->module().callbacks.database;
        if (cursor->closeIterator())
            database->m_didCleanupThrow = true;
        cursor->releaseHiddenValues();
        delete cursor;
        return SQLITE_OK;
    }

    static int xFilter(sqlite3_vtab_cursor* base, int, const char* indexString, int argc, sqlite3_value** argv)
    {
        if (sqliteScriptIsForbidden) [[unlikely]]
            return SQLITE_ERROR;
        auto* cursor = static_cast<Cursor*>(base);
        auto& self = cursor->module();
        auto* globalObject = self.callbacks.globalObject;
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        NodeSqliteCallbacks::CallbackScope inCallback { self.callbacks };

        // The inner table of a join is filtered again with the same cursor.
        cursor->closeIterator();
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        cursor->rowid = 0;
        cursor->done = false;
        cursor->iterator.clear();
        cursor->row.clear();
        cursor->releaseHiddenValues();

        std::string_view remaining = indexString ? indexString : "";
        for (int i = 0; i < argc; i++) {
            size_t argument = 0;
            auto [end, error] = std::from_chars(remaining.data(), remaining.data() + remaining.size(), argument);
            if (error != std::errc() || argument >= self.hiddenColumns.size())
                return SQLITE_ERROR;
            remaining.remove_prefix(std::min<size_t>(end - remaining.data() + 1, remaining.size()));
            auto& value = cursor->hiddenValues[self.hiddenColumns[argument]];
            value = sqlite3_value_dup(argv[i]);
            if (!value)
                return SQLITE_NOMEM;
        }

        MarkedArgumentBuffer arguments;
        for (int column : self.hiddenColumns) {
            auto* value = cursor->hiddenValues[column];
            JSValue argument = value ? self.callbacks.toJS(value) : jsNull();
            if (scope.exception()) [[unlikely]]
                return SQLITE_ERROR;
            arguments.append(argument);
            if (arguments.hasOverflowed()) [[unlikely]]
                return SQLITE_NOMEM;
        }

        JSValue result = JSC::call(globalObject, self.rows, JSC::getCallData(self.rows), jsUndefined(), arguments);
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        if (!result.isObject())
            return cursor->fail("The \"options.rows\" function must return an iterable object");
        JSValue method = result.get(globalObject, JSC::Identifiers::iteratorSymbol());
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        if (method.isCallable()) {
            result = JSC::call(globalObject, method, JSC::getCallData(method), result, ArgList());
            if (scope.exception()) [[unlikely]]
                return SQLITE_ERROR;
            if (!result.isObject())
                return cursor->fail("The \"options.rows\" iterable's Symbol.iterator method must return an object");
        }
        cursor->iterator.set(vm, result.getObject());
        return xNext(base);
    }

    static int xNext(sqlite3_vtab_cursor* base)
    {
        if (sqliteScriptIsForbidden) [[unlikely]]
            return SQLITE_ERROR;
        auto* cursor = static_cast<Cursor*>(base);
        auto* globalObject = cursor->module().callbacks.globalObject;
        auto& vm = getVM(globalObject);
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        NodeSqliteCallbacks::CallbackScope inCallback { cursor->module().callbacks };

        JSValue method = cursor->iterator->get(globalObject, JSC::Identifiers::nextAtom());
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        if (!method.isCallable())
            return cursor->fail("The \"options.rows\" iterator must have a next() method");
        JSValue result = JSC::call(globalObject, method, JSC::getCallData(method), cursor->iterator.get(), ArgList());
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        if (!result.isObject())
            return cursor->fail("The \"options.rows\" iterator's next() method must return an object");
        JSValue done = result.get(globalObject, JSC::Identifiers::doneAtom());
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        cursor->done = done.toBoolean(globalObject);
        if (cursor->done) {
            cursor->row.clear();
            return SQLITE_OK;
        }
        cursor->rowid++;
        JSValue row = result.get(globalObject, JSC::Identifiers::valueAtom());
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        cursor->row.set(vm, row);
        return SQLITE_OK;
    }

    static int xEof(sqlite3_vtab_cursor* base) { return static_cast<Cursor*>(base)->done; }

    static int xColumn(sqlite3_vtab_cursor* base, sqlite3_context* context, int column)
    {
        auto* cursor = static_cast<Cursor*>(base);
        auto& self = cursor->module();
        if (column < 0 || static_cast<size_t>(column) >= self.indexInRow.size()) {
            sqlite3_result_null(context);
            return SQLITE_OK;
        }
        if (self.indexInRow[column] < 0) {
            // `omit` is a hint: SQLite may check the constraint again.
            if (auto* value = cursor->hiddenValues[column])
                sqlite3_result_value(context, value);
            else
                sqlite3_result_null(context);
            return SQLITE_OK;
        }
        if (sqliteScriptIsForbidden) [[unlikely]]
            return SQLITE_ERROR;
        auto* globalObject = self.callbacks.globalObject;
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(getVM(globalObject));
        if (scope.exception()) [[unlikely]]
            return SQLITE_ERROR;
        NodeSqliteCallbacks::CallbackScope inCallback { self.callbacks };

        JSValue row = cursor->row.get();
        if (!row.isObject()) {
            sqlite3_result_null(context);
            return SQLITE_OK;
        }
        JSValue value = row.get(globalObject, static_cast<unsigned>(self.indexInRow[column]));
        if (!scope.exception()) [[likely]]
            self.callbacks.setResult(context, value);
        return scope.exception() ? SQLITE_ERROR : SQLITE_OK;
    }

    static int xRowid(sqlite3_vtab_cursor* base, sqlite3_int64* rowid)
    {
        *rowid = static_cast<Cursor*>(base)->rowid;
        return SQLITE_OK;
    }
};

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsDatabaseSyncCreateModule, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSDatabaseSync::BusyScope busy { self };

    JSValue nameVal = callFrame->argument(0);
    if (!nameVal.isString())
        return throwNodeArgType(globalObject, scope, "name"_s, "a string"_s);
    JSValue optsVal = callFrame->argument(1);
    if (!optsVal.isObject())
        return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
    auto name = nameVal.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* opts = optsVal.getObject();

    JSValue columnsVal = opts->get(globalObject, Identifier::fromString(vm, "columns"_s));
    RETURN_IF_EXCEPTION(scope, {});
    auto* columns = dynamicDowncast<JSArray>(columnsVal);
    if (!columns)
        return throwNodeArgType(globalObject, scope, "options.columns"_s, "an array"_s);
    unsigned columnCount = columns->length();
    if (!columnCount)
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The \"options.columns\" array must not be empty."_s);

    JSValue rows = opts->get(globalObject, Identifier::fromString(vm, "rows"_s));
    RETURN_IF_EXCEPTION(scope, {});
    if (!rows.isCallable())
        return throwNodeArgType(globalObject, scope, "options.rows"_s, "a function"_s);

    bool directOnly = false;
    bool useBigIntArgs = false;
    if (!readBoolOption(globalObject, scope, opts, "directOnly"_s, directOnly)) return {};
    if (!readBoolOption(globalObject, scope, opts, "useBigIntArguments"_s, useBigIntArgs)) return {};

    std::unique_ptr<NodeSqliteVirtualTableModule> module { new NodeSqliteVirtualTableModule { { globalObject, self, useBigIntArgs }, rows.getObject(), "CREATE TABLE x(", {}, {}, directOnly } };
    int visibleColumns = 0;
    for (unsigned i = 0; i < columnCount; i++) {
        JSValue column = columns->get(globalObject, i);
        RETURN_IF_EXCEPTION(scope, {});
        if (!column.isObject())
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "Each column in \"options.columns\" must be an object."_s);
        JSValue columnName = column.get(globalObject, JSC::Identifiers::nameAtom());
        RETURN_IF_EXCEPTION(scope, {});
        if (!columnName.isString())
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "The column \"name\" property must be a string."_s);
        JSValue columnType = column.get(globalObject, JSC::Identifiers::typeAtom());
        RETURN_IF_EXCEPTION(scope, {});
        if (!columnType.isString())
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "The column \"type\" property must be a string."_s);
        JSValue hidden = column.get(globalObject, Identifier::fromString(vm, "hidden"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!hidden.isUndefined() && !hidden.isBoolean())
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE, "The column \"hidden\" property must be a boolean."_s);

        auto type = columnType.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (type != "INTEGER"_s && type != "TEXT"_s && type != "REAL"_s && type != "BLOB"_s && type != "ANY"_s)
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The column \"type\" property must be one of 'INTEGER', 'TEXT', 'REAL', 'BLOB', or 'ANY'."_s);
        auto nameString = columnName.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto nameBytes = tryUTF8(globalObject, scope, nameString.get());
        RETURN_IF_EXCEPTION(scope, {});

        module->schema += i ? ", \"" : "\"";
        for (auto byte : nameBytes.span()) {
            if (byte == '"')
                module->schema += '"';
            module->schema += static_cast<char>(byte);
        }
        module->schema += "\" ";
        for (auto character : StringView(type).codeUnits())
            module->schema += static_cast<char>(character);
        if (hidden.isTrue()) {
            module->schema += " HIDDEN";
            module->hiddenColumns.append(i);
            module->indexInRow.append(-1);
        } else
            module->indexInRow.append(visibleColumns++);
    }
    module->schema += ')';

    // An options getter above may have re-entered close().
    REQUIRE_DB_OPEN(self);
    auto nameUtf8 = tryUTF8(globalObject, scope, name.get());
    RETURN_IF_EXCEPTION(scope, {});
    int r = NodeSqliteVirtualTableModule::create(self->connection(), nameUtf8.legacyCStringPointer(), WTF::move(module));
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    // The tables that were made with a module keep it when another one takes its name.
    self->m_callbacks.add(vm, self, rows);
    return JSValue::encode(jsUndefined());
}

static EncodedJSValue throwSessionUnavailable(JSGlobalObject* globalObject, ThrowScope& scope)
{
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_SQLITE_ERROR,
        "the loaded SQLite library was built without SQLITE_ENABLE_SESSION.\n"
        "note: on macOS, install a full SQLite (e.g. `brew install sqlite`) and call "
        "`require(\"bun:sqlite\").Database.setCustomSQLite(path)` before opening a database."_s);
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsDatabaseSyncCreateSession, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    if (!lazy_sqlite3_has_session) [[unlikely]]
        return throwSessionUnavailable(globalObject, scope);
    JSDatabaseSync::BusyScope busy { self };

    WTF::String table;
    WTF::String dbName = "main"_s;
    // Node validates on args.Length() > 0: an explicit `createSession(undefined)`
    // throws while `createSession()` does not.
    if (callFrame->argumentCount() > 0) {
        JSValue optsVal = callFrame->uncheckedArgument(0);
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        JSValue tableV = opts->get(globalObject, Identifier::fromString(vm, "table"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!tableV.isUndefined()) {
            if (!tableV.isString()) {
                return throwNodeArgType(globalObject, scope, "options.table"_s, "a string"_s);
            }
            table = tableV.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        JSValue dbV = opts->get(globalObject, Identifier::fromString(vm, "db"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!dbV.isUndefined()) {
            if (!dbV.isString()) {
                return throwNodeArgType(globalObject, scope, "options.db"_s, "a string"_s);
            }
            dbName = dbV.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // An options getter above may have re-entered close().
    REQUIRE_DB_OPEN(self);
    auto dbNameUtf8 = tryUTF8(globalObject, scope, dbName);
    RETURN_IF_EXCEPTION(scope, {});
    auto tableUtf8 = tryUTF8(globalObject, scope, table);
    RETURN_IF_EXCEPTION(scope, {});
    SqlitePtr<sqlite3_session> pSession;
    int r = sqlite3session_create(self->connection(), dbNameUtf8.legacyCStringPointer(), outPtr(pSession));
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    r = sqlite3session_attach(pSession.get(), table.isEmpty() ? nullptr : tableUtf8.legacyCStringPointer());
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }

    auto record = adoptRef(*new NodeSqliteSessionRecord(WTF::move(pSession)));
    self->trackSession(record.copyRef());
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSNodeSqliteSessionClassStructure.get(zigGlobal);
    auto* session = JSNodeSqliteSession::create(vm, structure, self, WTF::move(record));
    return JSValue::encode(session);
}

// applyChangeset callbacks: sqlite3 needs C function pointers, so capture
// the JS callbacks in a stack-allocated context threaded through via pCtx.
struct ApplyChangesetContext {
    JSGlobalObject* globalObject;
    JSDatabaseSync* db;
    JSObject* onConflict;
    JSObject* filter;
};

static int applyChangesetXConflict(void* pCtx, int eConflict, sqlite3_changeset_iter*)
{
    auto* ctx = static_cast<ApplyChangesetContext*>(pCtx);
    if (!ctx->onConflict) return SQLITE_CHANGESET_ABORT;
    auto* globalObject = ctx->globalObject;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception()) [[unlikely]]
        return SQLITE_CHANGESET_ABORT;
    MarkedArgumentBuffer args;
    args.append(jsNumber(eConflict));
    auto callData = JSC::getCallData(ctx->onConflict);
    JSValue ret = JSC::call(globalObject, ctx->onConflict, callData, jsNull(), args);
    if (scope.exception()) [[unlikely]] {
        return SQLITE_CHANGESET_ABORT;
    }
    // Node returns the raw value to sqlite only when it IsInt32(); a
    // non-integer (object, null, Promise, …) becomes -1, which
    // sqlite3changeset_apply rejects with SQLITE_MISUSE so the caller
    // sees "bad parameter or other API misuse". ToInt32 coercion would
    // instead turn {} into 0 (== SQLITE_CHANGESET_OMIT) and silently
    // swallow the bug.
    return exactInt32(ret).value_or(-1);
}

static int applyChangesetXFilter(void* pCtx, const char* zTab)
{
    auto* ctx = static_cast<ApplyChangesetContext*>(pCtx);
    if (!ctx->filter) return 1;
    auto* globalObject = ctx->globalObject;
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception()) [[unlikely]]
        return 0;
    MarkedArgumentBuffer args;
    args.append(jsString(vm, sqliteText(zTab).releaseImpl()));
    auto callData = JSC::getCallData(ctx->filter);
    JSValue ret = JSC::call(globalObject, ctx->filter, callData, jsNull(), args);
    if (scope.exception()) [[unlikely]] {
        return 0;
    }
    bool keep = ret.toBoolean(globalObject);
    return keep ? 1 : 0;
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncApplyChangeset, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    if (!lazy_sqlite3_has_session) [[unlikely]]
        return throwSessionUnavailable(globalObject, scope);
    JSDatabaseSync::BusyScope busy { self };

    auto* buf = dynamicDowncast<JSC::JSUint8Array>(callFrame->argument(0));
    if (!buf) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            "The \"changeset\" argument must be a Uint8Array."_s);
    }

    ApplyChangesetContext ctx { globalObject, self, nullptr, nullptr };
    JSValue optsVal = callFrame->argument(1);
    if (!optsVal.isUndefined()) {
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        JSValue onConflictV = opts->get(globalObject, Identifier::fromString(vm, "onConflict"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!onConflictV.isUndefined()) {
            if (!onConflictV.isCallable()) {
                return throwNodeArgType(globalObject, scope, "options.onConflict"_s, "a function"_s);
            }
            ctx.onConflict = onConflictV.getObject();
        }
        JSValue filterV = opts->get(globalObject, Identifier::fromString(vm, "filter"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!filterV.isUndefined()) {
            if (!filterV.isCallable()) {
                return throwNodeArgType(globalObject, scope, "options.filter"_s, "a function"_s);
            }
            ctx.filter = filterV.getObject();
        }
    }

    // An options getter above may have re-entered close().
    REQUIRE_DB_OPEN(self);

    // The option getters above can run user JS; if one of them detached the
    // input, span() below would be {nullptr, 0} and the call would "apply"
    // an empty changeset and report success — reject instead (same guard as
    // deserialize()). A genuinely empty changeset (no recorded changes) is
    // still accepted.
    if (buf->isDetached()) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE,
            "The \"changeset\" argument must not be detached."_s);
    }

    // sqlite3changeset_apply stores pChangeset (no copy) and streams from
    // it between xFilter/xConflict invocations. Those callbacks re-enter
    // JS, which could detach `buf` (e.g. `changeset.buffer.transfer()`)
    // and let GC free the backing store while SQLite is still reading
    // from it. Copy into an owned buffer so the lifetime is tied to this
    // stack frame regardless of what JS does. Changesets are typically
    // small, so the copy is cheap relative to the safety it buys.
    auto span = buf->span();
    // sqlite3changeset_apply takes an `int` length and has no 64-bit
    // variant; reject anything that would not survive the narrowing
    // instead of letting it wrap to a small or negative count.
    if (span.size() > static_cast<size_t>(std::numeric_limits<int>::max())) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE,
            "The changeset is too large."_s);
    }
    WTF::Vector<uint8_t> owned;
    if (!owned.tryAppend(span)) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_MEMORY_ALLOCATION_FAILED,
            "Failed to allocate memory for changeset"_s);
    }
    // sqlite3changeset_apply declares pChangeset as `void*` (non-const)
    // for historical reasons; the buffer is not written to.
    JSDatabaseSync::CallbackScope inCallback { self };
    int r = sqlite3changeset_apply(self->connection(),
        static_cast<int>(owned.size()), owned.mutableSpan().data(),
        applyChangesetXFilter, applyChangesetXConflict, &ctx);
    CHECK_UDF_EXCEPTION(scope);
    if (r == SQLITE_ABORT) {
        // Conflict handler returned ABORT — Node.js surfaces this as
        // `false` rather than throwing.
        return JSValue::encode(jsBoolean(false));
    }
    if (r != SQLITE_OK) {
        // An invalid conflict-handler return is SQLITE_MISUSE and a malformed
        // changeset is SQLITE_CORRUPT; the vendored tests assert both exactly.
        scope.throwException(globalObject, createNodeSqliteError(globalObject, r, WTF::String::fromUTF8(sqlite3_errstr(r)), false));
        return {};
    }
    return JSValue::encode(jsBoolean(true));
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncEnableDefensive, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isBoolean()) {
        return throwNodeArgType(globalObject, scope, "active"_s, "a boolean"_s);
    }
    int enable = arg0.asBoolean() ? 1 : 0;
    int out = 0;
    int r = sqlite3_db_config(self->connection(), SQLITE_DBCONFIG_DEFENSIVE, enable, &out);
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    self->config().enableDefensive = enable;
    return JSValue::encode(jsUndefined());
}

// sqlite3_set_authorizer() callback. Runs from inside sqlite3_prepare_*
// and sqlite3_exec() — i.e. *between* BusyScope open and close on the
// JSDatabaseSync — so the db pointer is live for its entire duration.
// Uses TopExceptionScope for the same reason SqliteUserFunction.h does: the destructor
// of a nested ThrowScope would simulateThrow(), tripping the next
// callback's constructor under validateExceptionChecks. A thrown JS
// exception (or a non-integer / out-of-range return) becomes SQLITE_DENY;
// the pending exception on the VM is what the outer host function's
// CHECK_UDF_EXCEPTION observes to surface it over "not authorized".
static int nodeSqliteAuthorizerCallback(void* userData, int actionCode, const char* p1, const char* p2, const char* p3, const char* p4)
{
    auto* db = static_cast<JSDatabaseSync*>(userData);
    if (Bun__Permission__isEnabled()) [[unlikely]] {
        if (!std::exchange(db->m_isAboutToDeserialize, false) && authorizeFileAccess(db->connection(), actionCode, p1, p2, p3, p4) != SQLITE_OK)
            return SQLITE_DENY;
        if (!db->m_authorizer)
            return SQLITE_OK;
    }
    if (sqliteScriptIsForbidden) [[unlikely]]
        return SQLITE_DENY;
    auto* globalObject = db->globalObject();
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    // sqlite3WalkExprNN maps WRC_Prune to continue for sibling columns in
    // one expression (SELECT a + b), so a throw on `a` re-fires the
    // authorizer for `b` with the exception still pending — same guard as
    // SqliteUserFunction::xFunc / applyChangesetXConflict.
    if (scope.exception()) [[unlikely]]
        return SQLITE_DENY;

    auto* fn = db->m_authorizer.get();
    if (!fn) [[unlikely]]
        return SQLITE_OK;

    auto toJS = [&](const char* s) -> JSValue {
        return s ? jsString(vm, sqliteText(s).releaseImpl()) : jsNull();
    };

    MarkedArgumentBuffer args;
    args.append(jsNumber(actionCode));
    args.append(toJS(p1));
    args.append(toJS(p2));
    args.append(toJS(p3));
    args.append(toJS(p4));

    JSDatabaseSync::CallbackScope inCallback { db };
    WTF::SetForScope inAuthorizer { db->m_isInAuthorizer, true };
    auto callData = JSC::getCallData(fn);
    JSValue result = JSC::call(globalObject, fn, callData, jsUndefined(), args);
    if (scope.exception()) [[unlikely]] {
        return SQLITE_DENY;
    }

    // Node accepts only the three documented codes. Anything else is a
    // TypeError (wrong type) or RangeError (integer but not in the set).
    // We have to raise the JS exception from inside sqlite's C
    // callback, so open a transient ThrowScope just long enough to
    // place the error on the VM. After that scope's destructor has
    // simulateThrow()'d, acknowledge the pending exception on the
    // *outer* TopExceptionScope — otherwise its destructor's
    // verifyExceptionCheckNeedIsSatisfied asserts under
    // validateExceptionChecks when we unwind back into sqlite.
    auto fail = [&](bool typeErr, ASCIILiteral msg) {
        {
            auto inner = DECLARE_THROW_SCOPE(vm);
            auto* err = typeErr
                ? createTypeError(globalObject, msg)
                : createRangeError(globalObject, msg);
            inner.throwException(globalObject, err);
            inner.release();
        }
        (void)scope.exception();
        return SQLITE_DENY;
    };

    auto integer = exactInt32(result);
    if (!integer) {
        return fail(true, "Authorizer callback must return an integer authorization code"_s);
    }
    int32_t code = *integer;
    if (code != SQLITE_OK && code != SQLITE_DENY && code != SQLITE_IGNORE) {
        return fail(false, "Authorizer callback returned a invalid authorization code"_s);
    }
    return code;
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncSetAuthorizer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    JSValue arg0 = callFrame->argument(0);
    if (arg0.isNull()) {
        if (!Bun__Permission__isEnabled()) [[likely]]
            sqlite3_set_authorizer(self->connection(), nullptr, nullptr);
        self->m_authorizer.clear();
        return JSValue::encode(jsUndefined());
    }
    if (!arg0.isCallable()) {
        return throwNodeArgType(globalObject, scope, "callback"_s, "a function or null"_s);
    }
    self->m_authorizer.set(vm, self, arg0.getObject());
    int r = sqlite3_set_authorizer(self->connection(), nodeSqliteAuthorizerCallback, self);
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, self->connection(), r);
        return {};
    }
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncSerialize, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    JSDatabaseSync::BusyScope busy { self };
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);

    WTF::String dbName = "main"_s;
    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isUndefined()) {
        if (!arg0.isString()) {
            return throwNodeArgType(globalObject, scope, "dbName"_s, "a string"_s);
        }
        dbName = arg0.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    auto dbNameUtf8 = tryUTF8(globalObject, scope, dbName);
    RETURN_IF_EXCEPTION(scope, {});

    sqlite3_int64 size = 0;
    // Capture before the call: the authorizer fires from inside
    // sqlite3_serialize's internal PRAGMA prepare and may re-enter close()
    // (deferred, nulls m_db); read the error from the captured handle.
    sqlite3* conn = self->connection();
    SqlitePtr<void> data { sqlite3_serialize(conn, dbNameUtf8.legacyCStringPointer(), &size, 0) };
    // For non-memdb schemas (regular :memory: or file-backed)
    // sqlite3_serialize internally prepares `PRAGMA "<s>".page_count`,
    // which fires the authorizer with SQLITE_PRAGMA. Surface a thrown
    // JS exception over SQLite's "not authorized" — same as
    // exec()/prepare()/deserialize()/TagStore.
    if (scope.exception()) [[unlikely]]
        return {};
    // sqlite3_serialize returns null with size==0 for a brand-new empty
    // schema whose database file hasn't been materialised yet (e.g.
    // serialising an ATTACHed :memory: schema that has had no DDL) — Node
    // treats that as an empty Uint8Array; null with size!=0 is a real
    // failure on the connection.
    if (!data && size != 0) {
        throwSqliteError(globalObject, scope, conn);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(adoptSqliteBuffer(globalObject, WTF::move(data), static_cast<size_t>(size))));
}

JSC_DEFINE_HOST_FUNCTION(jsDatabaseSyncDeserialize, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    // deserialize() tears down every prepared statement on the connection
    // (they all refer to schema that's about to be replaced), so refuse
    // while anything is mid-execution.
    if (self->isInCallback()) {
        return throwNodeState(globalObject, scope, "database cannot be deserialized while in a callback"_s);
    }
    if (self->isBusy()) {
        return throwNodeState(globalObject, scope, "cannot deserialize database while a statement is executing"_s);
    }
    JSDatabaseSync::BusyScope busy { self };

    auto* buf = dynamicDowncast<JSC::JSUint8Array>(callFrame->argument(0));
    if (!buf) {
        return throwNodeArgType(globalObject, scope, "buffer"_s, "a Uint8Array"_s);
    }
    size_t byteLength = buf->span().size();
    if (byteLength == 0) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE,
            "The \"buffer\" argument must not be empty."_s);
    }

    WTF::String dbName = "main"_s;
    JSValue optsVal = callFrame->argument(1);
    if (!optsVal.isUndefined()) {
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        JSValue nameV = opts->get(globalObject, Identifier::fromString(vm, "dbName"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!nameV.isUndefined()) {
            if (!nameV.isString()) {
                return throwNodeArgType(globalObject, scope, "options.dbName"_s, "a string"_s);
            }
            dbName = nameV.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }
    auto dbNameUtf8 = tryUTF8(globalObject, scope, dbName);
    RETURN_IF_EXCEPTION(scope, {});

    // The opts.dbName [[Get]] above may have re-entered close(); re-check
    // before handing SQLite the connection (Node segfaults here).
    REQUIRE_DB_OPEN(self);

    // SQLITE_DESERIALIZE_FREEONCLOSE hands ownership of the buffer to
    // SQLite (freed on close) — it must therefore come from
    // sqlite3_malloc64. Copy the input in case JS later mutates or
    // detaches it.
    //
    // Capture the span only AFTER the opts.dbName [[Get]] above —
    // a hostile getter can buf.buffer.transfer() + GC, freeing the
    // backing store that an earlier span would still point into
    // (same buffer-detach UAF class applyChangeset guards against
    // by copying before its callbacks).
    auto span = buf->span();
    if (span.size() < byteLength) {
        return throwNodeState(globalObject, scope, "The \"buffer\" argument was resized while reading \"options\""_s);
    }
    span = span.first(byteLength);
    SqlitePtr<unsigned char> owned { static_cast<unsigned char*>(sqlite3_malloc64(span.size())) };
    if (!owned) {
        return Bun::throwError(globalObject, scope, ErrorCode::ERR_MEMORY_ALLOCATION_FAILED,
            "Failed to allocate memory for SQLite deserialize"_s);
    }
    memcpy(owned.get(), span.data(), span.size());

    // As Node, every statement goes first: a parked iterate() cursor holds a read transaction that makes
    // sqlite3_deserialize()'s internal ATTACH return SQLITE_BUSY.
    // Capture the connection before anything can re-enter close().
    sqlite3* conn = self->connection();
    self->finalizeStatements();

    WTF::SetForScope isAboutToDeserialize { self->m_isAboutToDeserialize, true };
    int r = sqlite3_deserialize(conn, dbNameUtf8.legacyCStringPointer(), owned.release(),
        static_cast<sqlite3_int64>(span.size()), static_cast<sqlite3_int64>(span.size()),
        SQLITE_DESERIALIZE_FREEONCLOSE | SQLITE_DESERIALIZE_RESIZEABLE);
    // sqlite3_deserialize internally runs `ATTACH x AS <schema>` via
    // sqlite3_prepare_v2, which fires the authorizer callback with
    // SQLITE_ATTACH. If that throws, surface the user's exception over
    // SQLite's "not authorized" — same as exec()/prepare()/TagStore.
    CHECK_UDF_EXCEPTION(scope);
    if (r != SQLITE_OK) {
        // SQLite already freed `owned` (or took ownership) on both
        // success and failure paths once FREEONCLOSE is set. The
        // connection itself is unchanged on failure, so existing
        // sessions stay valid (Node doesn't touch them here either).
        throwSqliteReturnCodeError(globalObject, scope, conn, r);
        return {};
    }
    // The schema swap succeeded. Node leaves sessions attached here, but
    // their preupdate hook would keep recording writes against the new
    // database content until close() — free them like finishDeferredClose()
    // does.
    self->deleteTrackedSessions();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsDatabaseSyncCreateTagStore, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_DATABASE();
    REQUIRE_DB_OPEN(self);
    REQUIRE_NOT_IN_AUTHORIZER(self);
    int capacity = 1000;
    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isUndefined()) {
        if (!arg0.isNumber())
            return throwNodeArgType(globalObject, scope, "maxSize"_s, "a positive integer"_s);
        capacity = exactInt32(arg0).value_or(0);
        if (capacity <= 0)
            return Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE, "The \"maxSize\" argument must be a positive integer."_s);
    }
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSNodeSqliteTagStoreClassStructure.get(zigGlobal);
    auto* store = JSNodeSqliteTagStore::create(vm, structure, self, static_cast<size_t>(capacity));
    return JSValue::encode(store);
}

JSC_DEFINE_CUSTOM_GETTER(jsDatabaseSyncIsOpen, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    JSDatabaseSync* self = dynamicDowncast<JSDatabaseSync>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    (void)globalObject;
    return JSValue::encode(jsBoolean(self->isOpen()));
}

JSC_DEFINE_CUSTOM_GETTER(jsDatabaseSyncIsTransaction, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSDatabaseSync* self = dynamicDowncast<JSDatabaseSync>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    if (!self->isOpen()) {
        return throwNodeState(globalObject, scope, "database is not open"_s);
    }
    return JSValue::encode(jsBoolean(sqlite3_get_autocommit(self->connection()) == 0));
}

JSC_DEFINE_CUSTOM_GETTER(jsDatabaseSyncLimits, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    auto& vm = getVM(globalObject);
    JSDatabaseSync* self = dynamicDowncast<JSDatabaseSync>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    // Same wrapper for the lifetime of the DatabaseSync; it stays valid
    // across close()/open() and just reports ERR_INVALID_STATE while
    // the connection is down.
    if (auto* cached = self->m_limits.get()) return JSValue::encode(cached);
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSNodeSqliteLimitsClassStructure.get(zigGlobal);
    auto* limits = JSNodeSqliteLimits::create(vm, structure, self);
    self->m_limits.set(vm, self, limits);
    return JSValue::encode(limits);
}

static const HashTableValue JSDatabaseSyncPrototypeTableValues[] = {
    { "open"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncOpen, 0 } },
    { "close"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncClose, 0 } },
    { "exec"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncExec, 1 } },
    { "prepare"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncPrepare, 1 } },
    { "location"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncLocation, 0 } },
    { "enableLoadExtension"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncEnableLoadExtension, 1 } },
    { "enableDefensive"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncEnableDefensive, 1 } },
    { "loadExtension"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncLoadExtension, 1 } },
    { "function"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncFunction, 2 } },
    { "aggregate"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncAggregate, 2 } },
    { "createSession"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncCreateSession, 0 } },
    { "applyChangeset"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncApplyChangeset, 1 } },
    { "setAuthorizer"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncSetAuthorizer, 1 } },
    { "serialize"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncSerialize, 0 } },
    { "deserialize"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncDeserialize, 1 } },
    { "createModule"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncCreateModule, 2 } },
    { "createTagStore"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsDatabaseSyncCreateTagStore, 0 } },
};

void JSDatabaseSyncPrototype::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSDatabaseSync::info(), JSDatabaseSyncPrototypeTableValues, *this);
    // Symbol.dispose — swallow errors if not open, matching Node.js.
    putDirectNativeFunction(vm, globalObject, JSC::Identifiers::disposeSymbol(), 0, jsDatabaseSyncDispose, ImplementationVisibility::Public, NoIntrinsic, 0);
}

// ─── DatabaseSync constructor ───────────────────────────────────────────────

static bool validateDatabasePath(JSGlobalObject* globalObject, ThrowScope& scope, JSValue pathVal, WTF::String& out)
{
    auto& vm = getVM(globalObject);
    auto rejectNul = [&](const WTF::String& s) -> bool {
        if (s.find('\0') == WTF::notFound) return true;
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            "The \"path\" argument must be a string, Uint8Array, or URL without null bytes."_s);
        return false;
    };
    if (pathVal.isString()) {
        out = pathVal.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        return rejectNul(out);
    }
    // Node.js only accepts Uint8Array (and Buffer, which subclasses it).
    // Reject other TypedArrays / DataView so the error message below is
    // accurate.
    if (auto* view = dynamicDowncast<JSC::JSUint8Array>(pathVal)) {
        auto span = view->span();
        out = WTF::String::fromUTF8({ reinterpret_cast<const char*>(span.data()), span.size() });
        if (out.isNull()) {
            // fromUTF8 returns null for byte sequences that aren't valid
            // UTF-8. Without this guard the null String would become ""
            // and sqlite3_open_v2("") would silently open a private
            // temporary database instead of the requested file.
            Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE,
                "The \"path\" argument must be a Uint8Array containing a valid UTF-8 byte sequence."_s);
            return false;
        }
        return rejectNul(out);
    }
    if (pathVal.isObject()) {
        JSValue href = pathVal.getObject()->get(globalObject, Identifier::fromString(vm, "href"_s));
        RETURN_IF_EXCEPTION(scope, false);
        if (href.isString()) {
            // With its query: open() sets SQLITE_OPEN_URI, so SQLite reads ?mode=ro and the like.
            out = href.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, false);
            if (!rejectNul(out))
                return false;
            if (!WTF::URL(out.impl()).isValid()) {
                Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_URL, "Invalid URL"_s);
                return false;
            }
            if (!out.startsWith("file:"_s)) {
                Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_URL_SCHEME, "The URL must be of scheme file:"_s);
                return false;
            }
            return true;
        }
    }
    Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
        "The \"path\" argument must be a string, Uint8Array, or URL without null bytes."_s);
    return false;
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSDatabaseSyncConstructor::call(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_CONSTRUCT_CALL_REQUIRED, "Cannot call constructor without `new`"_s);
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSDatabaseSyncConstructor::construct(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    WTF::String location;
    if (!validateDatabasePath(globalObject, scope, callFrame->argument(0), location)) {
        return {};
    }

    DatabaseSyncOpenConfiguration config {};
    bool openImmediately = true;

    // Node validates on args.Length() > 1, not IsUndefined(): an explicit
    // second argument must be an object (so `new DatabaseSync(p, undefined)`
    // throws while `new DatabaseSync(p)` does not).
    if (callFrame->argumentCount() > 1) {
        JSValue optsVal = callFrame->uncheckedArgument(1);
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        if (!readBoolOption(globalObject, scope, opts, "open"_s, openImmediately)) return {};
        if (!readBoolOption(globalObject, scope, opts, "readOnly"_s, config.readOnly)) return {};
        if (!readBoolOption(globalObject, scope, opts, "enableForeignKeyConstraints"_s, config.enableForeignKeyConstraints)) return {};
        if (!readBoolOption(globalObject, scope, opts, "enableDoubleQuotedStringLiterals"_s, config.enableDoubleQuotedStringLiterals)) return {};
        if (!readBoolOption(globalObject, scope, opts, "allowExtension"_s, config.allowExtension)) return {};
        if (!readBoolOption(globalObject, scope, opts, "readBigInts"_s, config.readBigInts)) return {};
        if (!readBoolOption(globalObject, scope, opts, "returnArrays"_s, config.returnArrays)) return {};
        if (!readBoolOption(globalObject, scope, opts, "allowBareNamedParameters"_s, config.allowBareNamedParameters)) return {};
        if (!readBoolOption(globalObject, scope, opts, "allowUnknownNamedParameters"_s, config.allowUnknownNamedParameters)) return {};
        if (!readBoolOption(globalObject, scope, opts, "defensive"_s, config.enableDefensive)) return {};

        JSValue limitsV = opts->get(globalObject, Identifier::fromString(vm, "limits"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!limitsV.isUndefined()) {
            if (!limitsV.isObject()) {
                return throwNodeArgType(globalObject, scope, "options.limits"_s, "an object"_s);
            }
            JSObject* limitsObj = limitsV.getObject();
            for (const auto& info : kLimitMapping) {
                JSValue v = limitsObj->get(globalObject, Identifier::fromString(vm, info.name));
                RETURN_IF_EXCEPTION(scope, {});
                if (v.isUndefined()) continue;
                bool ok = v.isInt32();
                if (!ok && v.isNumber()) {
                    double d = v.asNumber();
                    ok = std::isfinite(d) && std::trunc(d) == d && d >= INT32_MIN && d <= INT32_MAX;
                }
                if (!ok) {
                    return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
                        makeString("The \"options.limits."_s, info.name, "\" argument must be an integer."_s));
                }
                int32_t iv = v.toInt32(globalObject);
                RETURN_IF_EXCEPTION(scope, {});
                if (iv < 0) {
                    return Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE,
                        makeString("The \"options.limits."_s, info.name, "\" argument must be non-negative."_s));
                }
                config.initialLimits[static_cast<size_t>(info.id)] = iv;
            }
        }

        JSValue timeoutVal = opts->get(globalObject, Identifier::fromString(vm, "timeout"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!timeoutVal.isUndefined()) {
            // Node.js validates with V8's IsInt32(), i.e. a finite integral
            // value within the int32 range. {timeout: Infinity} and
            // out-of-range integers must throw rather than silently
            // wrapping through ToInt32.
            bool ok = false;
            if (timeoutVal.isInt32()) {
                ok = true;
            } else if (timeoutVal.isNumber()) {
                double d = timeoutVal.asNumber();
                ok = std::isfinite(d) && std::trunc(d) == d && d >= INT32_MIN && d <= INT32_MAX;
            }
            if (!ok) {
                return throwNodeArgType(globalObject, scope, "options.timeout"_s, "an integer"_s);
            }
            config.timeout = timeoutVal.toInt32(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    Structure* structure = structureForNewTarget(globalObject, callFrame->newTarget(), &Zig::GlobalObject::m_JSDatabaseSyncClassStructure);
    RETURN_IF_EXCEPTION(scope, {});
    auto* db = JSDatabaseSync::create(vm, structure, std::move(location), std::move(config));

    // Node attaches Symbol.for('sqlite-type') → 'node:sqlite' to every
    // instance via the InstanceTemplate so userland can sniff the
    // flavour of a DatabaseSync without an `instanceof` across realms.
    auto typeSym = Identifier::fromUid(WTF::SymbolRegistry::symbolForKey(*"sqlite-type"_si));
    db->putDirect(vm, typeSym, jsString(vm, String("node:sqlite"_s).releaseImpl()), 0);

    if (openImmediately) {
        db->open(globalObject, scope);
        RETURN_IF_EXCEPTION(scope, {});
    }

    return JSValue::encode(db);
}

JSDatabaseSyncConstructor* JSDatabaseSyncConstructor::create(VM& vm, JSGlobalObject* globalObject, Structure* structure, JSObject* prototype)
{
    auto* ptr = new (NotNull, allocateCell<JSDatabaseSyncConstructor>(vm)) JSDatabaseSyncConstructor(vm, structure);
    ptr->finishCreation(vm, globalObject, prototype);
    return ptr;
}

void JSDatabaseSyncConstructor::finishCreation(VM& vm, JSGlobalObject*, JSObject* prototype)
{
    Base::finishCreation(vm, 1, "Database"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    ASSERT(inherits(info()));
}

// ─────────────────────────────────────────────────────────────────────────────
// JSStatementSync
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSStatementSync::s_info = { "Statement"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStatementSync) };
const ClassInfo JSStatementSyncPrototype::s_info = { "Statement"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStatementSyncPrototype) };
const ClassInfo JSStatementSyncConstructor::s_info = { "Statement"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStatementSyncConstructor) };

JSStatementSync* JSStatementSync::create(VM& vm, Structure* structure, JSDatabaseSync* db, SqlitePtr<sqlite3_stmt>&& stmt)
{
    auto* ptr = new (NotNull, allocateCell<JSStatementSync>(vm)) JSStatementSync(vm, structure, WTF::move(stmt));
    ptr->finishCreation(vm, db);
    return ptr;
}

JSC_DECLARE_CUSTOM_GETTER(jsStatementSyncSourceSQL);
JSC_DECLARE_CUSTOM_GETTER(jsStatementSyncExpandedSQL);

void JSStatementSync::finishCreation(VM& vm, JSDatabaseSync* db)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    putNodeInstanceGetter(vm, this, "sourceSQL"_s, jsStatementSyncSourceSQL);
    putNodeInstanceGetter(vm, this, "expandedSQL"_s, jsStatementSyncExpandedSQL);
    m_database.set(vm, this, db);
    if (m_stmt)
        db->trackStatement(*this);
    m_extraMemorySize = m_stmt ? static_cast<size_t>(sqlite3_stmt_status(m_stmt.get(), SQLITE_STMTSTATUS_MEMUSED, 0)) : 0;
    if (m_extraMemorySize)
        vm.heap.reportExtraMemoryAllocated(this, m_extraMemorySize);
}

void JSStatementSync::finalizeStatement(bool mayCallScript)
{
    if (isOnList())
        remove();
    m_extraMemorySize = 0;
    // Cleared first: xFinal can run script, and a GC in it this cell's destructor.
    sqliteFinalize(WTF::move(m_stmt), mayCallScript);
}

JSStatementSync::~JSStatementSync()
{
    // A live SteppingScope here means process.exit() from inside a
    // UDF/aggregate under BUN_DESTRUCT_VM_ON_EXIT=1. sqlite3_finalize on a
    // running VDBE fires xFinal, which JSC::call()s raw pointers into a heap
    // that lastChanceToFinalize is sweeping — same skip as ~JSDatabaseSync.
    if (isStepping()) {
        if (isOnList())
            remove();
        (void)m_stmt.release();
        return;
    }
    // Do NOT dereference m_database unless this is on the list. Otherwise GC
    // may have already destroyed the JSDatabaseSync, leaving the WriteBarrier
    // pointing at freed memory.
    if (auto* database = m_database.unvalidatedGet(); isOnList() && database->m_authorizer && sqliteCommitsWhenFinalized(m_stmt.get())) {
        remove();
        database->orphanStatement(WTF::move(m_stmt));
        return;
    }
    if (isOnList())
        remove();
}

void JSStatementSync::reset()
{
    // Like Node, bump this first so a callback during the reset can't use an iterator from the run that's ending.
    ++m_resetGeneration;
    SteppingScope stepping { this };
    sqlite3_reset(m_stmt.get());
}

sqlite3* JSStatementSync::connection() const
{
    auto* db = m_database.get();
    return db ? db->connection() : nullptr;
}

bool JSStatementSync::isFinalized() const
{
    return !m_stmt || !m_database->isOpen();
}

template<typename Visitor>
void JSStatementSync::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSStatementSync>(cell);
    visitor.reportExtraMemoryVisited(thisObject->m_extraMemorySize);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_database);
    visitor.append(thisObject->m_rowStructure);
}
DEFINE_VISIT_CHILDREN(JSStatementSync);

// Build (and cache) a null-prototype Structure whose inline slots map
// 1:1 to this statement's distinct column names. Returns nullptr when
// the column set is too wide for JSFinalObject's inline capacity —
// callers fall back to the generic rowToObject() in that case.
Structure* JSStatementSync::ensureRowStructure(JSGlobalObject* globalObject)
{
    if (m_rowResetGeneration == m_resetGeneration)
        return m_rowStructure.get();
    m_rowResetGeneration = m_resetGeneration;
    if (!m_rowColumnNames.changed(m_stmt.get()))
        return m_rowStructure.get();

    auto& vm = getVM(globalObject);
    m_rowStructure.clear();
    m_columnOffsets.clear();
    int count = sqlite3_column_count(m_stmt.get());
    if (static_cast<unsigned>(count) > JSFinalObject::maxInlineCapacity) {
        return nullptr;
    }

    // First pass: collect distinct names in column order. A join can
    // produce duplicate column names; Node's row builder iterates
    // columns and calls V8 Object::Set()/CreateDataProperty() for each,
    // which *overwrites* on a duplicate key — so the last occurrence
    // wins. Mirror that by giving a duplicate column the same slot
    // offset as the first occurrence; rowToObjectCached() writes
    // columns in order, so the later putDirectOffset overwrites the
    // earlier one just as the generic rowToObject()'s putDirect would.
    m_columnOffsets.reserveCapacity(static_cast<size_t>(count));
    WTF::Vector<Identifier, JSFinalObject::maxInlineCapacity> names;
    for (int i = 0; i < count; ++i) {
        const char* name = sqlite3_column_name(m_stmt.get(), i);
        if (!name || name[0] == '\0') {
            // Pathological — give up on the fast path for this stmt.
            m_columnOffsets.clear();
            return nullptr;
        }
        auto id = Identifier::fromString(vm, sqliteText(name));
        // Structure::addPropertyTransition asserts !parseIndex() —
        // a column aliased to "0", "1", … must go through indexed
        // storage instead. Bail to the generic path, which handles
        // it via putDirectMayBeIndex().
        if (parseIndex(id)) {
            m_columnOffsets.clear();
            return nullptr;
        }
        int8_t off = -1;
        for (size_t j = 0; j < names.size(); ++j) {
            if (names[j] == id) {
                off = static_cast<int8_t>(j);
                break;
            }
        }
        if (off < 0) {
            off = static_cast<int8_t>(names.size());
            names.append(id);
        }
        m_columnOffsets.append(off);
    }

    // StructureCache::emptyObjectStructureForPrototype requires a
    // non-null prototype, but node:sqlite rows have [[Prototype]] ===
    // null (the tests assert it). Build the null-proto shape directly
    // and let the statement's own WriteBarrier keep it alive; the
    // per-property transition chain is still cached on the Structure
    // itself, so subsequent statements with the same column set share
    // it via transition lookup.
    Structure* structure = JSFinalObject::createStructure(vm, globalObject, jsNull(), static_cast<unsigned>(names.size()));
    for (const auto& id : names) {
        PropertyOffset offset;
        structure = Structure::addPropertyTransition(vm, structure, id, 0, offset);
    }
    m_rowStructure.set(vm, this, structure);
    return structure;
}

GCClient::IsoSubspace* JSStatementSync::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSStatementSync, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteStatementSync, m_subspaceForNodeSqliteStatementSync));
}

// ─── Parameter binding ──────────────────────────────────────────────────────

bool JSStatementSync::bindValue(JSGlobalObject* globalObject, ThrowScope& scope, int index, JSValue value)
{
    int r = SQLITE_OK;
    SqliteParameter parameter { m_stmt.get(), index };
    auto outcome = SqliteFromJS::Done;
    if (value.isBoolean())
        r = parameter.int64(value.asBoolean());
    else
        outcome = sqliteFromJS(globalObject, scope, parameter, value, r);
    switch (outcome) {
    case SqliteFromJS::Done:
        break;
    case SqliteFromJS::BigIntTooLarge:
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "BigInt value is too large to bind."_s);
        return false;
    case SqliteFromJS::Unsupported:
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            makeString("Provided value cannot be bound to SQLite parameter "_s, index, '.'));
        return false;
    }
    RETURN_IF_EXCEPTION(scope, false);
    if (r != SQLITE_OK) {
        throwSqliteError(globalObject, scope, connection());
        return false;
    }
    return true;
}

bool JSStatementSync::bindParams(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame)
{
    auto& vm = getVM(globalObject);
    sqlite3_clear_bindings(m_stmt.get());

    size_t anonStart = 0;
    size_t argc = callFrame->argumentCount();
    int paramCount = sqlite3_bind_parameter_count(m_stmt.get());

    // Named parameters: Node treats any non-ArrayBufferView object in the
    // first slot as a named-params bag (V8's IsObject() && !IsArrayBufferView()).
    // Arrays are NOT special-cased — Node walks their own-enumerable keys
    // ("0", "1", …) through the named-param path.
    if (argc > 0) {
        JSValue arg0 = callFrame->argument(0);
        if (arg0.isObject() && !arg0.inherits<JSArrayBufferView>() && !arg0.inherits<JSArrayBuffer>()) {
            JSObject* named = arg0.getObject();
            if (m_allowBareNamedParams && !m_bareNamedParams.has_value()) {
                // Build into a local first so a mid-loop failure (conflicting
                // prefixes for the same bare name) doesn't leave a partially
                // populated map cached on the statement.
                WTF::HashMap<WTF::String, WTF::String> bare;
                for (int i = 1; i <= paramCount; ++i) {
                    const char* full = sqlite3_bind_parameter_name(m_stmt.get(), i);
                    if (full == nullptr || full[0] == '\0') continue;
                    WTF::String fullStr = sqliteText(full);
                    WTF::String bareName = fullStr.substring(1);
                    auto it = bare.find(bareName);
                    if (it != bare.end()) {
                        throwNodeState(globalObject, scope,
                            makeString("Cannot create bare named parameter '"_s, bareName,
                                "' because of conflicting names '"_s, it->value,
                                "' and '"_s, fullStr, "'."_s));
                        return false;
                    }
                    bare.add(bareName, fullStr);
                }
                m_bareNamedParams.emplace(std::move(bare));
            }

            PropertyNameArrayBuilder keys(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
            named->methodTable()->getOwnPropertyNames(named, globalObject, keys, DontEnumPropertiesMode::Exclude);
            RETURN_IF_EXCEPTION(scope, false);
            for (auto& key : keys) {
                WTF::String keyStr = key.string();
                auto keyUtf8 = tryUTF8(globalObject, scope, keyStr);
                RETURN_IF_EXCEPTION(scope, false);
                int index = sqlite3_bind_parameter_index(m_stmt.get(), keyUtf8.legacyCStringPointer());
                if (index == 0 && m_allowBareNamedParams && m_bareNamedParams.has_value()) {
                    auto it = m_bareNamedParams->find(keyStr);
                    if (it != m_bareNamedParams->end()) {
                        auto fullUtf8 = tryUTF8(globalObject, scope, it->value);
                        RETURN_IF_EXCEPTION(scope, false);
                        index = sqlite3_bind_parameter_index(m_stmt.get(), fullUtf8.legacyCStringPointer());
                    }
                }
                if (index == 0) {
                    if (m_allowUnknownNamedParams) continue;
                    throwNodeState(globalObject, scope,
                        makeString("Unknown named parameter '"_s, keyStr, "'"_s));
                    return false;
                }
                JSValue v = named->get(globalObject, key);
                RETURN_IF_EXCEPTION(scope, false);
                // The getter may have re-entered close(); Node finalizes stmts
                // there and throws ERR_SQLITE_ERROR (errcode 7 via
                // sqlite3_errmsg(NULL)) — match that path.
                if (isFinalized()) [[unlikely]] {
                    throwSqliteError(globalObject, scope, connection());
                    return false;
                }
                if (!bindValue(globalObject, scope, index, v)) return false;
            }
            anonStart = 1;
        }
        RETURN_IF_EXCEPTION(scope, false);
    }

    // Anonymous (positional) parameters: fill slots that don't have a
    // name. SQLite reports a name for `?NNN` placeholders too ("?1",
    // "?2", …) but Node treats those as positional — only `$foo` /
    // `:foo` / `@foo` are skipped here.
    int anonIdx = 1;
    for (size_t i = anonStart; i < argc; ++i) {
        while (true) {
            const char* name = sqlite3_bind_parameter_name(m_stmt.get(), anonIdx);
            if (name == nullptr || name[0] == '?') break;
            ++anonIdx;
        }
        if (!bindValue(globalObject, scope, anonIdx, callFrame->argument(i))) return false;
        ++anonIdx;
    }

    return true;
}

// ─── StatementSync prototype functions ──────────────────────────────────────

JSC_DECLARE_HOST_FUNCTION(jsStatementSyncRun);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncGet);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncAll);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncIterate);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncColumns);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncStat);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncResetStats);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncClose);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncDispose);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncSetReadBigInts);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncSetReturnArrays);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncSetAllowBareNamedParameters);
JSC_DECLARE_HOST_FUNCTION(jsStatementSyncSetAllowUnknownNamedParameters);

#define THIS_STATEMENT()                                                                   \
    auto& vm = JSC::getVM(globalObject);                                                   \
    auto scope = DECLARE_THROW_SCOPE(vm);                                                  \
    JSStatementSync* self = dynamicDowncast<JSStatementSync>(callFrame->thisValue());      \
    if (!self) [[unlikely]] {                                                              \
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "Statement"_s); \
        return {};                                                                         \
    }

struct StatementResetter {
    sqlite3_stmt* stmt;
    // A write with RETURNING that has rows left commits here, which can fail.
    int resetNow() { return sqlite3_reset(std::exchange(stmt, nullptr)); }
    ~StatementResetter()
    {
        if (stmt) sqlite3_reset(stmt);
    }
};

// ─── Post-bind step drivers ─────────────────────────────────────────────────
// Shared by jsStatementSync{Run,Get,All} and jsTagStore{Run,Get,All}. Callers
// have already reset/bound the statement and hold a BusyScope; these own the
// StatementResetter and the step loop so both entry points behave identically.

static EncodedJSValue statementStepRun(VM& vm, JSGlobalObject* globalObject, ThrowScope& scope, JSStatementSync* self)
{
    JSStatementSync::SteppingScope stepping { self };
    StatementResetter resetter { self->statement() };
    int r = sqlite3_step(self->statement());
    // As Node: the rows are not read. A write has made all its changes before its
    // first row, and sqlite3_changes64() has them once the statement is reset.
    if (r == SQLITE_ROW)
        r = resetter.resetNow();
    CHECK_STEP_EXCEPTION(scope, self->database(), r);
    // Don't go through self->connection(): a named-parameter getter or UDF
    // callback may have called db.close() since the caller's liveness
    // check, in which case the wrapper's m_db is now null (deferred close)
    // and sqlite3_changes64(NULL) is a raw db->nChange deref — and on the
    // error path sqlite3_errmsg(NULL) reports "out of memory" instead of
    // the real message. sqlite3_db_handle reads the statement's own
    // back-pointer, which survives until the BusyScope unwinds and is what
    // Node's StatementSync::Run uses.
    sqlite3* db = sqlite3_db_handle(self->statement());
    if (r != SQLITE_DONE && r != SQLITE_OK) {
        throwSqliteError(globalObject, scope, db);
        return {};
    }
    JSValue rowid = sqliteIntegerToJS(globalObject, sqlite3_last_insert_rowid(db), self->useBigInts());
    RETURN_IF_EXCEPTION(scope, {});
    JSValue changes = sqliteIntegerToJS(globalObject, sqlite3_changes64(db), self->useBigInts());
    RETURN_IF_EXCEPTION(scope, {});
    JSObject* result = constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
    Bun::putDirectNamed(vm, result, "changes"_s, changes);
    Bun::putDirectNamed(vm, result, "lastInsertRowid"_s, rowid);
    return JSValue::encode(result);
}

static EncodedJSValue statementStepGet(JSGlobalObject* globalObject, ThrowScope& scope, JSStatementSync* self)
{
    JSStatementSync::SteppingScope stepping { self };
    StatementResetter resetter { self->statement() };
    int r = sqlite3_step(self->statement());
    CHECK_STEP_EXCEPTION(scope, self->database(), r);
    if (r != SQLITE_ROW && r != SQLITE_DONE) {
        throwSqliteError(globalObject, scope, sqlite3_db_handle(self->statement()));
        return {};
    }
    JSValue row = jsUndefined();
    if (int numCols = sqlite3_column_count(self->statement()); numCols && r == SQLITE_ROW) {
        row = self->returnArrays()
            ? rowToArray(globalObject, scope, self->statement(), numCols, self->useBigInts())
            : rowToObjectCached(globalObject, scope, self, numCols, self->useBigInts());
        RETURN_IF_EXCEPTION(scope, {});
    }
    r = resetter.resetNow();
    CHECK_UDF_EXCEPTION(scope);
    if (r != SQLITE_OK) {
        throwSqliteError(globalObject, scope, sqlite3_db_handle(self->statement()));
        return {};
    }
    return JSValue::encode(row);
}

static EncodedJSValue statementStepAll(JSGlobalObject* globalObject, ThrowScope& scope, JSStatementSync* self)
{
    JSStatementSync::SteppingScope stepping { self };
    StatementResetter resetter { self->statement() };
    JSArray* rows = constructEmptyArray(globalObject, nullptr, 0);
    RETURN_IF_EXCEPTION(scope, {});
    int r;
    while ((r = sqlite3_step(self->statement())) == SQLITE_ROW) {
        // Read the column count AFTER step(): sqlite3_prepare_v2's
        // transparent SQLITE_SCHEMA re-prepare (e.g. SELECT * after
        // ALTER TABLE … DROP COLUMN) can change it on the first step,
        // and ensureRowStructure() rebuilds m_columnOffsets with the
        // fresh count — a stale numCols would index that Vector
        // out-of-bounds and putDirectOffset() into a bogus slot.
        int numCols = sqlite3_column_count(self->statement());
        JSValue row = self->returnArrays()
            ? rowToArray(globalObject, scope, self->statement(), numCols, self->useBigInts())
            : rowToObjectCached(globalObject, scope, self, numCols, self->useBigInts());
        RETURN_IF_EXCEPTION(scope, {});
        rows->push(globalObject, row);
        RETURN_IF_EXCEPTION(scope, {});
    }
    CHECK_STEP_EXCEPTION(scope, self->database(), r);
    if (r != SQLITE_DONE) {
        throwSqliteError(globalObject, scope, sqlite3_db_handle(self->statement()));
        return {};
    }
    return JSValue::encode(rows);
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncRun, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    BUSY_SCOPE_STMT(self);
    REQUIRE_STMT(self);
    REQUIRE_NOT_IN_AUTHORIZER(self->database());
    REQUIRE_STMT_IDLE(self);
    JSStatementSync::SteppingScope stepping { self };
    self->reset();
    CHECK_UDF_EXCEPTION(scope);
    if (!self->bindParams(globalObject, scope, callFrame)) return {};
    RELEASE_AND_RETURN(scope, statementStepRun(vm, globalObject, scope, self));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncGet, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    BUSY_SCOPE_STMT(self);
    REQUIRE_STMT(self);
    REQUIRE_NOT_IN_AUTHORIZER(self->database());
    REQUIRE_STMT_IDLE(self);
    JSStatementSync::SteppingScope stepping { self };
    self->reset();
    CHECK_UDF_EXCEPTION(scope);
    if (!self->bindParams(globalObject, scope, callFrame)) return {};
    RELEASE_AND_RETURN(scope, statementStepGet(globalObject, scope, self));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncAll, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    BUSY_SCOPE_STMT(self);
    REQUIRE_STMT(self);
    REQUIRE_NOT_IN_AUTHORIZER(self->database());
    REQUIRE_STMT_IDLE(self);
    JSStatementSync::SteppingScope stepping { self };
    self->reset();
    CHECK_UDF_EXCEPTION(scope);
    if (!self->bindParams(globalObject, scope, callFrame)) return {};
    RELEASE_AND_RETURN(scope, statementStepAll(globalObject, scope, self));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncIterate, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    BUSY_SCOPE_STMT(self);
    REQUIRE_STMT(self);
    REQUIRE_NOT_IN_AUTHORIZER(self->database());
    REQUIRE_STMT_IDLE(self);
    JSStatementSync::SteppingScope stepping { self };
    self->reset();
    CHECK_UDF_EXCEPTION(scope);
    if (!self->bindParams(globalObject, scope, callFrame)) return {};
    // Don't step yet — the iterator pulls rows lazily on next(). Don't
    // reset on scope exit either; the cursor position belongs to the
    // returned iterator until it's exhausted or return()'d.
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSStatementSyncIteratorClassStructure.get(zigGlobal);
    auto* iter = JSStatementSyncIterator::create(vm, structure, self);
    return JSValue::encode(iter);
}

static EncodedJSValue closeStatement(JSGlobalObject* globalObject, ThrowScope& scope, JSStatementSync* self)
{
    if (self->m_busyDepth || self->isStepping()) [[unlikely]]
        return throwNodeState(globalObject, scope, "statement is already being executed"_s);
    if (self->database()->isInAuthorizer() && sqlite3_stmt_busy(self->statement())) [[unlikely]]
        return throwNodeState(globalObject, scope, inAuthorizerMessage);
    JSDatabaseSync::BusyScope busy { self->database() };
    self->database()->finalizeStatement(*self);
    CHECK_UDF_EXCEPTION(scope);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncClose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    REQUIRE_STMT(self);
    RELEASE_AND_RETURN(scope, closeStatement(globalObject, scope, self));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncDispose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    if (self->isFinalized())
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, closeStatement(globalObject, scope, self));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncColumns, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    REQUIRE_STMT(self);
    int numCols = sqlite3_column_count(self->statement());
    JSArray* out = constructEmptyArray(globalObject, nullptr, numCols);
    RETURN_IF_EXCEPTION(scope, {});
    for (int i = 0; i < numCols; ++i) {
        JSObject* col = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
        RETURN_IF_EXCEPTION(scope, {});
        auto putStr = [&](ASCIILiteral key, const char* val) {
            col->putDirect(vm, Identifier::fromString(vm, key), val ? jsString(vm, sqliteText(val).releaseImpl()) : jsNull(), 0);
        };
        // On the dlopen path these are stubbed to return nullptr when the
        // loaded library was built without SQLITE_ENABLE_COLUMN_METADATA.
        putStr("column"_s, sqlite3_column_origin_name(self->statement(), i));
        putStr("database"_s, sqlite3_column_database_name(self->statement(), i));
        putStr("name"_s, sqlite3_column_name(self->statement(), i));
        putStr("table"_s, sqlite3_column_table_name(self->statement(), i));
        putStr("type"_s, sqlite3_column_decltype(self->statement(), i));
        out->putDirectIndex(globalObject, i, col);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return JSValue::encode(out);
}

static constexpr std::pair<ASCIILiteral, int> kStatusMapping[] = {
    { "fullscanStep"_s, SQLITE_STMTSTATUS_FULLSCAN_STEP },
    { "sort"_s, SQLITE_STMTSTATUS_SORT },
    { "autoindex"_s, SQLITE_STMTSTATUS_AUTOINDEX },
    { "vmStep"_s, SQLITE_STMTSTATUS_VM_STEP },
    { "reprepare"_s, SQLITE_STMTSTATUS_REPREPARE },
    { "run"_s, SQLITE_STMTSTATUS_RUN },
    { "filterMiss"_s, SQLITE_STMTSTATUS_FILTER_MISS },
    { "filterHit"_s, SQLITE_STMTSTATUS_FILTER_HIT },
    { "memused"_s, SQLITE_STMTSTATUS_MEMUSED },
};

// The library that macOS loads can be older than the header.
static bool hasStatusCounter(int id)
{
    return (id != SQLITE_STMTSTATUS_FILTER_MISS && id != SQLITE_STMTSTATUS_FILTER_HIT) || sqlite3_libversion_number() >= 3038000;
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncStat, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    REQUIRE_STMT(self);
    JSValue counter = callFrame->argument(0);
    if (!counter.isString())
        return throwNodeArgType(globalObject, scope, "counter"_s, "a string"_s);
    auto name = counter.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    for (auto& [candidate, id] : kStatusMapping) {
        if (name == candidate && hasStatusCounter(id))
            return JSValue::encode(jsNumber(sqlite3_stmt_status(self->statement(), id, 0)));
    }
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The \"counter\" argument is not a valid statistic name."_s);
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncResetStats, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_STATEMENT();
    REQUIRE_STMT(self);
    for (auto& [name, id] : kStatusMapping) {
        if (id != SQLITE_STMTSTATUS_MEMUSED && hasStatusCounter(id))
            sqlite3_stmt_status(self->statement(), id, 1);
    }
    self->didResetReprepareCount();
    return JSValue::encode(jsUndefined());
}

#define DEFINE_STMT_BOOL_SETTER(fnName, setter, argName)                                     \
    JSC_DEFINE_HOST_FUNCTION(fnName, (JSGlobalObject * globalObject, CallFrame * callFrame)) \
    {                                                                                        \
        THIS_STATEMENT();                                                                    \
        REQUIRE_STMT(self);                                                                  \
        JSValue v = callFrame->argument(0);                                                  \
        if (!v.isBoolean()) {                                                                \
            return throwNodeArgType(globalObject, scope, argName, "a boolean"_s);            \
        }                                                                                    \
        self->setter(v.asBoolean());                                                         \
        return JSValue::encode(jsUndefined());                                               \
    }

DEFINE_STMT_BOOL_SETTER(jsStatementSyncSetReadBigInts, setUseBigInts, "readBigInts"_s)
DEFINE_STMT_BOOL_SETTER(jsStatementSyncSetReturnArrays, setReturnArrays, "returnArrays"_s)
DEFINE_STMT_BOOL_SETTER(jsStatementSyncSetAllowBareNamedParameters, setAllowBareNamedParams, "allowBareNamedParameters"_s)
// Node names this one's argument "enabled" (not the property it
// controls) — two upstream tests assert on it.
DEFINE_STMT_BOOL_SETTER(jsStatementSyncSetAllowUnknownNamedParameters, setAllowUnknownNamedParams, "enabled"_s)

JSC_DEFINE_CUSTOM_GETTER(jsStatementSyncSourceSQL, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSStatementSync* self = dynamicDowncast<JSStatementSync>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    if (self->isFinalized()) {
        return throwNodeState(globalObject, scope, "statement has been finalized"_s);
    }
    const char* sql = sqlite3_sql(self->statement());
    return JSValue::encode(jsString(vm, sqliteText(sql ? sql : "").releaseImpl()));
}

JSC_DEFINE_CUSTOM_GETTER(jsStatementSyncExpandedSQL, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSStatementSync* self = dynamicDowncast<JSStatementSync>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    if (self->isFinalized()) {
        return throwNodeState(globalObject, scope, "statement has been finalized"_s);
    }
    SqlitePtr<char> expanded { sqlite3_expanded_sql(self->statement()) };
    if (!expanded) {
        throwSqliteMessage(globalObject, scope, SQLITE_NOMEM, "Expanded SQL text would exceed configured limits"_s);
        return {};
    }
    return JSValue::encode(jsString(vm, sqliteText(expanded.get()).releaseImpl()));
}

static const HashTableValue JSStatementSyncPrototypeTableValues[] = {
    { "run"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncRun, 0 } },
    { "get"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncGet, 0 } },
    { "all"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncAll, 0 } },
    { "iterate"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncIterate, 0 } },
    { "columns"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncColumns, 0 } },
    { "stat"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncStat, 1 } },
    { "resetStats"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncResetStats, 0 } },
    { "close"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncClose, 0 } },
    { "setReadBigInts"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncSetReadBigInts, 1 } },
    { "setReturnArrays"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncSetReturnArrays, 1 } },
    { "setAllowBareNamedParameters"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncSetAllowBareNamedParameters, 1 } },
    { "setAllowUnknownNamedParameters"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncSetAllowUnknownNamedParameters, 1 } },
};

void JSStatementSyncPrototype::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSStatementSync::info(), JSStatementSyncPrototypeTableValues, *this);
    putDirectNativeFunction(vm, globalObject, JSC::Identifiers::disposeSymbol(), 0, jsStatementSyncDispose, ImplementationVisibility::Public, NoIntrinsic, 0);
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSStatementSyncConstructor::call(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSStatementSyncConstructor::construct(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSStatementSyncConstructor* JSStatementSyncConstructor::create(VM& vm, JSGlobalObject* globalObject, Structure* structure, JSObject* prototype)
{
    auto* ptr = new (NotNull, allocateCell<JSStatementSyncConstructor>(vm)) JSStatementSyncConstructor(vm, structure);
    ptr->finishCreation(vm, globalObject, prototype);
    return ptr;
}

void JSStatementSyncConstructor::finishCreation(VM& vm, JSGlobalObject*, JSObject* prototype)
{
    Base::finishCreation(vm, 0, "Statement"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    ASSERT(inherits(info()));
}

// ─────────────────────────────────────────────────────────────────────────────
// JSStatementSyncIterator
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSStatementSyncIterator::s_info = { "StatementIterator"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStatementSyncIterator) };
const ClassInfo JSStatementSyncIteratorPrototype::s_info = { "StatementIterator"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStatementSyncIteratorPrototype) };

JSStatementSyncIterator* JSStatementSyncIterator::create(VM& vm, Structure* structure, JSStatementSync* stmt)
{
    auto* ptr = new (NotNull, allocateCell<JSStatementSyncIterator>(vm)) JSStatementSyncIterator(vm, structure);
    ptr->finishCreation(vm, stmt);
    return ptr;
}

void JSStatementSyncIterator::finishCreation(VM& vm, JSStatementSync* stmt)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    m_statement.set(vm, this, stmt);
    m_capturedGeneration = stmt->resetGeneration();
}

template<typename Visitor>
void JSStatementSyncIterator::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSStatementSyncIterator>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_statement);
}
DEFINE_VISIT_CHILDREN(JSStatementSyncIterator);

GCClient::IsoSubspace* JSStatementSyncIterator::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSStatementSyncIterator, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteStatementSyncIterator, m_subspaceForNodeSqliteStatementSyncIterator));
}

static inline JSObject* createIterResult(VM& vm, JSGlobalObject* globalObject, bool done, JSValue value)
{
    JSObject* result = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    result->putDirect(vm, JSC::Identifiers::doneAtom(), jsBoolean(done), 0);
    result->putDirect(vm, JSC::Identifiers::valueAtom(), value, 0);
    return result;
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncIteratorNext, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* self = dynamicDowncast<JSStatementSyncIterator>(callFrame->thisValue());
    if (!self) [[unlikely]] {
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "StatementIterator"_s);
        return {};
    }
    JSStatementSync* stmt = self->statement();
    BUSY_SCOPE_STMT(stmt);
    REQUIRE_STMT(stmt);
    if (self->done()) {
        return JSValue::encode(createIterResult(vm, globalObject, true, jsNull()));
    }
    REQUIRE_NOT_IN_AUTHORIZER(stmt->database());
    REQUIRE_STMT_IDLE(stmt);
    if (self->capturedGeneration() != stmt->resetGeneration()) {
        return throwNodeState(globalObject, scope, "iterator was invalidated"_s);
    }
    JSStatementSync::SteppingScope stepping { stmt };

    int r = sqlite3_step(stmt->statement());
    if (r != SQLITE_ROW && r != SQLITE_DONE) {
        // Deliberate divergence from Node v26.3.0: Node neither resets nor
        // marks the iterator done on a failed step, so catching the error and
        // calling next() again silently re-yields from row 1 (SQLite
        // auto-resets a halted statement). Treat a failed step as exhausting
        // the iterator instead.
        sqlite3_reset(stmt->statement());
        self->setDone();
        CHECK_STEP_EXCEPTION(scope, stmt->database(), r);
        throwSqliteError(globalObject, scope, sqlite3_db_handle(stmt->statement()));
        return {};
    }
    CHECK_UDF_EXCEPTION(scope);
    if (r == SQLITE_ROW) {
        int numCols = sqlite3_column_count(stmt->statement());
        JSValue row = stmt->returnArrays()
            ? rowToArray(globalObject, scope, stmt->statement(), numCols, stmt->useBigInts())
            : rowToObjectCached(globalObject, scope, stmt, numCols, stmt->useBigInts());
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(createIterResult(vm, globalObject, false, row));
    }
    self->setDone();
    sqlite3_reset(stmt->statement());
    CHECK_UDF_EXCEPTION(scope);
    return JSValue::encode(createIterResult(vm, globalObject, true, jsNull()));
}

JSC_DEFINE_HOST_FUNCTION(jsStatementSyncIteratorReturn, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* self = dynamicDowncast<JSStatementSyncIterator>(callFrame->thisValue());
    if (!self) [[unlikely]] {
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "StatementIterator"_s);
        return {};
    }
    JSStatementSync* stmt = self->statement();
    REQUIRE_STMT(stmt);
    if (!self->done()) {
        REQUIRE_NOT_IN_AUTHORIZER(stmt->database());
        REQUIRE_STMT_IDLE(stmt);
    }
    // Only reset the statement if this iterator still owns it: when a later
    // iterate()/run()/get()/all() bumped the reset generation, the statement
    // was already reset and may be mid-iteration under a newer iterator —
    // resetting again would silently rewind that iterator's cursor.
    // (Deliberate divergence: Node resets unconditionally here.)
    bool ownsRun = !self->done() && self->capturedGeneration() == stmt->resetGeneration();
    self->setDone();
    if (ownsRun) {
        BUSY_SCOPE_STMT(stmt);
        stmt->reset();
        CHECK_UDF_EXCEPTION(scope);
    }
    return JSValue::encode(createIterResult(vm, globalObject, true, jsNull()));
}

static const HashTableValue JSStatementSyncIteratorPrototypeTableValues[] = {
    { "next"_s, static_cast<unsigned>(PropertyAttribute::Function | PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncIteratorNext, 0 } },
    { "return"_s, static_cast<unsigned>(PropertyAttribute::Function | PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::NativeFunctionType, jsStatementSyncIteratorReturn, 0 } },
};

void JSStatementSyncIteratorPrototype::finishCreation(VM& vm, JSGlobalObject*)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSStatementSyncIterator::info(), JSStatementSyncIteratorPrototypeTableValues, *this);
    // No toStringTag — Node's iterator is a plain object whose prototype
    // chain ends at %IteratorPrototype% (which supplies @@iterator).
}

// ─────────────────────────────────────────────────────────────────────────────
// JSNodeSqliteSession
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSNodeSqliteSession::s_info = { "Session"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteSession) };
const ClassInfo JSNodeSqliteSessionPrototype::s_info = { "Session"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteSessionPrototype) };

JSNodeSqliteSession* JSNodeSqliteSession::create(VM& vm, Structure* structure, JSDatabaseSync* db, Ref<NodeSqliteSessionRecord>&& record)
{
    auto* ptr = new (NotNull, allocateCell<JSNodeSqliteSession>(vm)) JSNodeSqliteSession(vm, structure, WTF::move(record));
    ptr->finishCreation(vm, db);
    return ptr;
}

void JSNodeSqliteSession::finishCreation(VM& vm, JSDatabaseSync* db)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    m_database.set(vm, this, db);
}

bool JSNodeSqliteSession::isStale() const
{
    auto* db = m_database.get();
    return db == nullptr || !db->isOpen();
}

void JSNodeSqliteSession::deleteSession()
{
    // Both callers throw if SQLite may still be using this handle.
    ASSERT(!m_record->inUse);
    ASSERT(!m_database->isInCallback());
    m_database->untrackSession(m_record.ptr());
    m_record->handle = nullptr;
}

template<typename Visitor>
void JSNodeSqliteSession::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSNodeSqliteSession>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_database);
}
DEFINE_VISIT_CHILDREN(JSNodeSqliteSession);

GCClient::IsoSubspace* JSNodeSqliteSession::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSNodeSqliteSession, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteSession, m_subspaceForNodeSqliteSession));
}

#define THIS_SESSION()                                                                        \
    auto& vm = JSC::getVM(globalObject);                                                      \
    auto scope = DECLARE_THROW_SCOPE(vm);                                                     \
    JSNodeSqliteSession* self = dynamicDowncast<JSNodeSqliteSession>(callFrame->thisValue()); \
    if (!self) [[unlikely]] {                                                                 \
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "Session"_s);      \
        return {};                                                                            \
    }

static EncodedJSValue sessionChangesetCommon(JSGlobalObject* globalObject, CallFrame* callFrame,
    int (*fn)(sqlite3_session*, int*, void**))
{
    THIS_SESSION();
    JSDatabaseSync* db = self->database();
    // sqlite3session_changeset/patchset internally run SAVEPOINT + prepared
    // SELECTs on the connection, which fires the authorizer. BusyScope
    // defers db.close() (and so deleteTrackedSessions/sweepOrphanedSessions)
    // until this frame unwinds; inUse refuses session.close()/Symbol.dispose
    // so the handle isn't freed under sessionGenerateChangeset().
    JSDatabaseSync::BusyScope busy { db };
    if (self->isStale()) {
        return throwNodeState(globalObject, scope, "database is not open"_s);
    }
    auto* record = self->record();
    if (!record->handle) {
        return throwNodeState(globalObject, scope, "session is not open"_s);
    }
    REQUIRE_NOT_IN_AUTHORIZER(db);
    if (record->inUse) {
        return throwNodeState(globalObject, scope, "session is already generating a changeset"_s);
    }
    WTF::SetForScope inUse { record->inUse, true };
    sqlite3* conn = db->connection();
    int nChangeset = 0;
    SqlitePtr<void> pChangeset;
    int r = fn(record->handle.get(), &nChangeset, outPtr(pChangeset));
    if (scope.exception()) [[unlikely]]
        return {};
    if (r != SQLITE_OK) {
        throwSqliteReturnCodeError(globalObject, scope, conn, r);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(adoptSqliteBuffer(globalObject, WTF::move(pChangeset), static_cast<size_t>(nChangeset))));
}

JSC_DEFINE_HOST_FUNCTION(jsSessionChangeset, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return sessionChangesetCommon(globalObject, callFrame, sqlite3session_changeset);
}

JSC_DEFINE_HOST_FUNCTION(jsSessionPatchset, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return sessionChangesetCommon(globalObject, callFrame, sqlite3session_patchset);
}

JSC_DEFINE_HOST_FUNCTION(jsSessionClose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_SESSION();
    if (self->isStale()) {
        return throwNodeState(globalObject, scope, "database is not open"_s);
    }
    if (self->session() == nullptr) {
        return throwNodeState(globalObject, scope, "session is not open"_s);
    }
    if (self->record()->inUse) {
        return throwNodeState(globalObject, scope, "session is currently in use"_s);
    }
    if (self->database()->isInCallback()) {
        return throwNodeState(globalObject, scope, "session cannot be closed while in a callback"_s);
    }
    self->deleteSession();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsSessionDispose, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* self = dynamicDowncast<JSNodeSqliteSession>(callFrame->thisValue());
    if (!self || self->isStale() || self->session() == nullptr) {
        return JSValue::encode(jsUndefined());
    }
    if (self->record()->inUse) {
        return throwNodeState(globalObject, scope, "session is currently in use"_s);
    }
    if (self->database()->isInCallback()) {
        return throwNodeState(globalObject, scope, "session cannot be closed while in a callback"_s);
    }
    self->deleteSession();
    return JSValue::encode(jsUndefined());
}

static const HashTableValue JSNodeSqliteSessionPrototypeTableValues[] = {
    { "changeset"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsSessionChangeset, 0 } },
    { "patchset"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsSessionPatchset, 0 } },
    { "close"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsSessionClose, 0 } },
};

void JSNodeSqliteSessionPrototype::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSNodeSqliteSession::info(), JSNodeSqliteSessionPrototypeTableValues, *this);
    putDirectNativeFunction(vm, globalObject, JSC::Identifiers::disposeSymbol(), 0, jsSessionDispose, ImplementationVisibility::Public, NoIntrinsic, 0);
}

const ClassInfo JSNodeSqliteSessionConstructor::s_info = { "Session"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteSessionConstructor) };

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSNodeSqliteSessionConstructor::call(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSNodeSqliteSessionConstructor::construct(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSNodeSqliteSessionConstructor* JSNodeSqliteSessionConstructor::create(VM& vm, JSGlobalObject* globalObject, Structure* structure, JSObject* prototype)
{
    auto* ptr = new (NotNull, allocateCell<JSNodeSqliteSessionConstructor>(vm)) JSNodeSqliteSessionConstructor(vm, structure);
    ptr->finishCreation(vm, globalObject, prototype);
    return ptr;
}

void JSNodeSqliteSessionConstructor::finishCreation(VM& vm, JSGlobalObject*, JSObject* prototype)
{
    Base::finishCreation(vm, 0, "Session"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    ASSERT(inherits(info()));
}

// ─────────────────────────────────────────────────────────────────────────────
// JSNodeSqliteLimits — property-interceptor wrapper over sqlite3_limit()
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSNodeSqliteLimits::s_info = { "DatabaseLimits"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteLimits) };

JSNodeSqliteLimits* JSNodeSqliteLimits::create(VM& vm, Structure* structure, JSDatabaseSync* db)
{
    auto* ptr = new (NotNull, allocateCell<JSNodeSqliteLimits>(vm)) JSNodeSqliteLimits(vm, structure);
    ptr->finishCreation(vm, db);
    return ptr;
}

void JSNodeSqliteLimits::finishCreation(VM& vm, JSDatabaseSync* db)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    m_database.set(vm, this, db);
}

template<typename Visitor>
void JSNodeSqliteLimits::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSNodeSqliteLimits>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_database);
}
DEFINE_VISIT_CHILDREN(JSNodeSqliteLimits);

GCClient::IsoSubspace* JSNodeSqliteLimits::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSNodeSqliteLimits, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteLimits, m_subspaceForNodeSqliteLimits));
}

bool JSNodeSqliteLimits::getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    auto* self = uncheckedDowncast<JSNodeSqliteLimits>(object);
    // Only intercept the eleven known names; anything else (symbols,
    // toString, unknown props) falls through to ordinary lookup so the
    // object still behaves like a plain object for debugging / console.
    if (!propertyName.isSymbol()) {
        int id = findLimitId(propertyName.publicName());
        if (id >= 0) {
            // `in` / Reflect.has / VM inquiry: the property always exists;
            // Node's LimitsQuery never checks IsOpen().
            if (slot.internalMethodType() == PropertySlot::InternalMethodType::HasProperty
                || slot.internalMethodType() == PropertySlot::InternalMethodType::VMInquiry) {
                slot.setValue(self, static_cast<unsigned>(PropertyAttribute::DontDelete), jsUndefined());
                return true;
            }
            auto& vm = getVM(globalObject);
            auto scope = DECLARE_THROW_SCOPE(vm);
            auto* db = self->database();
            if (!db || !db->isOpen()) {
                // JSC asserts `!scope.exception() || !result`; the exception
                // propagates to the caller (Node throws from LimitsGetter).
                throwNodeState(globalObject, scope, "database is not open"_s);
                return false;
            }
            int current = sqlite3_limit(db->connection(), id, -1);
            slot.setValue(self, static_cast<unsigned>(PropertyAttribute::DontDelete), jsNumber(current));
            return true;
        }
    }
    return Base::getOwnPropertySlot(object, globalObject, propertyName, slot);
}

bool JSNodeSqliteLimits::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    auto* self = uncheckedDowncast<JSNodeSqliteLimits>(cell);
    if (!propertyName.isSymbol()) {
        int id = findLimitId(propertyName.publicName());
        if (id >= 0) {
            auto& vm = getVM(globalObject);
            auto scope = DECLARE_THROW_SCOPE(vm);
            auto* db = self->database();
            if (!db || !db->isOpen()) {
                throwNodeState(globalObject, scope, "database is not open"_s);
                return false;
            }
            if (db->isInAuthorizer()) [[unlikely]] {
                throwNodeState(globalObject, scope, inAuthorizerMessage);
                return false;
            }
            // Node accepts either a non-negative int32 or +Infinity
            // (which resets to the compile-time maximum by passing the
            // largest possible value — sqlite3_limit clamps). Reject
            // everything else with Node's exact error text.
            int newValue;
            if (value.isNumber()) {
                double d = value.asNumber();
                if (std::isinf(d) && d > 0) {
                    newValue = INT32_MAX;
                } else if (std::isfinite(d) && std::trunc(d) == d && d >= INT32_MIN && d <= INT32_MAX) {
                    newValue = static_cast<int>(d);
                    if (newValue < 0) {
                        Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE,
                            "Limit value must be non-negative."_s);
                        return false;
                    }
                } else {
                    Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
                        "Limit value must be a non-negative integer or Infinity."_s);
                    return false;
                }
            } else {
                Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
                    "Limit value must be a non-negative integer or Infinity."_s);
                return false;
            }
            sqlite3_limit(db->connection(), id, newValue);
            db->config().initialLimits[static_cast<size_t>(id)] = newValue;
            return true;
        }
    }
    return Base::put(cell, globalObject, propertyName, value, slot);
}

void JSNodeSqliteLimits::getOwnPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& names, DontEnumPropertiesMode mode)
{
    auto& vm = getVM(globalObject);
    for (const auto& info : kLimitMapping) {
        names.add(Identifier::fromString(vm, info.name));
    }
    Base::getOwnPropertyNames(object, globalObject, names, mode);
}

// ─────────────────────────────────────────────────────────────────────────────
// JSNodeSqliteTagStore — db.createTagStore()
// ─────────────────────────────────────────────────────────────────────────────

const ClassInfo JSNodeSqliteTagStore::s_info = { "SQLTagStore"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteTagStore) };
const ClassInfo JSNodeSqliteTagStorePrototype::s_info = { "SQLTagStore"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteTagStorePrototype) };

JSNodeSqliteTagStore* JSNodeSqliteTagStore::create(VM& vm, Structure* structure, JSDatabaseSync* db, size_t capacity)
{
    auto* ptr = new (NotNull, allocateCell<JSNodeSqliteTagStore>(vm)) JSNodeSqliteTagStore(vm, structure);
    ptr->finishCreation(vm, db, capacity);
    return ptr;
}

JSC_DECLARE_CUSTOM_GETTER(jsTagStoreCapacity);
JSC_DECLARE_CUSTOM_GETTER(jsTagStoreDb);
JSC_DECLARE_CUSTOM_GETTER(jsTagStoreSize);

void JSNodeSqliteTagStore::finishCreation(VM& vm, JSDatabaseSync* db, size_t capacity)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    putNodeInstanceGetter(vm, this, "capacity"_s, jsTagStoreCapacity);
    putNodeInstanceGetter(vm, this, "db"_s, jsTagStoreDb);
    putNodeInstanceGetter(vm, this, "size"_s, jsTagStoreSize);
    m_database.set(vm, this, db);
    m_capacity = capacity;
}

void JSNodeSqliteTagStore::clear()
{
    WTF::Locker locker { cellLock() };
    m_order.clear();
}

template<typename Visitor>
void JSNodeSqliteTagStore::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSNodeSqliteTagStore>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_database);
    // JSC's Riptide marker runs concurrently with the mutator, and
    // prepare()/clear() can removeAt()/insert(0,…) — which may
    // realloc or memmove — while this loop walks the vector. Same
    // protocol as WriteBarrierList: serialise mutator-side Vector
    // edits against visitation with the cell's lock.
    WTF::Locker locker { thisObject->cellLock() };
    for (auto& e : thisObject->m_order) {
        visitor.append(e.stmt);
    }
}
DEFINE_VISIT_CHILDREN(JSNodeSqliteTagStore);

GCClient::IsoSubspace* JSNodeSqliteTagStore::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSNodeSqliteTagStore, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForNodeSqliteTagStore, m_subspaceForNodeSqliteTagStore));
}

JSStatementSync* JSNodeSqliteTagStore::prepare(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame)
{
    auto& vm = getVM(globalObject);
    auto* db = database();
    if (!db || !db->isOpen()) {
        throwNodeState(globalObject, scope, "database is not open"_s);
        return nullptr;
    }
    if (db->isInAuthorizer()) [[unlikely]] {
        throwNodeState(globalObject, scope, inAuthorizerMessage);
        return nullptr;
    }

    JSValue arg0 = callFrame->argument(0);
    if (!arg0.isObject() || !isArray(globalObject, arg0)) {
        RETURN_IF_EXCEPTION(scope, nullptr);
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
            "First argument must be an array of strings (template literal)."_s);
        return nullptr;
    }
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSObject* parts = arg0.getObject();
    uint32_t nStrings = static_cast<uint32_t>(toLength(globalObject, parts));
    RETURN_IF_EXCEPTION(scope, nullptr);
    uint32_t nParams = callFrame->argumentCount() > 0 ? callFrame->argumentCount() - 1 : 0;

    // Join the template parts with "?" placeholders. The resulting SQL
    // is also the cache key — identical tag call sites produce
    // identical SQL and hit the same prepared statement.
    WTF::StringBuilder sql;
    for (uint32_t i = 0; i < nStrings; ++i) {
        JSValue part = parts->get(globalObject, i);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!part.isString()) {
            Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_TYPE,
                "Template literal parts must be strings."_s);
            return nullptr;
        }
        sql.append(part.toWTFString(globalObject));
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (i < nParams) sql.append('?');
    }
    WTF::String sqlStr = sql.toString();

    // LRU lookup: hit → move to front; evict stale entries as we go.
    // m_order is walked by visitChildren() on a concurrent marker
    // thread, so every mutation of the Vector (removeAt/insert, and
    // the miss-branch below) is serialised under the cell lock —
    // same protocol as WriteBarrierList.
    JSStatementSync* stmtObj = nullptr;
    {
        WTF::Locker locker { cellLock() };
        for (size_t i = 0; i < m_order.size(); ++i) {
            if (m_order[i].sql != sqlStr) continue;
            auto* cand = m_order[i].stmt.get();
            if (!cand || cand->isFinalized()) {
                m_order.removeAt(i);
                break;
            }
            stmtObj = cand;
            if (i > 0) {
                Entry e = std::move(m_order[i]);
                m_order.removeAt(i);
                m_order.insert(0, std::move(e));
            }
            break;
        }
    }

    if (!stmtObj) {
        // A template-strings-array accessor above may have re-entered
        // close(); re-check before handing SQLite the connection.
        if (!db->isOpen()) {
            throwNodeState(globalObject, scope, "database is not open"_s);
            return nullptr;
        }
        auto utf8 = tryUTF8(globalObject, scope, sqlStr);
        RETURN_IF_EXCEPTION(scope, nullptr);
        SqlitePtr<sqlite3_stmt> stmt;
        // SQLITE_PREPARE_PERSISTENT: TagStore-cached statements are exactly
        // the "retained for a long time and probably reused many times" case
        // the flag is documented for; it keeps them out of lookaside memory.
        sqlite3* conn = db->connection();
        int r = sqlite3_prepare_v3(conn, utf8.legacyCStringPointer(), -1, SQLITE_PREPARE_PERSISTENT, outPtr(stmt), nullptr);
        // prepare() runs the authorizer callback (if any), which may
        // throw — surface that over SQLite's generic "not authorized"
        // so we don't overwrite the user's exception. Mirrors
        // jsDatabaseSyncPrepare's CHECK_UDF_EXCEPTION.
        if (scope.exception()) [[unlikely]]
            return nullptr;
        if (r != SQLITE_OK) {
            throwSqliteError(globalObject, scope, conn);
            return nullptr;
        }
        if (!stmt) {
            Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "The SQL query contains no statements."_s);
            return nullptr;
        }
        auto* zigGlobal = defaultGlobalObject(globalObject);
        auto* structure = zigGlobal->m_JSStatementSyncClassStructure.get(zigGlobal);
        stmtObj = JSStatementSync::create(vm, structure, db, WTF::move(stmt));
        stmtObj->setUseBigInts(db->config().readBigInts);
        stmtObj->setReturnArrays(db->config().returnArrays);
        stmtObj->setAllowBareNamedParams(db->config().allowBareNamedParameters);
        stmtObj->setAllowUnknownNamedParams(db->config().allowUnknownNamedParameters);

        {
            WTF::Locker locker { cellLock() };
            Entry e;
            e.sql = sqlStr;
            e.stmt.set(vm, this, stmtObj);
            m_order.insert(0, std::move(e));
            if (m_order.size() > m_capacity) m_order.removeLast();
        }
    }

    // A UDF re-entering the same tagged template hits the cached statement
    // whose step() is on the C stack; resetting it would segfault the VDBE
    // (see REQUIRE_STMT_IDLE).
    if (stmtObj->isStepping()) [[unlikely]] {
        throwNodeState(globalObject, scope, "statement is already being executed"_s);
        return nullptr;
    }

    // Reset + bind positional values. Named-parameter handling is not
    // meaningful for a tagged template. sqlite3_reset()'s return value
    // is the *previous* step()'s error, not reset's own status — the
    // reset itself always succeeds on a valid handle — so checking it
    // here would spuriously re-throw a cached statement's stale error.
    // StatementSync's run/get/all correctly ignore it for the same
    // reason.
    sqlite3_stmt* stmt = stmtObj->statement();
    stmtObj->reset();
    RETURN_IF_EXCEPTION(scope, nullptr);
    sqlite3_clear_bindings(stmt);
    int paramCount = sqlite3_bind_parameter_count(stmt);
    if (paramCount != static_cast<int>(nParams)) {
        Bun::throwError(globalObject, scope, ErrorCode::ERR_INVALID_ARG_VALUE, "SQLite parameters must be bound using template literal placeholders."_s);
        return nullptr;
    }
    for (int i = 0; i < paramCount; ++i) {
        JSValue v = callFrame->argument(static_cast<size_t>(i) + 1);
        if (!stmtObj->bindValue(globalObject, scope, i + 1, v))
            return nullptr;
    }
    return stmtObj;
}

#define THIS_TAGSTORE()                                                                         \
    auto& vm = JSC::getVM(globalObject);                                                        \
    auto scope = DECLARE_THROW_SCOPE(vm);                                                       \
    JSNodeSqliteTagStore* self = dynamicDowncast<JSNodeSqliteTagStore>(callFrame->thisValue()); \
    if (!self) [[unlikely]] {                                                                   \
        throwInvalidThisError(globalObject, scope, callFrame->thisValue(), "SQLTagStore"_s);    \
        return {};                                                                              \
    }

// Shared tag execution: prepare/reset/bind then delegate to the same
// post-bind step drivers StatementSync uses (statementStep{Run,Get,All}),
// so both entry points behave identically and can't drift.

JSC_DEFINE_HOST_FUNCTION(jsTagStoreRun, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_TAGSTORE();
    JSDatabaseSync::BusyScope busy { self->database() };
    JSStatementSync* stmt = self->prepare(globalObject, scope, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, statementStepRun(vm, globalObject, scope, stmt));
}

JSC_DEFINE_HOST_FUNCTION(jsTagStoreGet, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_TAGSTORE();
    JSDatabaseSync::BusyScope busy { self->database() };
    JSStatementSync* stmt = self->prepare(globalObject, scope, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, statementStepGet(globalObject, scope, stmt));
}

JSC_DEFINE_HOST_FUNCTION(jsTagStoreAll, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_TAGSTORE();
    JSDatabaseSync::BusyScope busy { self->database() };
    JSStatementSync* stmt = self->prepare(globalObject, scope, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, statementStepAll(globalObject, scope, stmt));
}

JSC_DEFINE_HOST_FUNCTION(jsTagStoreIterate, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_TAGSTORE();
    JSDatabaseSync::BusyScope busy { self->database() };
    JSStatementSync* stmt = self->prepare(globalObject, scope, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    auto* zigGlobal = defaultGlobalObject(globalObject);
    auto* structure = zigGlobal->m_JSStatementSyncIteratorClassStructure.get(zigGlobal);
    auto* iter = JSStatementSyncIterator::create(vm, structure, stmt);
    return JSValue::encode(iter);
}

JSC_DEFINE_HOST_FUNCTION(jsTagStoreClear, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    THIS_TAGSTORE();
    self->clear();
    (void)scope;
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(jsTagStoreCapacity, (JSGlobalObject*, EncodedJSValue thisValue, PropertyName))
{
    auto* self = dynamicDowncast<JSNodeSqliteTagStore>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    return JSValue::encode(jsNumber(static_cast<double>(self->capacity())));
}
JSC_DEFINE_CUSTOM_GETTER(jsTagStoreSize, (JSGlobalObject*, EncodedJSValue thisValue, PropertyName))
{
    auto* self = dynamicDowncast<JSNodeSqliteTagStore>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    return JSValue::encode(jsNumber(static_cast<double>(self->size())));
}
JSC_DEFINE_CUSTOM_GETTER(jsTagStoreDb, (JSGlobalObject*, EncodedJSValue thisValue, PropertyName))
{
    auto* self = dynamicDowncast<JSNodeSqliteTagStore>(JSValue::decode(thisValue));
    if (!self) return JSValue::encode(jsUndefined());
    auto* db = self->database();
    return JSValue::encode(db ? JSValue(db) : jsUndefined());
}

static const HashTableValue JSNodeSqliteTagStorePrototypeTableValues[] = {
    { "run"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsTagStoreRun, 0 } },
    { "get"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsTagStoreGet, 0 } },
    { "all"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsTagStoreAll, 0 } },
    { "iterate"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsTagStoreIterate, 0 } },
    { "clear"_s, static_cast<unsigned>(PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsTagStoreClear, 0 } },
};

void JSNodeSqliteTagStorePrototype::finishCreation(VM& vm, JSGlobalObject*)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSNodeSqliteTagStore::info(), JSNodeSqliteTagStorePrototypeTableValues, *this);
}

const ClassInfo JSNodeSqliteTagStoreConstructor::s_info = { "SQLTagStore"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSNodeSqliteTagStoreConstructor) };

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSNodeSqliteTagStoreConstructor::call(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSC_HOST_CALL_ATTRIBUTES EncodedJSValue JSNodeSqliteTagStoreConstructor::construct(JSGlobalObject* globalObject, CallFrame*)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    return Bun::throwError(globalObject, scope, ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, "Illegal constructor"_s);
}

JSNodeSqliteTagStoreConstructor* JSNodeSqliteTagStoreConstructor::create(VM& vm, JSGlobalObject* globalObject, Structure* structure, JSObject* prototype)
{
    auto* ptr = new (NotNull, allocateCell<JSNodeSqliteTagStoreConstructor>(vm)) JSNodeSqliteTagStoreConstructor(vm, structure);
    ptr->finishCreation(vm, globalObject, prototype);
    return ptr;
}

void JSNodeSqliteTagStoreConstructor::finishCreation(VM& vm, JSGlobalObject*, JSObject* prototype)
{
    Base::finishCreation(vm, 0, "SQLTagStore"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    ASSERT(inherits(info()));
}

// ─────────────────────────────────────────────────────────────────────────────
// Module-level exports
// ─────────────────────────────────────────────────────────────────────────────

// backup(sourceDb, path[, options]) → Promise<number>
//
// Divergence from Node.js: Node runs each sqlite3_backup_step on the libuv
// threadpool, so its docs promise "the backed-up database can be used
// normally during the backup process". Bun runs the whole step loop
// synchronously on the JS thread — the returned Promise is resolved before
// this function returns and the event loop is blocked for the duration.
// Matching Node's contract would mean dispatching each step to Bun's
// WorkPool.
//
// The `progress` callback still fires between each batch of `rate` pages.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsNodeSqliteBackup, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue sourceVal = callFrame->argument(0);
    if (!sourceVal.isObject()) {
        return throwNodeArgType(globalObject, scope, "sourceDb"_s, "an object"_s);
    }
    auto* sourceDb = dynamicDowncast<JSDatabaseSync>(sourceVal);
    if (!sourceDb) {
        return throwNodeArgType(globalObject, scope, "sourceDb"_s, "an object"_s);
    }
    if (!sourceDb->isOpen()) {
        return throwNodeState(globalObject, scope, "database is not open"_s);
    }
    JSDatabaseSync::BusyScope busy { sourceDb };

    WTF::String destPath;
    if (!validateDatabasePath(globalObject, scope, callFrame->argument(1), destPath)) return {};

    int rate = 100;
    WTF::String sourceName = "main"_s;
    WTF::String targetName = "main"_s;
    JSObject* progressFn = nullptr;

    // Node validates on args.Length() > 2: an explicit `backup(db, p, undefined)`
    // throws while `backup(db, p)` does not.
    if (callFrame->argumentCount() > 2) {
        JSValue optsVal = callFrame->uncheckedArgument(2);
        if (!optsVal.isObject()) {
            return throwNodeArgType(globalObject, scope, "options"_s, "an object"_s);
        }
        JSObject* opts = optsVal.getObject();
        JSValue rateV = opts->get(globalObject, Identifier::fromString(vm, "rate"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!rateV.isUndefined()) {
            bool ok = rateV.isInt32();
            if (!ok && rateV.isNumber()) {
                double d = rateV.asNumber();
                ok = std::isfinite(d) && std::trunc(d) == d && d >= INT32_MIN && d <= INT32_MAX;
            }
            if (!ok) {
                return throwNodeArgType(globalObject, scope, "options.rate"_s, "an integer"_s);
            }
            rate = rateV.toInt32(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (rate <= 0)
                return Bun::throwError(globalObject, scope, ErrorCode::ERR_OUT_OF_RANGE, "The \"options.rate\" argument must be a positive integer."_s);
        }
        JSValue sourceV = opts->get(globalObject, Identifier::fromString(vm, "source"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!sourceV.isUndefined()) {
            if (!sourceV.isString()) {
                return throwNodeArgType(globalObject, scope, "options.source"_s, "a string"_s);
            }
            sourceName = sourceV.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        JSValue targetV = opts->get(globalObject, Identifier::fromString(vm, "target"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!targetV.isUndefined()) {
            if (!targetV.isString()) {
                return throwNodeArgType(globalObject, scope, "options.target"_s, "a string"_s);
            }
            targetName = targetV.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        JSValue progressV = opts->get(globalObject, Identifier::fromString(vm, "progress"_s));
        RETURN_IF_EXCEPTION(scope, {});
        if (!progressV.isUndefined()) {
            if (!progressV.isCallable()) {
                return throwNodeArgType(globalObject, scope, "options.progress"_s, "a function"_s);
            }
            progressFn = progressV.getObject();
        }
    }

    // An options getter (rate/source/target/progress, or href/protocol on a
    // URL-like path) may have re-entered close(); sqlite3_backup_init
    // dereferences pSrcDb->mutex with no API-armor guard.
    if (!sourceDb->isOpen()) {
        return throwNodeState(globalObject, scope, "database is not open"_s);
    }

    auto destPathUtf8 = tryUTF8(globalObject, scope, destPath);
    RETURN_IF_EXCEPTION(scope, {});
    auto sourceNameUtf8 = tryUTF8(globalObject, scope, sourceName);
    RETURN_IF_EXCEPTION(scope, {});
    auto targetNameUtf8 = tryUTF8(globalObject, scope, targetName);
    RETURN_IF_EXCEPTION(scope, {});

    // All validation done — errors from here on reject the promise. We
    // throw on the scope (so the ThrowScope assertion machinery is
    // satisfied) then convert the pending exception into a rejected
    // Promise before returning.
    auto rejectWithPending = [&]() -> EncodedJSValue {
        RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::rejectedPromiseWithCaughtException(globalObject, scope)));
    };

    Bun::Permission::checkSQLiteLocation(globalObject, destPathUtf8, false);
    if (scope.exception()) [[unlikely]]
        return rejectWithPending();

    SqlitePtr<sqlite3> dest;
    // The source db is already open (so this can never be the process's first
    // open), but keep the "config before any open" invariant local and free.
    Bun__initializeSQLite();
    int r = sqlite3_open_v2(destPathUtf8.legacyCStringPointer(), outPtr(dest), SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_URI, nullptr);
    if (r != SQLITE_OK) {
        if (dest) {
            throwSqliteError(globalObject, scope, dest.get());
        } else {
            throwSqliteMessage(globalObject, scope, r, WTF::String::fromUTF8(sqlite3_errstr(r)));
        }
        return rejectWithPending();
    }

    SqlitePtr<sqlite3_backup> backup { sqlite3_backup_init(dest.get(), targetNameUtf8.legacyCStringPointer(), sourceDb->connection(), sourceNameUtf8.legacyCStringPointer()) };
    if (!backup) {
        throwSqliteError(globalObject, scope, dest.get());
        return rejectWithPending();
    }

    // Node's BackupJob::AfterThreadPoolWork only reschedules when
    // sqlite3_backup_remaining() != 0. A step that never reaches the page
    // copy (destination locked, source == destination file, source in a
    // write txn) returns BUSY with remaining still 0, so Node rejects on
    // the first iteration instead of spinning. Match that gate exactly —
    // this loop is synchronous on the JS thread, so an unconditional BUSY
    // retry would be an unrecoverable process hang.
    constexpr int kBusyRetrySleepMs = 25;

    int totalPages = 0;
    while (true) {
        r = sqlite3_backup_step(backup.get(), rate);

        if (r != SQLITE_OK && r != SQLITE_DONE && r != SQLITE_BUSY && r != SQLITE_LOCKED) {
            // Hard error. Node's HandleBackupError(resolver, backup_status_)
            // builds the rejection from the step return code itself.
            throwSqliteMessage(globalObject, scope, r, WTF::String::fromUTF8(sqlite3_errstr(r)));
            return rejectWithPending();
        }

        totalPages = sqlite3_backup_pagecount(backup.get());
        int remaining = sqlite3_backup_remaining(backup.get());

        if (remaining != 0) {
            if (progressFn) {
                JSObject* payload = constructEmptyObject(globalObject, globalObject->objectPrototype(), 2);
                Bun::putDirectNamed(vm, payload, "totalPages"_s, jsNumber(totalPages));
                Bun::putDirectNamed(vm, payload, "remainingPages"_s, jsNumber(remaining));
                MarkedArgumentBuffer args;
                args.append(payload);
                auto callData = JSC::getCallData(progressFn);
                JSC::call(globalObject, progressFn, callData, jsNull(), args);
                if (scope.exception()) [[unlikely]]
                    return rejectWithPending();
            }
            // Poll the termination trap so Worker.terminate() / the watchdog
            // can break a very large copy; the VM is being torn down so
            // clean up and unwind without allocating JS.
            if (vm.traps().needHandling(VMTraps::NeedTermination) || vm.hasPendingTerminationException()) [[unlikely]] {
                scope.release();
                return JSValue::encode(jsUndefined());
            }
            if (r == SQLITE_BUSY || r == SQLITE_LOCKED) {
                sqlite3_sleep(kBusyRetrySleepMs);
            }
            continue;
        }

        if (r == SQLITE_DONE) break;

        // remaining == 0 with OK/BUSY/LOCKED: the step never advanced.
        // Node's HandleBackupError(resolver) reads sqlite3_errcode(dest)
        // here — which backup_step leaves untouched — so the observed
        // error is errcode 0 / "not an error". Match that verbatim.
        throwSqliteError(globalObject, scope, dest.get());
        return rejectWithPending();
    }

    r = sqlite3_backup_finish(backup.release());
    if (r != SQLITE_OK) {
        throwSqliteMessage(globalObject, scope, r, WTF::String::fromUTF8(sqlite3_errstr(r)));
        return rejectWithPending();
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(JSPromise::resolvedPromise(globalObject, jsNumber(totalPages))));
}

__attribute__((minsize)) JSValue createNodeSqliteConstants(VM& vm, JSGlobalObject* globalObject)
{
    JSObject* obj = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    auto put = [&](ASCIILiteral key, int value) {
        obj->putDirect(vm, Identifier::fromString(vm, key), jsNumber(value), PropertyAttribute::ReadOnly | PropertyAttribute::DontDelete | 0);
    };
    put("SQLITE_CHANGESET_OMIT"_s, SQLITE_CHANGESET_OMIT);
    put("SQLITE_CHANGESET_REPLACE"_s, SQLITE_CHANGESET_REPLACE);
    put("SQLITE_CHANGESET_ABORT"_s, SQLITE_CHANGESET_ABORT);
    put("SQLITE_CHANGESET_DATA"_s, SQLITE_CHANGESET_DATA);
    put("SQLITE_CHANGESET_NOTFOUND"_s, SQLITE_CHANGESET_NOTFOUND);
    put("SQLITE_CHANGESET_CONFLICT"_s, SQLITE_CHANGESET_CONFLICT);
    put("SQLITE_CHANGESET_CONSTRAINT"_s, SQLITE_CHANGESET_CONSTRAINT);
    put("SQLITE_CHANGESET_FOREIGN_KEY"_s, SQLITE_CHANGESET_FOREIGN_KEY);

    // Authorizer return codes + action codes, used by setAuthorizer().
    put("SQLITE_OK"_s, SQLITE_OK);
    put("SQLITE_DENY"_s, SQLITE_DENY);
    put("SQLITE_IGNORE"_s, SQLITE_IGNORE);
    put("SQLITE_CREATE_INDEX"_s, SQLITE_CREATE_INDEX);
    put("SQLITE_CREATE_TABLE"_s, SQLITE_CREATE_TABLE);
    put("SQLITE_CREATE_TEMP_INDEX"_s, SQLITE_CREATE_TEMP_INDEX);
    put("SQLITE_CREATE_TEMP_TABLE"_s, SQLITE_CREATE_TEMP_TABLE);
    put("SQLITE_CREATE_TEMP_TRIGGER"_s, SQLITE_CREATE_TEMP_TRIGGER);
    put("SQLITE_CREATE_TEMP_VIEW"_s, SQLITE_CREATE_TEMP_VIEW);
    put("SQLITE_CREATE_TRIGGER"_s, SQLITE_CREATE_TRIGGER);
    put("SQLITE_CREATE_VIEW"_s, SQLITE_CREATE_VIEW);
    put("SQLITE_DELETE"_s, SQLITE_DELETE);
    put("SQLITE_DROP_INDEX"_s, SQLITE_DROP_INDEX);
    put("SQLITE_DROP_TABLE"_s, SQLITE_DROP_TABLE);
    put("SQLITE_DROP_TEMP_INDEX"_s, SQLITE_DROP_TEMP_INDEX);
    put("SQLITE_DROP_TEMP_TABLE"_s, SQLITE_DROP_TEMP_TABLE);
    put("SQLITE_DROP_TEMP_TRIGGER"_s, SQLITE_DROP_TEMP_TRIGGER);
    put("SQLITE_DROP_TEMP_VIEW"_s, SQLITE_DROP_TEMP_VIEW);
    put("SQLITE_DROP_TRIGGER"_s, SQLITE_DROP_TRIGGER);
    put("SQLITE_DROP_VIEW"_s, SQLITE_DROP_VIEW);
    put("SQLITE_INSERT"_s, SQLITE_INSERT);
    put("SQLITE_PRAGMA"_s, SQLITE_PRAGMA);
    put("SQLITE_READ"_s, SQLITE_READ);
    put("SQLITE_SELECT"_s, SQLITE_SELECT);
    put("SQLITE_TRANSACTION"_s, SQLITE_TRANSACTION);
    put("SQLITE_UPDATE"_s, SQLITE_UPDATE);
    put("SQLITE_ATTACH"_s, SQLITE_ATTACH);
    put("SQLITE_DETACH"_s, SQLITE_DETACH);
    put("SQLITE_ALTER_TABLE"_s, SQLITE_ALTER_TABLE);
    put("SQLITE_REINDEX"_s, SQLITE_REINDEX);
    put("SQLITE_ANALYZE"_s, SQLITE_ANALYZE);
    put("SQLITE_CREATE_VTABLE"_s, SQLITE_CREATE_VTABLE);
    put("SQLITE_DROP_VTABLE"_s, SQLITE_DROP_VTABLE);
    put("SQLITE_FUNCTION"_s, SQLITE_FUNCTION);
    put("SQLITE_SAVEPOINT"_s, SQLITE_SAVEPOINT);
    put("SQLITE_COPY"_s, SQLITE_COPY);
    put("SQLITE_RECURSIVE"_s, SQLITE_RECURSIVE);
    return obj;
}

} // namespace Bun
