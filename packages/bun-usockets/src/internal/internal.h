/*
 * Authored by Alex Hultman, 2018-2019.
 * Intellectual property of third-party.

 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at

 *     http://www.apache.org/licenses/LICENSE-2.0

 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
// clang-format off
#pragma once
#ifndef INTERNAL_H
#define INTERNAL_H

#if defined(_MSC_VER)
#ifndef __cplusplus
#define alignas(x) __declspec(align(x))
#endif

#include <BaseTsd.h>
typedef SSIZE_T ssize_t;

#else
#include <stdalign.h>
#endif

#if defined(LIBUS_USE_KQUEUE) && defined(__APPLE__)
#include <mach/mach.h>
#endif

#if defined(__FreeBSD__)
/* arm64 FreeBSD's <machine/_align.h> casts to u_long but <sys/socket.h>
 * (via <sys/_types.h>) reaches it without including <sys/types.h> first. */
#include <sys/types.h>
#endif

#if defined(LIBUS_USE_EPOLL) || defined(LIBUS_USE_KQUEUE)
#define LIBUS_MAX_READY_POLLS 1024

void us_internal_loop_update_pending_ready_polls(struct us_loop_t *loop,
                                                 struct us_poll_t *old_poll,
                                                 struct us_poll_t *new_poll,
                                                 int old_events,
                                                 int new_events);
#endif

/* We only have one networking implementation so far */
#include "internal/networking/bsd.h"

/* We have many different eventing implementations */
#if defined(LIBUS_USE_EPOLL) || defined(LIBUS_USE_KQUEUE)
#include "internal/eventing/epoll_kqueue.h"
#endif

#ifdef LIBUS_USE_IOCP
#include "internal/eventing/iocp.h"
#endif

#ifndef LIKELY
#define LIKELY(cond) __builtin_expect(!!(cond), 1)
#define UNLIKELY(cond) __builtin_expect(!!(cond), 0)
#endif

extern void __attribute__((__noreturn__)) Bun__panic(const char *message, size_t length);
#define BUN_PANIC(message) Bun__panic(message, sizeof(message) - 1)

/* Reports "Bun ran out of memory" through the crash handler and aborts. For
 * allocations this library has no way to fail gracefully from. */
#ifdef __cplusplus
extern "C"
#else
extern
#endif
void __attribute__((__noreturn__)) Bun__outOfMemory(void);

/* With AddressSanitizer us_malloc and us_calloc are the C library's. Below bsd.h,
 * which defines _GNU_SOURCE for the system headers. */
#include <stdlib.h>

/* mimalloc returns NULL when the system has no more memory or address space to
 * give. These never do: use them where the caller can't report a failure. */
static inline void *us_xmalloc(size_t size) {
    void *p = us_malloc(size);
    if (!p) Bun__outOfMemory();
    return p;
}

static inline void *us_xcalloc(size_t count, size_t size) {
    void *p = us_calloc(count, size);
    if (!p) Bun__outOfMemory();
    return p;
}

#ifdef __cplusplus
/* The global `new` is not us_malloc on Windows. */
struct us_allocated_t {
    static void *operator new(size_t size) { return us_xmalloc(size); }
    static void operator delete(void *p) { us_free(p); }
};
#endif

/* The error code a loop-driven close carries (recv()'s error, SO_ERROR, or
 * the fallback where those report nothing) is in LIBUS_ERR's numbering: errno
 * on POSIX, a WSA code on Windows, which on_close maps (socket_body.rs). The
 * fallback has to be in that numbering too: the CRT's ECONNRESET is a
 * different number on Windows (108) and is misread as another errno there. */
#ifdef _WIN32
#define IS_EINTR(rc) (rc == SOCKET_ERROR && WSAGetLastError() == WSAEINTR)
#define LIBUS_ERR WSAGetLastError()
#define LIBUS_ECONNRESET WSAECONNRESET
#define LIBUS_ECONNREFUSED WSAECONNREFUSED
#define LIBUS_EADDRINUSE WSAEADDRINUSE
#define LIBUS_ETIMEDOUT WSAETIMEDOUT
/* The Winsock code that the runtime maps to ECANCELED. */
#define LIBUS_ECANCELED WSAEINTR
#else
#include <errno.h>
#include <time.h>
#define IS_EINTR(rc) (rc == -1 && errno == EINTR)
#define LIBUS_ERR errno
#define LIBUS_ECONNRESET ECONNRESET
#define LIBUS_ECONNREFUSED ECONNREFUSED
#define LIBUS_EADDRINUSE EADDRINUSE
#define LIBUS_ETIMEDOUT ETIMEDOUT
#define LIBUS_ECANCELED ECANCELED
#endif
#include <stdbool.h>
/* Poll type and what it polls for */
enum {
  /* Three first bits */
  POLL_TYPE_SOCKET = 0,
  POLL_TYPE_SOCKET_SHUT_DOWN = 1,
  POLL_TYPE_SEMI_SOCKET = 2,
  POLL_TYPE_CALLBACK = 3,
  POLL_TYPE_UDP = 4,

  /* Two last bits */
  POLL_TYPE_POLLING_OUT = 8,
  POLL_TYPE_POLLING_IN = 16,
};

#define POLL_TYPE_KIND_MASK 0b111
#define POLL_TYPE_POLLING_MASK 0b11000

/* Bun APIs implemented in Zig */
void Bun__lock(zig_mutex_t *lock);
void Bun__unlock(zig_mutex_t *lock);

struct addrinfo_request;
struct addrinfo_result_entry {
    struct addrinfo info;
    struct sockaddr_storage _storage;
};
struct addrinfo_result {
    struct addrinfo_result_entry* entries;
    int error;
};

/* Dispatch — defined out-of-library (src/runtime/socket/uws_dispatch.rs). loop.c
 * never reads s->group->vtable directly; it calls these and the closed-world
 * switch on s->kind decides whether to direct-call into Rust/C++ or fall back
 * to the vtable. Signatures track the vtable entries (us_dispatch_handshake
 * drops the trailing custom_data — dispatch always passes NULL). */
#ifdef __cplusplus
extern "C" {
#endif
extern struct us_socket_t *us_dispatch_open(us_socket_r s, int is_client, char *ip, int ip_length);
extern struct us_socket_t *us_dispatch_data(us_socket_r s, char *data, int length);
extern struct us_socket_t *us_dispatch_fd(us_socket_r s, int fd);
extern struct us_socket_t *us_dispatch_writable(us_socket_r s);
extern struct us_socket_t *us_dispatch_close(us_socket_r s, int code, void *reason);
extern struct us_socket_t *us_dispatch_timeout(us_socket_r s);
extern struct us_socket_t *us_dispatch_end(us_socket_r s);
extern struct us_socket_t *us_dispatch_connect_error(us_socket_r s, int code);
extern struct us_connecting_socket_t *us_dispatch_connecting_error(struct us_connecting_socket_t *c, int code);
extern void us_dispatch_handshake(us_socket_r s, int success, struct us_bun_verify_error_t err);
/* A serialized session or a keylog line for the socket given to us_ssl_set_bun_socket. Returns 0 once that socket has closed, or if nothing listens for keylog lines. */
extern int us_dispatch_tls_event(void *bun_socket, int is_keylog, const unsigned char *data, unsigned int length);
/* Returns a US_IDENTITY_* verdict on the name of the server's certificate. Must not run JS. */
extern int us_dispatch_server_identity(us_socket_r s, struct ssl_st *ssl);
/* The same, asked of the socket given to us_ssl_set_bun_socket. */
extern int us_dispatch_bun_socket_identity(void *bun_socket, struct ssl_st *ssl);
/* Asks the socket given to us_ssl_set_bun_socket for the SSL_CTX to serve for `hostname` on this handshake only. NULL keeps the default one. abort_handshake: 1 refuses, 2 suspends until us_ssl_sni_resolve. */
extern struct ssl_ctx_st *us_dispatch_server_name(void *bun_socket, const char *hostname, int *abort_handshake);
/* The ALPN protocols a ClientHello offers, as entries of (u8 length, bytes). Only for an SSL that called us_ssl_on_alpn_offer.
 * Returns 0 if the owner refuses them all. */
extern int us_dispatch_alpn_offer(struct ssl_st *ssl, const unsigned char *protocols, unsigned int length);
/* BoringSSL's ALPN select callback, for a server-side SSL whose listen socket has no us_listen_socket_set_alpn list. */
extern int us_dispatch_alpn_select(struct ssl_st *ssl, const unsigned char **out, unsigned char *outlen, const unsigned char *in, unsigned int inlen);
/* BoringSSL's PSK callbacks, for an SSL that called us_ssl_on_psk. A client gets the server's hint (or NULL) and fills `identity`, whose size
 * counts the terminator. A server gets the client's identity and a NULL `identity`. Returns the length of `psk`, or 0 to fail the handshake. */
extern unsigned int us_dispatch_psk(struct ssl_st *ssl, const char *peer_name, char *identity, unsigned int identity_size, unsigned char *psk, unsigned int psk_size);
extern struct us_socket_t *us_dispatch_ssl_raw_tap(us_socket_r s, char *data, int length);

extern int Bun__addrinfo_get(struct us_loop_t* loop, const char* host, uint16_t port,  struct addrinfo_request** ptr);
/* Fills *out when host is a numeric address (incl. inet_aton shorthand and %zone); 0 when it is a name. */
extern int Bun__parseIpAddress(const char* host, uint16_t port, struct sockaddr_storage* out);
extern void Bun__addrinfo_set(struct addrinfo_request* ptr, struct us_connecting_socket_t* socket);
extern int Bun__addrinfo_cancel(struct addrinfo_request* ptr, struct us_connecting_socket_t* socket);
extern void Bun__addrinfo_freeRequest(struct addrinfo_request* addrinfo_req, int error);
extern struct addrinfo_result Bun__addrinfo_getRequestResult(struct addrinfo_request* addrinfo_req);
/* BUN_CONFIG_CONNECT_ATTEMPT_DELAY_MS; 0 = dial the first four addresses at once. */
extern int Bun__addrinfo_attemptDelayMs(void);
/* The address that last connected through this cache entry: get returns 0 when none is recorded. */
extern int Bun__addrinfo_getLastAddress(struct addrinfo_request* addrinfo_req, struct sockaddr_storage* out);
extern void Bun__addrinfo_setLastAddress(struct addrinfo_request* addrinfo_req, const struct sockaddr_storage* addr);


/* Loop related */
/* `eof` values for us_internal_dispatch_ready_poll: nonzero = read-side EOF hint (half-open honored);
 * LIBUS_POLL_HANGUP = both directions down with no socket error: epoll's EPOLLHUP (re-reported until the fd
 * is closed), or kqueue's write-filter EV_EOF once the peer's EOF is seen (reported each time it is armed). */
#define LIBUS_POLL_EOF 1
#define LIBUS_POLL_HANGUP 2
void us_internal_dispatch_ready_poll(struct us_poll_t *p, int error, int eof, int events);
void us_internal_timer_sweep(us_loop_r loop);
void us_internal_enable_sweep_timer(struct us_loop_t *loop);
void us_internal_disable_sweep_timer(struct us_loop_t *loop);
/* Makes the next sweep a whole period from now. */
void us_internal_restart_sweep_timer(struct us_loop_t *loop);
/* CLOCK_MONOTONIC in ns. The clock every deadline on the loop is measured
 * against, so anything comparing against one must read it and not another. */
uint64_t us_internal_monotonic_ns(void);
/* Wake the loop no later than `ns` to start a staggered connect attempt. */
void us_internal_loop_arm_connect_deadline(struct us_loop_t *loop, long long ns);
/* Start every staggered attempt that is due and re-arm for the next one. */
void us_internal_connect_sweep(struct us_loop_t *loop);
void us_internal_free_closed_sockets(us_loop_r loop);
/* Defers closing `s` with `code` to us_internal_loop_post. */
void us_internal_loop_close_unresumable_socket(struct us_loop_t *loop, struct us_socket_t *s, int code);
void us_internal_loop_link_group(struct us_loop_t *loop, struct us_socket_group_t *group);
void us_internal_loop_unlink_group(struct us_loop_t *loop, struct us_socket_group_t *group);
/* Unlink the group from the loop iff every list/count is now zero. */
void us_internal_group_maybe_unlink(struct us_socket_group_t *group);

/* Public us_socket_close routes through us_internal_ssl_close (graceful
 * close_notify, may defer) when s->ssl. These are the underlying halves: the
 * SSL path calls _raw once it's actually time to drop the fd. */
struct us_socket_t *us_internal_socket_close_raw(us_socket_r s, int code, void *reason);
/* The connect `s` was made for failed with `error`. */
void us_internal_socket_connect_failed(us_socket_r s, int error);
struct us_socket_t *us_internal_ssl_close(us_socket_r s, int code, void *reason);
int us_internal_loop_data_init(struct us_loop_t *loop,
                               void (*pre_cb)(us_loop_r loop),
                               void (*post_cb)(us_loop_r loop));
void us_internal_loop_data_free(us_loop_r loop);
void us_internal_loop_pre(us_loop_r loop);
void us_internal_loop_post(us_loop_r loop);


/* Asyncs (old) */
struct us_internal_async *us_internal_create_async(struct us_loop_t *loop);
void us_internal_async_close(struct us_internal_async *a);
void us_internal_async_wakeup(struct us_internal_async *a);

/* Eventing related */
int us_internal_poll_type(struct us_poll_t *p);
void us_internal_poll_set_type(struct us_poll_t *p, int poll_type);
#ifdef LIBUS_USE_EPOLL
/* No events until us_poll_change, but for one report of EPOLLHUP/EPOLLERR. Keeps the
 * registration, so that coming back needs nothing the kernel can be out of. */
void us_internal_poll_mute(struct us_poll_t *p, struct us_loop_t *loop);
#endif
#ifdef _WIN32
void us_internal_poll_set_shared(struct us_poll_t *p);
#endif
struct timespec;
int us_internal_loop_has_polls(us_loop_r loop);
/* Nonzero if us_internal_loop_wait is known not to block. */
int us_internal_loop_prepare_wait(us_loop_r loop);
/* Must not allocate or free: the thread's heaps may be handed off to mimalloc's scavenger. */
void us_internal_loop_wait(us_loop_r loop, const struct timespec *timeout, uint64_t now_ns, int will_idle);
void us_internal_loop_dispatch(us_loop_r loop);

/* SSL loop data */
void us_internal_init_loop_ssl_data(us_loop_r loop);
void us_internal_free_loop_ssl_data(us_loop_r loop);
/* 0 if a write is batched. */
int us_internal_ssl_trim_scratch(us_loop_r loop);

/* How much of a per-loop buffer stays resident between transfers. */
#define LIBUS_SCRATCH_KEPT_LENGTH (32 * 1024)
void us_internal_loop_scratch_did_grow(us_loop_r loop);
/* For a buffer of the size and padding of recv_buf that nothing is reading. */
void us_internal_discard_grown_scratch(char *buffer);

/* Socket context related */
void us_internal_socket_group_link_socket(us_socket_group_r group, us_socket_r s);
void us_internal_socket_group_unlink_socket(us_socket_group_r group, us_socket_r s);

void us_internal_socket_after_resolve(struct us_connecting_socket_t *s);
void us_internal_socket_after_open(us_socket_r s, int error);
/* SSL_new() + BIO setup + connect/accept state; sets s->ssl and the ssl_*
 * bitfields on us_socket_t. No separate per-socket allocation — `s->ssl` is a
 * direct SSL*, and the 6 state bits live in us_socket_t's pad-to-pointer gap.
 * `listener` is the accepting us_listen_socket_t (server) or NULL (client/
 * adopt) — stashed per-SSL so sni_cb can resolve the right tree without
 * relying on a shared SSL_CTX servername_arg. */
void us_internal_ssl_attach(us_socket_r s, struct ssl_ctx_st *ssl_ctx, int is_client, const char *sni, struct us_listen_socket_t *listener);
/* SSL_free(s->ssl); s->ssl = NULL. Idempotent. */
void us_internal_ssl_detach(us_socket_r s);
void us_internal_ssl_socket_relocated(us_loop_r loop, us_socket_r old_s, us_socket_r new_s);

/* TLS-layer event hooks. loop.c calls these instead of us_dispatch_* when
 * s->ssl != NULL; they decrypt/encrypt and re-dispatch the plaintext. */
struct us_socket_t *us_internal_ssl_on_open(us_socket_r s, int is_client, char *ip, int ip_length);
struct us_socket_t *us_internal_ssl_on_data(us_socket_r s, char *data, int length);
struct us_socket_t *us_internal_ssl_on_writable(us_socket_r s);
struct us_socket_t *us_internal_ssl_on_timeout(us_socket_r s);
int us_internal_ssl_sealed_close_notify(us_socket_r s);
struct us_socket_t *us_internal_ssl_on_close(us_socket_r s, int code, void *reason);
struct us_socket_t *us_internal_ssl_on_end(us_socket_r s);
struct us_socket_t *us_internal_ssl_close_after_rejected_send(us_socket_r s, int unread);
int us_internal_ssl_defer_end(us_socket_r s);
int us_internal_ssl_is_low_prio(us_socket_r s);

int us_internal_ssl_is_shut_down(us_socket_r s);
void us_internal_ssl_shutdown(us_socket_r s);
int us_internal_ssl_write(us_socket_r s, const char *data, int length);
int us_internal_ssl_writev(us_socket_r s, const struct us_iovec_t *iov, int count);
/* Platform error code of the write that just returned if it killed the connection, else 0. */
int us_internal_ssl_fatal_write_error(us_socket_r s);
unsigned int us_internal_ssl_spill_pending(us_socket_r s);
int us_internal_ssl_take_output(us_socket_r s, const struct us_iovec_t *last, void *out, int (*append)(void *, const struct us_iovec_t *));
void *us_internal_ssl_get_native_handle(us_socket_r s);
/* Drops the listen socket's references to ls->ssl_ctx and ls->server_names. Called from us_listen_socket_close. */
void us_internal_listen_socket_ssl_free(struct us_listen_socket_t *ls);
/* Opaque SSL_CTX_up_ref/SSL_CTX_free so context.cpp needn't include OpenSSL. */
void us_internal_ssl_ctx_up_ref(struct ssl_ctx_st *ssl_ctx);
void us_internal_ssl_ctx_unref(struct ssl_ctx_st *ssl_ctx);
/* TCP-level FIN, bypassing the SSL layer (used by ssl_on_end). */
void us_internal_socket_raw_shutdown(us_socket_r s);
/* us_socket_raw_write that stores us_internal_classify_failed_send's answer for a failed send(). */
int us_internal_socket_raw_write(us_socket_r s, const char *data, int length, int *fatal_send_error);
void us_internal_rearm_writable(us_socket_r s);
#ifndef _WIN32
/* 0 where the kernel does not say, as in a sandbox that refuses the ioctl. */
int us_internal_has_unsent_bytes(us_socket_r s);
#endif
/* `error` (LIBUS_ERR numbering) is why a send() failed for good. Ends the write side and has the loop
 * run us_internal_socket_close_after_rejected_send: no write may close under its caller. */
void us_internal_socket_reject_send(us_socket_r s, int error);
/* Closes with the send's error, unless the kernel still holds bytes of the peer. A TLS socket then reads until the peer ends, and a plain one that isn't paused until none are left. */
struct us_socket_t *us_internal_socket_close_after_rejected_send(us_socket_r s);

int us_internal_handle_dns_results(us_loop_r loop);

#define LIBUS_NO_TIMEOUT UINT32_MAX

/* More than us_internal_coarse_ms() can lag behind the time: a jiffy at HZ=100 is 10 ms, a Windows tick 16 ms. */
#define LIBUS_COARSE_CLOCK_LAG_MS 50

/* Cheap enough to read whenever a timeout is set. Only differences over a few seconds mean anything. */
static inline uint64_t us_internal_coarse_ms(void) {
#if defined(_WIN32)
    return GetTickCount64();
#elif defined(__APPLE__)
    return clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW_APPROX) / 1000000;
#else
    struct timespec ts;
#if defined(CLOCK_MONOTONIC_COARSE)
    clock_gettime(CLOCK_MONOTONIC_COARSE, &ts);
#elif defined(CLOCK_MONOTONIC_FAST)
    clock_gettime(CLOCK_MONOTONIC_FAST, &ts);
#else
    clock_gettime(CLOCK_MONOTONIC, &ts);
#endif
    return (uint64_t) ts.tv_sec * 1000 + (uint64_t) ts.tv_nsec / 1000000;
#endif
}

/* Wake the loop no later than for the sweep that counts `tick`. */
static inline void us_internal_loop_arm_sweep(struct us_loop_t *loop, uint32_t tick) {
    if (tick < loop->data.sweep_due_tick) loop->data.sweep_due_tick = tick;
}

/* Sweeps are at least a period apart, so the n-th from now comes no earlier than n periods after the last one: a timeout never fires early. */
static inline uint32_t us_internal_timeout_tick(struct us_loop_t *loop, unsigned int seconds) {
    if (!seconds) {
        return LIBUS_NO_TIMEOUT;
    }
    const uint64_t period = LIBUS_TIMEOUT_GRANULARITY * 1000;
    uint64_t ms = (uint64_t) seconds * 1000;
    /* With no socket there are no sweeps, and the first socket starts a whole period. */
    if (loop->data.sweep_timer_count) {
        if (UNLIKELY(loop->data.iterator || loop->data.low_prio_iterator)) {
            /* Set from a timeout handler. Counted from the start of this sweep, whole periods would come a sweep late. */
            us_internal_restart_sweep_timer(loop);
        } else {
            uint64_t since_sweep = us_internal_coarse_ms() - loop->data.sweep_time_ms + LIBUS_COARSE_CLOCK_LAG_MS;
            /* A sweep that is overdue still comes after this call, and the next a whole period after that one. */
            ms += since_sweep < period ? since_sweep : period;
        }
    }
    const uint32_t tick = loop->data.sweep_tick + (uint32_t) ((ms + period - 1) / period);
    us_internal_loop_arm_sweep(loop, tick);
    return tick;
}

/* Sockets are polls */

struct us_socket_flags {
    /* If true, the readable side is paused */
    bool is_paused: 1;
    /* Allow to stay alive after FIN/EOF */
    bool allow_half_open: 1;
    /* 0 = not in low-prio queue, 1 = is in low-prio queue, 2 = was in low-prio queue in this iteration */
    unsigned char low_prio_state: 2;
    /* If true, the socket should be read using readmsg to support receiving file descriptors */
    bool is_ipc: 1;
    /* If true, the socket has been closed */
    bool is_closed: 1;
    /* If true, the socket was reallocated during adoption */
    bool adopted: 1;
    /* If true, the last write to this socket failed (would block) */
    bool last_write_failed: 1;

} __attribute__((packed));

struct us_socket_t {
  alignas(LIBUS_EXT_ALIGNMENT) struct us_poll_t p;
  /* The tick of `group` at which on_timeout is due, or LIBUS_NO_TIMEOUT. */
  uint32_t timeout;
  struct us_socket_flags flags;
  /* enum SocketKind. Selects the static dispatch arm in us_dispatch_*. */
  unsigned char kind;
  /* SSL state. These 6 bits live in the pad-to-pointer gap before `group`, so
   * they cost nothing on epoll/kqueue (poll=4 + 4×u8 + 1 byte bits = 9, padded
   * to 16 anyway for the pointer). */
  unsigned char ssl_handshake_state : 2;
  unsigned char ssl_write_wants_read : 1;
  /* us_internal_ssl_write refused application data because the handshake was
   * not finished. ssl_write_wants_read cannot tell: every pending handshake
   * sets it. */
  unsigned char ssl_write_parked : 1;
  unsigned char ssl_fatal_error : 1;
  /* If set, us_internal_ssl_on_data() first dispatches the still-encrypted
   * bytes via us_dispatch_ssl_raw_tap() before feeding them to SSL_read.
   * Used by Bun's `socket.upgradeTLS()` so the returned [raw, tls] pair's
   * `raw` half can observe ciphertext (node:net Duplex.ondata semantics). */
  unsigned char ssl_raw_tap : 1;
  /* Sealed ciphertext of this socket waits for the kernel (openssl.cpp us_ssl_spill_t). */
  unsigned char ssl_spilled : 1;
  /* Some of that ciphertext was thrown away before the kernel took it. */
  unsigned char ssl_spill_dropped : 1;
  /* A graceful TLS shutdown arrived while ciphertext was still
   * spilled (see ssl_emit); the shutdown re-runs once the
   * spill drains so those records are not cut off by our FIN/close_notify. */
  unsigned char ssl_shutdown_after_spill : 1;
  /* Same as ssl_shutdown_after_spill but for us_internal_ssl_close: the
   * close re-runs from the writable event once the spill drains, or without it
   * from the socket's timeout. */
  unsigned char ssl_close_after_spill : 1;
  /* The plaintext EOF (peer close_notify or the raw TCP FIN behind it) was
   * already dispatched to the user layer; both EOF paths can fire for one
   * connection, and the end handler must run once. */
  unsigned char ssl_end_delivered : 1;
  /* Set while SSL_do_handshake/SSL_read is on the stack: JS run from inside
   * those calls (ALPN/SNI/keylog callbacks) may destroy the socket, and the
   * SSL must not be freed under BoringSSL's feet - the detach is deferred to
   * the driver's epilogue via ssl_pending_detach. */
  unsigned char ssl_in_use : 1;
  unsigned char ssl_pending_detach : 1;
  /* Peer FIN was dispatched as on_end on a half-open socket. on_end never re-fires, and only a shutdown re-adds readable interest, to close. */
  unsigned char read_eof : 1;
  /* A hangup that leaves bytes unsent closes the socket even while it is paused (loop.c defers it otherwise).
   * For an owner whose pause can wait for those bytes to drain: node:http's pipelining. */
  unsigned char hangup_closes_unsent : 1;
  /* connect() itself returned 0 (AF_UNIX), so the connection was established before its first poll event. */
  unsigned char connect_returned_zero : 1;
  /* The close code passed to the deferred close (e.g. a reset requested from
   * inside a handshake callback must still RST, not FIN, when it is finally
   * performed). */
  unsigned char ssl_pending_close_code : 2;
  /* us_socket_close_lingering: the owner let go, and `timeout` is the deadline of the close. */
  unsigned char lingering : 1;
  /* us_socket_set_first_flight_before_fin: the first handshake step is still due, and a shutdown waits for it. */
  unsigned char ssl_first_flight_before_fin : 1;
  /* us_internal_ssl_shutdown held its FIN back for that step. */
  unsigned char ssl_shutdown_after_first_flight : 1;
  /* A send that no retry can save shut the write side down, not the owner (us_internal_socket_reject_send). */
  unsigned char send_rejected : 1;
  /* us_socket_set_owner_holds_tail */
  unsigned char owner_holds_tail : 1;
  /* A lingering close shut the write side down behind its close_notify, not the owner. */
  unsigned char ssl_close_sent_fin : 1;
  union {
    /* Consecutive send() failures with an errno that is neither
     * would-block/transient nor a known peer-gone error (see
     * us_socket_write_check_error). Reset by any send that makes progress.
     * Lives in the pad-to-pointer gap before `group`, so it costs nothing. */
    unsigned char unclassified_send_failures;
    /* Once send_rejected is set nothing is sent again, and this is what us_socket_rejected_send_error decodes. */
    unsigned char rejected_send_error;
  };
  /* Timer-sweep ticks this socket has spent parked in the low-priority queue since us_socket_timeout() armed its timeout. Fits in the same gap. */
  unsigned char low_prio_ticks;
  /* Staggered dial: 1 + the position in connect_state->addrinfo_head of the address this attempt dials,
   * 0 for none or a position that does not fit. Fits in the same gap. */
  unsigned char address_number;

  struct us_socket_group_t *group;
  /* NULL for plain TCP. Direct BoringSSL `SSL*`; set by us_internal_ssl_attach
   * in adopt_tls / connect-with-ssl_ctx / accept-with-ssl_ctx. */
  struct ssl_st *ssl;
  struct us_socket_t *prev, *next;
  union {
    /* connect_state != NULL: the next candidate of that us_connecting_socket_t. */
    struct us_socket_t *connect_next;
    /* connect_state == NULL, still connecting: the DNS cache entry this socket's address came from. */
    struct addrinfo_request *connect_addrinfo_req;
    /* lingering, so established: bytes read since. */
    size_t lingered_bytes;
  };
  struct us_connecting_socket_t *connect_state;
};

#if defined(LIBUS_USE_EPOLL) || defined(LIBUS_USE_KQUEUE)
_Static_assert(sizeof(struct us_socket_flags) == 1, "us_socket_flags grew");
#endif

/* The state every socket starts in. `s->p` belongs to us_poll_init. */
void us_internal_socket_init(struct us_socket_t *s, struct us_socket_group_t *group, unsigned char kind, int allow_half_open);

/* Call once a connect without a connect_state succeeds, fails or is closed. `failed` evicts the cache entry. */
static inline void us_internal_socket_release_addrinfo(struct us_socket_t *s, int failed) {
    if (s->connect_addrinfo_req) {
        Bun__addrinfo_freeRequest(s->connect_addrinfo_req, failed);
        s->connect_addrinfo_req = NULL;
    }
}

/* Whether a raw write can send: the fd is open and no FIN went out. */
static inline int us_internal_socket_can_raw_write(struct us_socket_t *s) {
  return !s->flags.is_closed && us_internal_poll_type(&s->p) != POLL_TYPE_SOCKET_SHUT_DOWN;
}

/* us_socket_adopt relocates a socket whose ext grows and retires the old block
 * (is_closed + adopted, prev -> replacement; freed by
 * us_internal_free_closed_sockets, so it is still readable mid-dispatch). A
 * callback may adopt more than once before returning, retiring each block in
 * turn, so walk the whole chain rather than one link: one link can land on a
 * block that is itself retired. The walk ends on the live block, which never
 * has adopted set (the copy is taken before the source is flagged). Tolerates
 * NULL, which callbacks may return. */
static inline struct us_socket_t *us_internal_socket_follow_adopted(struct us_socket_t *s) {
    while (s && s->flags.adopted && s->prev) {
        s = s->prev;
    }
    return s;
}

struct us_connecting_socket_t {
    alignas(LIBUS_EXT_ALIGNMENT) struct addrinfo_request *addrinfo_req;
    struct us_socket_group_t *group;
    /* Captured at create — stays valid after `group` is detached so the late
     * after_resolve / dns_callback / free path never derefs into freed owner
     * storage to find the loop. */
    struct us_loop_t *loop;
    /* SSL_CTX to apply on open (borrowed; up_ref'd while in flight). */
    struct ssl_ctx_st *ssl_ctx;
    // this is used to track all dns resolutions in this connection
    struct us_connecting_socket_t *next;
    struct us_socket_t *connecting_head;
    int options;
    int socket_ext_size;
    /* error_is_dns: `error` holds the raw getaddrinfo(3) return code for a
     * failed name lookup rather than an errno. The two constant sets are
     * different namespaces that overlap numerically, so consumers of `error`
     * must check this bit first. */
    unsigned int closed : 1, shutdown : 1, shutdown_read : 1, pending_resolve_callback : 1, error_is_dns : 1;
    unsigned char kind;
    uint16_t port;
    /* Every candidate socket starts with this us_socket_t.timeout. */
    uint32_t timeout;
    int error;
    /* Why the most recent address failed (LIBUS_ERR numbering). Becomes `error` once every address has. */
    int last_candidate_error;
    struct addrinfo *addrinfo_head;
    /* Staggered dial (RFC 8305 §5), only when attempt_delay_ms != 0: `lead` is
     * dialed first, then the families alternate and addrinfo_head stays at the
     * head. next_attempt_ns is when the next address may start (0 = not armed). */
    struct addrinfo *lead;
    struct addrinfo *next_address;
    struct addrinfo *next_of_other_family;
    long long next_attempt_ns;
    /* The loop's iteration_nr when a sweep found next_attempt_ns elapsed, or 0. */
    size_t due_iteration;
    int attempt_delay_ms;
    /* Attempts opened and not yet failed. */
    unsigned char pending_attempts;
    // this is used to track pending connecting sockets in the context
    struct us_connecting_socket_t* next_pending;
    struct us_connecting_socket_t* prev_pending;
};

struct us_udp_socket_t {
    alignas(LIBUS_EXT_ALIGNMENT) struct us_poll_t p;
    void (*on_data)(struct us_udp_socket_t *, void *, int);
    void (*on_drain)(struct us_udp_socket_t *);
    void (*on_close)(struct us_udp_socket_t *);
    /* Called for a receive-path error. is_errqueue == 1 when the errno came
     * from Linux's MSG_ERRQUEUE (an ICMP report about an earlier send), 0 when
     * recvmmsg itself failed. The socket is NOT closed — caller decides. */
    void (*on_recv_error)(struct us_udp_socket_t *, int err, int is_errqueue);
    void *user;
    struct us_loop_t *loop;
    /* An UDP socket can only ever be bound to one single port regardless of how
     * many interfaces it may listen to. Therefore we cache the port after creation
     * and use it to build a proper and full sockaddr_in or sockaddr_in6 for every received packet */
    uint16_t port;
    uint16_t closed : 1;
    uint16_t shared_fd : 1;
    struct us_udp_socket_t *next;
};

/* Listen sockets are sockets, with their own embedded group for the listener
 * itself (for the accept-readable poll) plus the accepted-socket parameters
 * stamped on every accept(). The accepted sockets are linked into whatever
 * group was passed to us_socket_group_listen() — typically the embedding
 * server's group, NOT this struct. */
struct us_listen_socket_t {
  alignas(LIBUS_EXT_ALIGNMENT) struct us_socket_t s;
  /* Group accepted sockets are linked into. Distinct from s.group (which is
   * the listener's own poll group). Usually the same pointer in practice. */
  struct us_socket_group_t *accept_group;
  /* Intrusive link into accept_group->head_listen_sockets so close_all() and
   * the test-isolation sweep can find listeners again (the old per-context
   * head_listen_sockets list is gone). */
  struct us_listen_socket_t *next;
  /* SSL_CTX for accepted sockets. Borrowed; up_ref'd on listen, freed on
   * close. NULL → plain TCP. */
  struct ssl_ctx_st *ssl_ctx;
  /* SNI tree + dynamic resolver, shared with every SSL this listener accepted
   * (crypto/openssl.cpp). NULL until the first name, resolver or TLS accept. */
  struct us_server_names_t *server_names;
  unsigned int socket_ext_size;
  /* kind to stamp on accepted sockets. */
  unsigned char accept_kind;
  /* Set when TCP_DEFER_ACCEPT/SO_ACCEPTFILTER was successfully applied. */
  unsigned char deferred_accept;
  /* LIBUS_SOCKET_OPEN_PAUSED: accepted sockets start without read interest. */
  unsigned char accept_paused;
  /* Another process can accept on this socket too: it was sent over IPC or adopted from a descriptor (bsd_accept_socket). */
  unsigned char shared;
#ifdef LIBUS_USE_EPOLL
  struct us_accept_turns_t *turns;
#endif
};

/* Takes the descriptor. The socket can be closed already, or NULL. */
struct us_socket_t *us_internal_open_accepted_socket(struct us_listen_socket_t *listen_socket, LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr);

#ifdef LIBUS_USE_EPOLL
void us_internal_accept_turns_join(struct us_listen_socket_t *listener, int options);
void us_internal_accept_turns_leave(struct us_listen_socket_t *listener, int keeps_connections);
/* Returns whether another listener has taken the descriptor. */
int us_internal_accept_turns_pass_on(struct us_accept_turns_t *turns, LIBUS_SOCKET_DESCRIPTOR fd, const struct bsd_addr_t *peer, uint64_t now_ns);
void us_internal_accept_turns_open_inbox(struct us_loop_t *loop);
#endif

void us_internal_socket_group_link_connecting_socket(us_socket_group_r group, struct us_connecting_socket_t *c);
void us_internal_socket_group_unlink_connecting_socket(us_socket_group_r group, struct us_connecting_socket_t *c);


/* Save/restore the per-loop BIO routing state around in-handshake JS
 * callbacks (SNI / ALPN). Defined in crypto/openssl.cpp. The snapshot is an
 * opaque void*[US_SSL_LOOP_STATE_SLOTS] the caller provides; Rust callers
 * size their array from us_internal_ssl_loop_state_slots() in a debug
 * assertion so growth cannot silently corrupt a caller's stack. */
#define US_SSL_LOOP_STATE_SLOTS 6
int us_internal_ssl_loop_state_slots(void);
void us_internal_ssl_loop_state_save(void *ssl, void **out);
void us_internal_ssl_loop_state_restore(void **saved);

#ifdef __cplusplus
}

#include <memory>

struct us_poll_deleter_t {
    struct us_loop_t *loop;
    void operator()(struct us_poll_t *p) const {
        us_keep_last_error_t keep;
        us_poll_free(p, loop);
    }
};

/* NULL if the loop refuses `fd` (e.g. ENOSPC at fs.epoll.max_user_watches), with the reason in errno. */
inline struct us_poll_t *us_internal_start_poll(struct us_loop_t *loop, LIBUS_SOCKET_DESCRIPTOR fd, int poll_type,
                                                unsigned int ext_size, int events) {
    std::unique_ptr<struct us_poll_t, us_poll_deleter_t> p{us_create_poll(loop, ext_size), {loop}};
    us_poll_init(p.get(), fd, poll_type);
    return us_poll_start_rc(p.get(), loop, events) == 0 ? p.release() : NULL;
}

/* The poll closes `fd`. */
inline struct us_poll_t *us_internal_start_poll(struct us_loop_t *loop, us_fd_t fd, int poll_type,
                                                unsigned int ext_size, int events) {
    struct us_poll_t *p = us_internal_start_poll(loop, fd.get(), poll_type, ext_size, events);
    if (p) fd.release();
    return p;
}
#endif

#endif // INTERNAL_H
