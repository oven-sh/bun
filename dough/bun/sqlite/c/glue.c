// Between SQLite and bun/sqlite/*.ts. It runs in the sandbox too.
#define SQLITE_ENABLE_SESSION
#include "libc.h"
#include "sqlite3_local.h"
typedef sqlite3_int64 i64;
typedef struct { sqlite3_file base; int id; } File;

#define OF_FILE(name, params, ...) \
  IMPORT(name) int name(int id params); \
  static int x_##name(sqlite3_file *f params) { return name(((File *)f)->id __VA_ARGS__); }
#define C ,
OF_FILE(fileClose, )
OF_FILE(fileRead, C void *to C int count C i64 at, , to, count, at)
OF_FILE(fileWrite, C const void *from C int count C i64 at, , from, count, at)
OF_FILE(fileTruncate, C i64 size, , size)
OF_FILE(fileSync, C int flags, , flags)
OF_FILE(fileSize, C i64 *size, , size)
OF_FILE(fileLock, C int level, , level)
OF_FILE(fileUnlock, C int level, , level)
OF_FILE(fileIsReserved, C int *result, , result)
OF_FILE(fileControl, C int op C void *argument, , op, argument)
OF_FILE(fileTraits, )
OF_FILE(indexMap, C int region C int size C int extend C void volatile **result, , region, size, extend, result)
OF_FILE(indexLock, C int first C int count C int flags, , first, count, flags)
OF_FILE(indexBarrier, )
OF_FILE(indexUnmap, C int deletes, , deletes)
static void barrier(sqlite3_file *f) { x_indexBarrier(f); }
static int sectorSize(sqlite3_file *f) { return 4096; }

static const sqlite3_io_methods methods = {2, x_fileClose, x_fileRead, x_fileWrite, x_fileTruncate, x_fileSync, x_fileSize, x_fileLock, x_fileUnlock,
  x_fileIsReserved, x_fileControl, sectorSize, x_fileTraits, x_indexMap, x_indexLock, barrier, x_indexUnmap};

IMPORT(fileOpen) int fileOpen(const char *name, int flags, int *id, int *flagsGot);
IMPORT(fileDelete) int fileDelete(const char *name, int syncs);
IMPORT(fileAccess) int fileAccess(const char *name, int flags, int *result);
IMPORT(fullPath) int fullPath(const char *name, int room, char *result);
IMPORT(randomBytes) int randomBytes(int count, char *result);
IMPORT(sleepFor) int sleepFor(int microseconds);
IMPORT(now) i64 now(void);

static int xOpen(sqlite3_vfs *v, sqlite3_filename name, sqlite3_file *f, int flags, int *flagsGot) {
  int got, rc = fileOpen(name, flags, &((File *)f)->id, &got);
  f->pMethods = rc ? 0 : &methods;
  if (flagsGot) *flagsGot = got;
  return rc;
}
static int xDelete(sqlite3_vfs *v, const char *name, int syncs) { return fileDelete(name, syncs); }
static int xAccess(sqlite3_vfs *v, const char *name, int flags, int *result) { return fileAccess(name, flags, result); }
static int xFullPathname(sqlite3_vfs *v, const char *name, int room, char *result) { return fullPath(name, room, result); }
static int xRandomness(sqlite3_vfs *v, int count, char *result) { return randomBytes(count, result); }
static int xSleep(sqlite3_vfs *v, int microseconds) { return sleepFor(microseconds); }
static int xCurrentTimeInt64(sqlite3_vfs *v, i64 *result) { return *result = now() + 210866760000000, SQLITE_OK; }
static int xGetLastError(sqlite3_vfs *v, int room, char *result) { return 0; }

int sqlite3_os_init(void) {
  static sqlite3_vfs vfs = {2, sizeof(File), 512, 0, "unix", 0, xOpen, xDelete, xAccess, xFullPathname, 0, 0, 0, 0,
    xRandomness, xSleep, 0, xGetLastError, xCurrentTimeInt64};
  return sqlite3_vfs_register(&vfs, 1);
}
int sqlite3_os_end(void) { return SQLITE_OK; }

EXPORT(start) void start(void) { sqlite3_config(SQLITE_CONFIG_MEMSTATUS, 0), sqlite3_initialize(); }
EXPORT(configure) int configure(sqlite3 *db, int setting, int isOn) { return sqlite3_db_config(db, setting, isOn, 0); }

IMPORT(called) void called(int how, sqlite3_context *, int function, int count, sqlite3_value **);
IMPORT(dropped) void dropped(int function);
IMPORT(updated) void updated(int operation, const char *schema, const char *table, i64 row);
#define WITH(name, how) static void name(sqlite3_context *c, int n, sqlite3_value **v) { called(how, c, (int)sqlite3_user_data(c), n, v); }
#define WITHOUT(name, how) static void name(sqlite3_context *c) { called(how, c, (int)sqlite3_user_data(c), 0, 0); }
WITH(xFunc, 0) WITH(xStep, 1) WITH(xInverse, 2) WITHOUT(xValue, 3) WITHOUT(xFinal, 4)
static void xDestroy(void *function) { dropped((int)function); }
static void xUpdate(void *c, int operation, const char *schema, const char *table, i64 row) { updated(operation, schema, table, row); }

EXPORT(defineFunction) int defineFunction(sqlite3 *db, const char *name, int count, int flags, int function) {
  return sqlite3_create_function_v2(db, name, count, flags, (void *)function, xFunc, 0, 0, xDestroy);
}
EXPORT(defineAggregate) int defineAggregate(sqlite3 *db, const char *name, int count, int flags, int function, int isWindow) {
  return sqlite3_create_window_function(db, name, count, flags, (void *)function, xStep, xFinal, isWindow ? xValue : 0, isWindow ? xInverse : 0, xDestroy);
}
EXPORT(watchUpdates) void watchUpdates(sqlite3 *db, int isOn) { sqlite3_update_hook(db, isOn ? xUpdate : 0, 0); }

IMPORT(authorize) int authorize(int action, const char *, const char *, const char *, const char *);
IMPORT(finished) void finished(sqlite3_stmt *, i64 nanoseconds);
IMPORT(wantsTable) int wantsTable(const char *table);
IMPORT(resolveConflict) int resolveConflict(int conflict);
static int xAuth(void *c, int action, const char *p, const char *q, const char *r, const char *s) { return authorize(action, p, q, r, s); }
static int xTrace(unsigned what, void *c, void *s, void *time) { return finished(s, *(i64 *)time), 0; }
static int xFilter(void *c, const char *table) { return wantsTable(table); }
static int xConflict(void *c, int conflict, sqlite3_changeset_iter *at) { return resolveConflict(conflict); }

EXPORT(watchAccess) int watchAccess(sqlite3 *db, int isOn) { return sqlite3_set_authorizer(db, isOn ? xAuth : 0, 0); }
EXPORT(watchQueries) void watchQueries(sqlite3 *db, int isOn) { sqlite3_trace_v2(db, isOn ? SQLITE_TRACE_PROFILE : 0, isOn ? xTrace : 0, 0); }
EXPORT(applyChanges) int applyChanges(sqlite3 *db, int n, void *p) { return sqlite3changeset_apply(db, n, p, xFilter, xConflict, 0); }

// They take over the bytes, which are from malloc.
EXPORT(bindText) int bindText(sqlite3_stmt *s, int i, char *p, unsigned n) { return sqlite3_bind_text64(s, i, p, n, free, SQLITE_UTF8); }
EXPORT(bindBlob) int bindBlob(sqlite3_stmt *s, int i, char *p, unsigned n) { return sqlite3_bind_blob64(s, i, p, n, free); }
EXPORT(resultText) void resultText(sqlite3_context *c, char *p, unsigned n) { sqlite3_result_text64(c, p, n, free, SQLITE_UTF8); }
EXPORT(resultBlob) void resultBlob(sqlite3_context *c, char *p, unsigned n) { sqlite3_result_blob64(c, p, n, free); }
