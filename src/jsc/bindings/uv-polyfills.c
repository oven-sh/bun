#if defined(__linux__) && !defined(_GNU_SOURCE)
// For RUSAGE_THREAD.
#define _GNU_SOURCE
#endif

#include "root.h"

// On Windows src/symbols.def exports the functions.
#if !OS(WINDOWS)
#define UV_EXTERN __attribute__((visibility("default"))) __attribute__((used))
#endif

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <uv.h>

// The Windows versions of these functions are in src/runtime/napi/uv_windows.rs.
#if !OS(WINDOWS)

#include <pthread.h>
#include <unistd.h>
#include <limits.h>
#include <errno.h>
#include <time.h>
#include <net/if.h>
#include <sys/resource.h>
#include <sys/socket.h>
#include <sys/stat.h>
#include <sys/utsname.h>
#if OS(DARWIN)
#include <mach/mach.h>
#include <mach/mach_time.h>
#endif

#define UV__ERR(x) (-(x))
#define NANOSEC ((uint64_t)1e9)

// Copy-pasted from libuv
UV_EXTERN int uv_cwd(char* buffer, size_t* size)
{
    char scratch[1 + PATH_MAX];

    if (buffer == NULL || size == NULL || *size == 0)
        return UV_EINVAL;

    /* Try to read directly into the user's buffer first... */
    if (getcwd(buffer, *size) != NULL)
        goto fixup;

    if (errno != ERANGE)
        return UV__ERR(errno);

    /* ...or into scratch space if the user's buffer is too small
     * so we can report how much space to provide on the next try.
     */
    if (getcwd(scratch, sizeof(scratch)) == NULL)
        return UV__ERR(errno);

    buffer = scratch;

fixup:

    *size = strlen(buffer);

    if (*size > 1 && buffer[*size - 1] == '/') {
        *size -= 1;
        buffer[*size] = '\0';
    }

    if (buffer == scratch) {
        *size += 1;
        return UV_ENOBUFS;
    }

    return 0;
}

uv_pid_t uv_os_getpid()
{
    return getpid();
}

uv_pid_t uv_os_getppid()
{
    return getppid();
}

UV_EXTERN void uv_once(uv_once_t* guard, void (*callback)(void))
{
    if (pthread_once(guard, callback))
        abort();
}

#if OS(DARWIN)
static mach_timebase_info_data_t timebase;

static void uv__hrtime_init_once(void)
{
    if (KERN_SUCCESS != mach_timebase_info(&timebase))
        abort();
}

UV_EXTERN uint64_t uv_hrtime(void)
{
    static uv_once_t once = UV_ONCE_INIT;
    uv_once(&once, uv__hrtime_init_once);
    return mach_continuous_time() * timebase.numer / timebase.denom;
}
#else
UV_EXTERN uint64_t uv_hrtime(void)
{
    struct timespec t;

    if (clock_gettime(CLOCK_MONOTONIC, &t))
        return 0; /* Not really possible. */

    return t.tv_sec * (uint64_t)1e9 + t.tv_nsec;
}
#endif

// Copy-pasted from libuv
UV_EXTERN void uv_mutex_destroy(uv_mutex_t* mutex)
{
    if (pthread_mutex_destroy(mutex))
        abort();
}

// Copy-pasted from libuv
UV_EXTERN int uv_mutex_init(uv_mutex_t* mutex)
{
    pthread_mutexattr_t attr;
    int err;

    if (pthread_mutexattr_init(&attr))
        abort();

    if (pthread_mutexattr_settype(&attr, PTHREAD_MUTEX_ERRORCHECK))
        abort();

    err = pthread_mutex_init(mutex, &attr);

    if (pthread_mutexattr_destroy(&attr))
        abort();

    return UV__ERR(err);
}

// Copy-pasted from libuv
UV_EXTERN int uv_mutex_init_recursive(uv_mutex_t* mutex)
{
    pthread_mutexattr_t attr;
    int err;

    if (pthread_mutexattr_init(&attr))
        abort();

    if (pthread_mutexattr_settype(&attr, PTHREAD_MUTEX_RECURSIVE))
        abort();

    err = pthread_mutex_init(mutex, &attr);

    if (pthread_mutexattr_destroy(&attr))
        abort();

    return UV__ERR(err);
}

// Copy-pasted from libuv
UV_EXTERN void uv_mutex_lock(uv_mutex_t* mutex)
{
    if (pthread_mutex_lock(mutex))
        abort();
}

// Copy-pasted from libuv
UV_EXTERN int uv_mutex_trylock(uv_mutex_t* mutex)
{
    int err;

    err = pthread_mutex_trylock(mutex);
    if (err) {
        if (err != EBUSY && err != EAGAIN)
            abort();
        return UV_EBUSY;
    }

    return 0;
}

// Copy-pasted from libuv
UV_EXTERN void uv_mutex_unlock(uv_mutex_t* mutex)
{
    if (pthread_mutex_unlock(mutex))
        abort();
}

// Copy-pasted from libuv (unix/thread.c)
UV_EXTERN int uv_rwlock_init(uv_rwlock_t* rwlock)
{
    return UV__ERR(pthread_rwlock_init(rwlock, NULL));
}

UV_EXTERN void uv_rwlock_destroy(uv_rwlock_t* rwlock)
{
    if (pthread_rwlock_destroy(rwlock))
        abort();
}

UV_EXTERN void uv_rwlock_rdlock(uv_rwlock_t* rwlock)
{
    if (pthread_rwlock_rdlock(rwlock))
        abort();
}

UV_EXTERN int uv_rwlock_tryrdlock(uv_rwlock_t* rwlock)
{
    int err;

    err = pthread_rwlock_tryrdlock(rwlock);
    if (err) {
        if (err != EBUSY && err != EAGAIN)
            abort();
        return UV_EBUSY;
    }

    return 0;
}

UV_EXTERN void uv_rwlock_rdunlock(uv_rwlock_t* rwlock)
{
    if (pthread_rwlock_unlock(rwlock))
        abort();
}

UV_EXTERN void uv_rwlock_wrlock(uv_rwlock_t* rwlock)
{
    if (pthread_rwlock_wrlock(rwlock))
        abort();
}

UV_EXTERN int uv_rwlock_trywrlock(uv_rwlock_t* rwlock)
{
    int err;

    err = pthread_rwlock_trywrlock(rwlock);
    if (err) {
        if (err != EBUSY && err != EAGAIN)
            abort();
        return UV_EBUSY;
    }

    return 0;
}

UV_EXTERN void uv_rwlock_wrunlock(uv_rwlock_t* rwlock)
{
    if (pthread_rwlock_unlock(rwlock))
        abort();
}

UV_EXTERN int uv_cond_init(uv_cond_t* cond)
{
#if OS(DARWIN)
    return UV__ERR(pthread_cond_init(cond, NULL));
#else
    pthread_condattr_t attr;
    int err;

    err = pthread_condattr_init(&attr);
    if (err)
        return UV__ERR(err);

    err = pthread_condattr_setclock(&attr, CLOCK_MONOTONIC);
    if (err)
        goto error2;

    err = pthread_cond_init(cond, &attr);
    if (err)
        goto error2;

    err = pthread_condattr_destroy(&attr);
    if (err)
        goto error;

    return 0;

error:
    pthread_cond_destroy(cond);
error2:
    pthread_condattr_destroy(&attr);
    return UV__ERR(err);
#endif
}

UV_EXTERN void uv_cond_destroy(uv_cond_t* cond)
{
#if OS(DARWIN)
    /* It has been reported that destroying condition variables that have been
     * signalled but not waited on can sometimes result in application crashes.
     * See https://codereview.chromium.org/1323293005.
     */
    pthread_mutex_t mutex;
    struct timespec ts;
    int err;

    if (pthread_mutex_init(&mutex, NULL))
        abort();

    if (pthread_mutex_lock(&mutex))
        abort();

    ts.tv_sec = 0;
    ts.tv_nsec = 1;

    err = pthread_cond_timedwait_relative_np(cond, &mutex, &ts);
    if (err != 0 && err != ETIMEDOUT)
        abort();

    if (pthread_mutex_unlock(&mutex))
        abort();

    if (pthread_mutex_destroy(&mutex))
        abort();
#endif

    if (pthread_cond_destroy(cond))
        abort();
}

UV_EXTERN void uv_cond_signal(uv_cond_t* cond)
{
    if (pthread_cond_signal(cond))
        abort();
}

UV_EXTERN void uv_cond_broadcast(uv_cond_t* cond)
{
    if (pthread_cond_broadcast(cond))
        abort();
}

UV_EXTERN void uv_cond_wait(uv_cond_t* cond, uv_mutex_t* mutex)
{
    int r;

    errno = 0;
    r = pthread_cond_wait(cond, mutex);

#if OS(DARWIN)
    /* Workaround for a bug in OS X at least up to 13.6
     * See https://github.com/libuv/libuv/issues/4165
     */
    if (r == EINVAL && errno == EBUSY)
        return;
#endif

    if (r)
        abort();
}

UV_EXTERN int uv_cond_timedwait(uv_cond_t* cond, uv_mutex_t* mutex, uint64_t timeout)
{
    int r;
    struct timespec ts;

    // In libuv the deadline wraps around, so the longest waits time out at once.
    if (timeout > INT64_MAX)
        timeout = INT64_MAX;

#if OS(DARWIN)
    ts.tv_sec = timeout / NANOSEC;
    ts.tv_nsec = timeout % NANOSEC;
    r = pthread_cond_timedwait_relative_np(cond, mutex, &ts);
#else
    timeout += uv_hrtime();
    ts.tv_sec = timeout / NANOSEC;
    ts.tv_nsec = timeout % NANOSEC;
    r = pthread_cond_timedwait(cond, mutex, &ts);
#endif

    if (r == 0)
        return 0;

    if (r == ETIMEDOUT)
        return UV_ETIMEDOUT;

    abort();
}

UV_EXTERN int uv_key_create(uv_key_t* key)
{
    return UV__ERR(pthread_key_create(key, NULL));
}

UV_EXTERN void uv_key_delete(uv_key_t* key)
{
    if (pthread_key_delete(*key))
        abort();
}

UV_EXTERN void* uv_key_get(uv_key_t* key)
{
    return pthread_getspecific(*key);
}

UV_EXTERN void uv_key_set(uv_key_t* key, void* value)
{
    if (pthread_setspecific(*key, value))
        abort();
}

// Copy-pasted from libuv (unix/core.c, getaddrinfo.c, tty.c)
UV_EXTERN int uv_os_getpriority(uv_pid_t pid, int* priority)
{
    int r;

    if (priority == NULL)
        return UV_EINVAL;

    errno = 0;
    r = getpriority(PRIO_PROCESS, (int)pid);

    if (r == -1 && errno != 0)
        return UV__ERR(errno);

    *priority = r;
    return 0;
}

UV_EXTERN int uv_os_setpriority(uv_pid_t pid, int priority)
{
    if (priority < UV_PRIORITY_HIGHEST || priority > UV_PRIORITY_LOW)
        return UV_EINVAL;

    if (setpriority(PRIO_PROCESS, (int)pid, priority) != 0)
        return UV__ERR(errno);

    return 0;
}

UV_EXTERN void uv_sleep(unsigned int msec)
{
    struct timespec timeout;
    int rc;

    timeout.tv_sec = msec / 1000;
    timeout.tv_nsec = (msec % 1000) * 1000 * 1000;

    do
        rc = nanosleep(&timeout, &timeout);
    while (rc == -1 && errno == EINTR);
}

static int uv__getrusage(int who, uv_rusage_t* rusage)
{
    struct rusage usage;

    if (getrusage(who, &usage))
        return UV__ERR(errno);

    rusage->ru_utime.tv_sec = usage.ru_utime.tv_sec;
    rusage->ru_utime.tv_usec = usage.ru_utime.tv_usec;

    rusage->ru_stime.tv_sec = usage.ru_stime.tv_sec;
    rusage->ru_stime.tv_usec = usage.ru_stime.tv_usec;

    rusage->ru_maxrss = usage.ru_maxrss;
    rusage->ru_ixrss = usage.ru_ixrss;
    rusage->ru_idrss = usage.ru_idrss;
    rusage->ru_isrss = usage.ru_isrss;
    rusage->ru_minflt = usage.ru_minflt;
    rusage->ru_majflt = usage.ru_majflt;
    rusage->ru_nswap = usage.ru_nswap;
    rusage->ru_inblock = usage.ru_inblock;
    rusage->ru_oublock = usage.ru_oublock;
    rusage->ru_msgsnd = usage.ru_msgsnd;
    rusage->ru_msgrcv = usage.ru_msgrcv;
    rusage->ru_nsignals = usage.ru_nsignals;
    rusage->ru_nvcsw = usage.ru_nvcsw;
    rusage->ru_nivcsw = usage.ru_nivcsw;

#if OS(DARWIN)
    rusage->ru_maxrss /= 1024; /* macOS and iOS report bytes. */
#endif

    return 0;
}

UV_EXTERN int uv_getrusage(uv_rusage_t* rusage)
{
    return uv__getrusage(RUSAGE_SELF, rusage);
}

UV_EXTERN int uv_getrusage_thread(uv_rusage_t* rusage)
{
#if OS(DARWIN)
    mach_msg_type_number_t count;
    thread_basic_info_data_t info;
    kern_return_t kr;
    thread_t thread;

    thread = mach_thread_self();
    count = THREAD_BASIC_INFO_COUNT;
    kr = thread_info(thread, THREAD_BASIC_INFO, (thread_info_t)&info, &count);
    mach_port_deallocate(mach_task_self(), thread);

    if (kr != KERN_SUCCESS)
        return UV_EINVAL;

    memset(rusage, 0, sizeof(*rusage));

    rusage->ru_utime.tv_sec = info.user_time.seconds;
    rusage->ru_utime.tv_usec = info.user_time.microseconds;
    rusage->ru_stime.tv_sec = info.system_time.seconds;
    rusage->ru_stime.tv_usec = info.system_time.microseconds;

    return 0;
#else
    return uv__getrusage(RUSAGE_THREAD, rusage);
#endif
}

// Sets `*size` to the length excluding the NUL, or on UV_ENOBUFS to the required size including it.
static int fill_buffer(const char* text, size_t len, char* buffer, size_t* size)
{
    if (len >= *size) {
        *size = len + 1;
        return UV_ENOBUFS;
    }

    memcpy(buffer, text, len);
    buffer[len] = '\0';
    *size = len;
    return 0;
}

UV_EXTERN int uv_os_gethostname(char* buffer, size_t* size)
{
    char buf[UV_MAXHOSTNAMESIZE];

    if (buffer == NULL || size == NULL || *size == 0)
        return UV_EINVAL;

    if (gethostname(buf, sizeof(buf)) != 0)
        return UV__ERR(errno);

    buf[sizeof(buf) - 1] = '\0'; /* Null terminate, just to be safe. */
    return fill_buffer(buf, strlen(buf), buffer, size);
}

UV_EXTERN int uv_os_uname(uv_utsname_t* buffer)
{
    struct utsname buf;

    if (buffer == NULL)
        return UV_EINVAL;

    memset(buffer, 0, sizeof(*buffer));

    if (uname(&buf) == -1)
        return UV__ERR(errno);

    /* macOS and FreeBSD do not write the bytes after the terminator. */
#define COPY_FIELD(name)                                          \
    _Static_assert(sizeof(buf.name) <= sizeof(buffer->name), ""); \
    snprintf(buffer->name, sizeof(buffer->name), "%s", buf.name)

    COPY_FIELD(sysname);
    COPY_FIELD(release);
    COPY_FIELD(version);
    COPY_FIELD(machine);

#undef COPY_FIELD

    return 0;
}

UV_EXTERN int uv_if_indextoname(unsigned int ifindex, char* buffer, size_t* size)
{
    char ifname_buf[UV_IF_NAMESIZE];

    if (buffer == NULL || size == NULL || *size == 0)
        return UV_EINVAL;

    if (if_indextoname(ifindex, ifname_buf) == NULL)
        return UV__ERR(errno);

    return fill_buffer(ifname_buf, strnlen(ifname_buf, sizeof(ifname_buf)), buffer, size);
}

UV_EXTERN int uv_if_indextoiid(unsigned int ifindex, char* buffer, size_t* size)
{
    return uv_if_indextoname(ifindex, buffer, size);
}

UV_EXTERN uv_handle_type uv_guess_handle(uv_file file)
{
    struct sockaddr_storage ss;
    struct stat s;
    socklen_t len;
    int type;

    if (file < 0)
        return UV_UNKNOWN_HANDLE;

    if (isatty(file))
        return UV_TTY;

    if (fstat(file, &s))
        return UV_UNKNOWN_HANDLE;

    if (S_ISREG(s.st_mode))
        return UV_FILE;

    if (S_ISCHR(s.st_mode))
        return UV_FILE;

    if (S_ISFIFO(s.st_mode))
        return UV_NAMED_PIPE;

    if (!S_ISSOCK(s.st_mode))
        return UV_UNKNOWN_HANDLE;

    len = sizeof(ss);
    if (getsockname(file, (struct sockaddr*)&ss, &len))
        return UV_UNKNOWN_HANDLE;

    len = sizeof(type);
    if (getsockopt(file, SOL_SOCKET, SO_TYPE, &type, &len))
        return UV_UNKNOWN_HANDLE;

    if (type == SOCK_DGRAM)
        if (ss.ss_family == AF_INET || ss.ss_family == AF_INET6)
            return UV_UDP;

    if (type == SOCK_STREAM) {
        if (ss.ss_family == AF_INET || ss.ss_family == AF_INET6)
            return UV_TCP;
        if (ss.ss_family == AF_UNIX)
            return UV_NAMED_PIPE;
    }

    return UV_UNKNOWN_HANDLE;
}

// On Unix a uv_os_fd_t is an int, so both conversions are no-ops.
UV_EXTERN uv_os_fd_t uv_get_osfhandle(int fd)
{
    return fd;
}

UV_EXTERN int uv_open_osfhandle(uv_os_fd_t os_fd)
{
    return os_fd;
}

UV_EXTERN int uv_translate_sys_error(int sys_errno)
{
    return sys_errno <= 0 ? sys_errno : -sys_errno;
}

#endif

// src/runtime/napi/uv.rs, uv_common.rs and uv_windows.rs assert the same layouts and values.
#if OS(WINDOWS)
#define UV_LAYOUT(unix_value, windows_value) (windows_value)
#else
#define UV_LAYOUT(unix_value, windows_value) (unix_value)
#endif
#define UV_ASSERT(condition) _Static_assert(condition, #condition)

UV_ASSERT(offsetof(uv_loop_t, data) == 0);
UV_ASSERT(offsetof(uv_handle_t, data) == 0);
UV_ASSERT(offsetof(uv_handle_t, loop) == 8);
UV_ASSERT(offsetof(uv_handle_t, type) == 16);
UV_ASSERT(offsetof(uv_handle_t, close_cb) == 24);
UV_ASSERT(offsetof(uv_handle_t, flags) == 88);
UV_ASSERT(sizeof(uv_handle_t) == 96);
UV_ASSERT(offsetof(uv_async_t, async_cb) == UV_LAYOUT(96, 208));
UV_ASSERT(sizeof(uv_async_t) == UV_LAYOUT(128, 224));
UV_ASSERT(offsetof(uv_idle_t, idle_cb) == UV_LAYOUT(96, 112));
UV_ASSERT(offsetof(uv_prepare_t, prepare_cb) == UV_LAYOUT(96, 112));
UV_ASSERT(offsetof(uv_check_t, check_cb) == UV_LAYOUT(96, 112));
UV_ASSERT(sizeof(uv_idle_t) == 120 && sizeof(uv_prepare_t) == 120 && sizeof(uv_check_t) == 120);
UV_ASSERT(offsetof(uv_timer_t, timer_cb) == UV_LAYOUT(96, 152));
UV_ASSERT(sizeof(uv_timer_t) == UV_LAYOUT(152, 160));
UV_ASSERT(offsetof(uv_req_t, data) == 0);
UV_ASSERT(offsetof(uv_req_t, type) == 8);
UV_ASSERT(sizeof(uv_req_t) == UV_LAYOUT(64, 112));
UV_ASSERT(offsetof(uv_work_t, loop) == sizeof(uv_req_t));
UV_ASSERT(offsetof(uv_work_t, work_cb) == sizeof(uv_req_t) + 8);
UV_ASSERT(offsetof(uv_work_t, after_work_cb) == sizeof(uv_req_t) + 16);
UV_ASSERT(sizeof(uv_work_t) == UV_LAYOUT(128, 176));
UV_ASSERT(UV_ASYNC == 1 && UV_CHECK == 2 && UV_IDLE == 6 && UV_PREPARE == 9 && UV_TIMER == 13);
UV_ASSERT(UV_WORK == 7);
UV_ASSERT(UV_CLOCK_MONOTONIC == 0 && UV_CLOCK_REALTIME == 1);
UV_ASSERT(offsetof(uv_timespec64_t, tv_nsec) == 8 && sizeof(uv_timespec64_t) == 16);
UV_ASSERT(offsetof(uv_timeval64_t, tv_usec) == 8 && sizeof(uv_timeval64_t) == 16);
#if OS(WINDOWS)
UV_ASSERT(offsetof(uv_loop_t, iocp) == 56);
UV_ASSERT(_Generic((uv_mutex_t*)NULL, CRITICAL_SECTION*: 1, default: 0));
UV_ASSERT(offsetof(uv_once_t, init_once) == 8 && sizeof(uv_once_t) == 16);
UV_ASSERT(offsetof(uv_rwlock_t, read_write_lock_) == 0 && sizeof(uv_rwlock_t) == 80);
UV_ASSERT(offsetof(uv_cond_t, cond_var) == 0);
UV_ASSERT(sizeof(uv_key_t) == sizeof(DWORD));
UV_ASSERT(offsetof(uv_utsname_t, release) == 256 && offsetof(uv_utsname_t, version) == 512 && sizeof(uv_utsname_t) == 1024);
UV_ASSERT(offsetof(uv_rusage_t, ru_maxrss) == 16 && offsetof(uv_rusage_t, ru_majflt) == 56);
UV_ASSERT(offsetof(uv_rusage_t, ru_inblock) == 72 && sizeof(uv_rusage_t) == 128);
UV_ASSERT(UV_UNKNOWN_HANDLE == 0 && UV_NAMED_PIPE == 7 && UV_TTY == 14 && UV_FILE == 17);
UV_ASSERT(UV_MAXHOSTNAMESIZE == 256);
UV_ASSERT(UV_EINVAL == -4071 && UV_EBUSY == -4082 && UV_ECANCELED == -4081 && UV_ENOBUFS == -4060);
#endif

// These functions only need the headers, so they're copied from libuv
// (version.c, uv-common.c, uv-data-getter-setters.c). The functions that
// need a loop are in src/runtime/napi/uv.rs.

#define UV_STRINGIFY(v) UV_STRINGIFY_HELPER(v)
#define UV_STRINGIFY_HELPER(v) #v

#define UV_VERSION_STRING_BASE UV_STRINGIFY(UV_VERSION_MAJOR) "." UV_STRINGIFY(UV_VERSION_MINOR) "." UV_STRINGIFY(UV_VERSION_PATCH)

#if UV_VERSION_IS_RELEASE
#define UV_VERSION_STRING UV_VERSION_STRING_BASE
#else
#define UV_VERSION_STRING UV_VERSION_STRING_BASE "-" UV_VERSION_SUFFIX
#endif

UV_EXTERN unsigned int uv_version(void)
{
    return UV_VERSION_HEX;
}

UV_EXTERN const char* uv_version_string(void)
{
    return UV_VERSION_STRING;
}

static char* format_unknown_error_r(int err, char* buf, size_t buflen)
{
    snprintf(buf, buflen, "Unknown system error %d", err);
    return buf;
}

// Leaks the copy, as libuv documents for an unknown error code.
static const char* format_unknown_error(int err)
{
    char buf[40];
    char* copy = strdup(format_unknown_error_r(err, buf, sizeof(buf)));
    return copy ? copy : "Unknown system error";
}

UV_EXTERN const char* uv_err_name(int err)
{
    switch (err) {
#define XX(name, _) \
    case UV_##name: \
        return #name;
        UV_ERRNO_MAP(XX)
#undef XX
    }
    return format_unknown_error(err);
}

UV_EXTERN char* uv_err_name_r(int err, char* buf, size_t buflen)
{
    switch (err) {
#define XX(name, _)                         \
    case UV_##name:                         \
        snprintf(buf, buflen, "%s", #name); \
        return buf;
        UV_ERRNO_MAP(XX)
#undef XX
    }
    return format_unknown_error_r(err, buf, buflen);
}

UV_EXTERN const char* uv_strerror(int err)
{
    switch (err) {
#define XX(name, message) \
    case UV_##name:       \
        return message;
        UV_ERRNO_MAP(XX)
#undef XX
    }
    return format_unknown_error(err);
}

UV_EXTERN char* uv_strerror_r(int err, char* buf, size_t buflen)
{
    switch (err) {
#define XX(name, message)                     \
    case UV_##name:                           \
        snprintf(buf, buflen, "%s", message); \
        return buf;
        UV_ERRNO_MAP(XX)
#undef XX
    }
    return format_unknown_error_r(err, buf, buflen);
}

UV_EXTERN size_t uv_handle_size(uv_handle_type type)
{
    switch (type) {
#define XX(uc, lc) \
    case UV_##uc:  \
        return sizeof(uv_##lc##_t);
        UV_HANDLE_TYPE_MAP(XX)
#undef XX
    default:
        return (size_t)-1;
    }
}

UV_EXTERN size_t uv_req_size(uv_req_type type)
{
    switch (type) {
#define XX(uc, lc) \
    case UV_##uc:  \
        return sizeof(uv_##lc##_t);
        UV_REQ_TYPE_MAP(XX)
#undef XX
    default:
        return (size_t)-1;
    }
}

UV_EXTERN const char* uv_handle_type_name(uv_handle_type type)
{
    switch (type) {
#define XX(uc, lc) \
    case UV_##uc:  \
        return #lc;
        UV_HANDLE_TYPE_MAP(XX)
#undef XX
    case UV_FILE:
        return "file";
    case UV_HANDLE_TYPE_MAX:
    case UV_UNKNOWN_HANDLE:
        return NULL;
    }
    return NULL;
}

UV_EXTERN const char* uv_req_type_name(uv_req_type type)
{
    switch (type) {
#define XX(uc, lc) \
    case UV_##uc:  \
        return #lc;
        UV_REQ_TYPE_MAP(XX)
#undef XX
    case UV_REQ_TYPE_MAX:
    case UV_UNKNOWN_REQ:
    default: /* UV_REQ_TYPE_PRIVATE */
        break;
    }
    return NULL;
}

UV_EXTERN uv_handle_type uv_handle_get_type(const uv_handle_t* handle)
{
    return handle->type;
}

UV_EXTERN void* uv_handle_get_data(const uv_handle_t* handle)
{
    return handle->data;
}

UV_EXTERN uv_loop_t* uv_handle_get_loop(const uv_handle_t* handle)
{
    return handle->loop;
}

UV_EXTERN void uv_handle_set_data(uv_handle_t* handle, void* data)
{
    handle->data = data;
}

UV_EXTERN uv_req_type uv_req_get_type(const uv_req_t* req)
{
    return req->type;
}

UV_EXTERN void* uv_req_get_data(const uv_req_t* req)
{
    return req->data;
}

UV_EXTERN void uv_req_set_data(uv_req_t* req, void* data)
{
    req->data = data;
}

// A uv_loop_t* points to a UvLoop (uv.rs), whose first field is also `data`.
UV_EXTERN void* uv_loop_get_data(const uv_loop_t* loop)
{
    return loop->data;
}

UV_EXTERN void uv_loop_set_data(uv_loop_t* loop, void* data)
{
    loop->data = data;
}

UV_EXTERN size_t uv_loop_size(void)
{
    return sizeof(uv_loop_t);
}

UV_EXTERN uv_buf_t uv_buf_init(char* base, unsigned int len)
{
    uv_buf_t buf;
    buf.base = base;
    buf.len = len;
    return buf;
}

UV_EXTERN int uv_ip4_addr(const char* ip, int port, struct sockaddr_in* addr)
{
    memset(addr, 0, sizeof(*addr));
    addr->sin_family = AF_INET;
    addr->sin_port = htons(port);
#ifdef SIN6_LEN
    addr->sin_len = sizeof(*addr);
#endif
    return uv_inet_pton(AF_INET, ip, &(addr->sin_addr.s_addr));
}

// uv_inet_pton stops at the zone. libuv 1.51.0 cuts a long address short: https://github.com/libuv/libuv/pull/5135
UV_EXTERN int uv_ip6_addr(const char* ip, int port, struct sockaddr_in6* addr)
{
    const char* zone_index;

    memset(addr, 0, sizeof(*addr));
    addr->sin6_family = AF_INET6;
    addr->sin6_port = htons(port);
#ifdef SIN6_LEN
    addr->sin6_len = sizeof(*addr);
#endif

    zone_index = strchr(ip, '%');
    if (zone_index != NULL) {
        zone_index++; /* skip '%' */
        /* NOTE: unknown interface (id=0) is silently ignored */
#if OS(WINDOWS)
        addr->sin6_scope_id = atoi(zone_index);
#else
        addr->sin6_scope_id = if_nametoindex(zone_index);
#endif
    }

    return uv_inet_pton(AF_INET6, ip, &addr->sin6_addr);
}

UV_EXTERN int uv_ip4_name(const struct sockaddr_in* src, char* dst, size_t size)
{
    return uv_inet_ntop(AF_INET, &src->sin_addr, dst, size);
}

UV_EXTERN int uv_ip6_name(const struct sockaddr_in6* src, char* dst, size_t size)
{
    return uv_inet_ntop(AF_INET6, &src->sin6_addr, dst, size);
}

UV_EXTERN int uv_ip_name(const struct sockaddr* src, char* dst, size_t size)
{
    switch (src->sa_family) {
    case AF_INET:
        return uv_ip4_name((const struct sockaddr_in*)src, dst, size);
    case AF_INET6:
        return uv_ip6_name((const struct sockaddr_in6*)src, dst, size);
    default:
        return UV_EAFNOSUPPORT;
    }
}

// libuv copies `argv` because its uv_set_process_title overwrites the original.
UV_EXTERN char** uv_setup_args(int argc, char** argv)
{
    return argv;
}

// The thread pool and the process title belong to the runtime.
UV_EXTERN void uv_library_shutdown(void)
{
}
