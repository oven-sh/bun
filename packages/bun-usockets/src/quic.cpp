#include "quic.h"

#include "internal/internal.h"
#include "internal/fault_inject.h"
#include "crypto/root_certs_header.h"
#include "crypto/sni_tree.h"
#if defined(_WIN32) && !defined(WIN32)
/* lsquic.h gates on WIN32 (not _WIN32) to pick <vc_compat.h> over <sys/uio.h>. */
#define WIN32 1
#endif
#include "lsquic.h"
#include "lsxpack_header.h"
#include <openssl/ssl.h>
#include <openssl/x509.h>
#include <openssl/x509v3.h>

#include <errno.h>
#include <limits.h>
#include <stdlib.h>
#include <string.h>
#ifndef _WIN32
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/ip.h>
#include <arpa/inet.h>
#include <pthread.h>
#else
#include <ws2tcpip.h>
#endif

/* Zeroed, with `ext_size` bytes behind it. NULL when there is no memory. */
template <typename T> static std::unique_ptr<T> us_quic_new(size_t ext_size = 0) {
    char *p = (char *) us_malloc(sizeof(T) + ext_size);
    if (!p) return nullptr;
    memset(p + sizeof(T), 0, ext_size);
    return std::unique_ptr<T>{::new (p) T()};
}

/* Nothing was reached at these addresses, so the next lookup doesn't get them from the cache. */
using us_quic_lookup_ptr = std::unique_ptr<struct addrinfo_request,
    decltype([](struct addrinfo_request *lookup) { Bun__addrinfo_freeRequest(lookup, 1); })>;

extern "C" {

extern SSL_CTX *us_ssl_ctx_build_raw(
    struct us_bun_socket_context_options_t options,
    enum create_bun_socket_error_t *err);
extern int us_x509_verify_cert(X509_STORE_CTX *ctx, int purpose);
extern struct us_bun_verify_error_t us_ssl_socket_verify_error_from_ssl(SSL *ssl);
/* src/boringssl/lib.rs: the name check of every other TLS client. */
extern bool Bun__X509__checkServerIdentity(X509 *leaf, const char *host);

extern size_t BUN_DEFAULT_MAX_HTTP_HEADER_SIZE;

/* lsquic is built with the same width, see lsxpackDefines in scripts/build/deps/lsqpack.ts. */
static_assert(sizeof(lsxpack_strlen_t) == 4 && offsetof(struct lsxpack_header, chain_next_idx) == sizeof(char *) + 24,
    "LSXPACK_MAX_STRLEN must be UINT32_MAX");

#define US_QUIC_READ_BUF (16 * 1024)
/* A header set over max_size or max_fields fails its stream. One over this
 * multiple of either closes the connection, as in Http2Context.h, which has
 * the same floor for the size. */
#define US_QUIC_HSET_HARD_CAP_FACTOR 2
#define US_QUIC_HSET_HARD_CAP_FLOOR (16 * 1024)
/* RFC 9000 §20.1: the server refuses a new connection. */
#define US_QUIC_CONNECTION_REFUSED 0x2

/* Incoming header set: contiguous storage + index. Created before the
 * stream object exists (lsquic decodes headers ahead of on_new_stream),
 * so it lives standalone until on_read claims it via lsquic_stream_get_hset. */
struct us_quic_hset : us_allocated_t {
    us_unique_ptr<char, us_free> buf;
    unsigned int len, cap;
    struct lsxpack_header scratch;
    us_unique_ptr<struct us_quic_header_t[], us_free> headers;
    unsigned int count, hcap;
    /* Size as RFC 9114 §4.2.2 counts it, and the context's max_header_set_size. */
    size_t size, max_size;
    /* Fields decoded so far, pseudo-headers and dropped ones included. */
    size_t fields, max_fields;
    int too_large;
};

struct us_quic_driver_s : us_allocated_t {
    struct us_loop_t *loop;
    struct us_quic_driver_s *next; /* loop->data.quic_head list */
    us_quic_pass_fn pass;
    void *owner;
    std::vector<us_unique_ptr<lsquic_engine_t, lsquic_engine_destroy>> engines;
    /* An engine is on the stack. */
    int processing;
    /* The owner queued work in an engine since the last pass. */
    int pending;
    /* An engine called into the owner since us_quic_context_pass cleared this. */
    int called_owner;
    /* lsquic keeps a socket as the peer_ctx of its paths after the fd closes, so both lists are freed after the engines. */
    std::unique_ptr<us_quic_udp_t> udps;
    std::unique_ptr<us_quic_udp_t> closed_udps;
    /* Borrowed. A handshake starts with `connect_ssl_ctx`, which us_quic_udp_connect sets for its call, or else `ssl_ctx`. */
    SSL_CTX *ssl_ctx;
    SSL_CTX *connect_ssl_ctx;
    /* `processing` was cleared: the owner can do what it put off while it couldn't enter the engines. */
    void (*on_leave)(us_quic_driver_t *);
    void (*on_udp_close)(us_quic_udp_t *);
};

struct us_quic_udp_s : us_allocated_t {
    struct us_udp_socket_t *udp;
    us_quic_driver_t *driver;
    struct sockaddr_storage local;
    std::unique_ptr<struct us_quic_udp_s> next; /* driver->udps, then driver->closed_udps */
    /* Where the owner counts what this socket sent, or NULL. */
    uint64_t *packets_sent, *bytes_sent;
    /* us_quic_listen_socket_close ran while `processing` was set; us_quic_after_engine_call closes the fd. */
    int close_pending;
};

struct us_quic_socket_context_s : us_allocated_t {
    us_quic_driver_t *driver;
    lsquic_engine_t *engine;
    us_ssl_ctx_ptr ssl_ctx;
    /* serverName -> SSL_CTX*, in the tree TCP listeners use (crypto/sni_tree.h). */
    std::unique_ptr<sni_node<us_ssl_ctx_ptr>> sni;
    int closing;
    /* us_quic_socket_context_shutdown left the rest to the next pass. */
    int shutdown_pending;
    /* us_quic_listen_socket_close ran, or the last UDP fd closed under live conns, while the driver was processing. */
    int abort_pending;
    /* The last conn of a graceful drain closed while the driver was processing. */
    int release_pending;
    /* Listens with SO_REUSEPORT. */
    int shares_port;
    int is_client;
    /* lsquic only advertises es_max_header_list_size. This is what us_quic_hsi_process enforces. */
    unsigned int max_header_set_size;
    unsigned int conn_count;
    unsigned int stream_count;
    unsigned int conn_ext_size;
    unsigned int stream_ext_size;
    /* Client only: shared UDP endpoint for all outbound conns on this loop. */
    us_quic_udp_t *client_udp;
    /* Live conns, so listen_socket_close can lsquic_conn_close each one
     * before the UDP fd disappears (otherwise abrupt stop just black-holes
     * the peer until idle timeout). */
    struct us_quic_socket_s *conns;

    void (*on_hsk_done)(us_quic_socket_t *, int);
    void (*on_goaway)(us_quic_socket_t *);
    void (*on_close)(us_quic_socket_t *);
    void (*on_released)(us_quic_socket_context_t *);
    void (*on_stream_open)(us_quic_stream_t *, int);
    void (*on_stream_headers)(us_quic_stream_t *);
    void (*on_stream_data)(us_quic_stream_t *, const char *, unsigned int, int);
    void (*on_stream_writable)(us_quic_stream_t *);
    void (*on_stream_close)(us_quic_stream_t *);

    /* What peers send: not in this block, behind the functions above (us_malloc_bytes). */
    us_unique_ptr<char, us_free> read_buf;
    /* ext follows */
};

struct us_quic_socket_s : us_allocated_t {
    lsquic_conn_t *conn;
    us_quic_socket_context_t *ctx;
    struct us_quic_socket_s *next; /* ctx->conns list */
    /* Client only: per-connection cert policy. `hostname` is a copy of the
     * SNI passed to connect, so the verify callback can match it against the
     * leaf cert's SAN/CN. */
    int reject_unauthorized;
    int going_away;
    us_unique_ptr<char, us_free> hostname;
    /* ext follows */
};

struct us_quic_stream_s : us_allocated_t {
    lsquic_stream_t *stream;
    us_quic_socket_context_t *ctx;
    std::unique_ptr<struct us_quic_hset> hset;
    int fin_delivered;
    /* Set by us_quic_flush_from_on_write, cleared by on_write. */
    int flush_on_write;
    /* ext follows */
};

/* ───── process driver ─────
 *
 * lsquic_engine_process_conns is the only call that turns queued stream
 * writes into UDP packets and runs the protocol state machine. It is driven
 * from two places, neither per-write:
 *
 *   1. us_internal_loop_pre / us_internal_loop_post (loop.c) — pre flushes
 *      writes JS made before the I/O wait (timers, immediates, resolved
 *      promises); post runs once after all polls are dispatched, covering
 *      the reactive path (packets arrived → handler ran → response written).
 *   2. lsquic's time-driven state (RTO retransmit, delayed ACK, idle
 *      timeout): the min earliest_adv_tick across engines is written to
 *      loop->data.quic_next_tick_us; us_loop_run_bun_tick folds it into the
 *      epoll_pwait2 timeout. No timerfd, no scheduling syscall.
 *
 * There is no per-write kick. Http3Response writes call lsquic_stream_write
 * and return; the bytes go out at the next driver tick. Because process_conns
 * never runs from inside an Http3Response method, on_close cannot fire and
 * free the stream while a method is still touching it.
 */

/* lsquic forbids entering the engine from a callback it made. Every engine
 * call that can make callbacks sits between this pair. */
static int us_quic_driver_enter(us_quic_driver_t *d) {
    if (d->processing || d->engines.empty()) return 0;
    d->processing = 1;
    return 1;
}

static void us_quic_driver_leave(us_quic_driver_t *d) {
    d->processing = 0;
    if (d->on_leave) d->on_leave(d);
}

void us_quic_driver_process(us_quic_driver_t *d) {
    if (!us_quic_driver_enter(d)) return;
    d->pending = 0;
    for (size_t i = 0; i < d->engines.size(); i++) lsquic_engine_process_conns(d->engines[i].get());
    us_quic_driver_leave(d);
}

static void us_quic_driver_send_unsent(us_quic_driver_t *d) {
    if (!us_quic_driver_enter(d)) return;
    for (size_t i = 0; i < d->engines.size(); i++) lsquic_engine_send_unsent_packets(d->engines[i].get());
    us_quic_driver_leave(d);
}

int us_quic_driver_next_tick_us(us_quic_driver_t *d) {
    int min_diff = -1, diff;
    for (size_t i = 0; i < d->engines.size(); i++) {
        if (!lsquic_engine_earliest_adv_tick(d->engines[i].get(), &diff)) continue;
        if (diff < 0) diff = 0;
        if (min_diff < 0 || diff < min_diff) min_diff = diff;
    }
    return min_diff;
}

void us_quic_driver_set_pending(us_quic_driver_t *d) { d->pending = 1; }
int us_quic_driver_is_pending(us_quic_driver_t *d) { return d->pending; }
void us_quic_driver_set_ssl_ctx(us_quic_driver_t *d, SSL_CTX *ssl_ctx) { d->ssl_ctx = ssl_ctx; }

/* A pass can run JS that frees any driver or walks the list again, so a driver freed during a walk stays linked until the outermost walk ends. */
static void us_quic_loop_end_walk(struct us_loop_t *loop) {
    if (--loop->data.quic_walk_depth) return;
    for (us_quic_driver_t **pp = &loop->data.quic_head; *pp; ) {
        us_quic_driver_t *d = *pp;
        if (d->pass) { pp = &d->next; continue; }
        *pp = d->next;
        delete d;
    }
}

void us_quic_loop_process(struct us_loop_t *loop, enum us_quic_pass_point point) {
    int min_diff = -1;
    loop->data.quic_walk_depth++;
    for (us_quic_driver_t *d = loop->data.quic_head; d; d = d->next) {
        int diff = d->pass ? d->pass(d, point) : -1;
        if (diff >= 0 && (min_diff < 0 || diff < min_diff)) min_diff = diff;
    }
    us_quic_loop_end_walk(loop);
    /* Relative µs from now. us_loop_run_bun_tick folds this into the poll timeout. */
    loop->data.quic_next_tick_us = min_diff;
}

/* Called after the deferred-task queue drains. Only does work when a
 * stream wrote since the last process_conns; the common case is one
 * pointer walk and return. */
void us_quic_loop_flush_if_pending(struct us_loop_t *loop) {
    loop->data.quic_walk_depth++;
    for (us_quic_driver_t *d = loop->data.quic_head; d; d = d->next) {
        if (d->pass && d->pending && !d->processing) d->pass(d, US_QUIC_AFTER_MICROTASKS);
    }
    us_quic_loop_end_walk(loop);
}

us_quic_driver_t *us_quic_driver_create(struct us_loop_t *loop, us_quic_pass_fn pass, void *owner) {
    us_quic_driver_t *d = new us_quic_driver_t();
    d->loop = loop;
    d->pass = pass;
    d->owner = owner;
    d->next = loop->data.quic_head;
    loop->data.quic_head = d;
    return d;
}

void us_quic_driver_close(us_quic_driver_t *d) {
    while (d->udps) us_udp_socket_close(d->udps->udp);
    /* Out of the list first: an engine closes the connections it still has, and their callbacks must not enter it. */
    for (auto &engine : std::exchange(d->engines, {})) engine = nullptr;
    while (d->closed_udps) d->closed_udps = std::move(d->closed_udps->next);
}

void us_quic_driver_free(us_quic_driver_t *d) {
    us_quic_driver_close(d);
    d->pass = NULL;
    d->loop->data.quic_walk_depth++;
    us_quic_loop_end_walk(d->loop);
}

void *us_quic_driver_owner(us_quic_driver_t *d) { return d->owner; }

/* ───── packets out ───── */

static inline socklen_t sa_len(const struct sockaddr *sa) {
    return sa->sa_family == AF_INET6 ? sizeof(struct sockaddr_in6) : sizeof(struct sockaddr_in);
}

static int us_quic_send_one(LIBUS_SOCKET_DESCRIPTOR fd, const struct lsquic_out_spec *spec) {
#ifdef _WIN32
    /* Winsock has no sendmsg; sendto takes one buffer. iovlen is 1 for every
     * post-handshake packet; coalesced Initial+Handshake during the
     * handshake can be 2-3 iovecs but a QUIC datagram never exceeds one MTU,
     * so flatten into a small stack buffer. */
    const char *buf;
    int len;
    char flat[2048];
    if (spec->iovlen == 1) {
        buf = (const char *) spec->iov[0].iov_base;
        len = (int) spec->iov[0].iov_len;
    } else {
        size_t off = 0;
        for (size_t i = 0; i < spec->iovlen; i++) {
            if (off + spec->iov[i].iov_len > sizeof(flat)) { errno = EMSGSIZE; return -1; }
            memcpy(flat + off, spec->iov[i].iov_base, spec->iov[i].iov_len);
            off += spec->iov[i].iov_len;
        }
        buf = flat;
        len = (int) off;
    }
    int r = sendto(fd, buf, len, 0, spec->dest_sa, sa_len(spec->dest_sa));
    if (r < 0) {
        /* Keep the errnos that packets_out tells apart. EAGAIN and ENOBUFS are
         * backpressure. EMSGSIZE goes to lsquic, which retires the datagram
         * and feeds DPLPMTUD with it. */
        int wsa = WSAGetLastError();
        errno = wsa == WSAEWOULDBLOCK ? EAGAIN
              : wsa == WSAENOBUFS ? ENOBUFS
              : wsa == WSAEMSGSIZE ? EMSGSIZE
              : EIO;
        return -1;
    }
    return 1;
#else
    struct msghdr msg;
    memset(&msg, 0, sizeof(msg));
    msg.msg_name = (void *) spec->dest_sa;
    msg.msg_namelen = sa_len(spec->dest_sa);
    msg.msg_iov = spec->iov;
    msg.msg_iovlen = spec->iovlen;
    ssize_t r = 0; int unused = 0;
    if (!US_FAULT_CHECK(US_FAULT_SENDMSG, fd, r, unused)) {
        do { r = sendmsg(fd, &msg, 0); } while (r < 0 && errno == EINTR);
    }
    (void) unused;
    return r < 0 ? -1 : 1;
#endif
}

/* Backpressure: the socket send buffer (EAGAIN/EWOULDBLOCK) or the interface
 * output queue (ENOBUFS) is full. It clears on its own, so pausing the engine
 * until on_drain is the right answer. */
static inline int us_quic_send_would_block(int err) {
    return err == EAGAIN || err == EWOULDBLOCK || err == ENOBUFS;
}

#if defined(__linux__)
static int us_quic_sendmmsg(int fd, struct mmsghdr *mm, unsigned k) {
    ssize_t injected = 0; int unused = 0;
    /* The result is a message count, and the caller's loop needs it to advance.
     * An injected 0 (the "zero" action) is one datagram sent, as in us_quic_send_one. */
    if (US_FAULT_CHECK(US_FAULT_SENDMSG, fd, injected, unused)) return injected < 0 ? -1 : 1;
    (void) injected; (void) unused;
    int r;
    do { r = sendmmsg(fd, mm, k, 0); } while (r < 0 && errno == EINTR);
    return r;
}
#endif

/* A path whose local address is a sibling socket's (node:quic's preferred address) sends from that socket. */
static us_quic_udp_t *us_quic_spec_udp(const struct lsquic_out_spec *spec) {
    us_quic_udp_t *qu = (us_quic_udp_t *) spec->peer_ctx;
    size_t len = sa_len(spec->local_sa);
    if (memcmp(spec->local_sa, &qu->local, len) == 0) return qu;
    for (us_quic_driver_t *d = qu->driver->loop->data.quic_head; d; d = d->next) {
        for (us_quic_udp_t *sibling = d->udps.get(); sibling; sibling = sibling->next.get()) {
            if (memcmp(spec->local_sa, &sibling->local, len) == 0) return sibling;
        }
    }
    return qu;
}

static void us_quic_count_sent(us_quic_udp_t *qu, const struct lsquic_out_spec *specs, unsigned n) {
    if (!qu->packets_sent) return;
    *qu->packets_sent += n;
    for (unsigned i = 0; i < n; i++) {
        for (size_t j = 0; j < specs[i].iovlen; j++) *qu->bytes_sent += specs[i].iov[j].iov_len;
    }
}

/* lsquic hands back packets in batches; on Linux push them through one
 * sendmmsg() so a 32-packet flight is a single syscall. macOS's sendmsg_x
 * can't carry per-datagram addresses (which QUIC needs), so it falls back to
 * the per-packet path along with everything else non-Linux. The recv side
 * already goes through bsd_recvmmsg in loop.c.
 *
 *
 * Three outcomes reach lsquic. A full return. A short return with EAGAIN,
 * which pauses the engine until on_drain. A short return with EMSGSIZE, which
 * retires that one datagram through ci_packet_too_large and feeds DPLPMTUD.
 *
 * A datagram the kernel refuses for any other reason (EPERM from a firewall
 * rule, EACCES, ENETUNREACH, ...) is counted as sent, and so is one whose UDP
 * socket has closed. To lsquic that is a packet lost on the wire: the loss
 * timer retransmits it with backoff, and the handshake or idle timeout ends a
 * connection that never gets through. Neither remaining outcome fits:
 *   - With the errno passed through, lsquic closes the connection that owns
 *     specs[sent]. On a shared unconnected UDP socket Linux reports a pending
 *     ICMP error on the next send to *any* destination, so the error isn't
 *     attributable to that connection.
 *   - With EAGAIN, lsquic pauses the whole engine until on_drain. The socket
 *     is still writable, so on_drain fires at once, the send fails the same
 *     way, and the loop spins while every other peer on the engine waits. */
static int us_quic_packets_out(void *out_ctx, const struct lsquic_out_spec *specs, unsigned n) {
    (void) out_ctx;
    unsigned sent = 0;

#if defined(__linux__)
    enum { BATCH = 64 };
    struct mmsghdr mm[BATCH];
    while (sent < n) {
        us_quic_udp_t *qu = us_quic_spec_udp(&specs[sent]);
        if (!qu->udp) { sent++; continue; }
        int fd = us_poll_fd((struct us_poll_t *) qu->udp);
        unsigned k = 0;
        while (k < BATCH && sent + k < n && us_quic_spec_udp(&specs[sent + k]) == qu) {
            const struct lsquic_out_spec *sp = &specs[sent + k];
            memset(&mm[k], 0, sizeof(mm[k]));
            mm[k].msg_hdr.msg_name = (void *) sp->dest_sa;
            mm[k].msg_hdr.msg_namelen = sa_len(sp->dest_sa);
            mm[k].msg_hdr.msg_iov = sp->iov;
            mm[k].msg_hdr.msg_iovlen = sp->iovlen;
            k++;
        }
        int r = us_quic_sendmmsg(fd, mm, k);
        /* sendmmsg(2) BUGS: on a short return the error code is lost and the
         * caller is expected to retry starting at the first failed message.
         * udp(7): an unconnected socket surfaces async ICMP from an earlier
         * datagram on the next send — on the shared client socket that means
         * a packet to a live peer can fail mid-batch with an error that
         * belongs to a prior dead peer. So loop instead of breaking; r >= 1
         * here so `sent` advances and the retry's first message either
         * consumes the stale error (returns -1, handled below) or succeeds.
         * The r < 0 path gets one retry for the same reason: the failing
         * read cleared sk_err, so the retry sends cleanly unless the error
         * is the datagram's own. EMSGSIZE always is, so it skips the retry. */
        if (r < 0 && !us_quic_send_would_block(errno) && errno != EMSGSIZE)
            r = us_quic_sendmmsg(fd, mm, k);
        if (r < 0) {
            if (us_quic_send_would_block(errno) || errno == EMSGSIZE) break;
            r = 1; /* mm[0] is dropped */
        }
        us_quic_count_sent(qu, &specs[sent], (unsigned) r);
        sent += (unsigned) r;
    }
#else
    for (; sent < n; sent++) {
        us_quic_udp_t *qu = us_quic_spec_udp(&specs[sent]);
        if (!qu->udp) continue;
        LIBUS_SOCKET_DESCRIPTOR fd = us_poll_fd((struct us_poll_t *) qu->udp);
        if (us_quic_send_one(fd, &specs[sent]) < 0) {
            int stop = us_quic_send_would_block(errno) || errno == EMSGSIZE;
            /* One retry, as above. If it fails the same way, specs[sent] is dropped. */
            if (!stop && us_quic_send_one(fd, &specs[sent]) < 0)
                stop = us_quic_send_would_block(errno) || errno == EMSGSIZE;
            if (stop) break;
        }
        us_quic_count_sent(qu, &specs[sent], 1);
    }
#endif

    /* EMSGSIZE goes to lsquic as it is. Everything else that stops the loop is
     * backpressure: report EAGAIN, so the engine pauses and resumes from
     * on_drain → send_unsent_packets. */
    if (sent < n && errno != EMSGSIZE) {
        errno = EAGAIN;
        us_quic_udp_t *qu = us_quic_spec_udp(&specs[sent]);
        us_poll_change((struct us_poll_t *) qu->udp, qu->driver->loop,
            LIBUS_SOCKET_READABLE | LIBUS_SOCKET_WRITABLE);
    }
    return (int) sent;
}

/* ───── UDP callbacks ───── */

/* A long header (RFC 8999, 5.1) with a destination CID that the engine doesn't know. */
static int us_quic_starts_new_conn(us_quic_socket_context_t *ctx, const unsigned char *packet, int len) {
    if (len < 6 || !(packet[0] & 0x80) || len < 6 + packet[5]) return 0;
    return !lsquic_engine_cid_in_use(ctx->engine, packet + 6, packet[5]);
}

static void us_quic_udp_on_data(struct us_udp_socket_t *u, void *recvbuf, int npackets) {
    us_quic_udp_t *ls = (us_quic_udp_t *) us_udp_socket_user(u);
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) ls->driver->owner;
    for (int i = 0; i < npackets; i++) {
        char *payload = us_udp_packet_buffer_payload((struct us_udp_packet_buffer_t *) recvbuf, i);
        int len = us_udp_packet_buffer_payload_length((struct us_udp_packet_buffer_t *) recvbuf, i);
        struct sockaddr *peer = (struct sockaddr *) us_udp_packet_buffer_peer((struct us_udp_packet_buffer_t *) recvbuf, i);
        /* A refusal is final, but a retransmit reaches another listener once this one has closed. */
        if (ctx->closing && ctx->shares_port && us_quic_starts_new_conn(ctx, (unsigned char *) payload, len)) continue;
        lsquic_engine_packet_in(ctx->engine, (unsigned char *) payload, (size_t) len,
            (struct sockaddr *) &ls->local, peer, ls, 0);
    }
    /* Don't process here — let loop_post run a single process_conns after
     * every poll has been dispatched so all of this iteration's writes go
     * out in one sendmmsg batch instead of one per recvmmsg burst. */
}

static void us_quic_udp_on_drain(struct us_udp_socket_t *u) {
    us_quic_driver_t *d = ((us_quic_udp_t *) us_udp_socket_user(u))->driver;
    us_quic_driver_send_unsent(d);
    d->pending = 1;
}

static void us_quic_udp_on_close(struct us_udp_socket_t *u) {
    us_quic_udp_t *qu = (us_quic_udp_t *) us_udp_socket_user(u);
    us_quic_driver_t *d = qu->driver;
    qu->udp = NULL;
    auto *pp = &d->udps;
    while (pp->get() != qu) pp = &(*pp)->next;
    auto closed = std::exchange(*pp, std::move(qu->next));
    closed->next = std::move(d->closed_udps);
    d->closed_udps = std::move(closed);
    if (d->on_udp_close) d->on_udp_close(qu);
}

/* A cooled-down engine drops the first packet of a new conn with no reply, so
 * this only runs when the UDP fds close in the same call. It takes the
 * handshakes in flight out of the engine. The engine must be off the stack. */
static void us_quic_cooldown_and_flush(us_quic_socket_context_t *ctx) {
    lsquic_engine_cooldown(ctx->engine);
    us_quic_driver_process(ctx->driver);
    us_quic_driver_send_unsent(ctx->driver);
}

/* Closes every conn right away. The engine must be off the stack. cooldown skips a conn that's going away, so abort each one first. */
static void us_quic_abort_conns(us_quic_socket_context_t *ctx) {
    for (us_quic_socket_t *qs = ctx->conns; qs; qs = qs->next) {
        if (qs->conn) lsquic_conn_abort(qs->conn);
    }
    us_quic_cooldown_and_flush(ctx);
}

/* The end of a graceful drain: no conn is left. The engine must be off the stack. */
static void us_quic_release_udps(us_quic_socket_context_t *ctx) {
    us_quic_cooldown_and_flush(ctx);
    while (ctx->driver->udps) us_udp_socket_close(ctx->driver->udps->udp);
}

int us_quic_socket_context_is_released(us_quic_socket_context_t *ctx) {
    return !ctx->driver->udps && ctx->conn_count == 0;
}

/* The last UDP fd and the last conn can go in either order. A drain closes the
 * fd with the last conn. us_quic_release_pending_port and the loop's close on a
 * socket error take the fd from under live conns. Both ends call this. */
static void us_quic_report_if_released(us_quic_socket_context_t *ctx) {
    if (ctx->on_released && us_quic_socket_context_is_released(ctx)) ctx->on_released(ctx);
}

static void us_quic_context_on_udp_close(us_quic_udp_t *ls) {
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) ls->driver->owner;
    if (ctx->client_udp == ls) ctx->client_udp = NULL;
    /* Conns with no UDP fd left can't reach their peers, and the owner is
     * waiting for the release. Close them now, or when the engine leaves. */
    if (ctx->on_released && !ctx->driver->udps && ctx->conn_count) {
        if (ctx->driver->processing) ctx->abort_pending = 1;
        else us_quic_abort_conns(ctx);
        return;
    }
    us_quic_report_if_released(ctx);
}

/* ───── SSL ───── */

static SSL_CTX *us_quic_get_ssl_ctx(void *peer_ctx, const struct sockaddr *local) {
    (void) local;
    us_quic_driver_t *d = ((us_quic_udp_t *) peer_ctx)->driver;
    return d->connect_ssl_ctx ? d->connect_ssl_ctx : d->ssl_ctx;
}

static SSL_CTX *us_quic_lookup_cert(void *cert_ctx, const struct sockaddr *local, const char *sni) {
    (void) local;
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) cert_ctx;
    const us_ssl_ctx_ptr *match = sni && ctx->sni ? ctx->sni->find(sni) : NULL;
    return match ? match->get() : ctx->ssl_ctx.get();
}

static int us_quic_alpn_select(SSL *ssl, const unsigned char **out, unsigned char *outlen,
                               const unsigned char *in, unsigned int inlen, void *arg) {
    (void) ssl; (void) arg;
    /* Walk the client's ALPN list (1-byte length-prefixed entries) and pick
     * the first h3 variant. lsquic only speaks h3/h3-29/h3-27 in HTTP mode. */
    for (unsigned int i = 0; i + 1 <= inlen; ) {
        unsigned int n = in[i];
        if (i + 1 + n > inlen) break;
        const unsigned char *p = in + i + 1;
        if ((n == 2 && p[0] == 'h' && p[1] == '3') ||
            (n >= 3 && p[0] == 'h' && p[1] == '3' && p[2] == '-')) {
            *out = p;
            *outlen = (unsigned char) n;
            return SSL_TLSEXT_ERR_OK;
        }
        i += 1 + n;
    }
    return SSL_TLSEXT_ERR_ALERT_FATAL;
}

/* ───── header-set interface ───── */

static size_t us_quic_hset_hard_cap(const struct us_quic_hset *h) {
    size_t cap = US_QUIC_HSET_HARD_CAP_FACTOR * h->max_size;
    return cap > US_QUIC_HSET_HARD_CAP_FLOOR ? cap : US_QUIC_HSET_HARD_CAP_FLOOR;
}

static void *us_quic_hsi_create(void *hsi_ctx, lsquic_stream_t *s, int is_push) {
    (void) s; (void) is_push;
    auto h = us_quic_new<struct us_quic_hset>();
    if (!h) return NULL;
    h->max_size = ((us_quic_socket_context_t *) hsi_ctx)->max_header_set_size;
    /* Only max_size bounds the fields of a response, as in the HTTP/2 client. */
    h->max_fields = ((us_quic_socket_context_t *) hsi_ctx)->is_client ? h->max_size : US_QUIC_MAX_REQUEST_FIELDS;
    return h.release();
}

static struct lsxpack_header *us_quic_hsi_prepare(void *hset_p, struct lsxpack_header *hdr, size_t space) {
    struct us_quic_hset *h = (struct us_quic_hset *) hset_p;
    /* `space` covers the bytes lsqpack has in hand (patches/lsqpack/decode-room-for-bytes-in-hand.patch),
     * so the buffer grows with what the peer has sent. It is an estimate and can exceed what they decode to. */
    size_t need = h->len + space, hard_cap = us_quic_hset_hard_cap(h);
    if (need > hard_cap) return NULL;
    if (need > h->cap) {
        size_t ncap = h->cap ? h->cap : 512;
        while (ncap < need) ncap *= 2;
        if (!us_grow_bytes(h->buf, ncap)) return NULL;
        h->cap = (unsigned int) ncap;
    }
    /* The whole buffer, so that lsqpack doesn't come back for every few bytes. */
    size_t room = (h->cap < hard_cap ? h->cap : hard_cap) - h->len;
    if (hdr == NULL) {
        hdr = &h->scratch;
        /* Offsets count from this field's start: lsxpack asserts that they fit lsxpack_strlen_t. */
        lsxpack_header_prepare_decode(hdr, h->buf.get() + h->len, 0, room);
    } else {
        /* Resize: lsqpack already wrote part of name/value into the previous
         * buffer; only the storage may move. Preserve offsets, repoint buf,
         * and report the larger window via val_len. */
        hdr->buf = h->buf.get() + h->len;
        hdr->val_len = (lsxpack_strlen_t) room;
    }
    return hdr;
}

static int us_quic_hsi_process(void *hset_p, struct lsxpack_header *hdr) {
    struct us_quic_hset *h = (struct us_quic_hset *) hset_p;
    if (hdr == NULL) return 0; /* end of headers */
    h->size += (size_t) hdr->name_len + hdr->val_len + 32;
    h->fields++;
    if (h->size > h->max_size || h->fields > h->max_fields) {
        /* Drop the field but let lsqpack finish the block, so that it still
         * acknowledges the block and the connection stays usable. */
        h->too_large = 1;
        return h->size > us_quic_hset_hard_cap(h) ||
            h->fields > US_QUIC_HSET_HARD_CAP_FACTOR * h->max_fields ? -1 : 0;
    }
    if (h->count == h->hcap) {
        unsigned int ncap = h->hcap ? h->hcap * 2 : 16;
        if (!us_grow(h->headers, ncap * sizeof(struct us_quic_header_t))) return -1;
        h->hcap = ncap;
    }
    /* RFC 9110 §5.5: a field value has no leading or trailing OWS (SP / HTAB),
     * and a parser excludes it. The HTTP/1 parser does; QPACK delivers the
     * value length-prefixed, so the OWS arrives as part of it. :method, :path
     * and :scheme are URI components, not field values, and stay as sent.
     * :authority is trimmed because the request exposes it as the Host field. */
    const char *name = lsxpack_header_get_name(hdr);
    unsigned int val_offset = h->len + hdr->val_offset, val_len = hdr->val_len;
    int is_pseudo = hdr->name_len > 0 && name[0] == ':';
    if (!is_pseudo || (hdr->name_len == 10 && memcmp(name, ":authority", 10) == 0)) {
        const char *val = lsxpack_header_get_value(hdr);
        while (val_len > 0 && (val[0] == ' ' || val[0] == '\t')) { val++; val_offset++; val_len--; }
        while (val_len > 0 && (val[val_len - 1] == ' ' || val[val_len - 1] == '\t')) val_len--;
    }
    /* lsxpack wrote name+value into h->buf at h->len; record offsets, then
     * advance len so the next header lands after this one. We store offsets
     * (cast to pointer-sized) and resolve them after the buffer stops moving. */
    h->headers[h->count].name = (const char *)(uintptr_t) (h->len + hdr->name_offset);
    h->headers[h->count].name_len = hdr->name_len;
    h->headers[h->count].value = (const char *)(uintptr_t) val_offset;
    h->headers[h->count].value_len = val_len;
    h->headers[h->count].qpack_index = -1;
    h->count++;
    h->len += (unsigned int) hdr->val_offset + hdr->val_len + hdr->dec_overhead;
    return 0;
}

static void us_quic_hset_finalize(struct us_quic_hset *h) {
    for (unsigned int i = 0; i < h->count; i++) {
        h->headers[i].name = h->buf.get() + (uintptr_t) h->headers[i].name;
        h->headers[i].value = h->buf.get() + (uintptr_t) h->headers[i].value;
    }
}

static void us_quic_hsi_discard(void *hset_p) {
    delete (struct us_quic_hset *) hset_p;
}

/* ───── stream interface ───── */

static int us_quic_server_peer_verified(us_quic_socket_context_t *ctx, lsquic_conn_t *conn) {
    SSL *ssl = lsquic_conn_get_ssl(conn);
    int enforce = us_ssl_ctx_reject_unauthorized(ctx->ssl_ctx.get()) ||
        (ssl && us_ssl_ctx_reject_unauthorized(SSL_get_SSL_CTX(ssl)));
    if (!enforce) return 1;
    if (!ssl) return 0;
    return us_ssl_socket_verify_error_from_ssl(ssl).error == 0;
}

/* A draining listener still owns its UDP port, so the kernel can't refuse a
 * new conn for it. This answers the first packet with CONNECTION_REFUSED,
 * before any TLS work. lsquic only makes mini conns on a server engine. */
static lsquic_conn_ctx_t *us_quic_on_new_mini_conn(void *if_ctx, lsquic_conn_t *conn) {
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) if_ctx;
    if (ctx->closing) lsquic_conn_abort_error(conn, 0, US_QUIC_CONNECTION_REFUSED, NULL);
    return NULL;
}

static lsquic_conn_ctx_t *us_quic_on_new_conn(void *if_ctx, lsquic_conn_t *conn) {
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) if_ctx;
    if (ctx->closing) {
        /* Its handshake was in flight at stop(). lsquic_conn_close would send NO_ERROR, which reads as a clean close. */
        lsquic_conn_abort_error(conn, 0, US_QUIC_CONNECTION_REFUSED, NULL);
        return NULL;
    }
    if (!ctx->is_client && !us_quic_server_peer_verified(ctx, conn)) {
        lsquic_conn_close(conn);
        return NULL;
    }
    auto qs = us_quic_new<us_quic_socket_t>(ctx->conn_ext_size);
    if (!qs) return NULL;
    qs->conn = conn;
    qs->ctx = ctx;
    /* QUIC connections share one UDP fd, so they aren't real polls. Count
     * each as a virtual poll so the loop stays alive while conns are open —
     * the same invariant H1 gets from each TCP socket being a us_poll_t. */
    ctx->driver->loop->num_polls++;
    ctx->conn_count++;
    qs->next = ctx->conns;
    ctx->conns = qs.get();
    return (lsquic_conn_ctx_t *) qs.release();
}

static void us_quic_on_conn_closed(lsquic_conn_t *conn) {
    std::unique_ptr<us_quic_socket_t> qs{(us_quic_socket_t *) lsquic_conn_get_ctx(conn)};
    if (!qs) return;
    us_quic_socket_context_t *ctx = qs->ctx;
    ctx->driver->called_owner = 1;
    if (ctx->on_close) ctx->on_close(qs.get());
    lsquic_conn_set_ctx(conn, NULL);
    for (us_quic_socket_t **pp = &ctx->conns; *pp; pp = &(*pp)->next) {
        if (*pp == qs.get()) { *pp = qs->next; break; }
    }
    ctx->driver->loop->num_polls--;
    ctx->conn_count--;
    if (ctx->conn_count == 0) {
        if (ctx->closing && ctx->driver->udps) {
            /* The graceful drain ends here. Release the UDP fd, the only thing
             * left holding the loop. us_quic_udp_on_close reports the release. */
            if (ctx->driver->processing) ctx->release_pending = 1;
            else while (ctx->driver->udps) us_udp_socket_close(ctx->driver->udps->udp);
        } else {
            us_quic_report_if_released(ctx);
        }
    }
}

static void us_quic_on_hsk_done(lsquic_conn_t *conn, enum lsquic_hsk_status st) {
    us_quic_socket_t *qs = (us_quic_socket_t *) lsquic_conn_get_ctx(conn);
    if (!qs || !qs->ctx->on_hsk_done) return;
    qs->ctx->driver->called_owner = 1;
    qs->ctx->on_hsk_done(qs, st == LSQ_HSK_OK || st == LSQ_HSK_RESUMED_OK);
}

static void us_quic_on_goaway_received(lsquic_conn_t *conn) {
    us_quic_socket_t *qs = (us_quic_socket_t *) lsquic_conn_get_ctx(conn);
    if (!qs) return;
    qs->going_away = 1;
    qs->ctx->driver->called_owner = 1;
    if (qs->ctx->on_goaway) qs->ctx->on_goaway(qs);
}

static lsquic_stream_ctx_t *us_quic_on_new_stream(void *if_ctx, lsquic_stream_t *stream) {
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) if_ctx;
    if (stream == NULL) return NULL; /* going-away */
    auto s = us_quic_new<us_quic_stream_t>(ctx->stream_ext_size);
    if (!s) { lsquic_stream_close(stream); return NULL; }
    s->stream = stream;
    s->ctx = ctx;
    ctx->stream_count++;
    ctx->driver->called_owner = 1;
    if (ctx->on_stream_open) ctx->on_stream_open(s.get(), ctx->is_client);
    lsquic_stream_wantread(stream, 1);
    return (lsquic_stream_ctx_t *) s.release();
}

/* Hands the next header block lsquic has decoded to on_stream_headers.
 * Returns 1 for a block, 0 for none, -1 if on_stream_headers closed the stream. */
static int us_quic_deliver_hset(lsquic_stream_t *stream, us_quic_stream_t *s) {
    std::unique_ptr<struct us_quic_hset> hset{(struct us_quic_hset *) lsquic_stream_get_hset(stream)};
    if (!hset) return 0;
    us_quic_hset_finalize(hset.get());
    s->hset = std::move(hset);
    if (s->ctx->on_stream_headers) s->ctx->on_stream_headers(s);
    return s->stream ? 1 : -1;
}

static void us_quic_on_read(lsquic_stream_t *stream, lsquic_stream_ctx_t *h) {
    us_quic_stream_t *s = (us_quic_stream_t *) h;
    us_quic_socket_context_t *ctx = s->ctx;
    ctx->driver->called_owner = 1;

    ssize_t r;
    int delivered;
    do {
        /* lsquic queues each HEADERS block (1xx, the final response, trailers). Until it's claimed, a read fails and sets no errno. */
        if ((delivered = us_quic_deliver_hset(stream, s)) < 0) return;
        r = lsquic_stream_read(stream, ctx->read_buf.get(), US_QUIC_READ_BUF);
        if (r > 0 && ctx->on_stream_data)
            ctx->on_stream_data(s, ctx->read_buf.get(), (unsigned int) r, 0);
        if (!s->stream) return;
    } while (r > 0 || delivered);
    if (r == 0 && !s->fin_delivered) {
        /* lsquic returns 0 even if this read decoded one more header block. */
        while ((delivered = us_quic_deliver_hset(stream, s)) > 0) {}
        if (delivered < 0) return;
        s->fin_delivered = 1;
        lsquic_stream_wantread(stream, 0);
        lsquic_stream_shutdown(stream, 0);
        if (ctx->on_stream_data) ctx->on_stream_data(s, ctx->read_buf.get(), 0, 1);
    } else if (r < 0 && errno == ECONNRESET) {
        /* lsquic resets a request above the id of a GOAWAY without on_reset,
         * and calls on_read on every tick until the stream is closed. */
        lsquic_stream_close(stream);
    } else if (r < 0 && errno == EBADMSG && !us_quic_stream_connection_failed(s)) {
        /* No frame error, which closes the connection: there's no header block where one belongs (RFC 9114 §4.1). lsquic calls on_read on every tick for this too. */
        us_quic_stream_reset(s, US_QUIC_H3_MESSAGE_ERROR);
    }
}

static void us_quic_on_write(lsquic_stream_t *stream, lsquic_stream_ctx_t *h) {
    us_quic_stream_t *s = (us_quic_stream_t *) h;
    lsquic_stream_wantwrite(stream, 0);
    /* Taken before the callback: a block that on_stream_writable sends (the
     * client's request) is for the next on_write, see the helper. */
    int flush = s->flush_on_write;
    s->flush_on_write = 0;
    s->ctx->driver->called_owner = 1;
    if (s->ctx->on_stream_writable) s->ctx->on_stream_writable(s);
    /* Last, so that it also covers what on_stream_writable wrote. */
    if (flush) lsquic_stream_flush(stream);
}

static void us_quic_on_close(lsquic_stream_t *stream, lsquic_stream_ctx_t *h) {
    (void) stream;
    std::unique_ptr<us_quic_stream_t> s{(us_quic_stream_t *) h};
    if (!s) return;
    s->ctx->stream_count--;
    s->ctx->driver->called_owner = 1;
    if (s->ctx->on_stream_close) s->ctx->on_stream_close(s.get());
    s->stream = NULL;
}

static void us_quic_on_reset(lsquic_stream_t *stream, lsquic_stream_ctx_t *h, int how) {
    /* how=0 → peer sent RESET_STREAM (our read half is gone): nothing left
     *         to deliver, close so on_stream_close fires.
     * how=1 → peer sent STOP_SENDING (wants us to abort our write half):
     *         lsquic already queues RESET_STREAM for our send side; the
     *         read half stays open so the response/request that arrived
     *         alongside STOP_SENDING is still delivered. Closing here
     *         would drop it. H3_REQUEST_REJECTED comes with no response. */
    if (h && stream && (how == 0 || lsquic_stream_get_error_code(stream) == US_QUIC_H3_REQUEST_REJECTED))
        lsquic_stream_close(stream);
}

/* ───── public API ───── */

static const struct lsquic_stream_if us_quic_stream_if = {
    .on_new_conn = us_quic_on_new_conn,
    .on_goaway_received = us_quic_on_goaway_received,
    .on_conn_closed = us_quic_on_conn_closed,
    .on_new_stream = us_quic_on_new_stream,
    .on_read = us_quic_on_read,
    .on_write = us_quic_on_write,
    .on_close = us_quic_on_close,
    .on_hsk_done = us_quic_on_hsk_done,
    .on_reset = us_quic_on_reset,
    .on_new_mini_conn = us_quic_on_new_mini_conn,
};

static const struct lsquic_hset_if us_quic_hset_if = {
    .hsi_create_header_set = us_quic_hsi_create,
    .hsi_prepare_decode = us_quic_hsi_prepare,
    .hsi_process_header = us_quic_hsi_process,
    .hsi_discard_header_set = us_quic_hsi_discard,
};

#ifdef BUN_DEBUG
#include <stdio.h>
static int us_quic_log_buf(void *ctx, const char *buf, size_t len) {
    (void) ctx;
    fwrite(buf, 1, len, stderr);
    fputc('\n', stderr);
    return 0;
}
static const struct lsquic_logger_if us_quic_logger = { us_quic_log_buf };
#endif

/* lsquic_global_init() isn't idempotent: each call allocates a new SSL ex_data
 * index, and a session that stored itself at the old index fails its handshake. */
static int us_quic_global_init_result = -1;
static void us_quic_global_init_once(void) {
    us_quic_global_init_result = lsquic_global_init(LSQUIC_GLOBAL_SERVER | LSQUIC_GLOBAL_CLIENT);
#ifdef BUN_DEBUG
    if (getenv("BUN_DEBUG_lsquic")) {
        lsquic_logger_init(&us_quic_logger, NULL, LLTS_HHMMSSUS);
        lsquic_set_log_level("debug");
    }
#endif
}

#ifdef _WIN32
static INIT_ONCE us_quic_global_once = INIT_ONCE_STATIC_INIT;
static BOOL CALLBACK us_quic_global_init_once_win(PINIT_ONCE o, PVOID p, PVOID *c) {
    (void) o; (void) p; (void) c;
    us_quic_global_init_once();
    return TRUE;
}
#else
static pthread_once_t us_quic_global_once = PTHREAD_ONCE_INIT;
#endif

static int us_quic_global_init(void) {
#ifdef _WIN32
    InitOnceExecuteOnce(&us_quic_global_once, us_quic_global_init_once_win, NULL, NULL);
#else
    pthread_once(&us_quic_global_once, us_quic_global_init_once);
#endif
    return us_quic_global_init_result;
}

lsquic_engine_t *us_quic_driver_add_engine(us_quic_driver_t *d, unsigned flags,
    const struct lsquic_engine_settings *settings,
    const struct lsquic_stream_if *stream_if, void *stream_if_ctx,
    const struct lsquic_hset_if *hset_if, void *hset_ctx,
    SSL_CTX *(*lookup_cert)(void *, const struct sockaddr *, const char *), void *lookup_cert_ctx)
{
    if (us_quic_global_init() != 0) return NULL;

    struct lsquic_engine_settings ours = *settings;
    /* us_quic_packets_out sets no ECN bits, and every lsquic_engine_packet_in call passes 0 for them. */
    ours.es_ecn = 0;
    /* lsquic then parses nothing past an unclaimed header block. A client's default of 2 lets data arrive ahead of the block before it. */
    ours.es_max_header_sets = 1;

    struct lsquic_engine_api api;
    memset(&api, 0, sizeof(api));
    api.ea_settings = &ours;
    api.ea_stream_if = stream_if;
    api.ea_stream_if_ctx = stream_if_ctx;
    api.ea_packets_out = us_quic_packets_out;
    api.ea_get_ssl_ctx = us_quic_get_ssl_ctx;
    api.ea_lookup_cert = lookup_cert;
    api.ea_cert_lu_ctx = lookup_cert_ctx;
    api.ea_hsi_if = hset_if;
    api.ea_hsi_ctx = hset_ctx;

    lsquic_engine_t *engine = lsquic_engine_new(flags, &api);
    if (engine) d->engines.emplace_back(engine);
    return engine;
}

void us_quic_driver_remove_engine(us_quic_driver_t *d, lsquic_engine_t *engine) {
    size_t i = 0;
    while (d->engines[i].get() != engine) i++;
    std::swap(d->engines[i], d->engines.back());
    auto removed = std::move(d->engines.back());
    d->engines.pop_back();
}

static void us_quic_after_engine_call(us_quic_driver_t *d);

static int us_quic_context_pass(us_quic_driver_t *d, enum us_quic_pass_point point) {
    d->called_owner = 0;
    us_quic_driver_process(d);
    return point == US_QUIC_BEFORE_POLL && d->called_owner ? 0 : us_quic_driver_next_tick_us(d);
}

static us_quic_socket_context_t *us_quic_context_create(struct us_loop_t *loop, us_ssl_ctx_ptr ssl,
    unsigned int ext_size, unsigned flags, const struct lsquic_engine_settings *settings)
{
    auto ctx = us_quic_new<us_quic_socket_context_t>(ext_size);
    if (!ctx) return NULL;
    ctx->read_buf.reset((char *) us_malloc_bytes(US_QUIC_READ_BUF));
    if (!ctx->read_buf) return NULL;
    us_quic_driver_t *d = us_quic_driver_create(loop, us_quic_context_pass, ctx.get());
    d->ssl_ctx = ssl.get();
    d->on_leave = us_quic_after_engine_call;
    d->on_udp_close = us_quic_context_on_udp_close;
    ctx->driver = d;
    ctx->ssl_ctx = std::move(ssl);
    ctx->is_client = !(flags & LSENG_SERVER);
    ctx->max_header_set_size = settings->es_max_header_list_size;
    ctx->engine = us_quic_driver_add_engine(d, flags, settings, &us_quic_stream_if, ctx.get(),
        &us_quic_hset_if, ctx.get(), ctx->is_client ? NULL : us_quic_lookup_cert, ctx.get());
    if (ctx->engine) return ctx.release();
    us_quic_driver_free(d);
    return NULL;
}

static void us_quic_prepare_ssl_ctx(SSL_CTX *ssl) {
    SSL_CTX_set_min_proto_version(ssl, TLS1_3_VERSION);
    SSL_CTX_set_max_proto_version(ssl, TLS1_3_VERSION);
    SSL_CTX_set_alpn_select_cb(ssl, us_quic_alpn_select, NULL);
    SSL_CTX_set_early_data_enabled(ssl, 0);
    us_ssl_ctx_set_own_session_id_context(ssl);
}

us_quic_socket_context_t *us_create_quic_socket_context(
    struct us_loop_t *loop, struct us_bun_socket_context_options_t options,
    unsigned int ext_size, unsigned int idle_timeout_s)
{
    enum create_bun_socket_error_t ssl_err = CREATE_BUN_SOCKET_ERROR_NONE;
    us_ssl_ctx_ptr ssl{us_ssl_ctx_build_raw(options, &ssl_err)};
    if (!ssl) return NULL;
    us_quic_prepare_ssl_ctx(ssl.get());

    struct lsquic_engine_settings settings;
    lsquic_engine_init_settings(&settings, LSENG_HTTP_SERVER);
    settings.es_versions = LSQUIC_DF_VERSIONS & LSQUIC_IETF_VERSIONS;
    /* Same value as Http2Context::maxHeaderListSize. */
    size_t max_header_size = BUN_DEFAULT_MAX_HTTP_HEADER_SIZE ? BUN_DEFAULT_MAX_HTTP_HEADER_SIZE : 64 * 1024;
    settings.es_max_header_list_size = max_header_size > 0xffffff ? 0xffffff : (unsigned) max_header_size;
    settings.es_init_max_streams_bidi = 100;
    /* Static-table-only response encoding: skips the per-header dynamic
     * table search (lsqpack_enc_encode + XXH32 + header_out_dynamic_entry
     * were ~8% of a hello-world profile). Clients still get correct
     * responses; the wire is a few bytes larger per uncommon header. */
    settings.es_qpack_enc_max_size = 0;
    settings.es_qpack_enc_max_blocked = 0;
    /* We never set per-stream priority; with this off, lsquic skips the RFC
     * 9218 scheduler and the patched determine_bpt short-circuits the O(N)
     * stream-hash walk on every write. */
    settings.es_ext_http_prio = 0;
    /* 0 is no timeout, for lsquic too. */
    settings.es_idle_timeout = idle_timeout_s > 600 ? 600 : idle_timeout_s;
    /* lsquic's other idle timeout, which PINGs don't extend, is 60 seconds. */
    if (!settings.es_idle_timeout || settings.es_idle_timeout > settings.es_noprogress_timeout)
        settings.es_noprogress_timeout = settings.es_idle_timeout;

    return us_quic_context_create(loop, std::move(ssl), ext_size, LSENG_HTTP_SERVER, &settings);
}

int us_quic_socket_context_add_server_name(us_quic_socket_context_t *ctx,
    const char *hostname, struct us_bun_socket_context_options_t options)
{
    enum create_bun_socket_error_t ssl_err = CREATE_BUN_SOCKET_ERROR_NONE;
    us_ssl_ctx_ptr ssl{us_ssl_ctx_build_raw(options, &ssl_err)};
    if (!ssl) return -1;
    us_quic_prepare_ssl_ctx(ssl.get());
    SSL_CTX_set_verify(ssl.get(), SSL_CTX_get_verify_mode(ssl.get()) | SSL_CTX_get_verify_mode(ctx->ssl_ctx.get()),
        SSL_CTX_get_verify_callback(ssl.get()));
    if (!ctx->sni) ctx->sni = std::make_unique<sni_node<us_ssl_ctx_ptr>>();
    ctx->sni->add(hostname, std::move(ssl));
    return 0;
}

static void us_quic_socket_context_finish_shutdown(us_quic_socket_context_t *ctx) {
    /* Nothing to drain — release the UDP fd now so the loop can exit. */
    if (ctx->conn_count == 0) {
        us_quic_release_udps(ctx);
        return;
    }
    /* GOAWAY every conn and flush; loop_post keeps ticking so in-flight
     * streams drain. us_quic_on_new_mini_conn refuses new conns while closing
     * (on a shared port us_quic_udp_on_data drops them first), and
     * us_quic_on_new_conn one whose handshake was in flight. A conn with
     * no open request closes in this pass, see us_quic_on_conn_closed. */
    for (us_quic_socket_t *qs = ctx->conns; qs; qs = qs->next) {
        if (qs->conn) lsquic_conn_going_away(qs->conn);
    }
    us_quic_driver_send_unsent(ctx->driver);
    us_quic_driver_process(ctx->driver);
}

void us_quic_socket_context_shutdown(us_quic_socket_context_t *ctx) {
    if (!ctx || ctx->closing) return;
    ctx->closing = 1;
    /* A pass calls the handlers of the open streams. With none open, the port is free when this returns. */
    if (ctx->driver->processing || ctx->stream_count) {
        ctx->shutdown_pending = 1;
        ctx->driver->pending = 1;
        return;
    }
    us_quic_socket_context_finish_shutdown(ctx);
}

void us_quic_socket_context_free(us_quic_socket_context_t *ctx) {
    if (!ctx) return;
    ctx->closing = 1;
    /* The owner goes away with the context, so the teardown below must not call into it. */
    ctx->on_released = NULL;
    us_quic_driver_free(ctx->driver);
    delete ctx;
}

void *us_quic_socket_context_ext(us_quic_socket_context_t *ctx) { return ctx + 1; }
struct us_loop_t *us_quic_socket_context_loop(us_quic_socket_context_t *ctx) { return ctx->driver->loop; }

/* RFC 9000 §14: QUIC packets must not be IP-fragmented. _PROBE (vs _DO) sets
 * DF but ignores the kernel's cached path-MTU, so lsquic's own DPLPMTUD owns
 * the probing. The device MTU still bounds the datagram: a probe above it
 * fails with EMSGSIZE, which packets_out passes to lsquic. Set both v4 and
 * v6 since the dual-stack client socket carries v4-mapped traffic. Mirrors
 * lsquic's reference setup in bin/test_common.c. */
static void us_quic_set_dontfrag(struct us_udp_socket_t *udp) {
    LIBUS_SOCKET_DESCRIPTOR fd = us_poll_fd((struct us_poll_t *) udp);
    int on;
    /* Test _WIN32 first: ws2ipdef.h defines IP_MTU_DISCOVER/IP_PMTUDISC_PROBE
     * so the Linux arm would otherwise be selected, but on Windows that option
     * is per-destination and IP_DONTFRAGMENT is the documented DF toggle. */
#if defined(_WIN32)
    on = 1;
    setsockopt(fd, IPPROTO_IP, IP_DONTFRAGMENT, (const char *) &on, sizeof(on));
    setsockopt(fd, IPPROTO_IPV6, IPV6_DONTFRAG, (const char *) &on, sizeof(on));
#else
#if defined(IP_MTU_DISCOVER)
    on = IP_PMTUDISC_PROBE;
    setsockopt(fd, IPPROTO_IP, IP_MTU_DISCOVER, &on, sizeof(on));
#elif defined(IP_DONTFRAG)
    on = 1;
    setsockopt(fd, IPPROTO_IP, IP_DONTFRAG, &on, sizeof(on));
#endif
#if defined(IPV6_MTU_DISCOVER)
    on = IP_PMTUDISC_PROBE;
    setsockopt(fd, IPPROTO_IPV6, IPV6_MTU_DISCOVER, &on, sizeof(on));
#elif defined(IPV6_DONTFRAG)
    on = 1;
    setsockopt(fd, IPPROTO_IPV6, IPV6_DONTFRAG, &on, sizeof(on));
#endif
#endif
    (void) on;
}

/* A listener whose close is still pending holds its UDP port, and stop(true)
 * promises that the port is free when it returns. Release it before a bind to
 * that port. Its closing conns then go silent. */
static void us_quic_release_pending_port(struct us_loop_t *loop, int port) {
    if (port == 0) return;
    for (us_quic_driver_t *d = loop->data.quic_head; d; d = d->next) {
        for (us_quic_udp_t *ls = d->udps.get(); ls; ) {
            if (!ls->close_pending || us_quic_listen_socket_port(ls) != port) { ls = ls->next.get(); continue; }
            ls->close_pending = 0;
            us_udp_socket_close(ls->udp);
            /* udp_on_close unlinked `ls`; restart from the head. */
            ls = d->udps.get();
        }
    }
}

/* One socket receives the packets of every connection of a Bun.serve listener, or of fetch(). What arrives before its
 * thread reads again waits in this buffer, and the kernel drops what does not fit. As Chromium's kQuicSocketReceiveBufferSize. */
static const int US_QUIC_RECV_BUFFER = 1 << 20;

/* Best effort. It never lowers the buffer. */
static void us_quic_raise_recv_buffer(struct us_udp_socket_t *udp, int family, int size) {
    int current = 0, granted = size;
    if (us_udp_socket_buffer_size(udp, 1, 0, &current)) return;
#if defined(__linux__)
    /* Linux applies what rmem_max allows, also when rmem_default gave the socket more. A second socket shows the result first. */
    us_fd_t probe{bsd_create_socket(family, SOCK_DGRAM, 0, NULL)};
    if (!probe || bsd_socket_buffer_size(probe.get(), 1, size, &granted) || bsd_socket_buffer_size(probe.get(), 1, 0, &granted)) return;
#else
    (void) family;
#endif
    if (granted > current) us_udp_socket_buffer_size(udp, 1, size, &granted);
}

us_quic_udp_t *us_quic_udp_create(us_quic_driver_t *d, const char *host, int port, int flags, int *error, int *dns_error,
    void (*on_data)(struct us_udp_socket_t *, void *, int),
    void (*on_recv_error)(struct us_udp_socket_t *, int, int), int recv_buffer)
{
    auto qu = us_quic_new<us_quic_udp_t>();
    if (!qu) return NULL;
    qu->driver = d;
    qu->udp = us_create_udp_socket(d->loop, on_data, us_quic_udp_on_drain, us_quic_udp_on_close,
        on_recv_error, host, (unsigned short) port, flags, error, dns_error, qu.get());
    if (!qu->udp) return NULL;
    us_quic_set_dontfrag(qu->udp);

    /* Record actual bound address — packet_in needs sa_local. */
    socklen_t sl = sizeof(qu->local);
    getsockname(us_poll_fd((struct us_poll_t *) qu->udp), (struct sockaddr *) &qu->local, &sl);

    if (recv_buffer > 0) us_quic_raise_recv_buffer(qu->udp, qu->local.ss_family, recv_buffer);

    qu->next = std::move(d->udps);
    d->udps = std::move(qu);
    return d->udps.get();
}

void *us_quic_udp_owner(us_quic_udp_t *qu) { return qu->driver->owner; }
struct us_udp_socket_t *us_quic_udp_socket(us_quic_udp_t *qu) { return qu->udp; }
const struct sockaddr *us_quic_udp_local(us_quic_udp_t *qu) { return (const struct sockaddr *) &qu->local; }

void us_quic_udp_count_sent(us_quic_udp_t *qu, uint64_t *packets, uint64_t *bytes) {
    qu->packets_sent = packets;
    qu->bytes_sent = bytes;
}

lsquic_conn_t *us_quic_udp_connect(us_quic_udp_t *qu, lsquic_engine_t *engine, const struct sockaddr *peer,
    SSL_CTX *ssl_ctx, void *conn_ctx, const char *sni, const unsigned char *session_resume, size_t session_resume_len)
{
    us_quic_driver_t *d = qu->driver;
    /* lsquic calls us_quic_get_ssl_ctx and SSL_new, which takes its own reference, before this returns. */
    d->connect_ssl_ctx = ssl_ctx;
    lsquic_conn_t *conn = lsquic_engine_connect(engine, N_LSQVER, (struct sockaddr *) &qu->local, peer, qu,
        (lsquic_conn_ctx_t *) conn_ctx, sni, 0, session_resume, session_resume_len, NULL, 0);
    d->connect_ssl_ctx = NULL;
    /* The next pass sends the Initial flight. The caller can finish setting up the connection's context first. */
    d->pending = 1;
    return conn;
}

us_quic_udp_t *us_quic_socket_context_listen(
    us_quic_socket_context_t *ctx, const char *host, int port, int flags,
    unsigned int stream_ext_size, int *error, int *dns_error)
{
    ctx->stream_ext_size = stream_ext_size;
    ctx->shares_port = (flags & LIBUS_LISTEN_REUSE_PORT) != 0;
    us_quic_release_pending_port(ctx->driver->loop, port);
    return us_quic_udp_create(ctx->driver, host, port, flags, error, dns_error, us_quic_udp_on_data, NULL, US_QUIC_RECV_BUFFER);
}

void us_quic_listen_socket_close(us_quic_udp_t *ls) {
    if (!ls) return;
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) ls->driver->owner;
    /* The fd can be gone with conns left, see us_quic_report_if_released. Abort those. */
    if (!ls->udp && !ctx->conns) return;
    /* Send CONNECTION_CLOSE on every live conn before the fd disappears;
     * cooldown alone only schedules GOAWAY, which leaves peers waiting on
     * in-flight streams that this abrupt close will never serve.
     *
     * lsquic_conn_abort (IFC_ABORTED -> immediate_close) is used instead of
     * lsquic_conn_close: for a *server* connection, ci_close only schedules
     * SF_SEND_CONN_CLOSE if conn_ok_to_close(), and even then the tick at
     * lsquic_full_conn_ietf.c's end_write only packs the frame when
     * IFC_GOAWAY_CLOSE is set, CONNECTION_CLOSE was received, or packets are
     * already scheduled. An idle server conn satisfies none of those, so
     * abrupt stop() went silent and pooled clients reused the dead session
     * until idle-timeout. IFC_ABORTED takes the IFC_IMMEDIATE_CLOSE_FLAGS
     * path which always packs CONNECTION_CLOSE. */
    if (ctx->driver->processing) {
        /* stop(true) from a request handler, or from a microtask it resolved.
         * The aborted conns only pack their CONNECTION_CLOSE once the running
         * tick resumes, so the fd has to outlive that call. */
        for (us_quic_socket_t *qs = ctx->conns; qs; qs = qs->next) {
            if (qs->conn) lsquic_conn_abort(qs->conn);
        }
        ctx->abort_pending = 1;
        if (ls->udp) ls->close_pending = 1;
        return;
    }
    us_quic_abort_conns(ctx);
    /* on_conn_closed releases every fd when the last conn of a closing ctx goes. */
    if (ls->udp) us_udp_socket_close(ls->udp);
}

static void us_quic_finish_pending_closes(us_quic_socket_context_t *ctx) {
    for (us_quic_udp_t *ls = ctx->driver->udps.get(); ls; ) {
        if (!ls->close_pending) { ls = ls->next.get(); continue; }
        ls->close_pending = 0;
        us_udp_socket_close(ls->udp);
        /* udp_on_close unlinked `ls`; restart from the head. */
        ls = ctx->driver->udps.get();
    }
}

/* The engine has left the stack: do what a callback asked for while it could
 * not be entered. */
static void us_quic_after_engine_call(us_quic_driver_t *d) {
    us_quic_socket_context_t *ctx = (us_quic_socket_context_t *) d->owner;
    if (ctx->shutdown_pending) {
        ctx->shutdown_pending = 0;
        us_quic_socket_context_finish_shutdown(ctx);
    }
    if (ctx->abort_pending) {
        /* Also covers a listener whose fd us_quic_release_pending_port already took. */
        ctx->abort_pending = 0;
        us_quic_abort_conns(ctx);
        us_quic_finish_pending_closes(ctx);
    }
    if (ctx->release_pending) {
        ctx->release_pending = 0;
        us_quic_release_udps(ctx);
    }
}

int us_quic_listen_socket_port(us_quic_udp_t *ls) {
    /* ls->udp goes NULL in udp_on_close while ls itself survives until
     * context_free; read from the cached getsockname() result instead. */
    return ntohs(ls->local.ss_family == AF_INET6
        ? ((struct sockaddr_in6 *) &ls->local)->sin6_port
        : ((struct sockaddr_in *) &ls->local)->sin_port);
}

int us_quic_listen_socket_local_address(us_quic_udp_t *ls, char *buf, int len) {
    if (ls->local.ss_family == AF_INET6) {
        if (len < 16) return 0;
        memcpy(buf, &((struct sockaddr_in6 *) &ls->local)->sin6_addr, 16);
        return 16;
    }
    if (len < 4) return 0;
    memcpy(buf, &((struct sockaddr_in *) &ls->local)->sin_addr, 4);
    return 4;
}

#define DEF_CB(name, sig) \
    void us_quic_socket_context_##name(us_quic_socket_context_t *ctx, sig) { ctx->name = cb; }
DEF_CB(on_hsk_done, void (*cb)(us_quic_socket_t *, int))
DEF_CB(on_goaway, void (*cb)(us_quic_socket_t *))
DEF_CB(on_close, void (*cb)(us_quic_socket_t *))
DEF_CB(on_released, void (*cb)(us_quic_socket_context_t *))
DEF_CB(on_stream_open, void (*cb)(us_quic_stream_t *, int))
DEF_CB(on_stream_headers, void (*cb)(us_quic_stream_t *))
DEF_CB(on_stream_data, void (*cb)(us_quic_stream_t *, const char *, unsigned int, int))
DEF_CB(on_stream_writable, void (*cb)(us_quic_stream_t *))
DEF_CB(on_stream_close, void (*cb)(us_quic_stream_t *))
#undef DEF_CB

int us_quic_stream_write(us_quic_stream_t *s, const char *data, size_t len) {
    if (!s->stream) return -1;
    ssize_t w = lsquic_stream_write(s->stream, data, len < INT_MAX ? len : INT_MAX);
    if (w >= 0 && (size_t) w < len) lsquic_stream_wantwrite(s->stream, 1);
    /* lsquic_stream_write only buffers; without a flush the connection isn't
     * marked tickable and small writes sit until an unrelated alarm fires.
     * flush() schedules the buffered bytes for the next process_conns — it
     * doesn't force a packet per call, so back-to-back writes still coalesce.
     * `pending` is the gate for drainQuicIfNecessary.
     * Don't call us_quic_loop_process here — process_conns inside an
     * Http3Response method could free this stream via on_close. */
    if (w > 0) {
        lsquic_stream_flush(s->stream);
        s->ctx->driver->pending = 1;
    }
    return (int) w;
}

void us_quic_stream_hold_window(us_quic_stream_t *s, int hold) {
    if (s->stream) lsquic_stream_hold_window(s->stream, hold);
}

int us_quic_stream_want_write(us_quic_stream_t *s) {
    if (!s->stream) return -1;
    return lsquic_stream_wantwrite(s->stream, 1) < 0 ? -1 : 0;
}

/* lsquic_stream_send_headers only buffers, and a flush is a no-op while lsquic
 * holds the block back (new connection). on_write runs after lsquic wrote it,
 * and after a handler that answered at once put its response behind a 1xx. */
static void us_quic_flush_from_on_write(us_quic_stream_t *s) {
    s->flush_on_write = 1;
    lsquic_stream_wantwrite(s->stream, 1);
}

int us_quic_stream_send_informational(us_quic_stream_t *s, const char *status3) {
    if (!s->stream) return -1;
    char buf[10];
    memcpy(buf, ":status", 7);
    memcpy(buf + 7, status3, 3);
    struct lsxpack_header xh;
    lsxpack_header_set_offset2(&xh, buf, 0, 7, 7, 3);
    lsquic_http_headers_t lh = { .count = 1, .headers = &xh };
    int r = lsquic_stream_send_headers(s->stream, &lh, 0);
    if (r == 0) {
        us_quic_flush_from_on_write(s);
        s->ctx->driver->pending = 1;
    }
    return r;
}

int us_quic_stream_send_headers(us_quic_stream_t *s,
    const struct us_quic_header_t *headers, unsigned int count, int end_stream)
{
    if (!s->stream) return -1;

    /* lsxpack_header addresses name+value as offsets into a single buffer,
     * so each pair has to be contiguous. The caller hands us arbitrary
     * pointers, so flatten here. */
    size_t total = 0;
    for (unsigned int i = 0; i < count; i++)
        total += headers[i].name_len + headers[i].value_len;

    char stackbuf[1024];
    us_unique_ptr<char, us_free> heapbuf{total <= sizeof(stackbuf) ? NULL : (char *) us_malloc_bytes(total)};
    char *buf = total <= sizeof(stackbuf) ? stackbuf : heapbuf.get();
    struct lsxpack_header stackh[32];
    us_unique_ptr<struct lsxpack_header, us_free> heaph{
        count <= 32 ? NULL : (struct lsxpack_header *) us_calloc(count, sizeof(struct lsxpack_header))};
    struct lsxpack_header *xh = count <= 32 ? stackh : heaph.get();
    if (!buf || !xh) return -1;

    size_t off = 0;
    for (unsigned int i = 0; i < count; i++) {
        const struct us_quic_header_t *h = &headers[i];
        memcpy(buf + off, h->name, h->name_len);
        memcpy(buf + off + h->name_len, h->value, h->value_len);
        /* lsxpack asserts that offsets fit lsxpack_strlen_t, so they count from this pair's start. */
        lsxpack_header_set_offset2(&xh[i], buf + off, 0, h->name_len,
            h->name_len, h->value_len);
        if (h->qpack_index >= 0) {
            xh[i].qpack_index = (uint8_t) h->qpack_index;
            xh[i].flags = LSXPACK_QPACK_IDX;
        }
        off += h->name_len + h->value_len;
    }

    lsquic_http_headers_t lh = { .count = (int) count, .headers = xh };
    /* The UDP socket leaves stale EAGAINs behind, which would turn a hard failure into a retry. */
    errno = 0;
    int r = lsquic_stream_send_headers(s->stream, &lh, end_stream);
    if (r != 0 && errno == EAGAIN) r = US_QUIC_SEND_HEADERS_RETRY;
    if (end_stream && r == 0) lsquic_stream_shutdown(s->stream, 1);
    if (!end_stream && r == 0) us_quic_flush_from_on_write(s);
    /* Mark the context dirty so drainQuicIfNecessary picks up header-only
     * responses (204/304) that never call us_quic_stream_write. */
    if (r == 0) s->ctx->driver->pending = 1;
    return r;
}

void us_quic_stream_shutdown(us_quic_stream_t *s) {
    if (s->stream) lsquic_stream_shutdown(s->stream, 1);
}

void us_quic_stream_shutdown_read(us_quic_stream_t *s) {
    if (s->stream) lsquic_stream_shutdown(s->stream, 0);
}

void us_quic_stream_close(us_quic_stream_t *s) {
    if (s->stream) lsquic_stream_close(s->stream);
}

/* From lsquic_stream.h (not in the public header). */
void lsquic_stream_maybe_reset(struct lsquic_stream *, uint64_t error_code, int);

/* Abort the send half with RESET_STREAM instead of
 * FIN. lsquic_stream_close/shutdown queue FIN after the buffered tail,
 * which is a protocol error if a content-length was advertised and the
 * client is abandoning the upload short — the server's lsquic will
 * CONNECTION_CLOSE on the mismatch (RFC 9114 §4.1.2). RESET_STREAM is
 * the wire-level "I'm cancelling this send" and lets the server treat it
 * as a stream-level cancellation rather than a malformed message.
 * Sends nothing once lsquic_stream_close/shutdown has run, so call it first. */
void us_quic_stream_reset(us_quic_stream_t *s, uint64_t error_code) {
    if (!s->stream) return;
    /* do_close=0: with no reset due, maybe_reset's own close shuts only the read half. */
    lsquic_stream_maybe_reset(s->stream, error_code, 0);
    lsquic_stream_close(s->stream);
}

uint64_t us_quic_stream_reset_code(us_quic_stream_t *s) {
    return s->stream ? lsquic_stream_get_error_code(s->stream) : 0;
}

int us_quic_stream_reset_received(us_quic_stream_t *s) {
    return s->stream && lsquic_stream_reset_received(s->stream);
}

int us_quic_stream_connection_failed(us_quic_stream_t *s) {
    return s->stream && lsquic_conn_status(lsquic_stream_conn(s->stream), NULL, 0) == LSCONN_ST_ERROR;
}

int us_quic_stream_refused_by_goaway(us_quic_stream_t *s) {
    return s->stream &&
        lsquic_stream_id(s->stream) > lsquic_conn_goaway_stream_id(lsquic_stream_conn(s->stream));
}

void *us_quic_stream_ext(us_quic_stream_t *s) { return s + 1; }

us_quic_socket_t *us_quic_stream_socket(us_quic_stream_t *s) {
    if (!s->stream) return NULL;
    return (us_quic_socket_t *) lsquic_conn_get_ctx(lsquic_stream_conn(s->stream));
}

us_quic_socket_context_t *us_quic_stream_context(us_quic_stream_t *s) { return s->ctx; }


unsigned int us_quic_stream_header_count(us_quic_stream_t *s) {
    return s->hset ? s->hset->count : 0;
}

const struct us_quic_header_t *us_quic_stream_header(us_quic_stream_t *s, unsigned int i) {
    return s->hset && i < s->hset->count ? &s->hset->headers[i] : NULL;
}

int us_quic_stream_headers_too_large(us_quic_stream_t *s) {
    return s->hset && s->hset->too_large;
}

void *us_quic_socket_ext(us_quic_socket_t *s) { return s + 1; }

void us_quic_socket_remote_address(us_quic_socket_t *s, char *buf, int *len, int *port, int *is_ipv6) {
    const struct sockaddr *local, *peer;
    *len = 0; *port = 0; *is_ipv6 = 0;
    if (lsquic_conn_get_sockaddr(s->conn, &local, &peer) != 0) return;
    if (peer->sa_family == AF_INET6) {
        const struct sockaddr_in6 *a = (const struct sockaddr_in6 *) peer;
        *port = ntohs(a->sin6_port);
        if (IN6_IS_ADDR_V4MAPPED(&a->sin6_addr)) {
            *len = 4; memcpy(buf, (const char *) &a->sin6_addr + 12, 4);
        } else {
            *is_ipv6 = 1; *len = 16; memcpy(buf, &a->sin6_addr, 16);
        }
    } else {
        const struct sockaddr_in *a = (const struct sockaddr_in *) peer;
        *port = ntohs(a->sin_port);
        *len = 4; memcpy(buf, &a->sin_addr, 4);
    }
}

void us_quic_socket_close(us_quic_socket_t *s) { if (s->conn) lsquic_conn_close(s->conn); }

/* ───── client ─────
 *
 * lsquic only installs its own SSL_CTX_set_custom_verify when ea_get_ssl_ctx
 * returns NULL (lsquic_enc_sess_ietf.c:907-939). We always provide an
 * SSL_CTX, so cert verification is whatever WE put on it — ea_verify_cert is
 * never reached. We install a custom_verify that consults the per-connection
 * reject_unauthorized flag (set by us_quic_socket_context_connect before the
 * handshake runs), so one engine can serve both verified and unverified
 * connections.
 */

static enum ssl_verify_result_t us_quic_client_verify(SSL *ssl, uint8_t *out_alert) {
    (void) out_alert;
    lsquic_conn_t *conn = lsquic_ssl_to_conn(ssl);
    if (!conn) return ssl_verify_invalid;
    us_quic_socket_t *qs = (us_quic_socket_t *) lsquic_conn_get_ctx(conn);
    if (!qs) return ssl_verify_invalid;
    if (!qs->reject_unauthorized) return ssl_verify_ok;

    /* custom_verify bypasses BoringSSL's built-in chain check, so run
     * X509_verify_cert against the SSL_CTX store ourselves, then match the
     * leaf against the SNI hostname. */
    STACK_OF(X509) *chain = SSL_get_peer_full_cert_chain(ssl);
    if (!chain || sk_X509_num(chain) == 0) return ssl_verify_invalid;
    X509 *leaf = sk_X509_value(chain, 0);
    X509_STORE *store = SSL_CTX_get_cert_store(SSL_get_SSL_CTX(ssl));
    us_unique_ptr<X509_STORE_CTX, X509_STORE_CTX_free> vctx{X509_STORE_CTX_new()};
    if (!vctx) return ssl_verify_invalid;
    if (X509_STORE_CTX_init(vctx.get(), store, leaf, chain) != 1) return ssl_verify_invalid;
    X509_STORE_CTX_set_default(vctx.get(), "ssl_server");
    if (X509_VERIFY_PARAM_set1(X509_STORE_CTX_get0_param(vctx.get()), SSL_get0_param(ssl)) != 1) return ssl_verify_invalid;
    if (us_x509_verify_cert(vctx.get(), X509_PURPOSE_SSL_SERVER) != 1) return ssl_verify_invalid;
    const char *hostname = qs->hostname.get();
    return hostname && Bun__X509__checkServerIdentity(leaf, hostname) ? ssl_verify_ok : ssl_verify_invalid;
}

void us_quic_prepare_client_ssl_ctx(SSL_CTX *ssl) {
    SSL_CTX_set_min_proto_version(ssl, TLS1_3_VERSION);
    SSL_CTX_set_max_proto_version(ssl, TLS1_3_VERSION);
    SSL_CTX_set_custom_verify(ssl, SSL_VERIFY_PEER, us_quic_client_verify);
}

us_quic_socket_context_t *us_create_quic_client_context(
    struct us_loop_t *loop, unsigned int ext_size,
    unsigned int conn_ext_size, unsigned int stream_ext_size)
{
    /* No options: the default trust store and no client certificate. */
    enum create_bun_socket_error_t ssl_err = CREATE_BUN_SOCKET_ERROR_NONE;
    us_ssl_ctx_ptr ssl{us_ssl_ctx_build_raw({}, &ssl_err)};
    if (!ssl) return NULL;
    us_quic_prepare_client_ssl_ctx(ssl.get());

    struct lsquic_engine_settings settings;
    lsquic_engine_init_settings(&settings, LSENG_HTTP);
    settings.es_versions = (1u << LSQVER_I001);
    /* Same as the HTTP/2 client's LOCAL_MAX_HEADER_LIST_SIZE. */
    settings.es_max_header_list_size = 256 * 1024;
    settings.es_ext_http_prio = 0;

    us_quic_socket_context_t *ctx = us_quic_context_create(loop, std::move(ssl), ext_size, LSENG_HTTP, &settings);
    if (!ctx) return NULL;
    ctx->conn_ext_size = conn_ext_size;
    ctx->stream_ext_size = stream_ext_size;
    return ctx;
}


/* One UDP endpoint for all client connections on this loop. lsquic
 * demultiplexes incoming datagrams by connection ID, so a single ephemeral
 * port can serve every outbound conn — fewer fds, and packets_out's sendmmsg
 * batches across origins. Dual-stack `::` reaches v4 peers via mapped
 * addresses; if the host has no v6 stack we fall back to a v4-only socket
 * and refuse v6 connects. The endpoint lives for the context's lifetime. */
static us_quic_udp_t *us_quic_client_endpoint(us_quic_socket_context_t *ctx) {
    if (ctx->client_udp) return ctx->client_udp;
    int error = 0, dns_error = 0;
    /* Windows lets another socket bind one address of a wildcard's port, and take what is sent there. */
    const int flags = LIBUS_LISTEN_EXCLUSIVE_PORT;
    ctx->client_udp = us_quic_udp_create(ctx->driver, "::", 0, flags, &error, &dns_error, us_quic_udp_on_data, NULL, US_QUIC_RECV_BUFFER);
    if (!ctx->client_udp)
        ctx->client_udp = us_quic_udp_create(ctx->driver, "0.0.0.0", 0, flags, &error, &dns_error, us_quic_udp_on_data, NULL, US_QUIC_RECV_BUFFER);
    return ctx->client_udp;
}

/* `ssl_ctx` is NULL for the context's own. */
static us_quic_socket_t *us_quic_connect_addr(us_quic_socket_context_t *ctx,
    const struct sockaddr *peer, const char *sni, int reject_unauthorized, SSL_CTX *ssl_ctx)
{
    us_quic_udp_t *ls = us_quic_client_endpoint(ctx);
    if (!ls) return NULL;

    /* lsquic's path comparison needs sa_local and peer to be the same family. */
    struct sockaddr_storage mapped;
    if (ls->local.ss_family == AF_INET6 && peer->sa_family == AF_INET) {
        struct sockaddr_in6 *m = (struct sockaddr_in6 *) &mapped;
        const struct sockaddr_in *p4 = (const struct sockaddr_in *) peer;
        memset(m, 0, sizeof(*m));
        m->sin6_family = AF_INET6;
        m->sin6_port = p4->sin_port;
        m->sin6_addr.s6_addr[10] = 0xff;
        m->sin6_addr.s6_addr[11] = 0xff;
        memcpy(&m->sin6_addr.s6_addr[12], &p4->sin_addr, 4);
        peer = (const struct sockaddr *) m;
    } else if (ls->local.ss_family != peer->sa_family) {
        return NULL;
    }

    lsquic_conn_t *conn = us_quic_udp_connect(ls, ctx->engine, peer, ssl_ctx, NULL, sni, NULL, 0);
    if (!conn) return NULL;
    us_quic_socket_t *qs = (us_quic_socket_t *) lsquic_conn_get_ctx(conn);
    if (qs) {
        qs->reject_unauthorized = reject_unauthorized;
        if (sni) {
            qs->hostname.reset(us_strdup(sni));
            if (!qs->hostname) {
                lsquic_conn_close(conn);
                return NULL;
            }
        }
    }
    return qs;
}

/* `host` may be an IP literal or hostname. IP literals and cached lookups
 * connect synchronously (return 1 with *out_qs set). Uncached hostnames
 * return 0 and stash a pending-connect record; the caller must register a
 * DNS callback that invokes us_quic_pending_connect_resolved(). -1 on error. */
/* Walk the resolved address list and connect to the first reachable entry.
 * lsquic_engine_connect succeeds even for addresses the kernel can't route
 * (the ENETUNREACH only surfaces in packets_out later), so probe each entry
 * with a throwaway UDP connect() — that does a route lookup and fails fast on
 * v6 results when the host has no v6 route, letting us fall through to A. */
static us_quic_socket_t *us_quic_connect_result(us_quic_socket_context_t *ctx,
    us_quic_lookup_ptr lookup, int port, const char *sni, int reject_unauthorized, SSL_CTX *ssl_ctx)
{
    struct addrinfo_result res = Bun__addrinfo_getRequestResult(lookup.get());
    if (res.error || !res.entries) return NULL;
    for (struct addrinfo *ai = &res.entries->info; ai; ai = ai->ai_next) {
        struct sockaddr_storage peer;
        memcpy(&peer, ai->ai_addr, ai->ai_addrlen);
        if (peer.ss_family == AF_INET)
            ((struct sockaddr_in *) &peer)->sin_port = htons((unsigned short) port);
        else
            ((struct sockaddr_in6 *) &peer)->sin6_port = htons((unsigned short) port);

        int perr = 0;
        if (us_fd_t probe{bsd_create_socket(peer.ss_family, SOCK_DGRAM, 0, &perr)}) {
#ifdef _WIN32
            /* Winsock's datagram connect() only records the default peer and
             * returns 0 without a route lookup, so it can't reject an
             * unroutable AAAA. SIO_ROUTING_INTERFACE_QUERY asks the stack
             * which local interface would be used to reach `peer` and fails
             * with WSAENETUNREACH/WSAEHOSTUNREACH when there is no route.
             * (The addrinfo list is already RFC 6724-sorted by GetAddrInfoW,
             * so the whole-list SIO_ADDRESS_LIST_SORT isn't needed — this is
             * just the per-entry "skip if unroutable" filter.) */
            SOCKADDR_STORAGE local; DWORD got = 0;
            int r = WSAIoctl(probe.get(), SIO_ROUTING_INTERFACE_QUERY,
                (struct sockaddr *) &peer, sa_len((struct sockaddr *) &peer),
                &local, sizeof(local), &got, NULL, NULL);
#else
            int r = connect(probe.get(), (struct sockaddr *) &peer, sa_len((struct sockaddr *) &peer));
#endif
            if (r != 0) continue;
        }

        us_quic_socket_t *qs = us_quic_connect_addr(ctx, (struct sockaddr *) &peer,
            sni, reject_unauthorized, ssl_ctx);
        if (qs) {
            Bun__addrinfo_freeRequest(lookup.release(), 0);
            return qs;
        }
    }
    return NULL;
}

struct us_quic_pending_connect_s : us_allocated_t {
    us_quic_socket_context_t *ctx;
    us_unique_ptr<char, us_free> sni;
    int port;
    int reject_unauthorized;
    /* NULL for the context's own. */
    us_ssl_ctx_ptr ssl_ctx;
    us_quic_lookup_ptr lookup;
};

int us_quic_socket_context_connect(
    us_quic_socket_context_t *ctx, const char *host, int port, const char *sni,
    int reject_unauthorized, SSL_CTX *ssl_ctx,
    us_quic_socket_t **out_qs,
    struct us_quic_pending_connect_s **out_pending)
{
    *out_qs = NULL;
    *out_pending = NULL;

    struct sockaddr_storage peer_ss;
    if (Bun__parseIpAddress(host, (uint16_t) port, &peer_ss)) {
        *out_qs = us_quic_connect_addr(ctx, (struct sockaddr *) &peer_ss, sni,
            reject_unauthorized, ssl_ctx);
        return *out_qs ? 1 : -1;
    }

    struct addrinfo_request *ai_req = NULL;
    int cached = Bun__addrinfo_get(ctx->driver->loop, host, (uint16_t) port, &ai_req) == 0;
    us_quic_lookup_ptr lookup{ai_req};
    if (cached) {
        *out_qs = us_quic_connect_result(ctx, std::move(lookup), port, sni, reject_unauthorized, ssl_ctx);
        return *out_qs ? 1 : -1;
    }

    auto pc = us_quic_new<struct us_quic_pending_connect_s>();
    if (!pc) return -1;
    pc->ctx = ctx;
    if (sni) {
        pc->sni.reset(us_strdup(sni));
        if (!pc->sni) return -1;
    }
    pc->port = port;
    pc->reject_unauthorized = reject_unauthorized;
    if (ssl_ctx) SSL_CTX_up_ref(ssl_ctx);
    pc->ssl_ctx.reset(ssl_ctx);
    pc->lookup = std::move(lookup);
    *out_pending = pc.release();
    return 0;
}

struct addrinfo_request *us_quic_pending_connect_addrinfo(
    struct us_quic_pending_connect_s *pc) { return pc->lookup.get(); }

us_quic_socket_t *us_quic_pending_connect_resolved(
    struct us_quic_pending_connect_s *owned_pc)
{
    std::unique_ptr<struct us_quic_pending_connect_s> pc{owned_pc};
    return us_quic_connect_result(pc->ctx, std::move(pc->lookup), pc->port, pc->sni.get(),
        pc->reject_unauthorized, pc->ssl_ctx.get());
}

void us_quic_pending_connect_cancel(struct us_quic_pending_connect_s *pc) {
    delete pc;
}

void us_quic_socket_make_stream(us_quic_socket_t *s) {
    if (!s->conn) return;
    lsquic_conn_make_stream(s->conn);
    s->ctx->driver->pending = 1;
}

unsigned us_quic_socket_streams_avail(us_quic_socket_t *s) {
    /* lsquic_conn_n_avail_streams doesn't check LSCONN_PEER_GOING_AWAY, so a
     * conn that received GOAWAY still reports credit. Streams created past
     * that point are reset by the server (RFC 9114 §5.2), so report 0 here so
     * the caller opens a fresh connection instead. */
    if (!s->conn || s->going_away) return 0;
    return lsquic_conn_n_avail_streams(s->conn);
}

int us_quic_socket_status(us_quic_socket_t *s, char *buf, unsigned int len) {
    if (!s->conn) return -1;
    return (int) lsquic_conn_status(s->conn, buf, (size_t) len);
}

}
