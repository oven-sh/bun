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

/* <stdint.h> pulls in glibc's <features.h>, which locks the feature-test
 * macros for the rest of the TU. bsd.h needs _GNU_SOURCE for mmsghdr/accept4
 * but is included after us, so set it here before any system header (including
 * whatever mimalloc.h transitively pulls in). */
#if !defined(_WIN32) && !defined(_GNU_SOURCE)
#define _GNU_SOURCE
#endif

#if defined(__SANITIZE_ADDRESS__)
#define LIBUS_ASAN 1
#elif defined(__has_feature)
#if __has_feature(address_sanitizer)
#define LIBUS_ASAN 1
#endif
#endif

#if !defined(LIBUS_ASAN)
#include "bun_malloc.h"
#ifndef us_calloc
#define us_calloc mi_calloc
#endif
#ifndef us_malloc
#define us_malloc mi_malloc
#endif
#ifndef us_realloc
#define us_realloc mi_realloc
#endif
#ifndef us_free
#define us_free mi_free
#endif
#ifndef us_strdup
#define us_strdup mi_strdup
#endif
#else
#ifndef us_calloc
#define us_calloc calloc
#endif
#ifndef us_malloc
#define us_malloc malloc
#endif
#ifndef us_realloc
#define us_realloc realloc
#endif
#ifndef us_free
#define us_free free
#endif
#ifndef us_strdup
#define us_strdup strdup
#endif
#endif

#ifndef LIBUSOCKETS_H
#define LIBUSOCKETS_H

#ifdef BUN_DEBUG
#define nonnull_arg
#else
#define nonnull_arg _Nonnull
#endif

#ifdef BUN_DEBUG
#define nonnull_fn_decl
#else
#ifndef nonnull_fn_decl
#define nonnull_fn_decl __attribute__((nonnull))
#endif
#endif

#define us_loop_r struct us_loop_t *nonnull_arg
#define us_socket_r struct us_socket_t *nonnull_arg
#define us_poll_r struct us_poll_t *nonnull_arg
#define us_socket_group_r struct us_socket_group_t *nonnull_arg


/* 512kb shared receive buffer */
#define LIBUS_RECV_BUFFER_LENGTH 524288

/* Small 16KB shared send buffer for UDP packet metadata */
#define LIBUS_SEND_BUFFER_LENGTH (1 << 14)
/* Seconds between two timeout sweeps */
#define LIBUS_TIMEOUT_GRANULARITY 4
/* Without it mimalloc commits a page of 4 MiB for a receive buffer (MI_LARGE_MAX_OBJ_SIZE) */
#define LIBUS_RECV_BUFFER_PADDING 32
/* Guaranteed alignment of extension memory */
#define LIBUS_EXT_ALIGNMENT 16

/* close() codes — two orthogonal bits collapsed into three states:
 *   0  graceful: TLS sends close_notify and DEFERS the fd close until the
 *      peer replies; TCP FINs.
 *   1  reset: TLS sends no close_notify (abortive), TCP arms SO_LINGER{1,0} → RST.
 *      Drops any unflushed kernel send buffer; only for terminate()/abort.
 *   2  fast-shutdown: TLS fast-shutdown (no wait), TCP FINs normally. For
 *      net.Socket._destroy() / _handle.close() where the wrapper detaches
 *      immediately so (0)'s deferral would orphan the us_socket_t, but data
 *      already written must still drain (not RST). */
#define LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN 0
#define LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET 1
#define LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN 2

/* Define what a socket descriptor is based on platform */
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#define _WINSOCK_DEPRECATED_NO_WARNINGS
#include <winsock2.h>
#define LIBUS_SOCKET_DESCRIPTOR SOCKET
#else
#define LIBUS_SOCKET_DESCRIPTOR int
#endif

#include "stddef.h"
#include <stdint.h>

/* Memory for bytes that a peer chooses. us_free() frees it. In a build with domains it lies apart from everything that has pointers. */
#if defined(BUN_HARDENED_MALLOC) && !defined(LIBUS_ASAN)
#ifdef __cplusplus
extern "C" {
#endif
void *Bun__allocateBytes(size_t size);
void *Bun__reallocateBytes(void *block, size_t size);
#ifdef __cplusplus
}
#endif
#define us_malloc_bytes Bun__allocateBytes
#define us_realloc_bytes Bun__reallocateBytes
#else
#define us_malloc_bytes us_malloc
#define us_realloc_bytes us_realloc
#endif

#ifdef __cplusplus
extern "C" {
#endif

enum {
    /* No meaning, default listen option */
    LIBUS_LISTEN_DEFAULT = 0,
    /* We exclusively own this port, do not share it */
    LIBUS_LISTEN_EXCLUSIVE_PORT = 1,
    /* Allow socket to keep writing after readable side closes */
    LIBUS_SOCKET_ALLOW_HALF_OPEN = 2,
    /* Setting reusePort allows multiple sockets on the same host to bind to the same port. Incoming connections are distributed by the operating system to listening sockets. This option is available only on some platforms, such as Linux 3.9+, DragonFlyBSD 3.6+, FreeBSD 12.0+, Solaris 11.4, and AIX 7.2.5+*/
    LIBUS_LISTEN_REUSE_PORT = 4,
    /* Setting ipv6Only will disable dual-stack support, i.e., binding to host :: won't make 0.0.0.0 be bound.*/
    LIBUS_SOCKET_IPV6_ONLY = 8,
    LIBUS_LISTEN_REUSE_ADDR = 16,
    LIBUS_LISTEN_DISALLOW_REUSE_PORT_FAILURE = 32,
    /* Ask the kernel to defer accept() until the client has sent data (TCP_DEFER_ACCEPT on
     * Linux, SO_ACCEPTFILTER "dataready" on FreeBSD). When set, accepted sockets are
     * dispatched as readable immediately, skipping a round-trip through the event loop
     * (once the TLS handshake budget is spent, only if the socket has input).
     * Safe for HTTP/TLS where the client always sends first; do not use for protocols where
     * the server sends the first bytes. */
    LIBUS_LISTEN_DEFER_ACCEPT = 64,
    /* Enable IP_RECVERR on a UDP socket so ICMP errors land on the error
     * queue for on_recv_error to drain. Off by default: on a shared
     * unconnected socket it also makes the next send fail for a datagram
     * bound to a different, live peer. */
    LIBUS_UDP_LINUX_RECVERR = 128,
    /* A socket adopted by us_socket_from_fd, or accepted by a listener created with this option,
     * is registered as if us_socket_pause had been called on it, so no extra poll change is needed
     * per connection (node:net's pauseOnConnect; cluster adopts every connection this way). Not
     * for connects, and ignored for TLS sockets: the handshake needs the reads, the owner pauses
     * those sockets itself. */
    LIBUS_SOCKET_OPEN_PAUSED = 256,
};

/* Library types publicly available */
struct us_socket_t;
struct us_connecting_socket_t;
struct us_socket_group_t;
struct us_socket_vtable_t;
struct us_listen_socket_t;
struct us_loop_t;
struct us_poll_t;
struct us_udp_socket_t;
struct us_udp_packet_buffer_t;

/* BoringSSL/OpenSSL forward decls so the API can be typed without dragging in
 * the OpenSSL headers. These match openssl/base.h's `typedef struct ssl_ctx_st
 * SSL_CTX` / `typedef struct ssl_st SSL`. */
struct ssl_ctx_st;
struct ssl_st;
struct x509_st;

/* Public interface for UDP sockets */

/* Peeks data and length of UDP payload */
char *us_udp_packet_buffer_payload(struct us_udp_packet_buffer_t *buf, int index);
int us_udp_packet_buffer_payload_length(struct us_udp_packet_buffer_t *buf, int index);

/* Returns 1 if the received datagram was truncated (larger than recv buffer),
 * 0 otherwise. Backed by MSG_TRUNC in msg_hdr.msg_flags on POSIX. */
int us_udp_packet_buffer_truncated(struct us_udp_packet_buffer_t *buf, int index);

/* Get the bound port in host byte order */
int us_udp_socket_bound_port(struct us_udp_socket_t *s);

/* Peeks peer addr (sockaddr) of received packet */
char *us_udp_packet_buffer_peer(struct us_udp_packet_buffer_t *buf, int index);

/* address is a sockaddr, or NULL for the peer of a connected socket */
struct us_udp_datagram_t {
    void *payload;
    size_t length;
    void *address;
};

int us_udp_socket_send(struct us_udp_socket_t *s, const struct us_udp_datagram_t *datagrams, int num);

/* Creates a (heavy-weight) UDP socket with a user space ring buffer. Again, this one is heavy weight and
 * shoud be reused. One entire QUIC server can be implemented using only one single UDP socket so weight
 * is not a concern as is the case for TCP sockets which are 1-to-1 with TCP connections.
 *
 * On failure it returns NULL, with the out-params as us_socket_group_listen describes them. */
struct us_udp_socket_t *us_create_udp_socket(us_loop_r loop, void (*data_cb)(struct us_udp_socket_t *, void *, int), void (*drain_cb)(struct us_udp_socket_t *), void (*close_cb)(struct us_udp_socket_t *), void (*recv_error_cb)(struct us_udp_socket_t *, int, int), const char *host, unsigned short port, int flags, int *error, int *dns_error, void *user)
    __attribute__((nonnull(1, 9, 10)));  /* host, recv_error_cb and user nullable */


void us_udp_socket_close(struct us_udp_socket_t *s);

int us_udp_socket_set_broadcast(struct us_udp_socket_t *s, int enabled);

/* SO_RCVBUF / SO_SNDBUF for a UDP socket. size == 0 reads the current value,
 * non-zero sets it. Returns 0 and writes the resulting value to *out, or the
 * failing setsockopt/getsockopt result (error in errno / WSAGetLastError). */
int us_udp_socket_buffer_size(struct us_udp_socket_t *s, int is_recv, int size, int *out);

/* Underlying socket descriptor of a UDP socket. */
LIBUS_SOCKET_DESCRIPTOR us_udp_socket_fd(struct us_udp_socket_t *s);

/* Adopts an already created (and usually already bound) UDP socket descriptor
 * instead of creating a new one. The fd is made non-blocking and the standard
 * receive-path options are applied. Returns null with *err set on failure. */
struct us_udp_socket_t *us_create_udp_socket_from_fd(us_loop_r loop, void (*data_cb)(struct us_udp_socket_t *, void *, int), void (*drain_cb)(struct us_udp_socket_t *), void (*close_cb)(struct us_udp_socket_t *), void (*recv_error_cb)(struct us_udp_socket_t *, int, int), LIBUS_SOCKET_DESCRIPTOR fd, int shared, int *err, void *user);

/* This one is ugly, should be ext! not user */
void *us_udp_socket_user(struct us_udp_socket_t *s);

/* ──────────────────────────────────────────────────────────────────────────
 * Socket groups & dispatch
 *
 * A us_socket_group_t is the timeout-sweep / iteration list-head for a set of
 * sockets that share lifetime (per-kind on a VM, per-server, per-SNI). Groups
 * are EMBEDDED in their owner — never separately heap-allocated — and linked
 * into the loop only while non-empty (zero loop overhead for unused kinds).
 *
 * Event dispatch is by socket->kind: loop.c hands raw bytes to us_dispatch_*
 * (defined in Zig/C++), which switches on kind into the right handler with the
 * ext already typed. The vtable on the group is for the few kinds whose
 * handlers must remain indirect (uWS C++); Zig kinds compile to direct calls
 * and never read it.
 *
 * TLS is per-socket (`s->ssl`), not per-group. SSL_CTX is owned externally
 * (SecureContext / listener) and passed to listen/connect/adopt.
 * ────────────────────────────────────────────────────────────────────────── */

struct us_bun_verify_error_t {
    int error;
    const char* code;
    const char* reason;
};

/* Immutable callback table. ~20 instances total (one per kind), all static
 * const / .rodata. Nullable entries are skipped by dispatch.
 *
 * Whoever holds a socket hears that it is gone exactly once, whoever closed it:
 * on_close if on_open ran, on_connect_error if the connect never completed,
 * on_connecting_error for a us_connecting_socket_t. It is already closed then,
 * and freed after the loop iteration. */
struct us_socket_vtable_t {
    struct us_socket_t *(*on_open)(us_socket_r, int is_client, char *ip, int ip_length);
    struct us_socket_t *(*on_data)(us_socket_r, char *data, int length);
    struct us_socket_t *(*on_fd)(us_socket_r, int fd);
    struct us_socket_t *(*on_writable)(us_socket_r);
    struct us_socket_t *(*on_close)(us_socket_r, int code, void *reason);
    struct us_socket_t *(*on_timeout)(us_socket_r);
    struct us_socket_t *(*on_end)(us_socket_r);
    struct us_socket_t *(*on_connect_error)(us_socket_r, int code);
    struct us_connecting_socket_t *(*on_connecting_error)(struct us_connecting_socket_t *, int code);
    void (*on_handshake)(us_socket_r, int success, struct us_bun_verify_error_t, void *custom_data);
};

/* Mutable list-head + sweep state. Zero-initialise then us_socket_group_init().
 * `ext` is the owner pointer recovered by handlers (server*, app*, vm*). */
struct us_socket_group_t {
    struct us_loop_t *loop;
    const struct us_socket_vtable_t *vtable;
    void *ext;
    struct us_socket_t *head_sockets;
    struct us_connecting_socket_t *head_connecting_sockets;
    struct us_listen_socket_t *head_listen_sockets;
    struct us_socket_t *iterator;
    struct us_socket_group_t *prev, *next;
    /* Sockets currently parked in loop->data.low_prio_head with s->group == this.
     * They are NOT in head_sockets while queued, so close_all/deinit must
     * account for them separately. */
    uint32_t low_prio_count;
    unsigned char linked;
};

/* Initialise an embedded group. Does NOT link into the loop — that happens
 * lazily on first socket add. Idempotent. vtable/ext may be NULL (Zig kinds
 * use neither). */
void us_socket_group_init(us_socket_group_r group, us_loop_r loop,
    const struct us_socket_vtable_t *vtable, void *ext) __attribute__((nonnull(1, 2)));

/* Unlinks from loop and asserts the socket list is empty. The owner is about
 * to free the embedding storage. */
void us_socket_group_deinit(us_socket_group_r group) nonnull_fn_decl;

/* Close every socket that is in the group now; each holder hears of it (see
 * us_socket_vtable_t). What a handler opens into the group meanwhile stays open, so
 * an owner that frees the group next has made sure none can
 * (us_socket_group_deinit asserts it). The group itself stays valid. */
void us_socket_group_close_all(us_socket_group_r group) nonnull_fn_decl;
/* As above; `also_listeners=0` leaves head_listen_sockets alone (process-exit
 * teardown — listen sockets are owned by a Listener/App that frees them in
 * finalize, closing here would be a UAF on the owner's raw pointer).
 * A TLS socket whose last write fell short is reset. `thread_ends`: any other sends no close_notify and ends with a FIN, as at the exit of a process. Otherwise it is reset after a close_notify. */
void us_socket_group_close_all_ex(us_socket_group_r group, int also_listeners, int thread_ends) nonnull_fn_decl;

/* Teardown: close_all_ex(g, 0, 1) on every group currently linked to the loop
 * (Listener-, App-, and RareData-owned alike). Returns 1 if any group had open
 * connections, 0 if the loop was already idle. Listen sockets are NOT closed
 * (see close_all_ex). */
int us_loop_close_all_groups(us_loop_r loop) nonnull_fn_decl;
/* Whether `fd` is the descriptor of a listen socket of this loop. */
int us_loop_listens_on(us_loop_r loop, LIBUS_SOCKET_DESCRIPTOR fd) nonnull_fn_decl;
/* Listen sockets too. The callback leaves the loop as it is. */
void us_loop_for_each_socket(us_loop_r loop, void *context, void (*callback)(void *context, struct us_socket_t *s, int is_readable, int is_writable));

struct us_loop_t *us_socket_group_loop(us_socket_group_r group) nonnull_fn_decl __attribute((returns_nonnull));
void *us_socket_group_ext(us_socket_group_r group) nonnull_fn_decl;

/* Move an open socket between groups / kinds, optionally resizing its ext.
 * Replaces us_socket_context_adopt_socket + us_create_child_socket_context.
 * Returns the (possibly relocated) socket, or NULL if s is closed or shut down.
 * On NULL, s keeps its group, kind and ext, so the caller must not write the
 * new type into that ext. */
struct us_socket_t *us_socket_adopt(us_socket_r s, us_socket_group_r group,
    unsigned char kind, int old_ext_size, int ext_size) nonnull_fn_decl;

/* Same, but also attaches a fresh SSL* built from ssl_ctx (which is up_ref'd
 * for the lifetime of the socket). Used for STARTTLS / Bun.connect upgrade.
 * sni may be NULL. Returns NULL when us_socket_adopt does. */
struct us_socket_t *us_socket_adopt_tls(us_socket_r s, us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx, const char *sni,
    int is_client, int request_cert, int reject_unauthorized,
    int old_ext_size, int ext_size) __attribute__((nonnull(1, 2, 4)));
/* The reverse, for an accepted socket that has not read yet. It keeps its group.
 * Returns 0, with nothing changed, if it is closed or shut down. */
int us_socket_remove_tls(us_socket_r s, unsigned char kind) nonnull_fn_decl;
/* Feed bytes that were already read off the wire (e.g. a ClientHello consumed
 * by the plain-TCP layer before the socket was adopted into TLS) through the
 * same decrypt path as bytes arriving from the kernel. */
struct us_socket_t *us_socket_tls_feed(us_socket_r s, const char *data, int length) __attribute__((nonnull(1)));
/* Send ClientHello after adopt_tls. Separate so the caller can repoint the
 * ext slot before any dispatch can fire. */
void us_socket_start_tls_handshake(us_socket_r s) nonnull_fn_decl;
/* Client whose rejectUnauthorized policy is on: refuse a bad chain
 * during the handshake, so the client's own Certificate flight never reaches a
 * server that fails verification. Must run before the handshake is driven
 * (on_open, or between adopt_tls and start_tls_handshake). No-op otherwise. */
void us_ssl_set_inline_reject(struct ssl_st *ssl);
/* 1 once that client's verify step has failed. Whoever drives `ssl` then drops its output and fails the handshake. */
int us_ssl_inline_reject_tripped(struct ssl_st *ssl);
/* requestCert / rejectUnauthorized as BoringSSL's verify mode. A failed chain never fails the handshake: the owner reads the verdict after it. */
void us_ssl_set_verify_mode(struct ssl_st *ssl, int request_cert, int reject_unauthorized);
/* For an owner that refuses the peer in its handshake callback: drops the flight held across that callback. */
void us_socket_release_held_flight(us_socket_r s) nonnull_fn_decl;
/* Call it from on_open. A shutdown before the first handshake step sends its FIN after that step. */
void us_socket_set_first_flight_before_fin(us_socket_r s) nonnull_fn_decl;
/* A short TLS record ends an on_data, so what follows a message that switches protocols comes by itself. Node.js emits every record by itself, this only the first ones. */
void us_socket_set_splits_short_records(us_socket_r s, int splits) nonnull_fn_decl;

/* ── Listen ───────────────────────────────────────────────────────────────
 * The listener owns: an embedded group for accepted sockets, the SSL_CTX
 * (borrowed ref, optional), the SNI tree (optional), and the kind to stamp on
 * accepted sockets.
 *
 * On failure these return NULL and set *error to the failing call's errno (a
 * WSA or Win32 code on Windows). If the lookup of `host` failed instead,
 * *dns_error holds getaddrinfo()'s return value and *error is untouched. The
 * two number spaces overlap, so callers zero both first. */
struct us_listen_socket_t *us_socket_group_listen(us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx,
    const char *host, int port, int options, int socket_ext_size, int *error, int *dns_error)
    __attribute__((nonnull(1, 8, 9)));  /* ssl_ctx, host nullable */
struct us_listen_socket_t *us_socket_group_listen_unix(us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx,
    const char *path, size_t pathlen, int options, int socket_ext_size, int *error)
    __attribute__((nonnull(1, 4, 8)));  /* ssl_ctx nullable */
struct us_listen_socket_t *us_socket_group_listen_fd(us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx,
    LIBUS_SOCKET_DESCRIPTOR fd, int backlog, int options, int socket_ext_size, int *error)
    __attribute__((nonnull(1, 8)));  /* ssl_ctx nullable */
void us_listen_socket_close(struct us_listen_socket_t *ls) nonnull_fn_decl;

/* SNI: the names outlive us_listen_socket_close() for the connections already
 * accepted. ssl_ctx is up_ref'd. The last registration of a name replaces the
 * earlier one. With own_client_auth a connection that names it adds ssl_ctx's verify
 * mode to the listener's (Bun.serve). Without, it keeps the listener's (node:tls). */
void us_listen_socket_add_server_name(struct us_listen_socket_t *ls,
    const char *hostname_pattern, struct ssl_ctx_st *ssl_ctx, int own_client_auth) nonnull_fn_decl;
/* tls.Server#setSecureContext(): swap the default SSL_CTX used for NEWLY
 * accepted sockets (SNI-selected contexts are untouched). Up_refs ctx; live
 * connections keep the previous context alive through their own SSL refs. */
void us_listen_socket_set_default_ssl_ctx(struct us_listen_socket_t *ls,
    struct ssl_ctx_st *ctx) __attribute__((nonnull(1, 2)));
/* Parses a PKCS#12 blob into malloc'd PEM key/cert/ca strings (caller frees,
 * whatever the result); returns 0 with a static *err_reason tag on failure. */
int us_ssl_parse_pkcs12(const char *data, size_t len, const char *pass,
    char **out_key, size_t *out_key_len, char **out_cert, size_t *out_cert_len,
    char **out_ca, size_t *out_ca_len, const char **err_reason);
/* Resume a handshake suspended by an async SNICallback (the dynamic resolver
 * set abort_handshake = 2). `ctx` may be NULL (use the default context); the
 * call consumes the reference. `error` != 0 aborts the handshake. Safe to call
 * after the socket closed (no-op). */
void us_socket_sni_resolve(us_socket_r s, struct ssl_ctx_st *ctx, int error);
/* For a context that didn't get the digest of its options as session id context (create_ssl_context_with_digest). */
void us_ssl_ctx_set_own_session_id_context(struct ssl_ctx_st *ctx);
/* Whether the application named the sessions of `ctx`. Without a name, a server that calls us_ssl_on_psk resumes none. */
void us_ssl_ctx_set_has_session_name(struct ssl_ctx_st *ctx, int has_name);
/* 1 iff a client-certificate verification error has to close the connection: request_cert and reject_unauthorized. */
int us_socket_rejects_unauthorized(us_socket_r s);
int us_ssl_ctx_reject_unauthorized(struct ssl_ctx_st *ctx);
/* The resolver of one server-side SSL, whose Bun socket has a `serverName` handler: us_dispatch_server_name then resolves. */
void us_ssl_on_server_name(struct ssl_st *ssl);
/* us_socket_sni_resolve for whoever else drives `ssl`. Returns 1 if the handshake waited for the answer: drive it again. */
int us_ssl_sni_resolve(struct ssl_st *ssl, struct ssl_ctx_st *ctx, int error);
/* How many bytes may wait behind the ClientHello of a suspended handshake. A peer that sends more is dropped. */
unsigned int us_ssl_sni_held_max(void);
/* 1 while the handshake is suspended for an asynchronous SNICallback. */
int us_ssl_sni_waiting(const struct ssl_st *ssl);
/* 1 once the resolver refused the name: the connection is dropped without a TLS alert. */
int us_ssl_sni_refused(const struct ssl_st *ssl);
/* For a server-side SSL, before its handshake starts. us_dispatch_alpn_offer then runs before BoringSSL picks the
 * cipher, the certificate and the session: ahead of the server name resolvers on TLS 1.3, after them on TLS 1.2. */
void us_ssl_on_alpn_offer(struct ssl_st *ssl);
/* Before the handshake starts: turns on the PSK suites of the cipher list, whose key us_dispatch_psk then supplies.
 * A server sends `identity_hint` unless it is empty. Returns 0, with nothing turned on, if that is too long. */
int us_ssl_on_psk(struct ssl_st *ssl, const char *identity_hint);
/* Shared with src/js/internal/tls_callbacks.ts. */
enum {
  US_TLS_CALLBACK_RESUME_SESSION = 0,
  US_TLS_CALLBACK_NEW_SESSION = 1,
  US_TLS_CALLBACK_OCSP_REQUEST = 2,
  US_TLS_CALLBACK_OCSP_RESPONSE = 3,
  /* The answer: the result in one byte, 16 bytes each of AES key, name and IV, and the HMAC key. */
  US_TLS_CALLBACK_TICKET_ENCRYPT = 4,
  US_TLS_CALLBACK_TICKET_DECRYPT = 5,
  US_TLS_CALLBACK_PLAINTEXT_WRITABLE = 6,
};
/* Before the handshake starts. us_dispatch_tls_callback then asks, and us_ssl_answer_tls_callback takes the answers. */
void us_ssl_enable_trace(struct ssl_st *ssl);
void us_ssl_enable_tls_callbacks(struct ssl_st *ssl, int sessions, int ocsp);
int us_ssl_answer_tls_callback(struct ssl_st *ssl, int kind, const unsigned char *data, size_t length);
/* The local certificate, borrowed: of several, the one the handshake selected, like OpenSSL's SSL_get_certificate. */
struct x509_st *us_ssl_get_certificate(struct ssl_st *ssl);
/* node:tls setKeyCert() on a server: gives this connection `ctx`'s certificates, keys and CAs, with `sid_ctx` as its session
 * id context. A context that SNI selects later replaces them. Returns 0 if `ctx` has no certificate. */
int us_ssl_set_key_cert(struct ssl_st *ssl, struct ssl_ctx_st *ctx, const unsigned char *sid_ctx, size_t sid_ctx_length);

/* ── Connect ──────────────────────────────────────────────────────────────
 * Returns either us_socket_t* (fast path, *is_connecting=1) or
 * us_connecting_socket_t* (DNS / happy-eyeballs in flight, *is_connecting=0).
 * ssl_ctx may be NULL for plain TCP. */
void *us_socket_group_connect(us_socket_group_r group, unsigned char kind,
    struct ssl_ctx_st *ssl_ctx, const char *host, int port,
    const char *local_host, int local_port, int options,
    int socket_ext_size, int *is_connecting)
    __attribute__((nonnull(1, 4, 10)));  /* ssl_ctx, local_host nullable */
/* Both take bound_fd, a socket that is bound and not connected, and close it on failure. */
struct us_socket_t *us_socket_group_connect_bound(us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx, LIBUS_SOCKET_DESCRIPTOR bound_fd,
    const char *ip, int port, int options, int socket_ext_size)
    __attribute__((nonnull(1, 5)));  /* ssl_ctx nullable */
/* An invalid bound_fd makes a new socket. */
struct us_socket_t *us_socket_group_connect_unix(us_socket_group_r group,
    unsigned char kind, struct ssl_ctx_st *ssl_ctx, LIBUS_SOCKET_DESCRIPTOR bound_fd,
    const char *server_path, size_t pathlen, int options, int socket_ext_size)
    __attribute__((nonnull(1, 5)));  /* ssl_ctx nullable */

int us_socket_is_established(us_socket_r s) nonnull_fn_decl;
void us_connecting_socket_free(struct us_connecting_socket_t *c) nonnull_fn_decl;
void us_connecting_socket_close(struct us_connecting_socket_t *c) nonnull_fn_decl;
/* us_socket_timeout for every address this connect tries. Nothing fires while the name is still being resolved. */
void us_connecting_socket_timeout(struct us_connecting_socket_t *c, unsigned int seconds) nonnull_fn_decl;
void us_connecting_socket_shutdown(struct us_connecting_socket_t *c) nonnull_fn_decl;
void us_connecting_socket_shutdown_read(struct us_connecting_socket_t *c) nonnull_fn_decl;
int us_connecting_socket_is_shut_down(struct us_connecting_socket_t *c) nonnull_fn_decl;
int us_connecting_socket_is_closed(struct us_connecting_socket_t *c) nonnull_fn_decl;
int us_connecting_socket_get_error(struct us_connecting_socket_t *c) nonnull_fn_decl;
/* Raw getaddrinfo(3) return code when the name lookup itself failed; 0 for a
 * connect failure past name resolution. Nonzero means us_connecting_socket_get_error
 * returns the same getaddrinfo code, not an errno (the two namespaces overlap). */
int us_connecting_socket_get_dns_error(struct us_connecting_socket_t *c) nonnull_fn_decl;
void *us_connecting_socket_get_native_handle(struct us_connecting_socket_t *c) nonnull_fn_decl;
struct us_socket_group_t *us_connecting_socket_group(struct us_connecting_socket_t *c) nonnull_fn_decl;
unsigned char us_connecting_socket_kind(struct us_connecting_socket_t *c) nonnull_fn_decl;

/* The X509 verdict on the peer's chain, as it stands now. */
struct us_bun_verify_error_t us_ssl_socket_verify_error_from_ssl(struct ssl_st *ssl);

/* ── SSL_CTX construction ─────────────────────────────────────────────────
 * The expensive bit (cert/key/CA parse, cipher list, DH params) is decoupled
 * from sockets entirely. Build once per SecureContext / config, share across
 * every connect/listen/upgrade. */

struct us_bun_socket_context_options_t {
    const char *key_file_name;
    const char *cert_file_name;
    const char *passphrase;
    const char *dh_params_file_name;
    const char *ca_file_name;
    const char *ssl_ciphers;
    int ssl_prefer_low_memory_usage;
    /* Sets X509_V_FLAG_PARTIAL_CHAIN on the context's certificate store. */
    int allow_partial_trust_chain;
    const char * const *key;
    size_t key_count;
    const char * const *cert;
    size_t cert_count;
    const char * const *ca;
    size_t ca_count;
    unsigned int secure_options;
    // Minimum/maximum TLS protocol version (TLS1_VERSION..TLS1_3_VERSION); 0 = unset/default.
    int ssl_min_version;
    int ssl_max_version;
    int reject_unauthorized;
    int request_cert;
    unsigned int client_renegotiation_limit;
    unsigned int client_renegotiation_window;
    /* Session timeout in seconds applied via SSL_CTX_set_timeout; 0 = library default. */
    int session_timeout;
    /* PEM-encoded CRLs added to the context's X509_STORE (enables CRL checking). */
    const char * const *crl;
    size_t crl_count;
    /* Colon-separated signature algorithm list applied via
     * SSL_CTX_set1_sigalgs_list. */
    const char *sigalgs;
    /* Colon-separated named-group list applied via SSL_CTX_set1_groups_list. */
    const char *ecdh_curve;
    /* `ca` is the process-wide default list: trusted, but not named in a CertificateRequest. */
    int ca_is_default;
};

enum create_bun_socket_error_t {
    CREATE_BUN_SOCKET_ERROR_NONE = 0,
    CREATE_BUN_SOCKET_ERROR_LOAD_CA_FILE,
    CREATE_BUN_SOCKET_ERROR_INVALID_CA_FILE,
    CREATE_BUN_SOCKET_ERROR_INVALID_CA,
    CREATE_BUN_SOCKET_ERROR_INVALID_CIPHERS,
    CREATE_BUN_SOCKET_ERROR_INVALID_CRL,
    CREATE_BUN_SOCKET_ERROR_INVALID_ECDH_CURVE,
};

/* Build an SSL_CTX from options. Returns the BoringSSL SSL_CTX*; caller owns
 * one reference and releases with SSL_CTX_free() (no wrapper struct — the
 * SSL_CTX's own refcount is the refcount).
 *
 * Mode-neutral: the same SSL_CTX may back client connects and server accepts
 * (Node's createSecureContext semantics). CTX-level verify mode is derived
 * purely from options.{request_cert,reject_unauthorized}; the per-socket
 * client override happens in us_internal_ssl_attach so a server using this
 * SSL_CTX never sends CertificateRequest unless options asked it to. Reneg
 * limits attach as SSL_CTX ex_data. */
struct ssl_ctx_st *us_ssl_ctx_from_options(
    struct us_bun_socket_context_options_t options,
    enum create_bun_socket_error_t *err);
/* SSL_CTX_up_ref / SSL_CTX_free without an OpenSSL include — for C++ callers
 * (uWS App.h) that don't pull in BoringSSL headers. */
void us_internal_ssl_ctx_up_ref(struct ssl_ctx_st *ssl_ctx);
void us_internal_ssl_ctx_unref(struct ssl_ctx_st *ssl_ctx);
/* ALPN for the connections `ls` accepts. `protocols` is entries of (u8 length, bytes) in the server's order of preference, copied.
 * A client that offers ALPN but none of them goes on without it, or gets no_application_protocol if `required`. */
void us_listen_socket_set_alpn(struct us_listen_socket_t *ls, const unsigned char *protocols, unsigned int length, int required) nonnull_fn_decl;
/* 1 iff the completed handshake on `s` negotiated ALPN "h2". */
int us_socket_alpn_is_h2(us_socket_r s);
long us_ssl_ctx_live_count(void);
void us_ssl_ctx_enable_ticket_key_callback(struct ssl_ctx_st *ctx);
/* Appends the certificates in the PEM `content` to `ctx`'s trust store;
 * returns 0 when nothing could be added. */
int us_ssl_ctx_add_ca_cert(struct ssl_ctx_st *ctx, const char *content);
int us_ssl_ctx_add_cert_compression(struct ssl_ctx_st *ctx, int algorithm);
void us_ssl_ctx_set_options(struct ssl_ctx_st *ctx, uint32_t options);
/* SSL_new and the client or server setup of us_internal_ssl_attach, for an SSL that no us_socket_t drives. */
struct ssl_st *us_ssl_new(struct ssl_ctx_st *ctx, int is_client);
/* Answers SSL_ERROR_WANT_RENEGOTIATE within the context's budget. 0 if refused: whoever drives `ssl` then fails the session. */
int us_ssl_renegotiate(struct ssl_st *ssl);
struct us_bun_verify_error_t us_ssl_protocol_error(const char *reason);
struct us_bun_verify_error_t us_ssl_peer_disconnected_error(void);
/* 1 when the verify step of this handshake asked the owner for the server's name. */
int us_ssl_identity_checked(struct ssl_st *ssl);
/* Why the SSL_* call that just returned failed, NUL-terminated. Clears the thread's queue. 0 when nothing is queued. */
int us_ssl_take_error_reason(char *reason, size_t length);
/* The Bun.connect / Bun.listen socket that `ssl` belongs to: it gets the 'session' and 'keylog' events. NULL takes it back. */
void us_ssl_set_bun_socket(struct ssl_st *ssl, void *bun_socket);
void *us_ssl_bun_socket(const struct ssl_st *ssl);
/* Hands the sessions and keylog lines that BoringSSL delivered inside an SSL_* call to that socket. Runs JS, which may free `ssl`. */
void us_ssl_flush_pending_events(struct ssl_st *ssl);
/* The session a Bun socket's SSL got last, borrowed. NULL if none. */
struct ssl_session_st *us_ssl_latest_session(const struct ssl_st *ssl);
/* For a client SSL that no us_socket_t drives: `check(owner, ssl)` gives the US_IDENTITY_* verdict of the verify step. `owner` must outlive `ssl`. */
void us_ssl_set_identity_check(struct ssl_st *ssl, int (*check)(void *owner, struct ssl_st *ssl), void *owner);
/* `on_session(sink, session)` runs inside SSL_read/SSL_do_handshake, so it must not run JS. `on_free(sink)` runs once, on SSL_free. */
struct ssl_session_st;
void us_socket_set_session_sink(us_socket_r s, void *sink, void (*on_session)(void *, struct ssl_session_st *), void (*on_free)(void *));
void *us_socket_session_sink(us_socket_r s);

/* Public interfaces for loops */

/* Returns a new event loop with user data extension */
struct us_loop_t *us_create_loop(void (*pre_cb)(us_loop_r loop), void (*post_cb)(us_loop_r loop), unsigned int ext_size);

/* Frees the loop immediately */
void us_loop_free(us_loop_r loop) nonnull_fn_decl;

/* Returns the loop user data extension */
void *us_loop_ext(us_loop_r loop) nonnull_fn_decl;

/* Signals the loop from any thread to wake up.
 * This is the only fully thread-safe function and serves as the basis for thread safety */
void us_wakeup_loop(us_loop_r loop) nonnull_fn_decl;

/* Public interfaces for polls */

struct us_poll_t *us_create_poll(us_loop_r loop, unsigned int ext_size);

/* After stopping a poll you must manually free the memory */
void us_poll_free(us_poll_r p, struct us_loop_t *loop);

/* Associate this poll with a socket descriptor and poll type */
void us_poll_init(us_poll_r p, LIBUS_SOCKET_DESCRIPTOR fd, int poll_type);

/* Start, change and stop polling for events. Returns 0 if successful */
int us_poll_start_rc(us_poll_r p, us_loop_r loop, int events) nonnull_fn_decl;
/* Returns 0 unless the fd had to be registered anew (a poll parked by the
 * dispatcher while paused) and that registration failed; errno is set then. */
int us_poll_change(us_poll_r p, us_loop_r loop, int events) nonnull_fn_decl;
void us_poll_stop(us_poll_r p, struct us_loop_t *loop) nonnull_fn_decl;

/* Return what events we are polling for */
int us_poll_events(us_poll_r p) nonnull_fn_decl;

/* Get associated socket descriptor from a poll */
LIBUS_SOCKET_DESCRIPTOR us_poll_fd(us_poll_r p) nonnull_fn_decl;

/* Resize an active poll */
struct us_poll_t *us_poll_resize(us_poll_r p, us_loop_r loop, unsigned int old_ext_size, unsigned int ext_size) nonnull_fn_decl;

/* ── Public interfaces for sockets ────────────────────────────────────────
 * No `int ssl` selector — TLS is per-socket (`s->ssl != NULL`). */

/* SSL* if TLS, else (void*)(intptr_t)fd. */
void *us_socket_get_native_handle(us_socket_r s) nonnull_fn_decl;

/* Plaintext write (TLS-encrypts if `s->ssl`). Returns bytes accepted; on
 * partial write the next on_writable will fire. */
int us_socket_write(us_socket_r s, const char *nonnull_arg data, int length) nonnull_fn_decl;
int us_socket_write2(us_socket_r s, const char *header, int header_length, const char *payload, int payload_length) nonnull_fn_decl;
/* Bypass TLS — write raw bytes to the fd even if `s->ssl` is set. */
/* Layout-compatible with struct iovec on POSIX; used by the vectored raw
 * write below so headers and payload slices reach the kernel in one syscall
 * without an intermediate copy. */
struct us_iovec_t {
    void *iov_base;
    size_t iov_len;
};

/* Vectored variant of us_socket_raw_write: same closed/shutdown gating and
 * partial-write poll handling, one writev for all chunks (sequential sends
 * on platforms without writev). Returns total bytes written. */
int us_socket_raw_writev(us_socket_r s, const struct us_iovec_t *iov, int count) nonnull_fn_decl;
/* Vectored us_socket_write: through TLS if `s->ssl` is set, with the records of all chunks in one write. */
int us_socket_writev(us_socket_r s, const struct us_iovec_t *iov, int count) nonnull_fn_decl;

int us_socket_raw_write(us_socket_r s, const char *data, int length);
enum { US_PLAINTEXT_CLOSED = -1, US_PLAINTEXT_CANNOT_WAIT = -2 };
/* A raw write on a TLS socket. After a short one, US_TLS_CALLBACK_PLAINTEXT_WRITABLE says when to write the rest. Until then
 * input or output of the handshake closes the socket. Returns US_PLAINTEXT_* if the rest can never be written. */
int us_socket_write_plaintext(us_socket_r s, const char *data, int length);
/* Like us_socket_write, but additionally reports a fatal (non-would-block)
 * send error through *fatal_write_error so opted-in callers can fail the
 * write instead of retrying forever. A TLS socket reports the failed send of
 * its ciphertext, or EPROTO for a failed SSL_write, once its handshake was reported. */
int us_socket_write_check_error(us_socket_r s, const char *data, int length, int *fatal_write_error);

/* on_timeout fires once, at the first sweep after `seconds` have passed. Takes any number of seconds, and 0 disarms. */
void us_socket_timeout(us_socket_r s, unsigned int seconds) nonnull_fn_decl;

void *us_socket_ext(us_socket_r s) nonnull_fn_decl;
void *us_connecting_socket_ext(struct us_connecting_socket_t *c) nonnull_fn_decl;

struct us_socket_group_t *us_socket_group(us_socket_r s) nonnull_fn_decl __attribute__((returns_nonnull));
unsigned char us_socket_kind(us_socket_r s) nonnull_fn_decl;
void us_socket_set_kind(us_socket_r s, unsigned char kind) nonnull_fn_decl;
void us_socket_set_ssl_raw_tap(us_socket_r s, int enabled) nonnull_fn_decl;

void us_socket_flush(us_socket_r s) nonnull_fn_decl;
void us_socket_shutdown(us_socket_r s) nonnull_fn_decl;
void us_socket_shutdown_read(us_socket_r s) nonnull_fn_decl;
int us_socket_is_shut_down(us_socket_r s) nonnull_fn_decl;
int us_socket_is_closed(us_socket_r s) nonnull_fn_decl;

/* Return codes of us_socket_queued_input. */
#define LIBUS_QUEUED_INPUT_NONE 0  /* a read would block: nothing is queued */
#define LIBUS_QUEUED_INPUT_DATA 1  /* at least one byte is readable */
#define LIBUS_QUEUED_INPUT_EOF 2   /* the peer sent a FIN */
#define LIBUS_QUEUED_INPUT_ERROR 3 /* the read side failed, e.g. a reset */
/* What the read side of the socket holds right now, without a trip through
 * the event loop. The peek consumes nothing, so the poll still reports the
 * same input later and the normal read path still handles it. Callers that
 * own a socket between loop iterations use this to tell an idle connection
 * from one the peer has already written to or closed. */
int us_socket_queued_input(us_socket_r s) nonnull_fn_decl;
/* Drops up to LIBUS_RECV_BUFFER_LENGTH bytes of queued input, unparsed. For an owner about to close: close(2) over unread input sends a reset. */
void us_socket_discard_input(us_socket_r s) nonnull_fn_decl;
/* Whether closing a plain socket now would reset the peer over unread input while output is on its way: us_socket_close_lingering() delivers it.
 * With nothing on its way the reset is the point, it stops a peer that is still sending. */
int us_socket_close_would_drop_output(us_socket_r s) nonnull_fn_decl;

/* Why the kernel rejected a send for good (LIBUS_ERR numbering), or 0. The socket reads on, then closes by itself with ECONNRESET. */
int us_socket_rejected_send_error(us_socket_r s) nonnull_fn_decl;

/* TLS ciphertext bytes already sealed for this socket and reported as
 * written by us_socket_write(), still waiting on a writable event to reach
 * the kernel (the connection's spill). 0 for
 * plain-TCP sockets and for TLS sockets with nothing spilled. */
unsigned int us_socket_ssl_spill_pending(us_socket_r s) nonnull_fn_decl;
/* Whether some of that ciphertext was thrown away before the kernel took it, which happens when the connection ends. */
int us_socket_ssl_spill_dropped(us_socket_r s) nonnull_fn_decl;
/* us_socket_close() waits, with a deadline, for ciphertext to leave. A second forceful close drops it. */
int us_socket_ssl_close_waits_for_spill(us_socket_r s) nonnull_fn_decl;

struct us_socket_t *us_socket_close(us_socket_r s, int code, void *reason) __attribute__((nonnull(1)));
/* Closes before it returns. A TLS socket first sends what the kernel takes now: its unsent ciphertext, then close_notify. */
struct us_socket_t *us_socket_close_now(us_socket_r s) nonnull_fn_decl;
/* Linux sends a FIN and resets once that is acknowledged, which leaves no TIME_WAIT. It skips the FIN where that would queue behind unsent bytes. macOS sends a FIN, behind any unsent bytes, and resets shortly after that is acknowledged. Other systems reset. */
struct us_socket_t *us_socket_close_fin_then_reset(us_socket_r s) nonnull_fn_decl;
/* How long a socket whose owner let go waits for its peer: to answer the FIN, or over TLS to take the unsent ciphertext and then to answer the close_notify. */
#define LIBUS_LINGER_SECONDS 10
/* How much input us_socket_close_lingering drops. Past it the socket stops reading, so the peer's send blocks and it turns to what it hasn't read yet. */
#define LIBUS_LINGER_MAX_BYTES (8 * 1024 * 1024)
/* For an owner that has sent its last byte: sends the FIN, drops input, and closes at the peer's FIN or after LIBUS_LINGER_SECONDS. close(2) over input that is unread or still arrives would reset the connection, and a reset can take what the peer hasn't read yet. No us_socket_timeout() moves that deadline. The owner of a plain socket only gets on_close. Over TLS it has to drop what comes ahead of the peer's close_notify. */
/* Sooner if the peer is idle and a listener has run out of descriptors. */
struct us_socket_t *us_socket_close_lingering(us_socket_r s) nonnull_fn_decl;
/* The owner queued the end of the stream and calls us_socket_close_lingering once it is sent. Closing the group before that resets the connection. */
void us_socket_set_owner_holds_tail(us_socket_r s) nonnull_fn_decl;

int us_socket_local_port(us_socket_r s) nonnull_fn_decl;
int us_socket_remote_port(us_socket_r s) nonnull_fn_decl;
void us_socket_remote_address(us_socket_r s, char *nonnull_arg buf, int *nonnull_arg length) nonnull_fn_decl;
void us_socket_local_address(us_socket_r s, char *nonnull_arg buf, int *nonnull_arg length) nonnull_fn_decl;

int us_socket_ipc_write_fd(us_socket_r s, const char *data, int length, int fd) nonnull_fn_decl;
/* Dispatches on_writable once the socket is writable, as if a us_socket_write() had come up short.
 * Safe to call from on_writable. Doesn't resume a paused read side. */
void us_socket_request_writable(us_socket_r s) nonnull_fn_decl;
/* Call before another process gets a duplicate of the listening socket. */
void us_listen_socket_set_shared(struct us_listen_socket_t *ls) nonnull_fn_decl;
/* Walk a group's live listeners. The list is the source of truth — anything
 * that caches us_listen_socket_t* across event-loop ticks (e.g. a std::vector
 * in C++) is a UAF once a listener is closed and freed in loop_post. */
struct us_listen_socket_t *us_socket_group_head_listen_socket(us_socket_group_r group) nonnull_fn_decl;
struct us_listen_socket_t *us_listen_socket_next(struct us_listen_socket_t *ls) nonnull_fn_decl;
LIBUS_SOCKET_DESCRIPTOR us_socket_get_fd(us_socket_r s) nonnull_fn_decl;
/* SO_RCVBUF / SO_SNDBUF, like us_udp_socket_buffer_size. */
int us_socket_buffer_size(us_socket_r s, int is_recv, int size, int *out) nonnull_fn_decl;

/* Bun extras */
struct us_socket_t *us_socket_from_fd(us_socket_group_r group, unsigned char kind, struct ssl_ctx_st *ssl_ctx, int socket_ext_size, LIBUS_SOCKET_DESCRIPTOR fd, int options, int ipc)
    __attribute__((nonnull(1)));  /* ssl_ctx nullable */
/* The bundled Mozilla root certificates, DER-encoded, in static memory. Returns the count. */
size_t us_bundled_root_certs_der(const uint8_t *const **out_certs, const size_t **out_lens);
unsigned int us_get_remote_address_info(char *buf, us_socket_r s, int *port);
unsigned int us_get_local_address_info(char *buf, us_socket_r s, int *port);
int us_socket_get_error(us_socket_r s);
/* A writable event's write made zero progress: does that prove the peer is
 * gone? On epoll/kqueue a writable event implies real send-buffer space, so
 * no progress means the send itself failed (EPIPE/ECONNRESET folded to 0) and
 * the answer is always yes. The IOCP backend's completion model can deliver
 * a writable completion for space the same loop iteration already refilled,
 * making a stall there routine backpressure, so it asks the kernel
 * (SO_ERROR, then a zero-byte send probe). */
int us_socket_stalled_write_means_peer_gone(us_socket_r s);
/* A running count of the bytes TCP has delivered to the peer (Linux: tcpi_bytes_acked, macOS: tcpi_txbytes).
 * Unlike the send queue's depth, it grows while a producer refills the queue as fast as the peer drains it.
 * Returns 0, or -1 if this platform or socket type keeps no such count. */
int us_socket_delivered_bytes(us_socket_r s, uint64_t *bytes);
/* Returns 1 and moves *mark forward if at least min_bytes were delivered since us_socket_delivered_bytes() read *mark. */
int us_socket_delivered_since(us_socket_r s, uint64_t *mark, uint64_t min_bytes);

void us_socket_nodelay(us_socket_r s, int enabled);
int us_socket_keepalive(us_socket_r s, int enabled, unsigned int delay);
int us_socket_keepalive_probes(us_socket_r s, unsigned int interval, unsigned int count);
/* IP type-of-service (IPv4 IP_TOS / IPv6 IPV6_TCLASS). set returns 0 or a
 * negative platform errno; get returns the value (>= 0) or a negative errno. */
int us_socket_set_tos(us_socket_r s, int tos);
int us_socket_get_tos(us_socket_r s);
void us_socket_resume(us_socket_r s);
void us_socket_pause(us_socket_r s);
#ifndef WIN32
void us_socket_read_now(us_socket_r s);
#endif

#ifdef __cplusplus
}
#endif

/* Decide what eventing system to use */
#if defined(_WIN32)
#define LIBUS_USE_IOCP
#elif defined(__APPLE__) || defined(__FreeBSD__)
#define LIBUS_USE_KQUEUE
#else
#define LIBUS_USE_EPOLL
#endif

#endif // LIBUSOCKETS_H
