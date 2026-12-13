#include "config.h"
#include "Py.h"

#if !OS(WINDOWS)
#include "SystemLibrary.h"
#include <fcntl.h>

namespace JSC::Py {

template<typename Size> struct Datum {
    Datum() = default;
    Datum(const Buffer& buffer) : data(buffer.data), size(buffer.length) { }
    PyBytes* copy() const { return newBytes(Bytes(data, size)); }
    JSValue take() const
    {
        PyBytes* result = TRY_OR(return None, data ? copy() : nullptr);
        return SYSTEM(free)(data), result;
    }
    uint8_t* data { nullptr };
    Size size { 0 };
};
static bool parse(JSValue value, ReadOnlyText& result, const char* complaint = nullptr) { return parseOne(value, result) ? result.length <= INT_MAX || overflowError("size does not fit in an int") : complaint && typeError("%s", complaint); }
static bool parseKey(JSValue value, ReadOnlyText& result, const char* kind) { return isStr(value) || isBytes(value) ? parse(value, result) : typeError("%s key must be bytes or string, not %.100s", kind, value); }

// dbm.ndbm

using Record = Datum<std::conditional_t<isDarwin(), size_t, int>>;
static JSValue dbmError() { return STATE(newExceptionType("_dbm.error", ty().OSError)); }
struct PyDBM : PyObject {
    PY_CELL(PyDBM, PyObject)
    ~PyDBM() { willDie(); }
    void willDie() { handle ? CALL_IN(ndbm, void, dbm_close, std::exchange(handle, nullptr)) : void(); }
    bool needsFinalizing() const { return handle; }
    bool isOpen() { return handle || raise(dbmError(), "DBM object has already been closed"); }
    Record first() { return CALL_IN(ndbm, Record, dbm_firstkey, handle); }
    Record next() { return CALL_IN(ndbm, Record, dbm_nextkey, handle); }
    Record fetch(Record key) { return CALL_IN(ndbm, Record, dbm_fetch, handle, key); }
    Failure fail(const char* message) { return CALL_IN(ndbm, void, dbm_clearerr, handle), raise(dbmError(), "%s", message); }
    bool store(Record key, Record value, int replaces) { return CALL_IN(ndbm, int, dbm_store, handle, key, value, replaces) >= 0 || fail("cannot add item to database"); }
    bool remove(Record key) { return CALL_IN(ndbm, int, dbm_delete, handle, key) >= 0 || fail("cannot delete item from database"); }
    bool isSound() { return !CALL_IN(ndbm, int, dbm_error, handle) || fail(""); }
    void* handle { nullptr };
    int flags { 0 }, size { -1 };
};
PY_TYPE(dbm, "_dbm.dbm", PyDBM, object)
SLOT(dbm, mp_length)(PyDBM* self)
{
    if (TRY(self->isOpen()) && self->size < 0) {
        for (Record key = self->first(); ++self->size, key.data;)
            key = self->next();
    }
    return self->size;
}
SLOT(dbm, nb_bool)(PyDBM* self) { return TRY(self->isOpen()) && (self->size < 0 ? self->first().data || (self->size = 0) : self->size); }
SLOT(dbm, mp_subscript)(PyDBM* self, JSValue key)
{
    ReadOnlyText text;
    TRY(parse(key, text) && self->isOpen());
    Record value = self->fetch(text);
    return !value.data ? raiseObject(ty().KeyError, key) : self->isSound() ? value.copy() : JSValue();
}
SLOT(dbm, mp_ass_subscript)(PyDBM* self, JSValue key, JSValue value)
{
    ReadOnlyText text, data;
    TRY(parse(key, text, "dbm mappings have bytes or string keys only") && self->isOpen());
    self->size = -1;
    return (value ? parse(value, data, "dbm mappings have bytes or string elements only") && self->store(text, data, true) : self->remove(text) || ((self->flags & O_RDWR) && (clearError(), raiseObject(ty().KeyError, key)))) && self->isSound();
}
SLOT(dbm, sq_contains)(PyDBM* self, JSValue key)
{
    ReadOnlyText text;
    return TRY(self->isOpen() && parseKey(key, text, "dbm")) && self->fetch(text).data;
}
DEF(dbm, close)(PyDBM* self) { return self->willDie(), None; }
DEF(dbm, keys)(PyDBM* self)
{
    PyList* result = TRY(self->isOpen() ? newList() : nullptr);
    for (Record key = self->first(); key.data; key = self->next())
        TRY(result->append(TRY(key.copy())));
    return result;
}
DEF(dbm, get)(PyDBM* self, ReadOnlyText& key, JSValue fallback)
{
    Record value = (TRY(self->isOpen()), self->fetch(key));
    return value.data ? value.copy() : fallback;
}
DEF(dbm, setdefault)(PyDBM* self, ReadOnlyText& key, JSValue fallback /* = { } */)
{
    if (Record value = (TRY(self->isOpen()), self->fetch(key)); value.data)
        return value.copy();
    if (!fallback)
        return self->store(key, { }, false) ? emptyBytes() : nullptr;
    ReadOnlyText data;
    return parse(fallback, data, "dbm mappings have bytes or string elements only") && self->store(key, data, false) ? fallback : JSValue();
}
DEF(dbm, clear)(PyDBM* self)
{
    TRY(self->isOpen());
    for (Record key; self->size = -1, (key = self->first()).data;)
        TRY(self->remove(key));
    return None;
}
DEF(dbm, __enter__)(JSValue self) { return self; }
DEF(dbm, __exit__)(PyDBM* self, Values) { return dbm_close(self); }
PY_MODULE(dbm_module, "_dbm")(PyModule* module) { return module->add("library", STR("GNU gdbm")) && module->add("error", dbmError()); }
DEF(dbm_module, open)(JSValue filename, CString& flags, int mode)
{
    auto* self = make<PyDBM>(TYPE(dbm));
    self->flags = flags == "r" ? O_RDONLY : flags == "w" ? O_RDWR : flags == "rw" || flags == "c" ? O_RDWR | O_CREAT : flags == "n" ? O_RDWR | O_CREAT | O_TRUNC : -1;
    const char* name = TRY(self->flags >= 0 ? realFile(fsConvert(filename)) : raise(dbmError(), "arg 2 to open should be 'r', 'w', 'c', or 'n'"))->chars();
    return (self->handle = CALL_IN(ndbm, void*, dbm_open, name, self->flags, mode)) ? watch(self), self : raiseFromErrno(dbmError(), fsDecode(name));
}

// dbm.gnu

using Entry = Datum<int>;
static JSValue gdbmError() { return STATE(newExceptionType("_gdbm.error", ty().OSError)); }
static int lastError() { return *CALL_IN(gdbm, int*, gdbm_errno_location); }
static Failure failInGDBM(JSValue filename = { }) { return errno ? raiseFromErrno(gdbmError(), filename) : raiseObject(gdbmError(), decodeLocale(CALL_IN(gdbm, const char*, gdbm_strerror, lastError()))); }
struct PyGDBM : PyObject {
    PY_CELL(PyGDBM, PyObject)
    ~PyGDBM() { willDie(); }
    void willDie() { handle ? CALL_IN(gdbm, void, gdbm_close, std::exchange(handle, nullptr)) : void(); }
    bool needsFinalizing() const { return handle; }
    bool isOpen() { return errno = 0, handle || raise(gdbmError(), "GDBM object has already been closed"); }
    Entry first() { return CALL_IN(gdbm, Entry, gdbm_firstkey, handle); }
    Entry after(Entry key) { return CALL_IN(gdbm, Entry, gdbm_nextkey, handle, key); }
    bool remove(Entry key) { return CALL_IN(gdbm, int, gdbm_delete, handle, key) >= 0; }
    void* handle { nullptr };
    ssize size { -1 };
};
PY_TYPE(gnu, "_gdbm.gdbm", PyGDBM, object)
SLOT(gnu, mp_length)(PyGDBM* self) { return TRY(self->isOpen() && (self->size >= 0 || !CALL_IN(gdbm, int, gdbm_count, self->handle, &self->size) || failInGDBM())), self->size; }
SLOT(gnu, nb_bool)(PyGDBM* self) { return TRY(self->isOpen()) && (self->size < 0 ? !isNone(self->first().take()) || (self->size = 0) : self->size); }
SLOT(gnu, mp_subscript)(PyGDBM* self, JSValue key)
{
    ReadOnlyText text;
    TRY(parse(key, text) && self->isOpen());
    return unlessNone(CALL_IN(gdbm, Entry, gdbm_fetch, self->handle, Entry(text)).take()) ?: raiseObject(ty().KeyError, key);
}
SLOT(gnu, mp_ass_subscript)(PyGDBM* self, JSValue key, JSValue value)
{
    PoolScope poolScope;
    constexpr int notFound = 15;
    ReadOnlyText text, data;
    TRY(parse(key, text, "gdbm mappings have bytes or string indices only") && self->isOpen());
    if (self->size = -1; !value)
        return self->remove(text) || (lastError() == notFound ? raiseObject(ty().KeyError, key) : (errno = 0, failInGDBM()));
    return parse(value, data, "gdbm mappings have bytes or string indices only") && (CALL_IN(gdbm, int, gdbm_store, self->handle, Entry(text), Entry(data), 1) >= 0 || failInGDBM());
}
SLOT(gnu, sq_contains)(PyGDBM* self, JSValue key)
{
    ReadOnlyText text;
    return TRY(self->isOpen() && parseKey(key, text, "gdbm")) && CALL_IN(gdbm, int, gdbm_exists, self->handle, Entry(text));
}
DEF(gnu, close)(PyGDBM* self) { return self->willDie(), None; }
DEF(gnu, keys)(PyGDBM* self)
{
    PyList* result = TRY(self->isOpen() ? newList() : nullptr);
    for (Entry key = self->first(); key.data;)
        result->append(std::exchange(key, self->after(key)).take());
    return result;
}
DEF(gnu, firstkey)(PyGDBM* self) { return self->isOpen() ? self->first().take() : JSValue(); }
DEF(gnu, nextkey)(PyGDBM* self, ReadOnlyText& key) { return self->isOpen() ? self->after(key).take() : JSValue(); }
DEF(gnu, reorganize)(PyGDBM* self) { return noneIf(self->isOpen() && (CALL_IN(gdbm, int, gdbm_reorganize, self->handle) >= 0 || failInGDBM())); }
DEF(gnu, sync)(PyGDBM* self) { return self->isOpen() ? CALL_IN(gdbm, void, gdbm_sync, self->handle), None : JSValue(); }
DEF(gnu, get)(PyGDBM* self, JSValue key, JSValue fallback) { return gnu_mp_subscript(self, key) ?: swallow(ty().KeyError) ? fallback : JSValue(); }
DEF(gnu, setdefault)(PyGDBM* self, JSValue key, JSValue fallback) { return gnu_mp_subscript(self, key) ?: swallow(ty().KeyError) && gnu_mp_ass_subscript(self, key, fallback) ? gnu_mp_subscript(self, key) : JSValue(); }
DEF(gnu, clear)(PyGDBM* self)
{
    TRY(self->isOpen());
    for (Entry key; self->size = -1, (key = self->first()).data; key.take())
        TRY(self->remove(key) || (key.take(), raise(gdbmError(), "cannot delete item from database")));
    return None;
}
DEF(gnu, __enter__)(JSValue self) { return self; }
DEF(gnu, __exit__)(PyGDBM* self, Values) { return gnu_close(self); }
PY_MODULE(gdbm_module, "_gdbm")(PyModule* module)
{
    int* version = &VARIABLE_IN(gdbm, int, gdbm_version_number);
    return module->add("error", gdbmError()) && module->add("open_flags", STR("rwcnfsu")) && module->add("_GDBM_VERSION", tupleOf(pyInt(version[0]), pyInt(version[1]), pyInt(version[2])));
}
DEF(gdbm_module, open)(JSValue filename, CString& flags, int mode)
{
    int bits = std::string_view("rwcn").find(flags[0]);
    TRY(bits >= 0 || raise(gdbmError(), "First flag must be one of 'r', 'w', 'c' or 'n'"));
    for (uint8_t flag : flags.view().substr(1))
        bits |= TRY(flag == 'f' ? 16 : flag == 's' ? 32 : flag == 'u' ? 64 : (raise(gdbmError(), "Flag '%c' is not supported.", flag), 0));
    const char* name = TRY(realFile(fsConvert(filename)))->chars();
    auto* self = make<PyGDBM>(TYPE(gnu));
    return (errno = 0, self->handle = CALL_IN(gdbm, void*, gdbm_open, name, 0, bits, mode, nullptr)) ? watch(self), self : failInGDBM(fsDecode(name));
}

#include "Databases.inc"

} // namespace JSC::Py
#endif
