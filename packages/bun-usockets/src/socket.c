/*
 * Authored by Alex Hultman, 2018-2021.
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

#include "libusockets.h"
#include "internal/internal.h"
#include <stdlib.h>
#include <string.h>
#include <stdint.h>
#include <errno.h>
#ifndef WIN32
#include <fcntl.h>
#include <poll.h>
#endif
#if defined(__linux__) || defined(__APPLE__)
#include <netinet/in.h>
#include <netinet/tcp.h>
#endif
#if defined(__APPLE__) && !defined(TCP_NOTIMEWAIT)
/* netinet/tcp_private.h */
#define TCP_NOTIMEWAIT 0x208
#endif

int us_socket_local_port(struct us_socket_t *s) {
    struct bsd_addr_t addr;
    if (bsd_local_addr(us_poll_fd(&s->p), &addr)) {
        return -1;
    } else {
        return bsd_addr_get_port(&addr);
    }
}

int us_socket_remote_port(struct us_socket_t *s) {
    struct bsd_addr_t addr;
    if (bsd_remote_addr(us_poll_fd(&s->p), &addr)) {
        return -1;
    } else {
        return bsd_addr_get_port(&addr);
    }
}

void us_socket_shutdown_read(struct us_socket_t *s) {
    /* This syscall is idempotent so no extra check is needed */
    bsd_shutdown_socket_read(us_poll_fd((struct us_poll_t *) s));
}

void us_connecting_socket_shutdown_read(struct us_connecting_socket_t *c) {
    c->shutdown_read = 1;
}

void us_socket_remote_address(struct us_socket_t *s, char *buf, int *length) {
    struct bsd_addr_t addr;
    if (bsd_remote_addr(us_poll_fd(&s->p), &addr) || *length < bsd_addr_get_ip_length(&addr)) {
        *length = 0;
    } else {
        *length = bsd_addr_get_ip_length(&addr);
        memcpy(buf, bsd_addr_get_ip(&addr), *length);
    }
}

void us_socket_local_address(struct us_socket_t *s, char *buf, int *length) {
    struct bsd_addr_t addr;
    if (bsd_local_addr(us_poll_fd(&s->p), &addr) || *length < bsd_addr_get_ip_length(&addr)) {
        *length = 0;
    } else {
        *length = bsd_addr_get_ip_length(&addr);
        memcpy(buf, bsd_addr_get_ip(&addr), *length);
    }
}

__attribute__((always_inline)) struct us_socket_group_t *us_socket_group(struct us_socket_t *s) {
    return s->group;
}

__attribute__((always_inline)) unsigned char us_socket_kind(struct us_socket_t *s) {
    return s->kind;
}

void us_socket_set_kind(struct us_socket_t *s, unsigned char kind) {
    s->kind = kind;
}

void us_socket_set_ssl_raw_tap(struct us_socket_t *s, int enabled) {
    s->ssl_raw_tap = !!enabled;
}

struct us_socket_group_t *us_connecting_socket_group(struct us_connecting_socket_t *c) {
    return c->group;
}

unsigned char us_connecting_socket_kind(struct us_connecting_socket_t *c) {
    return c->kind;
}

__attribute__((always_inline)) void us_socket_timeout(struct us_socket_t *s, unsigned int seconds) {
    /* A close that waits has a deadline of its own, which its owner does not put off. */
    if (UNLIKELY(s->lingering || s->ssl_close_after_spill)) return;
    s->timeout = us_internal_timeout_tick(s->group->loop, seconds);
    s->low_prio_ticks = 0;
}

void us_connecting_socket_timeout(struct us_connecting_socket_t *c, unsigned int seconds) {
    c->timeout = us_internal_timeout_tick(c->loop, seconds);
}

__attribute__((always_inline)) void us_socket_flush(struct us_socket_t *s) {
    if (!us_socket_is_shut_down(s)) {
        bsd_socket_flush(us_poll_fd((struct us_poll_t *) s));
    }
}

__attribute__((always_inline)) int us_socket_is_closed(struct us_socket_t *s) {
    return s->flags.is_closed;
}

unsigned int us_socket_ssl_spill_pending(struct us_socket_t *s) {
    if (s->ssl) {
        return us_internal_ssl_spill_pending(s);
    }
    return 0;
}

int us_socket_buffer_size(struct us_socket_t *s, int is_recv, int size, int *out) {
    return bsd_socket_buffer_size(us_poll_fd(&s->p), is_recv, size, out);
}

int us_socket_ssl_close_waits_for_spill(struct us_socket_t *s) {
    return s->ssl && s->ssl_close_after_spill;
}

int us_socket_ssl_spill_dropped(struct us_socket_t *s) {
    return s->ssl && s->ssl_spill_dropped;
}

int us_connecting_socket_is_closed(struct us_connecting_socket_t *c) {
    return c->closed;
}

__attribute__((always_inline)) int us_socket_is_established(struct us_socket_t *s) {
    /* Everything that is not POLL_TYPE_SEMI_SOCKET is established */
    return us_internal_poll_type((struct us_poll_t *) s) != POLL_TYPE_SEMI_SOCKET;
}

#ifdef _WIN32
#define US_SEND_ERROR_BASE WSABASEERR
#else
#define US_SEND_ERROR_BASE 0
#endif

int us_socket_rejected_send_error(struct us_socket_t *s) {
    return s->send_rejected ? US_SEND_ERROR_BASE + s->rejected_send_error : 0;
}

int us_socket_queued_input(struct us_socket_t *s) {
    if (s->flags.is_closed || !us_socket_is_established(s)) {
        return LIBUS_QUEUED_INPUT_NONE;
    }
    return bsd_queued_input(us_poll_fd(&s->p));
}

void us_socket_discard_input(struct us_socket_t *s) {
    if (s->flags.is_closed || !us_socket_is_established(s)) {
        return;
    }
#ifdef _WIN32
    const int recv_flags = 0;
#else
    const int recv_flags = MSG_DONTWAIT;
#endif
    char dropped[16 * 1024];
    for (size_t i = 0; i < LIBUS_RECV_BUFFER_LENGTH / sizeof(dropped); i++) {
        if (bsd_recv(us_poll_fd(&s->p), dropped, sizeof(dropped), recv_flags) <= 0) {
            break;
        }
    }
}

int us_socket_close_would_drop_output(struct us_socket_t *s) {
    if (s->flags.is_closed || !us_socket_is_established(s)) {
        return 0;
    }
    return bsd_has_undelivered_output(us_poll_fd(&s->p)) && bsd_queued_input(us_poll_fd(&s->p)) == LIBUS_QUEUED_INPUT_DATA;
}

/* Detach c from its group + drop the borrowed SSL_CTX ref, but leave c
 * allocated. After this, c->group is NULL and the embedding owner may safely
 * deinit; the only remaining link is into a loop-owned list. */
static void us_internal_connecting_socket_detach(struct us_connecting_socket_t *c, struct us_loop_t *loop) {
    if (c->group) {
        us_internal_socket_group_unlink_connecting_socket(c->group, c);
        c->group = NULL;
    }
    if (c->ssl_ctx) {
        us_internal_ssl_ctx_unref(c->ssl_ctx);
        c->ssl_ctx = NULL;
    }
    (void)loop;
}

void us_connecting_socket_free(struct us_connecting_socket_t *c) {
    // we can't just free c immediately, as it may be enqueued in the dns_ready_head list
    // instead, we move it to a close list and free it after the iteration
    us_internal_connecting_socket_detach(c, c->loop);
    c->next = c->loop->data.closed_connecting_head;
    c->loop->data.closed_connecting_head = c;
}

void us_connecting_socket_close(struct us_connecting_socket_t *c) {
    if (c->closed) return;
    c->closed = 1;
    c->next_attempt_ns = 0;
    for (struct us_socket_t *s = c->connecting_head; s; s = s->connect_next) {
        us_internal_socket_group_unlink_socket(s->group, s);

        us_poll_stop((struct us_poll_t *) s, s->group->loop);
        bsd_close_socket(us_poll_fd((struct us_poll_t *) s));

        /* Link this socket to the close-list and let it be deleted after this iteration */
        s->next = s->group->loop->data.closed_head;
        s->group->loop->data.closed_head = s;

        /* Mark the socket as closed */
        s->flags.is_closed = 1;
    }
    if (!c->error) {
        // if we have no error, we have to set that we were aborted aka we called close
        c->error = LIBUS_ECANCELED;
    }
    struct us_socket_group_t *group = c->group;

    if (c->pending_resolve_callback) {
        // The DNS callback has not been drained. Try to remove c from the
        // request's notify list so it never fires. Returns 0 if the result is
        // already set (the callback has fired), in which case
        // after_resolve will see c->closed and finish teardown.
        if (c->addrinfo_req && Bun__addrinfo_cancel(c->addrinfo_req, c)) {
            group->loop->num_polls--;
            c->pending_resolve_callback = 0;
            Bun__addrinfo_freeRequest(c->addrinfo_req, 0);
            c->addrinfo_req = 0;
            us_dispatch_connecting_error(c, c->error);
            us_connecting_socket_free(c);
        } else {
            /* Can't cancel — the resolve callback is already queued. Detach
             * from the group NOW so the owner can deinit; after_resolve will
             * see c->closed and only push c to the loop's closed list without
             * touching the (possibly freed) group. Balance the keep-alive here
             * for the same reason. */
            group->loop->num_polls--;
            us_dispatch_connecting_error(c, c->error);
            us_internal_connecting_socket_detach(c, group->loop);
        }
        return;
    }

    if (c->addrinfo_req) {
        /* Invalidate the cache entry for a failed connect (addresses may be
         * stale) and for a resolver failure (never cache a negative result). */
        Bun__addrinfo_freeRequest(c->addrinfo_req, c->error != LIBUS_ECANCELED || c->error_is_dns);
        c->addrinfo_req = 0;
    }
    us_dispatch_connecting_error(c, c->error);
    us_connecting_socket_free(c);
}

/* Tear the fd down and tell whoever holds `s` that it is gone, exactly once and whoever closed
 * it: on_close if it opened, on_connect_error(connect_error) if it never did. */
static struct us_socket_t *us_internal_socket_close_and_notify(struct us_socket_t *s, int code, void *reason, int connect_error) {
  if (s->ssl && s->ssl_in_use) {
    /* A JS callback running from inside SSL_do_handshake/SSL_read (ALPN, SNI,
     * keylog, ...) destroyed this socket. Closing now frees the SSL and
     * releases context state BoringSSL is still reading on the stack; defer
     * the close to the SSL driver's epilogue instead, preserving the close
     * code so a requested reset still resets. */
    s->ssl_pending_detach = 1;
    s->ssl_pending_close_code = (unsigned char) code;
    return s;
  }
    if (!us_socket_is_closed(s)) {
        struct us_loop_t *loop = s->group->loop;

        if (s->flags.low_prio_state == 1) {
            /* Unlink this socket from the low-priority queue */
            if (s == loop->data.low_prio_iterator) loop->data.low_prio_iterator = s->next;
            if (!s->prev) loop->data.low_prio_head = s->next;
            else s->prev->next = s->next;

            if (s->next) s->next->prev = s->prev;

            s->prev = 0;
            s->next = 0;
            s->flags.low_prio_state = 0;
            s->group->low_prio_count--;
            us_internal_disable_sweep_timer(loop);
            /* Mirror the else branch: if this was the last thing keeping the
             * group linked, drop it from the loop now rather than waiting for
             * the next link/unlink to notice. */
            us_internal_group_maybe_unlink(s->group);
        } else {
            us_internal_socket_group_unlink_socket(s->group, s);
        }
        #ifdef LIBUS_USE_KQUEUE
            // kqueue automatically removes the fd from the set on close
            // we can skip the system call for that case
            us_internal_loop_update_pending_ready_polls(loop, (struct us_poll_t *)s, 0, us_poll_events((struct us_poll_t*)s), 0);
        #else
            /* Disable any instance of us in the pending ready poll list */
            us_poll_stop((struct us_poll_t *) s, loop);
        #endif

        if (code == LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET) {
            // Prevent entering TIME_WAIT state when forcefully closing
            struct linger l = { 1, 0 };
            setsockopt(us_poll_fd((struct us_poll_t *)s), SOL_SOCKET, SO_LINGER, (const char*)&l, sizeof(l));
        }

        bsd_close_socket(us_poll_fd((struct us_poll_t *) s));

        /* A descriptor is free: a listener that found none need not wait for its deadline. */
        if (UNLIKELY(loop->data.accept_retry_ns)) {
            loop->data.accept_retry_ns = 1;
        }

        loop->data.num_lingering -= s->lingering;

        /* Mark the socket as closed */
        s->flags.is_closed = 1;

        /* The fd is closed first: a handler may dial again (node:net autoSelectFamily). */
        struct us_socket_t *res = s;
        if (!(us_internal_poll_type(&s->p) & POLL_TYPE_SEMI_SOCKET)) {
            res = s->ssl ? us_internal_ssl_on_close(s, code, reason)
                         : us_dispatch_close(s, code, reason);
        } else if (!s->connect_state) {
            /* Before the handler, so a retry from inside it resolves the name again. */
            us_internal_socket_release_addrinfo(s, connect_error != LIBUS_ECANCELED);
            res = us_dispatch_connect_error(s, connect_error);
        }
        /* A candidate of a us_connecting_socket_t is held through that, which hears
         * on_connecting_error once every candidate has failed. */

        if (s->group->loop->data.ssl_data) us_internal_ssl_detach(s);

        /* Link this socket to the close-list and let it be deleted after this iteration */
        s->next = loop->data.closed_head;
        loop->data.closed_head = s;

        /* preserve the return value from on_close if its called */
        return res;
    }

    return s;
}

/* Bypasses the SSL layer entirely — the public us_socket_close() routes through
 * us_internal_ssl_close() first so a client-initiated close sends close_notify and (with
 * code==0) waits for the peer's, instead of slamming the fd shut and racing the peer's
 * handshake/secureConnection event. openssl.cpp re-enters here once that graceful path is done. */
struct us_socket_t *us_internal_socket_close_raw(struct us_socket_t *s, int code, void *reason) {
    /* Not an error a connect can fail with, so the holder can tell the two apart. */
    return us_internal_socket_close_and_notify(s, code, reason, LIBUS_ECANCELED);
}

void us_internal_socket_connect_failed(struct us_socket_t *s, int error) {
    us_internal_socket_close_and_notify(s, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, NULL, error);
}

__attribute__((always_inline)) struct us_socket_t *us_socket_close(struct us_socket_t *s, int code, void *reason) {
    if (s->ssl && !us_socket_is_closed(s)) {
        return us_internal_ssl_close(s, code, reason);
    }
    return us_internal_socket_close_raw(s, code, reason);
}

struct us_socket_t *us_socket_close_now(struct us_socket_t *s) {
    /* The graceful close sends what it can and may then wait, for the spill or for the peer. A close defers at most once. */
    /* It ends with a close_notify, which says that the stream is whole. After a write that fell short the owner may hold the rest. */
    us_socket_close(s, s->ssl && s->flags.last_write_failed ? LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN : LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
    return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, NULL);
}

struct us_socket_t *us_socket_close_fin_then_reset(struct us_socket_t *s) {
#ifdef __APPLE__
    if (!us_socket_is_closed(s)) {
        /* XNU resets a closed socket once it has been in FIN_WAIT_2 for TCP_KEEPINTVL * TCP_KEEPCNT. The option's unit
         * is a second, but the product is 32 bits of milliseconds: 1000 * 158913790 wraps to 48. See TCP_CONN_MAXIDLE in
         * https://github.com/apple-oss-distributions/xnu/blob/main/bsd/netinet/tcp_timer.h */
        int one = 1, count_for_48_ms = 158913790;
        setsockopt(us_poll_fd(&s->p), IPPROTO_TCP, TCP_KEEPINTVL, &one, sizeof(one));
        setsockopt(us_poll_fd(&s->p), IPPROTO_TCP, TCP_KEEPCNT, &count_for_48_ms, sizeof(count_for_48_ms));
        setsockopt(us_poll_fd(&s->p), IPPROTO_TCP, TCP_NOTIMEWAIT, &one, sizeof(one));
        return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, NULL);
    }
#elif defined(__linux__)
    if (!us_socket_is_closed(s) && !s->ssl_spilled && !us_internal_has_unsent_bytes(s)) {
        /* Where a sandbox refuses the option, the FIN is worth the TIME_WAIT. */
        int no_fin_wait2 = -1;
        setsockopt(us_poll_fd(&s->p), IPPROTO_TCP, TCP_LINGER2, &no_fin_wait2, sizeof(no_fin_wait2));
        return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN, NULL);
    }
#endif
    return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, NULL);
}

#ifndef WIN32
void us_socket_read_now(struct us_socket_t *s) {
    if (us_socket_is_closed(s)) {
        return;
    }
    struct pollfd pollfd = { .fd = us_poll_fd(&s->p), .events = POLLIN };
    int hangup = poll(&pollfd, 1, 0) == 1 && (pollfd.revents & POLLHUP);
    us_internal_dispatch_ready_poll(&s->p, 0, hangup ? LIBUS_POLL_HANGUP : 0, LIBUS_SOCKET_READABLE);
}
#endif

void us_socket_set_owner_holds_tail(struct us_socket_t *s) {
    s->owner_holds_tail = 1;
}

struct us_socket_t *us_socket_close_lingering(struct us_socket_t *s) {
    /* After the peer's FIN there is nothing to wait for. */
    if ((s->read_eof && !s->ssl) || us_socket_is_closed(s) || !us_socket_is_established(s)) {
        return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
    }
    us_socket_timeout(s, LIBUS_LINGER_SECONDS);
    s->group->loop->data.num_lingering += !s->lingering;
    s->lingering = 1;
    /* The graceful TLS close sends the FIN behind its close_notify, and waits in the same way. */
    if (s->ssl) {
        return us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
    }
    us_internal_socket_raw_shutdown(s);
    /* Only a read sees the peer's FIN. */
    us_socket_resume(s);
    return s;
}

/* Re-arm writable for a backpressured write without resuming the read side of
 * a paused socket: us_poll_change sets absolute flags, so including READABLE
 * unconditionally would silently undo us_socket_pause mid-backpressure and
 * deliver data the caller asked to defer. */
void us_internal_rearm_writable(struct us_socket_t *s) {
    us_poll_change(&s->p, s->group->loop,
                   LIBUS_SOCKET_WRITABLE | ((s->flags.is_paused || s->read_eof) ? 0 : LIBUS_SOCKET_READABLE));
}

/* loop.c stops polling for writable after an on_writable that left last_write_failed clear. */
void us_socket_request_writable(struct us_socket_t *s) {
    if (us_socket_is_closed(s)) return;
    s->flags.last_write_failed = 1;
    us_internal_rearm_writable(s);
}

void us_internal_socket_reject_send(struct us_socket_t *s, int error) {
    /* A connect in progress reports its own failure. */
    if (s->send_rejected || !us_socket_is_established(s)) {
        return;
    }
    /* 0 to 2 are close codes. */
    int code = error - US_SEND_ERROR_BASE;
    s->send_rejected = 1;
    s->rejected_send_error = code > 2 && code <= UINT8_MAX ? code : LIBUS_ECONNRESET - US_SEND_ERROR_BASE;
    us_internal_socket_raw_shutdown(s);
    if (s->ssl) {
        us_internal_rearm_writable(s);
    } else {
        /* On Linux a unix socket with a full send buffer stays unwritable after the shutdown. */
        us_internal_loop_close_unresumable_socket(s->group->loop, s, 0);
    }
}

struct us_socket_t *us_internal_socket_close_after_rejected_send(struct us_socket_t *s) {
    /* An owner that already let go reads nothing. */
    int unread = !s->ssl_close_after_spill && us_socket_queued_input(s) == LIBUS_QUEUED_INPUT_DATA;
    if (s->ssl) {
        return us_internal_ssl_close_after_rejected_send(s, unread);
    }
    return unread && !s->flags.is_paused ? s : us_internal_socket_close_raw(s, LIBUS_ECONNRESET, NULL);
}

/* macOS can report more bytes sent than it was given (golang/go#61060). How many it took is unknown, so nothing
 * may follow them. ECONNABORTED is a peer-gone errno, so it is never retried; the shutdown is for the writers that
 * take any failed send for backpressure. */
static ssize_t us_internal_reject_excess_send(struct us_socket_t *s, ssize_t written, size_t length) {
    if (written < 0 || (size_t) written <= length) {
        return written;
    }
#ifdef _WIN32
    us_internal_socket_reject_send(s, WSAECONNABORTED);
    WSASetLastError(WSAECONNABORTED);
#else
    us_internal_socket_reject_send(s, ECONNABORTED);
#endif
    errno = ECONNABORTED;
    return -1;
}

int us_socket_get_error(struct us_socket_t *s) {
    int error = 0;
    socklen_t len = sizeof(error);
    if (getsockopt(us_poll_fd(&s->p), SOL_SOCKET, SO_ERROR, (char *) &error, &len) == -1) {
        return LIBUS_ERR;
    }
    return error;
}

/* See libusockets.h: whether a zero-progress write on a writable event proves
 * the peer is gone. Only the IOCP backend has to ask the kernel. */
int us_socket_stalled_write_means_peer_gone(struct us_socket_t *s) {
#ifdef LIBUS_USE_IOCP
    if (us_socket_is_closed(s) || us_socket_get_error(s) != 0) {
        return 1;
    }
    /* Windows does not reliably latch a received RST in SO_ERROR; the reset surfaces on the next
     * I/O. A zero-byte send observes it without touching the stream. */
    if (send(us_poll_fd(&s->p), "", 0, 0) != SOCKET_ERROR) {
        return 0;
    }
    int err = WSAGetLastError();
    /* WSAESHUTDOWN means our own shutdown(SD_SEND) ran, not a peer reset. */
    return err != WSAEWOULDBLOCK && err != WSAESHUTDOWN;
#else
    return 1;
#endif
}

int us_socket_delivered_bytes(struct us_socket_t *s, uint64_t *bytes) {
    if (us_socket_is_closed(s)) {
        return -1;
    }
    return bsd_socket_delivered_bytes(us_poll_fd(&s->p), bytes);
}

int us_socket_delivered_since(struct us_socket_t *s, uint64_t *mark, uint64_t min_bytes) {
    uint64_t now;
    if (us_socket_delivered_bytes(s, &now) != 0 || now < *mark || now - *mark < min_bytes) {
        return 0;
    }
    *mark = now;
    return 1;
}

int us_socket_write2(struct us_socket_t *s, const char *header, int header_length, const char *payload, int payload_length) {
    if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
        return 0;
    }

    ssize_t sent = bsd_write2(us_poll_fd(&s->p), header, header_length, payload, payload_length);
    int written = us_internal_reject_excess_send(s, sent, (size_t) header_length + (size_t) payload_length);
    if (written != header_length + payload_length) {
        s->flags.last_write_failed = 1;
        us_internal_rearm_writable(s);
    }

    return written < 0 ? 0 : written;
}

struct us_socket_t *us_socket_from_fd(struct us_socket_group_t *group, unsigned char kind, struct ssl_ctx_st *ssl_ctx, int socket_ext_size, LIBUS_SOCKET_DESCRIPTOR fd, int options, int ipc) {
    struct us_poll_t *p1 = us_create_poll(group->loop, sizeof(struct us_socket_t) + socket_ext_size);
    us_poll_init(p1, fd, POLL_TYPE_SOCKET);
    int open_paused = (options & LIBUS_SOCKET_OPEN_PAUSED) && !ssl_ctx;
    int rc = us_poll_start_rc(p1, group->loop, (open_paused ? 0 : LIBUS_SOCKET_READABLE) | LIBUS_SOCKET_WRITABLE);
    if (rc != 0) {
        us_poll_free(p1, group->loop);
        return 0;
    }

    struct us_socket_t *s = (struct us_socket_t *) p1;
    us_internal_socket_init(s, group, kind, options & LIBUS_SOCKET_ALLOW_HALF_OPEN);
    s->flags.is_paused = open_paused;
    s->flags.is_ipc = ipc;

    /* We always use nodelay */
    bsd_socket_nodelay(fd, 1);
    apple_no_sigpipe(fd);
    bsd_set_nonblocking(fd);
    us_internal_socket_group_link_socket(group, s);

    /* Bun.connect({fd, tls}) hands us an already-connected fd that should
     * speak TLS from the first byte (no STARTTLS). Mirror connect_resolved_dns
     * — attach SSL here so the caller's onOpen()/startTLSHandshake() see
     * s->ssl set. The IPC path passes ssl_ctx == NULL. */
    if (ssl_ctx) {
        us_internal_ssl_attach(s, ssl_ctx, 1, NULL, NULL);
    }

    return s;
}

void *us_socket_get_native_handle(struct us_socket_t *s) {
    if (s->ssl) {
        return us_internal_ssl_get_native_handle(s);
    }
    return (void *) (uintptr_t) us_poll_fd((struct us_poll_t *) s);
}

void *us_connecting_socket_get_native_handle(struct us_connecting_socket_t *c) {
    return (void *) (uintptr_t) -1;
}

int us_socket_write(struct us_socket_t *s, const char *data, int length) {
    if (s->ssl) {
        return us_internal_ssl_write(s, data, length);
    }
    if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
        return 0;
    }

    int written = us_internal_reject_excess_send(s, bsd_send(us_poll_fd(&s->p), data, length), length);
    if (written != length) {
        s->flags.last_write_failed = 1;
        us_internal_rearm_writable(s);
    }

    return written < 0 ? 0 : written;
}

#ifndef _WIN32
/* send() errnos that mean the peer or the path to it is gone: no retry can
 * ever succeed, so they are reported to the caller immediately (libuv fails
 * the write request for these in uv__try_write, unix/stream.c; only the
 * EAGAIN/ENOBUFS class waits for another writable event). Mirrored by the
 * blanket `result < -1` fatal handling in h2_frame_parser's
 * is_transport_fatal_write_result - classification lives here only. */
static int us_internal_send_errno_is_peer_gone(int e) {
    switch (e) {
    case EPIPE:
    case ECONNRESET:
    case ECONNABORTED:
    case ENOTCONN:
    case ETIMEDOUT:
    case ENETDOWN:
    case ENETUNREACH:
    case EHOSTUNREACH:
        return 1;
    default:
        return 0;
    }
}

/* One retry runs per writable dispatch (one event-loop iteration), so 32
 * consecutive failures is far beyond any observed transient race window
 * (the macOS EPROTOTYPE race resolves within a dispatch or two) while still
 * surfacing a genuinely wedged transport within microseconds. */
#define US_UNCLASSIFIED_SEND_RETRY_LIMIT 32
#endif

/* Classifies a send() on `s` that just returned < 0: 0 = retry from a writable event, else the
 * platform's error code (errno, a WSA code on Windows) of a send that no retry can save. */
static int us_internal_classify_failed_send(struct us_socket_t *s) {
    /* bsd_send already retries EINTR; bsd_would_block() reads errno on
     * POSIX and WSAGetLastError() on Windows. ENOBUFS/ENOMEM are
     * transient kernel resource exhaustion on a healthy connection -
     * classifying them as fatal made the node:net drain path drop the
     * buffered bytes on a socket that kept flowing. */
    if (bsd_would_block() || bsd_send_is_transient_error()) {
        return 0;
    }
#ifndef _WIN32
    /* Anything else that is not a known peer-gone errno gets a BOUNDED
     * retry through the same rearm/writable machinery as would-block.
     * Kernels return racy, non-terminal errnos from send() on sockets
     * that are still perfectly usable - macOS EPROTOTYPE while the
     * connection is concurrently mutating is the canonical case, and
     * libuv retries it (RETRY_ON_WRITE_ERROR,
     * https://github.com/libuv/libuv/blob/v1.x/src/unix/stream.c) -
     * so failing the write on first sight killed live connections.
     * But the retry must not be unbounded: an errno that persists across
     * many consecutive writable dispatches with no successful send in
     * between means the transport is dead in a way the kernel will not
     * name on the write side, and silently re-arming forever jams the
     * connection (buffered bytes never drain and no error ever
     * surfaces). After the limit, report the errno like the peer-gone
     * class so the caller can fail the write. */
    if (!us_internal_send_errno_is_peer_gone(errno) &&
        s->unclassified_send_failures < US_UNCLASSIFIED_SEND_RETRY_LIMIT) {
        s->unclassified_send_failures++;
        return 0;
    }
    return errno;
#else
    /* Windows: report the raw (positive) WSA code, which SocketGroup::errno
     * decodes. A real code keeps fatal sends distinguishable from
     * the legacy -1 closed/shutdown sentinel so the h2 parser can latch
     * them (flood tests hung on Windows because a fatal send looked like
     * backpressure). Keep 1 as the floor for a zero/garbage WSA value.
     * See a5e7ba5905 before widening what counts as fatal
     * (drain-into-RST on test-http-no-content-length). */
    int wsa_send_error = WSAGetLastError();
    return wsa_send_error > 1 ? wsa_send_error : 1;
#endif
}

int us_socket_write_check_error(struct us_socket_t *s, const char *data, int length, int *fatal_write_error) {
    if (fatal_write_error) *fatal_write_error = 0;
    if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
        return 0;
    }
    if (s->ssl) {
        int written = us_internal_ssl_write(s, data, length);
        if (fatal_write_error) *fatal_write_error = us_internal_ssl_fatal_write_error(s);
        return written;
    }

    int written = us_internal_reject_excess_send(s, bsd_send(us_poll_fd(&s->p), data, length), length);
    if (written < 0) {
        int fatal_send_error = us_internal_classify_failed_send(s);
        if (!fatal_send_error) {
            s->flags.last_write_failed = 1;
            us_internal_rearm_writable(s);
            return 0;
        }
        /* Only reported: an owner that gives up on its bytes calls us_internal_socket_reject_send. */
        if (fatal_write_error) *fatal_write_error = fatal_send_error;
        return 0;
    }
    s->unclassified_send_failures = 0;
    if (written != length) {
        s->flags.last_write_failed = 1;
        us_internal_rearm_writable(s);
    }
    return written;
}

int us_socket_writev(struct us_socket_t *s, const struct us_iovec_t *iov, int count) {
    if (s->ssl) {
        return us_internal_ssl_writev(s, iov, count);
    }
    return us_socket_raw_writev(s, iov, count);
}

int us_socket_raw_writev(struct us_socket_t *s, const struct us_iovec_t *iov, int count) {
    if (!us_internal_socket_can_raw_write(s)) {
        return 0;
    }

    size_t total = 0;
    for (int i = 0; i < count; i++) total += iov[i].iov_len;

    ssize_t written = us_internal_reject_excess_send(s, bsd_writev(us_poll_fd(&s->p), iov, count), total);
    if (written != (ssize_t)total) {
        s->flags.last_write_failed = 1;
        us_internal_rearm_writable(s);
    }

    return written < 0 ? 0 : (int)written;
}

int us_internal_socket_raw_write(struct us_socket_t *s, const char *data, int length, int *fatal_send_error) {
    /* Bypass-TLS path: openssl.cpp uses this to flush close_notify *after*
     * SSL_shutdown() has marked the SSL layer shut down, so checking
     * us_socket_is_shut_down() here would deadlock the alert in userspace.
     * Gate only on fd close and TCP-level FIN. */
    if (!us_internal_socket_can_raw_write(s)) {
        return 0;
    }

    int written = us_internal_reject_excess_send(s, bsd_send(us_poll_fd(&s->p), data, length), length);
    int fatal = 0;
    if (written >= 0) {
        s->unclassified_send_failures = 0;
    } else if (fatal_send_error) {
        fatal = *fatal_send_error = us_internal_classify_failed_send(s);
    }
    if (written != length) {
        s->flags.last_write_failed = 1;
        if (!fatal) us_internal_rearm_writable(s);
    }

    return written < 0 ? 0 : written;
}

int us_socket_raw_write(struct us_socket_t *s, const char *data, int length) {
    return us_internal_socket_raw_write(s, data, length, NULL);
}

#if !defined(_WIN32)
/* Send a message with data and an attached file descriptor, for use in IPC. Returns the number of bytes written. If that
    number is less than the length, the file descriptor was not sent. */
int us_socket_ipc_write_fd(struct us_socket_t *s, const char *data, int length, int fd) {
    if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
        return 0;
    }

    struct msghdr msg = {0};
    struct iovec iov = {0};
    char cmsgbuf[CMSG_SPACE(sizeof(int))];

    iov.iov_base = (void *) data;
    iov.iov_len = length;

    msg.msg_iov = &iov;
    msg.msg_iovlen = 1;
    msg.msg_control = cmsgbuf;
    msg.msg_controllen = CMSG_SPACE(sizeof(int));

    struct cmsghdr *cmsg = CMSG_FIRSTHDR(&msg);
    cmsg->cmsg_level = SOL_SOCKET;
    cmsg->cmsg_type = SCM_RIGHTS;
    cmsg->cmsg_len = CMSG_LEN(sizeof(int));

    *(int *) CMSG_DATA(cmsg) = fd;

    int sent = bsd_sendmsg(us_poll_fd(&s->p), &msg, 0);

    if (sent < 0) {
        int is_full = errno == EAGAIN || errno == EWOULDBLOCK || errno == ENOBUFS;
#ifdef __APPLE__
        /* The descriptor has to fit in the socket's buffer in one piece. If the reader is behind and it does not, macOS
           says EMSGSIZE where Linux says EAGAIN. On Linux EMSGSIZE never passes, so a retry there would not end. */
        is_full = is_full || errno == EMSGSIZE;
#endif
        if (is_full) {
            s->flags.last_write_failed = 1;
            us_poll_change(&s->p, s->group->loop, LIBUS_SOCKET_READABLE | LIBUS_SOCKET_WRITABLE);
            return 0;
        }
        if (us_internal_send_errno_is_peer_gone(errno)) {
            /* The loop closes the socket once it has read what the peer wrote before it left. */
            us_internal_socket_reject_send(s, errno);
            return 0;
        }
        return -1;
    }

    if (sent != length) {
        s->flags.last_write_failed = 1;
        us_internal_rearm_writable(s);
    }

    return sent;
}
#endif

__attribute__((always_inline)) void *us_socket_ext(struct us_socket_t *s) {
    return s + 1;
}

__attribute__((always_inline)) void *us_connecting_socket_ext(struct us_connecting_socket_t *c) {
    return c + 1;
}

__attribute__((always_inline)) int us_socket_is_shut_down(struct us_socket_t *s) {
    if (s->ssl) {
        return us_internal_ssl_is_shut_down(s);
    }
    return us_internal_poll_type(&s->p) == POLL_TYPE_SOCKET_SHUT_DOWN;
}

int us_connecting_socket_is_shut_down(struct us_connecting_socket_t *c) {
    return c->shutdown;
}

void us_internal_socket_raw_shutdown(struct us_socket_t *s) {
    /* Todo: should we emit on_close if calling shutdown on an already half-closed socket?
     * We need more states in that case, we need to track RECEIVED_FIN
     * so far, the app has to track this and call close as needed */
    if (us_internal_socket_can_raw_write(s)) {
        us_internal_poll_set_type(&s->p, POLL_TYPE_SOCKET_SHUT_DOWN);
        int events = us_poll_events(&s->p) & LIBUS_SOCKET_READABLE;
#ifndef LIBUS_USE_EPOLL
        /* After read_eof the poll may have no events armed. Arm READABLE so the loop sees the EOF again and closes the socket.
         * epoll reports the hangup with nothing armed. */
        if (s->read_eof) {
            events = LIBUS_SOCKET_READABLE;
        }
#endif
        us_poll_change(&s->p, s->group->loop, events);
        bsd_shutdown_socket(us_poll_fd((struct us_poll_t *) s));
    }
}

__attribute__((always_inline)) void us_socket_shutdown(struct us_socket_t *s) {
    /* Nothing to half-close yet, and POLL_TYPE_SOCKET_SHUT_DOWN would pass for a socket that opened. */
    if (!us_socket_is_established(s)) {
        return;
    }
    if (s->ssl) {
        us_internal_ssl_shutdown(s);
        return;
    }
    us_internal_socket_raw_shutdown(s);
}

void us_connecting_socket_shutdown(struct us_connecting_socket_t *c) {
    c->shutdown = 1;
}

int us_connecting_socket_get_error(struct us_connecting_socket_t *c) {
    return c->error;
}

int us_connecting_socket_get_dns_error(struct us_connecting_socket_t *c) {
    return c->error_is_dns ? c->error : 0;
}

unsigned int us_get_remote_address_info(char *buf, struct us_socket_t *s, int *port)
{
    // This function is manual inlining + modification of
    //      us_socket_remote_address
    // To get { ip, port, is_ipv6 } for Bun.serve().requestIP()
    struct bsd_addr_t addr;
    if (bsd_remote_addr(us_poll_fd(&s->p), &addr)) {
        return 0;
    }

    int length = bsd_addr_get_ip_length(&addr);
    if (!length) {
        return 0;
    }

    memcpy(buf, bsd_addr_get_ip(&addr), length);
    *port = bsd_addr_get_port(&addr);

    return length;
}

unsigned int us_get_local_address_info(char *buf, struct us_socket_t *s, int *port)
{
    struct bsd_addr_t addr;
    if (bsd_local_addr(us_poll_fd(&s->p), &addr)) {
        return 0;
    }

    int length = bsd_addr_get_ip_length(&addr);
    if (!length) {
        return 0;
    }

    memcpy(buf, bsd_addr_get_ip(&addr), length);
    *port = bsd_addr_get_port(&addr);

    return length;
}

void us_socket_nodelay(struct us_socket_t *s, int enabled) {
    if (!us_socket_is_shut_down(s)) {
        bsd_socket_nodelay(us_poll_fd((struct us_poll_t *) s), enabled);
    }
}

#ifndef EBADF
#define EBADF 9
#endif

/* Returns 0 on success or a negative platform errno. */
int us_socket_set_tos(struct us_socket_t *s, int tos) {
    if (us_socket_is_closed(s)) {
        return -EBADF;
    }
    return bsd_socket_set_tos(us_poll_fd((struct us_poll_t *) s), tos);
}

/* Returns the current TOS / traffic class (>= 0) or a negative platform errno. */
int us_socket_get_tos(struct us_socket_t *s) {
    if (us_socket_is_closed(s)) {
        return -EBADF;
    }
    return bsd_socket_get_tos(us_poll_fd((struct us_poll_t *) s));
}

/// Returns 0 on success. Returned error values depend on the platform.
/// - on posix, returns `errno`
/// - on windows, returns `WSAGetLastError()`
int us_socket_keepalive(us_socket_r s, int enabled, unsigned int delay) {
    if (!us_socket_is_shut_down(s)) {
        return bsd_socket_keepalive(us_poll_fd((struct us_poll_t *) s), enabled, delay);
    }
    return 0;
}

int us_socket_keepalive_probes(us_socket_r s, unsigned int interval, unsigned int count) {
    return bsd_socket_keepalive_probes(us_poll_fd((struct us_poll_t *) s), interval, count);
}

void us_socket_pause(struct us_socket_t *s) {
    if (s->flags.is_paused) return;
    // closed cannot be paused because it is already closed
    if (us_socket_is_closed(s)) return;
    // we are readable and writable so we can just pause readable side; after our FIN nothing new waits for writable
    us_poll_change(&s->p, s->group->loop,
                   us_internal_socket_can_raw_write(s) ? LIBUS_SOCKET_WRITABLE : us_poll_events(&s->p) & LIBUS_SOCKET_WRITABLE);
    s->flags.is_paused = 1;
}

void us_socket_resume(struct us_socket_t *s) {
    if (!s->flags.is_paused) return;
    s->flags.is_paused = 0;
    // closed cannot be resumed
    if (us_socket_is_closed(s)) return;

    int events = (s->read_eof ? 0 : LIBUS_SOCKET_READABLE) | (us_poll_events(&s->p) & LIBUS_SOCKET_WRITABLE);
    if (!us_socket_is_shut_down(s)) {
        // still writable: a FIN of ours would have left the socket read-only
        events |= LIBUS_SOCKET_WRITABLE;
    }
    if (us_poll_change(&s->p, s->group->loop, events) != 0) {
        /* The dispatcher parked this socket while it was paused (loop.c) and the
         * kernel refused to take it back: nothing would ever deliver its tail,
         * end or close again, so fail it like a failed first registration. Defer
         * the close to the loop because the close handler frees state that
         * resume's callers (uWS ending a response, a body read in JS) still use. */
        int err = LIBUS_ERR;
        us_internal_loop_close_unresumable_socket(s->group->loop, s, err > 2 ? err : LIBUS_ECONNRESET);
    }
}
