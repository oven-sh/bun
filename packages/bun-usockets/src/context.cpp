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

#include "internal/internal.h"
#include "libusockets.h"
#include <errno.h>
#include <stddef.h>
#include <stdlib.h>
#include <string.h>
#ifndef _WIN32
#include <arpa/inet.h>
#include <netinet/in.h>
#endif
#define CONCURRENT_CONNECTIONS 4
/* Staggered dial: stop opening new addresses on the timer while this many are still pending. */
#define MAX_PENDING_CONNECTIONS 6

/* Defined in Rust (src/uws_sys/SocketKind.rs) so the ordinal tracks the enum. */
extern "C" const unsigned char BUN_SOCKET_KIND_BUN_SOCKET_TCP;

#if defined(BUN_DEBUG) || (defined(__has_feature) && __has_feature(address_sanitizer)) || defined(__SANITIZE_ADDRESS__)
#include <assert.h>
#define US_ASSERT(x) assert(x)
#else
#define US_ASSERT(x) ((void)0)
#endif

// clang-format off

/* ── Group lifecycle ────────────────────────────────────────────────────── */

void us_socket_group_init(struct us_socket_group_t *group, struct us_loop_t *loop,
                          const struct us_socket_vtable_t *vtable, void *ext) {
    memset(group, 0, sizeof(*group));
    group->loop = loop;
    group->vtable = vtable;
    group->ext = ext;
}

void us_socket_group_deinit(struct us_socket_group_t *group) {
    /* The owner is about to free the embedding storage. Every list head and the
     * low-prio count must be zero or some socket/listener/DNS request still
     * holds s->group / c->group / ls->accept_group into us — that's a UAF the
     * caller must close_all() away first. iterator != NULL means we're inside
     * a dispatch on this very group. Never deinit from inside a dispatch of one
     * of the group's own sockets, on_close included: the lists survive that
     * one (unlink_socket already advanced iterator), but close_raw and
     * us_internal_ssl_on_close read s->group->loop again when the handler
     * returns (us_internal_ssl_detach), and a deinit from inside
     * on_timeout/on_data would tear the floor out from under the sweep. Defer
     * it until the dispatch has unwound. */
    US_ASSERT(group->head_sockets == NULL);
    US_ASSERT(group->head_connecting_sockets == NULL);
    US_ASSERT(group->head_listen_sockets == NULL);
    US_ASSERT(group->low_prio_count == 0);
    US_ASSERT(group->iterator == NULL);
    if (group->linked) {
        us_internal_loop_unlink_group(group->loop, group);
        group->linked = 0;
    }
}

/* Close every connecting/connected socket in the group; if `also_listeners`,
 * close listen sockets too. Process-exit callers pass 0: a us_listen_socket_t
 * is 1:1 owned by a Zig Listener / uWS App that holds a raw pointer to it and
 * closes it in finalize(), so closing+freeing it here turns that into a UAF
 * (the original LSAN was only the *accepted* sockets, not the listener). */
void us_socket_group_close_all_ex(struct us_socket_group_t *group, int also_listeners, int thread_ends) {
    if (!group->loop) {
        /* A Windows named-pipe Listener never initializes its group. */
        return;
    }

    if (also_listeners) {
        /* Listeners first — stops new sockets from being accepted into
         * head_sockets while we're draining it. */
        while (group->head_listen_sockets) {
            us_listen_socket_close(group->head_listen_sockets);
        }
    }

    struct us_connecting_socket_t *c = group->head_connecting_sockets;
    while (c) {
        struct us_connecting_socket_t *nextC = c->next_pending;
        us_connecting_socket_close(c);
        c = nextC;
    }

    /* Drive the walk off group->iterator rather than a cached s->next: each
     * us_socket_close dispatches a JS close/handshake handler that may close a
     * *sibling*, and the sibling is what a plain cached `next` would point at.
     * us_internal_socket_group_unlink_socket advances group->iterator past any
     * socket it unlinks, so parking the next pointer there lets a handler free
     * it without leaving us a dangling step (same pattern as the timeout sweep
     * in loop.c). A socket a handler opens links in at the head, behind the
     * walk: it is not this call's to close, so a handler that always dials
     * again cannot keep the walk going. */
    group->iterator = group->head_sockets;
    while (group->iterator) {
        struct us_socket_t *s = group->iterator;
        group->iterator = s->next;
        /* Its owner ended this stream, so nothing of it is held back: every wait is over, and the kernel goes on delivering what it took. */
        if (s->ssl && us_internal_ssl_sealed_close_notify(s)) {
            us_internal_socket_close_raw(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, 0);
            continue;
        }
        /* A reset after a write that fell short: the owner may hold the rest. No close_notify from a thread that ends, whose answer nothing would read. */
        const int cut_short = s->ssl ? s->flags.last_write_failed : !thread_ends && s->owner_holds_tail && !s->lingering;
        us_socket_close(s, cut_short ? LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET : thread_ends ? LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN : LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, 0);
        /* A TLS socket may have *deferred* that: us_internal_ssl_close with
         * code==0 sends close_notify and, on WANT_READ, waits for the peer's
         * reply. Callers (e.g. Listener.deinit) free the embedding storage
         * next, which would leave s->group dangling. */
        if (!us_socket_is_closed(s)) {
            us_internal_socket_close_raw(s, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, 0);
        }
    }
    group->iterator = 0;

    /* Sockets parked in the loop-wide low-prio queue aren't in head_sockets
     * (the queue reuses prev/next), so they'd survive the walk above and later
     * dereference s->group into freed owner storage. Drain ours out now. */
    if (group->low_prio_count) {
        /* Don't pre-unlink — leave low_prio_state==1 so us_socket_close takes
         * its low-prio branch (which knows the socket is NOT in head_sockets
         * and decrements low_prio_count itself). That branch unlinks q before
         * dispatching the JS close/handshake handler, but the handler may
         * close any OTHER parked socket (whose close_raw then repoints its
         * `next` at the closed-socket list), so no pointer into the queue
         * survives a dispatch: re-scan from the head after every close. The
         * group->iterator trick from the walk above doesn't apply here — the
         * low-prio close branch never touches it. `budget` bounds the
         * re-scan. A close that is deferred ends here, as in the walk above. */
        struct us_internal_loop_data_t *ld = &group->loop->data;
        for (uint32_t budget = group->low_prio_count; budget && group->low_prio_count; budget--) {
            struct us_socket_t *q = ld->low_prio_head;
            while (q && q->group != group) {
                q = q->next;
            }
            if (!q) {
                break;
            }
            us_socket_close(q, thread_ends ? LIBUS_SOCKET_CLOSE_CODE_FAST_SHUTDOWN : LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, 0);
            if (!us_socket_is_closed(q)) {
                us_internal_socket_close_raw(q, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, 0);
            }
        }
        US_ASSERT(group->low_prio_count == 0);
    }
}

void us_socket_group_close_all(struct us_socket_group_t *group) {
    us_socket_group_close_all_ex(group, 1, 0);
}

__attribute__((always_inline)) struct us_loop_t *us_socket_group_loop(struct us_socket_group_t *group) {
    return group->loop;
}

__attribute__((always_inline)) void *us_socket_group_ext(struct us_socket_group_t *group) {
    return group->ext;
}

/* ── Link / unlink ──────────────────────────────────────────────────────── */

static inline int us_internal_group_is_empty(struct us_socket_group_t *group) {
    return group->head_sockets == NULL
        && group->head_connecting_sockets == NULL
        && group->head_listen_sockets == NULL
        && group->low_prio_count == 0;
}

static inline void us_internal_group_touched(struct us_socket_group_t *group) {
    if (!group->linked) {
        us_internal_loop_link_group(group->loop, group);
        group->linked = 1;
    }
}

void us_internal_group_maybe_unlink(struct us_socket_group_t *group) {
    if (group->linked && us_internal_group_is_empty(group)) {
        us_internal_loop_unlink_group(group->loop, group);
        group->linked = 0;
    }
}

void us_internal_socket_group_link_socket(struct us_socket_group_t *group, struct us_socket_t *s) {
    if (us_socket_is_closed(s)) return;

    s->group = group;
    s->next = group->head_sockets;
    s->prev = 0;
    if (group->head_sockets) {
        group->head_sockets->prev = s;
    }
    group->head_sockets = s;
    us_internal_group_touched(group);
    us_internal_enable_sweep_timer(group->loop);
    /* A socket that was connecting or parked brings a timeout that the last sweep left out. */
    us_internal_loop_arm_sweep(group->loop, s->timeout);
}

void us_internal_socket_group_unlink_socket(struct us_socket_group_t *group, struct us_socket_t *s) {
    /* We have to properly update the iterator used to sweep sockets for timeouts */
    if (s == group->iterator) {
        group->iterator = s->next;
    }

    struct us_socket_t* prev = s->prev;
    struct us_socket_t* next = s->next;
    if (prev == next) {
        group->head_sockets = 0;
    } else {
        if (prev) {
            prev->next = next;
        } else {
            group->head_sockets = next;
        }
        if (next) {
            next->prev = prev;
        }
    }
    us_internal_disable_sweep_timer(group->loop);
    us_internal_group_maybe_unlink(group);
}

void us_internal_socket_group_link_connecting_socket(struct us_socket_group_t *group, struct us_connecting_socket_t *c) {
    if (c->closed) return;

    c->group = group;
    c->next_pending = group->head_connecting_sockets;
    c->prev_pending = 0;
    if (group->head_connecting_sockets) {
        group->head_connecting_sockets->prev_pending = c;
    }
    group->head_connecting_sockets = c;
    us_internal_group_touched(group);
    us_internal_enable_sweep_timer(group->loop);
}

void us_internal_socket_group_unlink_connecting_socket(struct us_socket_group_t *group, struct us_connecting_socket_t *c) {
    struct us_connecting_socket_t* prev = c->prev_pending;
    struct us_connecting_socket_t* next = c->next_pending;
    if (prev == next) {
        group->head_connecting_sockets = 0;
    } else {
        if (prev) {
            prev->next_pending = next;
        } else {
            group->head_connecting_sockets = next;
        }
        if (next) {
            next->prev_pending = prev;
        }
    }
    us_internal_disable_sweep_timer(group->loop);
    us_internal_group_maybe_unlink(group);
}

/* ── Init ───────────────────────────────────────────────────────────────── */

void us_internal_socket_init(struct us_socket_t *s, struct us_socket_group_t *group, unsigned char kind, int allow_half_open) {
    memset((char *) s + offsetof(struct us_socket_t, timeout), 0, sizeof(struct us_socket_t) - offsetof(struct us_socket_t, timeout));
    s->timeout = LIBUS_NO_TIMEOUT;
    s->flags.allow_half_open = allow_half_open != 0;
    s->kind = kind;
    s->group = group;
}

/* ── Adopt ──────────────────────────────────────────────────────────────── */

struct us_socket_t *us_socket_adopt(struct us_socket_t *s, struct us_socket_group_t *group,
                                    unsigned char kind, int old_ext_size, int ext_size) {
    if (us_socket_is_closed(s) || us_socket_is_shut_down(s)) {
        return NULL;
    }
    struct us_socket_group_t *old_group = s->group;
    struct us_loop_t *loop = old_group->loop;

    if (s->flags.low_prio_state != 1) {
        /* This properly updates the iterator if in on_timeout */
        us_internal_socket_group_unlink_socket(old_group, s);
    } else if (old_group != group) {
        /* Stays on the loop-wide low-prio queue, but s->group changes owner —
         * keep both groups' invariants consistent so old_group can deinit. */
        old_group->low_prio_count--;
        group->low_prio_count++;
        us_internal_group_touched(group);
        us_internal_group_maybe_unlink(old_group);
    }

    struct us_connecting_socket_t *c = s->connect_state;
    struct us_socket_t *new_s = s;
    if (ext_size != -1) {
        struct us_poll_t *poll_ref = &s->p;
        new_s = (struct us_socket_t *) us_poll_resize(poll_ref, loop,
            sizeof(struct us_socket_t) - sizeof(struct us_poll_t) + old_ext_size,
            sizeof(struct us_socket_t) - sizeof(struct us_poll_t) + ext_size);
        if (new_s != s) {
            /* Mark the old socket as closed */
            s->flags.is_closed = 1;
            /* Link this socket to the close-list and let it be deleted after this iteration */
            s->next = loop->data.closed_head;
            loop->data.closed_head = s;
            /* Mark the old socket as adopted (reallocated) */
            s->flags.adopted = 1;
            /* Tell the event loop what is the new socket so we can route subsequent events */
            s->prev = new_s;
            if (s->ssl) {
                us_internal_ssl_socket_relocated(loop, s, new_s);
            }
        }
        if (c) {
            c->connecting_head = new_s;
            c->group = group;
            c->kind = kind;
            c->timeout = LIBUS_NO_TIMEOUT;
            us_internal_socket_group_unlink_connecting_socket(old_group, c);
            us_internal_socket_group_link_connecting_socket(group, c);
        }
    }
    new_s->group = group;
    new_s->kind = kind;
    new_s->timeout = LIBUS_NO_TIMEOUT;

    if (new_s->flags.low_prio_state == 1) {
        /* update pointers in low-priority queue */
        if (s == loop->data.low_prio_iterator) loop->data.low_prio_iterator = new_s;
        if (!new_s->prev) loop->data.low_prio_head = new_s;
        else new_s->prev->next = new_s;

        if (new_s->next) new_s->next->prev = new_s;
    } else {
        us_internal_socket_group_link_socket(group, new_s);
    }
    return new_s;
}

/* ── Listen ─────────────────────────────────────────────────────────────── */

static void us_internal_init_listen_socket(struct us_listen_socket_t *ls,
                                           struct us_socket_group_t *group,
                                           unsigned char kind, struct ssl_ctx_st *ssl_ctx,
                                           int options, int socket_ext_size) {
    /* The listener itself never dispatches, so it has no kind. */
    us_internal_socket_init(&ls->s, group, 0, options & LIBUS_SOCKET_ALLOW_HALF_OPEN);

    ls->accept_group = group;
    ls->accept_kind = kind;
    ls->ssl_ctx = ssl_ctx;
    if (ssl_ctx) us_internal_ssl_ctx_up_ref(ssl_ctx);
    ls->server_names = NULL;
    ls->socket_ext_size = socket_ext_size;
    ls->deferred_accept = 0;
    ls->accept_paused = (options & LIBUS_SOCKET_OPEN_PAUSED) && !ssl_ctx;
    ls->shared = 0;

    /* Link into the group so close_all() / test-isolation can find it. */
    ls->next = group->head_listen_sockets;
    group->head_listen_sockets = ls;
    us_internal_group_touched(group);
}

struct us_listen_socket_t *us_socket_group_listen(struct us_socket_group_t *group,
        unsigned char kind, struct ssl_ctx_st *ssl_ctx,
        const char *host, int port, int options, int socket_ext_size, int *error, int *dns_error) {
    us_fd_t listen_socket_fd = bsd_create_listen_socket(host, port, options, error, dns_error);
    if (!listen_socket_fd) {
        return 0;
    }

    struct us_poll_t *p = us_internal_start_poll(group->loop, std::move(listen_socket_fd), POLL_TYPE_SEMI_SOCKET,
                                                 sizeof(struct us_listen_socket_t), LIBUS_SOCKET_READABLE);
    if (!p) {
        *error = errno;
        return 0;
    }

    struct us_listen_socket_t *ls = (struct us_listen_socket_t *) p;
    us_internal_init_listen_socket(ls, group, kind, ssl_ctx, options, socket_ext_size);

    if (options & LIBUS_LISTEN_DEFER_ACCEPT) {
        ls->deferred_accept = bsd_set_defer_accept(us_poll_fd(p));
    }

    return ls;
}

struct us_listen_socket_t *us_socket_group_listen_fd(struct us_socket_group_t *group,
        unsigned char kind, struct ssl_ctx_st *ssl_ctx,
        LIBUS_SOCKET_DESCRIPTOR fd, int backlog, int options, int socket_ext_size, int *error) {
    if (bsd_check_socket_type(fd, SOCK_STREAM)) {
        *error = LIBUS_ERR;
        return 0;
    }
    /* Validate with listen(2) before touching the descriptor's flags: on failure the caller keeps
     * the fd (it may be its stdio), and a non-socket must come back untouched. */
    if (listen(fd, backlog > 0 ? backlog : 512)) {
        int listen_err = LIBUS_ERR;
        /* Windows rejects listen() on a duplicate of an already-listening socket, where POSIX
         * no-ops it; cluster workers each listen on their own dup of one shared fd. */
        if (!bsd_socket_is_listening(fd)) {
            *error = listen_err;
            return 0;
        }
    }
    apple_no_sigpipe(fd);
    bsd_set_nonblocking(fd);

    struct us_poll_t *p = us_internal_start_poll(group->loop, fd, POLL_TYPE_SEMI_SOCKET,
                                                 sizeof(struct us_listen_socket_t), LIBUS_SOCKET_READABLE);
    if (!p) {
        *error = LIBUS_ERR;
        return 0;
    }
#ifdef _WIN32
    us_internal_poll_set_shared(p);
#endif

    struct us_listen_socket_t *ls = (struct us_listen_socket_t *) p;
    us_internal_init_listen_socket(ls, group, kind, ssl_ctx, options, socket_ext_size);
    /* The process that handed over the descriptor can still hold it. */
    ls->shared = 1;

    if (options & LIBUS_LISTEN_DEFER_ACCEPT) {
        ls->deferred_accept = bsd_set_defer_accept(fd);
    }

    return ls;
}

struct us_listen_socket_t *us_socket_group_listen_unix(struct us_socket_group_t *group,
        unsigned char kind, struct ssl_ctx_st *ssl_ctx,
        const char *path, size_t pathlen, int options, int socket_ext_size, int *error) {
    us_fd_t listen_socket_fd = bsd_create_listen_socket_unix(path, pathlen, error);
    if (!listen_socket_fd) {
        return 0;
    }

    struct us_poll_t *p = us_internal_start_poll(group->loop, std::move(listen_socket_fd), POLL_TYPE_SEMI_SOCKET,
                                                 sizeof(struct us_listen_socket_t), LIBUS_SOCKET_READABLE);
    if (!p) {
        *error = errno;
        return 0;
    }

    struct us_listen_socket_t *ls = (struct us_listen_socket_t *) p;
    us_internal_init_listen_socket(ls, group, kind, ssl_ctx, options, socket_ext_size);

    return ls;
}

void us_listen_socket_close(struct us_listen_socket_t *ls) {
    struct us_socket_t *s = &ls->s;
    if (!us_socket_is_closed(s)) {
        struct us_socket_group_t *group = ls->accept_group;
        struct us_loop_t *loop = s->group->loop;
        us_poll_stop((struct us_poll_t *) s, loop);
        bsd_close_socket(us_poll_fd((struct us_poll_t *) s));

        us_internal_listen_socket_ssl_free(ls);

        /* Unlink from group->head_listen_sockets (singly-linked). */
        for (struct us_listen_socket_t **pp = &group->head_listen_sockets; *pp; pp = &(*pp)->next) {
            if (*pp == ls) { *pp = ls->next; break; }
        }
        ls->next = NULL;
        us_internal_group_maybe_unlink(group);

        /* Link this socket to the close-list and let it be deleted after this iteration */
        s->next = loop->data.closed_head;
        loop->data.closed_head = s;
        s->flags.is_closed = 1;
    }
    /* We cannot immediately free a listen socket as we can be inside an accept loop */
}

struct us_listen_socket_t *us_socket_group_head_listen_socket(struct us_socket_group_t *group) {
    return group->head_listen_sockets;
}

struct us_listen_socket_t *us_listen_socket_next(struct us_listen_socket_t *ls) {
    return ls->next;
}

void us_listen_socket_set_shared(struct us_listen_socket_t *ls) {
    ls->shared = 1;
}

/* ── Connect ────────────────────────────────────────────────────────────── */

static struct us_socket_t *us_socket_group_connect_resolved_dns(struct us_socket_group_t *group,
        unsigned char kind, struct ssl_ctx_st *ssl_ctx,
        struct sockaddr_storage *addr, struct sockaddr_storage *local_addr, int options, int socket_ext_size) {
    us_fd_t connect_socket_fd = bsd_create_connect_socket(addr, local_addr);
    if (!connect_socket_fd) {
        return NULL;
    }

    struct us_poll_t *p = us_internal_start_poll(group->loop, std::move(connect_socket_fd), POLL_TYPE_SEMI_SOCKET,
                                                 sizeof(struct us_socket_t) + socket_ext_size, LIBUS_SOCKET_WRITABLE);
    if (!p) {
        return NULL;
    }

    struct us_socket_t *socket = (struct us_socket_t *) p;
    us_internal_socket_init(socket, group, kind, options & LIBUS_SOCKET_ALLOW_HALF_OPEN);

    /* Fast path has no us_connecting_socket_t to stash ssl_ctx on, so attach
     * the SSL state now; on_open will see s->ssl != NULL and route through the
     * TLS layer. */
    if (ssl_ctx) {
        us_internal_ssl_attach(socket, ssl_ctx, 1, NULL, NULL);
    }

    us_internal_socket_group_link_socket(group, socket);
    return socket;
}

static void init_addr_with_port(struct addrinfo* info, int port, struct sockaddr_storage *addr) {
    if (info->ai_family == AF_INET) {
        struct sockaddr_in *addr_in = (struct sockaddr_in *) addr;
        memcpy(addr_in, info->ai_addr, info->ai_addrlen);
        addr_in->sin_port = htons(port);
    } else {
        struct sockaddr_in6 *addr_in6 = (struct sockaddr_in6 *) addr;
        memcpy(addr_in6, info->ai_addr, info->ai_addrlen);
        addr_in6->sin6_port = htons(port);
    }
}

static bool try_parse_ip(const char *ip_str, int port, struct sockaddr_storage *storage) {
    return Bun__parseIpAddress(ip_str, (uint16_t) port, storage) != 0;
}

void *us_socket_group_connect(struct us_socket_group_t *group, unsigned char kind,
        struct ssl_ctx_st *ssl_ctx, const char *host, int port,
        const char *local_host, int local_port, int options,
        int socket_ext_size, int *has_dns_resolved) {
    struct us_loop_t *loop = group->loop;

    /* The local address is always a literal IP (Node validates it as one). */
    struct sockaddr_storage local_addr_storage;
    struct sockaddr_storage *local_addr = NULL;
    if (local_host && try_parse_ip(local_host, local_port, &local_addr_storage)) {
        local_addr = &local_addr_storage;
    }

    struct sockaddr_storage addr;
    if (try_parse_ip(host, port, &addr)) {
        *has_dns_resolved = 1;
        return us_socket_group_connect_resolved_dns(group, kind, ssl_ctx, &addr, local_addr, options, socket_ext_size);
    }

    struct addrinfo_request *ai_req;
    if (Bun__addrinfo_get(loop, host, (uint16_t)port, &ai_req) == 0) {
        struct addrinfo_result result = Bun__addrinfo_getRequestResult(ai_req);
        /* A cached resolver failure falls through to the connecting-socket path
         * below (same as a multi-address result) so it is reported through the
         * same connect-error callback, tagged `error_is_dns`, as an uncached
         * one. Bun__addrinfo_set on an already-resolved request defers to the
         * loop's dns_ready_head, never re-enters. */
        if (!result.error) {
            struct addrinfo_result_entry *entries = result.entries;
            if (entries && entries->info.ai_next == NULL) {
                struct sockaddr_storage a;
                init_addr_with_port(&entries->info, port, &a);
                *has_dns_resolved = 1;
                struct us_socket_t *s = us_socket_group_connect_resolved_dns(group, kind, ssl_ctx, &a, local_addr, options, socket_ext_size);
                if (s == NULL) {
                    Bun__addrinfo_freeRequest(ai_req, 1);
                    return NULL;
                }
                /* Held until the connect has an outcome, so a failure can evict the entry. */
                s->connect_addrinfo_req = ai_req;
                return s;
            }
        }
    }

    struct us_connecting_socket_t *c = (struct us_connecting_socket_t *) us_xcalloc(1, sizeof(struct us_connecting_socket_t) + socket_ext_size);
    c->socket_ext_size = socket_ext_size;
    c->options = options;
    c->kind = kind;
    c->loop = loop;
    c->ssl_ctx = ssl_ctx;
    if (ssl_ctx) us_internal_ssl_ctx_up_ref(ssl_ctx);
    c->timeout = LIBUS_NO_TIMEOUT;
    c->pending_resolve_callback = 1;
    c->addrinfo_req = ai_req;
    c->port = port;
    us_internal_socket_group_link_connecting_socket(group, c);

    loop->num_polls++;

    Bun__addrinfo_set(ai_req, c);

    return c;
}

struct us_socket_t *us_socket_group_connect_unix(struct us_socket_group_t *group,
        unsigned char kind, struct ssl_ctx_st *ssl_ctx,
        const char *server_path, size_t pathlen, int options, int socket_ext_size) {
    int connected = 0;
    us_fd_t connect_socket_fd = bsd_create_connect_socket_unix(server_path, pathlen, &connected);
    if (!connect_socket_fd) {
        return 0;
    }

    struct us_poll_t *p = us_internal_start_poll(group->loop, std::move(connect_socket_fd), POLL_TYPE_SEMI_SOCKET,
                                                 sizeof(struct us_socket_t) + socket_ext_size, LIBUS_SOCKET_WRITABLE);
    if (!p) {
        return 0;
    }

    struct us_socket_t *connect_socket = (struct us_socket_t *) p;
    us_internal_socket_init(connect_socket, group, kind, options & LIBUS_SOCKET_ALLOW_HALF_OPEN);
    connect_socket->connect_returned_zero = connected;

    if (ssl_ctx) {
        us_internal_ssl_attach(connect_socket, ssl_ctx, 1, NULL, NULL);
    }

    us_internal_socket_group_link_socket(group, connect_socket);
    return connect_socket;
}

/* Open a non-blocking connect to `ai` and link it as one of c's attempts; 0 if it could not be opened. */
static int start_one(struct us_connecting_socket_t *c, struct addrinfo *ai) {
    struct us_socket_group_t *group = c->group;
    struct us_loop_t *loop = group->loop;
    struct sockaddr_storage addr;
    init_addr_with_port(ai, c->port, &addr);
    /* The deferred-DNS path does not carry a local binding. */
    us_fd_t connect_socket_fd = bsd_create_connect_socket(&addr, NULL);
    if (!connect_socket_fd) {
        if (!c->last_candidate_error) c->last_candidate_error = LIBUS_ERR;
        return 0;
    }
    struct us_socket_t *s = (struct us_socket_t *) us_internal_start_poll(loop, std::move(connect_socket_fd), POLL_TYPE_SEMI_SOCKET,
                                                                          sizeof(struct us_socket_t) + c->socket_ext_size, LIBUS_SOCKET_WRITABLE);
    if (!s) {
        if (!c->last_candidate_error) c->last_candidate_error = LIBUS_ERR;
        return 0;
    }
    us_internal_socket_init(s, group, c->kind, c->options & LIBUS_SOCKET_ALLOW_HALF_OPEN);
    s->timeout = c->timeout;

    us_internal_socket_group_link_socket(group, s);

    memcpy((void *)(s + 1), (void *)(c + 1), c->socket_ext_size);

    s->connect_next = c->connecting_head;
    c->connecting_head = s;
    s->connect_state = c;
    c->pending_attempts++;
    return 1;
}

static int start_connections(struct us_connecting_socket_t *c, int count) {
    int opened = 0;
    for (; c->addrinfo_head != NULL && opened < count; c->addrinfo_head = c->addrinfo_head->ai_next) {
        opened += start_one(c, c->addrinfo_head);
    }
    return opened;
}

/* Every address failed. Without an error here, us_connecting_socket_close reports a caller abort
 * (ECANCELED) and keeps the DNS cache entry for the dead host. */
static void us_internal_connecting_socket_exhausted(struct us_connecting_socket_t *c) {
    c->error = c->last_candidate_error ? c->last_candidate_error : LIBUS_ECONNREFUSED;
    us_connecting_socket_close(c);
}

/* ── Staggered dial (BUN_CONFIG_CONNECT_ATTEMPT_DELAY_MS, RFC 8305 §5) ──────
 * One address at a time: the next one starts when the previous attempt fails or
 * after attempt_delay_ms, whichever is first. Attempts already started keep
 * racing and the first to connect wins, as in the parallel dial. */

static struct addrinfo *take_next_address(struct us_connecting_socket_t *c) {
    if (!c->next_address) {
        c->next_address = c->next_of_other_family;
        c->next_of_other_family = NULL;
    }
    struct addrinfo *ai = c->next_address;
    if (ai) {
        /* The lead may be further down the list than others of its family. */
        struct addrinfo *next = ai == c->lead ? c->addrinfo_head : ai->ai_next;
        while (next && (next == c->lead || next->ai_family != ai->ai_family)) {
            next = next->ai_next;
        }
        c->next_address = c->next_of_other_family;
        c->next_of_other_family = next;
    }
    return ai;
}

static unsigned char address_number(const struct addrinfo *head, const struct addrinfo *ai) {
    int number = 1;
    for (; head != ai; head = head->ai_next) number++;
    return number <= UINT8_MAX ? (unsigned char) number : 0;
}

/* Open the next address that can be opened; arm the delay if any remain after it.
 * 0 if none could be opened (the list is then exhausted). Never dispatches. */
static int start_next_attempt(struct us_connecting_socket_t *c) {
    struct addrinfo *ai;
    c->next_attempt_ns = 0;
    c->due_iteration = 0;
    while ((ai = take_next_address(c)) != NULL) {
        if (start_one(c, ai)) {
            c->connecting_head->address_number = address_number(c->addrinfo_head, ai);
            if (c->next_address || c->next_of_other_family) {
                c->next_attempt_ns = (long long) us_internal_monotonic_ns() + (long long) c->attempt_delay_ms * 1000000LL;
                us_internal_loop_arm_connect_deadline(c->group->loop, c->next_attempt_ns);
            }
            return 1;
        }
    }
    return 0;
}

static int same_address(const struct sockaddr_storage *a, const struct addrinfo *ai) {
    if (a->ss_family != ai->ai_family) return 0;
    if (ai->ai_family == AF_INET) {
        return ((const struct sockaddr_in *) a)->sin_addr.s_addr == ((const struct sockaddr_in *) ai->ai_addr)->sin_addr.s_addr;
    }
    return memcmp(&((const struct sockaddr_in6 *) a)->sin6_addr, &((const struct sockaddr_in6 *) ai->ai_addr)->sin6_addr, sizeof(struct in6_addr)) == 0;
}

/* The entry to dial first given the address that connected last time: that
 * address if still listed, else the first of its family, else the first. */
static struct addrinfo *pick_lead(struct addrinfo *head, const struct sockaddr_storage *last) {
    struct addrinfo *family_match = NULL;
    for (struct addrinfo *ai = head; ai; ai = ai->ai_next) {
        if (same_address(last, ai)) return ai;
        if (!family_match && ai->ai_family == last->ss_family) family_match = ai;
    }
    return family_match ? family_match : head;
}

/* A refusal says nothing about other ports, so the address that connected after refusals alone is recorded with its port. 0 is any port. */
static int is_recorded_for(const struct sockaddr_storage *last, uint16_t port) {
    uint16_t recorded = last->ss_family == AF_INET ? ((const struct sockaddr_in *) last)->sin_port : ((const struct sockaddr_in6 *) last)->sin6_port;
    return recorded == 0 || recorded == htons(port);
}

void us_internal_connect_sweep(struct us_loop_t *loop) {
    long long now = (long long) us_internal_monotonic_ns();
    long long next = -1;
    for (struct us_socket_group_t *group = loop->data.head; group; group = group->next) {
        for (struct us_connecting_socket_t *c = group->head_connecting_sockets; c; c = c->next_pending) {
            if (!c->next_attempt_ns || c->closed) continue;
            if (c->next_attempt_ns <= now) {
                if (!c->connecting_head || c->pending_attempts >= MAX_PENDING_CONNECTIONS) {
                    /* Leave it to after_open, which starts the next address when an
                     * attempt fails and, unlike the sweep, may close c. */
                    c->next_attempt_ns = 0;
                } else if (!c->due_iteration || c->due_iteration == loop->data.iteration_nr) {
                    /* The delay may have run out inside a handler, after the last poll:
                     * poll once more so an attempt that connected meanwhile is seen first. */
                    c->due_iteration = loop->data.iteration_nr;
                } else {
                    start_next_attempt(c);
                }
            }
            if (c->next_attempt_ns && (next < 0 || c->next_attempt_ns < next)) next = c->next_attempt_ns;
        }
    }
    loop->data.connect_next_tick_ns = -1;
    if (next >= 0) us_internal_loop_arm_connect_deadline(loop, next);
}

void us_internal_socket_after_resolve(struct us_connecting_socket_t *c) {
    /* close_all() may have run between the DNS thread queuing this callback and
     * us reaching it; c->group is NULL'd at close so it can't be touched. The
     * keep-alive (num_polls) was already balanced by the close
     * path's Bun__addrinfo_cancel branch. */
    c->pending_resolve_callback = 0;
    if (c->closed) {
        if (c->addrinfo_req) {
            Bun__addrinfo_freeRequest(c->addrinfo_req, 0);
            c->addrinfo_req = 0;
        }
        us_connecting_socket_free(c);
        return;
    }

    struct us_socket_group_t *group = c->group;
    group->loop->num_polls--;
    struct addrinfo_result result = Bun__addrinfo_getRequestResult(c->addrinfo_req);
    if (result.error) {
        /* Preserve the getaddrinfo failure so the connect-error callback can
         * report the resolver error (ENOTFOUND, ...) instead of the fabricated
         * ECANCELED that us_connecting_socket_close fills in when `error`
         * is still 0. `error_is_dns` tags the namespace: getaddrinfo return
         * codes and errnos overlap numerically. */
        c->error = result.error;
        c->error_is_dns = 1;
        us_connecting_socket_close(c);
        return;
    }

    c->addrinfo_head = &result.entries->info;

    int opened;
    int delay_ms = Bun__addrinfo_attemptDelayMs();
    if (delay_ms > 0 && c->addrinfo_head && c->addrinfo_head->ai_next) {
        c->attempt_delay_ms = delay_ms;
        /* The list is in the result order with families interleaved; lead
         * with what connected last time through this cache entry, if recorded. */
        struct sockaddr_storage last;
        c->lead = Bun__addrinfo_getLastAddress(c->addrinfo_req, &last) && is_recorded_for(&last, c->port) ? pick_lead(c->addrinfo_head, &last) : c->addrinfo_head;
        c->next_address = c->lead;
        struct addrinfo *other = c->addrinfo_head;
        while (other && other->ai_family == c->lead->ai_family) {
            other = other->ai_next;
        }
        c->next_of_other_family = other;
        opened = start_next_attempt(c);
    } else {
        opened = start_connections(c, CONCURRENT_CONNECTIONS);
    }
    if (opened == 0) {
        us_internal_connecting_socket_exhausted(c);
    }
}

void us_internal_socket_after_open(struct us_socket_t *s, int error) {
    struct us_connecting_socket_t *c = s->connect_state;
    if (error) {
        if (c) {
            /* The host answered, which says more than an address that can't be reached. */
            if (c->last_candidate_error != LIBUS_ECONNREFUSED) c->last_candidate_error = error;
            for (struct us_socket_t **next = &c->connecting_head; *next; next = &(*next)->connect_next) {
                if (*next == s) {
                    *next = s->connect_next;
                    break;
                }
            }
            us_socket_close(s, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, 0);
            c->pending_attempts--;

            /* Replace the failed attempt right away. The ones still pending may be black holes. */
            int opened = c->attempt_delay_ms ? start_next_attempt(c)
                                             : start_connections(c, c->connecting_head == NULL ? CONCURRENT_CONNECTIONS : 1);
            if (opened == 0 && c->connecting_head == NULL) {
                us_internal_connecting_socket_exhausted(c);
            }
        } else {
            us_internal_socket_connect_failed(s, error);
        }
    } else {
        us_poll_change(&s->p, s->group->loop, LIBUS_SOCKET_READABLE);
        bsd_socket_nodelay(us_poll_fd(&s->p), 1);
        us_internal_poll_set_type(&s->p, POLL_TYPE_SOCKET);
        us_socket_timeout(s, 0);

        if (c) {
            for (struct us_socket_t *next = c->connecting_head; next; next = next->connect_next) {
                if (next != s) {
                    us_socket_close(next, LIBUS_SOCKET_CLOSE_CODE_CONNECTION_RESET, 0);
                }
            }
            /* Attach TLS now that we know which candidate won. */
            if (c->ssl_ctx) {
                us_internal_ssl_attach(s, c->ssl_ctx, 1, NULL, NULL);
            }
            if (s->address_number) {
                /* Not from getpeername, which can block for milliseconds on Windows this soon after a connect. */
                struct addrinfo *ai = c->addrinfo_head;
                for (int number = 1; number < s->address_number; number++) ai = ai->ai_next;
                if (ai != c->lead) {
                    /* The newest attempt is at the head of the list, so one behind s started earlier and is still silent.
                     * Only silence costs a wait, and the address that connected saves it on every port. */
                    int port = !s->connect_next && c->last_candidate_error == LIBUS_ECONNREFUSED ? c->port : 0;
                    struct sockaddr_storage last;
                    /* An address that leads on every port stays. Where it refuses, the next one is dialed at once. */
                    if (!port || !Bun__addrinfo_getLastAddress(c->addrinfo_req, &last) || !is_recorded_for(&last, 0)) {
                        /* Zeroed: only the family's prefix is filled, and Rust copies all of it. */
                        struct sockaddr_storage won = {};
                        init_addr_with_port(ai, port, &won);
                        Bun__addrinfo_setLastAddress(c->addrinfo_req, &won);
                    }
                }
            }
            Bun__addrinfo_freeRequest(c->addrinfo_req, 0);
            us_connecting_socket_free(c);
            s->connect_state = NULL;
            s->connect_next = NULL;
        } else {
            us_internal_socket_release_addrinfo(s, 0);
        }

        if (s->ssl) {
            us_internal_ssl_on_open(s, 1, 0, 0);
        } else {
            us_dispatch_open(s, 1, 0, 0);
        }
    }
}
