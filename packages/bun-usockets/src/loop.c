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
#include "quic.h"
#include <errno.h>
#include <limits.h>
#include <stdlib.h>
#include <stdio.h>
#include <string.h>
#include <time.h>
#include "bun_malloc.h"
#ifndef WIN32
#include <fcntl.h>
#include <sys/ioctl.h>
#include <unistd.h>
#endif
#ifdef __linux__
#include <netinet/in.h>
#include <linux/errqueue.h>
#include <linux/sockios.h>
#include <sys/mman.h>
#endif

#if __has_include("wtf/Platform.h")
#include "wtf/Platform.h"
#elif !defined(ASSERT_ENABLED)
#if defined(BUN_DEBUG) || defined(__has_feature) && __has_feature(address_sanitizer) || defined(__SANITIZE_ADDRESS__)
#define ASSERT_ENABLED 1
#else
#define ASSERT_ENABLED 0
#endif
#endif

#if ASSERT_ENABLED
extern const size_t Bun__lock__size;
#endif

extern void Bun__internal_ensureDateHeaderTimerIsEnabled(struct us_loop_t *loop);

#define LIBUS_TIMEOUT_GRANULARITY_NS ((long long) LIBUS_TIMEOUT_GRANULARITY * 1000000000LL)
/* The longest wait of a JavaScript timer, 2^31 - 1 ms. */
#define LIBUS_MAX_POLL_WAIT_NS (2147483647LL * 1000000LL)

#ifndef LIBUS_USE_IOCP
uint64_t us_internal_monotonic_ns(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (uint64_t) ts.tv_sec * 1000000000ULL + (uint64_t) ts.tv_nsec;
}
#endif

static void us_internal_set_sweep_deadline(struct us_internal_loop_data_t *data) {
    const long long ns = data->sweep_base_ns + ((long long) data->sweep_wake_period - (long long) data->sweep_period) * LIBUS_TIMEOUT_GRANULARITY_NS;
    data->sweep_next_tick_ns = ns > 0 ? ns : 0;
}

/* The coarse reading comes first, so the period begins no earlier on the monotonic clock than on the coarse one. */
void us_internal_restart_sweep_timer(struct us_loop_t *loop) {
    loop->data.sweep_time_ms = us_internal_coarse_ms();
    loop->data.sweep_base_ns = (long long) us_internal_monotonic_ns();
    loop->data.sweep_hold_ns = loop->data.sweep_base_ns;
    if (loop->data.sweep_wake_period != LIBUS_NO_TIMEOUT) {
        us_internal_set_sweep_deadline(&loop->data);
    }
}

/* A loop that a handler holds does not poll: a handler that blocks, a breakpoint. The timeouts that pass meanwhile are
 * those of requests that the loop is still answering. So of the time since the poll last returned the sweep's clock counts
 * one period, as for a sweep that runs late, and every later period begins later by the rest. Time in the poll counts in full. */
static __attribute__((noinline, cold)) void us_internal_sweep_discount_hold(struct us_internal_loop_data_t *data, long long now) {
    const long long rest = now - data->sweep_hold_ns - LIBUS_TIMEOUT_GRANULARITY_NS;
    if (rest <= 0 || !data->sweep_hold_ns) {
        return;
    }
    data->sweep_hold_ns += rest;
    data->sweep_asked_ns += rest;
    data->sweep_base_ns += rest;
    /* From both clocks again, the coarse one first as in us_internal_restart_sweep_timer(): `rest` is on the monotonic
     * clock, and added to a reading of the coarse one it would carry the difference of their rates over the held time. */
    const uint64_t coarse_ms = us_internal_coarse_ms();
    data->sweep_time_ms = coarse_ms - (uint64_t) ((long long) us_internal_monotonic_ns() - data->sweep_base_ns) / 1000000;
    if (data->sweep_wake_period != LIBUS_NO_TIMEOUT) {
        us_internal_set_sweep_deadline(data);
    }
}

/* Counts the whole periods from the start of sweep_period to `until`, and sets sweep_time_ms again from the two readings
 * of now. On the monotonic clock, the one of the deadline: the coarse clock is read over less than a period, and a long
 * wait multiplies the difference of their rates. The periods keep their phase, so the deadline stays where it is. */
static uint64_t us_internal_sweep_count_periods(struct us_internal_loop_data_t *data, long long until, long long now, uint64_t coarse_ms) {
    const long long periods = (until - data->sweep_base_ns) / LIBUS_TIMEOUT_GRANULARITY_NS;
    if (periods > 0) {
        data->sweep_period += (uint32_t) periods;
        data->sweep_base_ns += periods * LIBUS_TIMEOUT_GRANULARITY_NS;
    }
    const uint64_t since_ms = (uint64_t) (now - data->sweep_base_ns) / 1000000;
    data->sweep_time_ms = coarse_ms - since_ms;
    return since_ms;
}

/* For a timeout that is set now. */
uint64_t us_internal_sweep_catch_up(struct us_loop_t *loop) {
    const uint64_t coarse_ms = us_internal_coarse_ms();
    const long long now = (long long) us_internal_monotonic_ns();
    us_internal_sweep_discount_hold(&loop->data, now);
    return us_internal_sweep_count_periods(&loop->data, now, now, coarse_ms);
}

void us_internal_loop_arm_sweep(struct us_loop_t *loop, uint32_t period) {
    struct us_internal_loop_data_t *data = &loop->data;
    if (period < data->sweep_wake_period) {
        data->sweep_wake_period = period;
        us_internal_set_sweep_deadline(data);
        /* us_loop_run_bun_tick() reads the clock only for a loop that has a deadline. */
        if (!data->sweep_hold_ns) {
            data->sweep_hold_ns = (long long) us_internal_monotonic_ns();
        }
    }
}

/* For bun:internal-for-testing. As if the loop had slept in its poll for `ms`, or with `held`, had not polled for that long. */
void us_internal_sweep_clock_advance(struct us_loop_t *loop, unsigned int ms, int held) {
    struct us_internal_loop_data_t *data = &loop->data;
    const long long ns = (long long) ms * 1000000LL;
    data->sweep_time_ms -= ms;
    data->sweep_base_ns -= ns;
    if (held) {
        data->sweep_hold_ns = (data->sweep_hold_ns ? data->sweep_hold_ns : (long long) us_internal_monotonic_ns()) - ns;
        data->sweep_asked_ns -= ns;
    }
    if (data->sweep_wake_period != LIBUS_NO_TIMEOUT) {
        us_internal_set_sweep_deadline(data);
    }
}

/* The count starts no sweep, and the Date header timer runs while it isn't 0. */
void us_internal_enable_sweep_timer(struct us_loop_t *loop) {
    loop->data.sweep_timer_count++;
    if (loop->data.sweep_timer_count == 1) {
        Bun__internal_ensureDateHeaderTimerIsEnabled(loop);
    }
}

void us_internal_disable_sweep_timer(struct us_loop_t *loop) {
    loop->data.sweep_timer_count--;
    if (loop->data.sweep_timer_count == 0) {
        loop->data.sweep_wake_period = LIBUS_NO_TIMEOUT;
        loop->data.sweep_next_tick_ns = -1;
    }
}

void us_internal_loop_scratch_did_grow(struct us_loop_t *loop) {
#ifdef __linux__
    loop->data.scratch_trim_ns = (long long) us_internal_monotonic_ns() + 1000000000LL;
    loop->data.scratch_has_grown = 1;
#else
    (void) loop;
#endif
}

void us_internal_discard_grown_scratch(char *buffer) {
#ifdef __linux__
    const uintptr_t page_mask = (uintptr_t) sysconf(_SC_PAGESIZE) - 1;
    const uintptr_t data = (uintptr_t) buffer + LIBUS_RECV_BUFFER_PADDING;
    const uintptr_t start = (data + LIBUS_SCRATCH_KEPT_LENGTH + page_mask) & ~page_mask;
    const uintptr_t end = (data + LIBUS_RECV_BUFFER_LENGTH) & ~page_mask;
    madvise((void *) start, end - start, MADV_DONTNEED);
#else
    (void) buffer;
#endif
}

static void us_internal_trim_scratch(struct us_loop_t *loop) {
    loop->data.scratch_trim_ns = 0;
    if (!loop->data.scratch_has_grown) {
        return;
    }
    loop->data.scratch_has_grown = 0;
    us_internal_discard_grown_scratch(loop->data.recv_buf);
    if (loop->data.ssl_data && !us_internal_ssl_trim_scratch(loop)) {
        us_internal_loop_scratch_did_grow(loop);
    }
}

#ifndef _WIN32
/* More than a stray CRLF or HTTP/2 frame is an upload, which is what lingering is for. */
static int us_internal_lingers_idly(struct us_socket_t *s) {
    return s->lingering && s->lingered_bytes <= 1024 && !s->ssl_spilled;
}

/* Whether a reset would cut off what the kernel has yet to send. Elsewhere that can't be told from what a vanished peer never acknowledges. */
int us_internal_has_unsent_bytes(struct us_socket_t *s) {
    int unsent = 0;
#ifdef __linux__
    ioctl(us_poll_fd(&s->p), SIOCOUTQNSD, &unsent);
#else
    (void) s;
#endif
    return unsent > 0;
}

/* For a listener that has no descriptor to accept with. Runs close handlers. */
static void us_internal_close_oldest_lingering_sockets(struct us_loop_t *loop) {
    enum { MAX_CLOSED = 32 };
    struct us_socket_t *oldest[MAX_CLOSED];
    size_t left = loop->data.num_lingering, found = 0;
    uint32_t deadline = LIBUS_NO_TIMEOUT;
    for (struct us_socket_group_t *group = loop->data.head; group && left; group = group->next) {
        /* Newest first. */
        for (struct us_socket_t *s = group->head_sockets; s && left; s = s->next) {
            left -= s->lingering;
            if (!us_internal_lingers_idly(s) || s->timeout > deadline || us_internal_has_unsent_bytes(s)) continue;
            if (s->timeout < deadline) {
                deadline = s->timeout;
                found = 0;
            }
            oldest[found++ % MAX_CLOSED] = s;
        }
    }
    for (size_t i = 0; i < found && i < MAX_CLOSED; i++) {
        struct us_socket_t *s = oldest[i];
        if (!us_socket_is_closed(s) && us_internal_lingers_idly(s) && us_socket_queued_input(s) != LIBUS_QUEUED_INPUT_DATA) {
            us_internal_socket_close_raw(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
        }
    }
}
#endif

#ifdef LIBUS_USE_EPOLL
#define LIBUS_ACCEPT_RETRY_NS (10LL * 1000000LL)

/* accept() failed on a listener reported ready. If the connection is still
 * queued (EMFILE, ENFILE, ENOMEM, ...) or the listener was shut down, the
 * level-triggered poll would report it again at once, for as long as that lasts. */
static void us_internal_accept_failed(struct us_listen_socket_t *ls, struct us_loop_t *loop, int hung_up) {
    if (!hung_up) {
        /* Nothing was queued, or (accept(2)) the failure took it off the queue. */
        switch (errno) {
        case EWOULDBLOCK:
        case ECONNABORTED:
        case EPROTO:
        case ENETDOWN:
        case ENOPROTOOPT:
        case EHOSTDOWN:
        case ENONET:
        case EHOSTUNREACH:
        case EOPNOTSUPP:
        case ENETUNREACH:
            return;
        }
    }
    us_internal_poll_mute(&ls->s.p, loop);
    if (!loop->data.accept_retry_ns) {
        loop->data.accept_retry_ns = (long long) us_internal_monotonic_ns() + LIBUS_ACCEPT_RETRY_NS;
    }
}

static void us_internal_accept_retry_if_due(struct us_loop_t *loop) {
    if ((long long) us_internal_monotonic_ns() < loop->data.accept_retry_ns) {
        return;
    }
    loop->data.accept_retry_ns = 0;
    for (struct us_socket_group_t *group = loop->data.head; group; group = group->next) {
        for (struct us_listen_socket_t *ls = group->head_listen_sockets; ls; ls = ls->next) {
            us_poll_change(&ls->s.p, loop, LIBUS_SOCKET_READABLE);
        }
    }
    if (loop->data.num_lingering) {
        const int spare = fcntl(loop->fd, F_DUPFD_CLOEXEC, 0);
        if (spare != -1) {
            close(spare);
        } else if (errno == EMFILE) {
            us_internal_close_oldest_lingering_sockets(loop);
        }
    }
}
#endif

/* The soonest of the sweep, staggered-connect, accept-retry and scratch deadlines, or -1. */
static inline __attribute__((always_inline)) long long us_internal_next_tick_ns(struct us_loop_t *loop) {
    long long next = loop->data.sweep_next_tick_ns;
    long long connect = loop->data.connect_next_tick_ns;
    if (connect >= 0 && (next < 0 || connect < next)) next = connect;
    long long trim = loop->data.scratch_trim_ns;
    if (trim && (next < 0 || trim < next)) next = trim;
    long long retry = loop->data.accept_retry_ns;
    if (UNLIKELY(retry) && (next < 0 || retry < next)) next = retry;
    return next;
}

static inline __attribute__((always_inline)) long long us_internal_sweep_timeout_ns(struct us_loop_t *loop) {
    long long next = us_internal_next_tick_ns(loop);
    if (next < 0) {
        return -1;
    }
    /* Its own reading, deliberately: this bounds the poll so no deadline is
     * starved, and a caller's older reading would round the deadline up. */
    const long long now = (long long) us_internal_monotonic_ns();
    if (UNLIKELY(now - loop->data.sweep_hold_ns > LIBUS_TIMEOUT_GRANULARITY_NS)) {
        us_internal_sweep_discount_hold(&loop->data, now);
        next = us_internal_next_tick_ns(loop);
    }
    loop->data.sweep_asked_ns = now;
    const long long diff = next - now;
    /* A socket timeout may be years away, and kevent() rejects a wait of more than 1e8 seconds. */
    if (UNLIKELY(diff > LIBUS_MAX_POLL_WAIT_NS)) return LIBUS_MAX_POLL_WAIT_NS;
    return diff > 0 ? diff : 0;
}

void us_internal_sweep_if_due(struct us_loop_t *loop, long long now) {
#ifdef LIBUS_USE_EPOLL
    if (UNLIKELY(loop->data.accept_retry_ns)) {
        us_internal_accept_retry_if_due(loop);
    }
#endif
    /* The loop had no deadline when its poll returned. One from this turn is for the next. */
    if (!now) {
        return;
    }
    if (loop->data.scratch_trim_ns && now >= loop->data.scratch_trim_ns) {
        us_internal_trim_scratch(loop);
    }
    if (loop->data.connect_next_tick_ns >= 0 && now >= loop->data.connect_next_tick_ns) {
        us_internal_connect_sweep(loop);
    }
    /* A sweep follows a poll that did not wait: one that the loop began after the deadline. A deadline that passes while
     * the poll waits, or in a handler, is for the next turn, whose poll reports what the sockets were sent before the
     * deadline. The poll that waited may not: a process that is stopped in it gets no events when it continues, or those
     * from before. */
    if (loop->data.sweep_next_tick_ns < 0 || loop->data.sweep_asked_ns < loop->data.sweep_next_tick_ns) {
        return;
    }
    /* When the poll of this turn returned, on the sweep's clock. The sweep is for the periods that had begun by then, and
     * for none that began in a handler since: the loop has not read what the sockets were sent in those. */
    const long long polled = loop->data.sweep_hold_ns;
    const uint64_t coarse_ms = us_internal_coarse_ms();
    us_internal_sweep_count_periods(&loop->data, polled, (long long) us_internal_monotonic_ns(), coarse_ms);
    uint32_t period = loop->data.sweep_period;
    /* A timeout that a handler of this turn set has counted the periods up to now, so sweep_period began after the poll.
     * The sweep is for the period that the poll was in. It leaves a deadline in the past for the periods since then, and
     * the next turn sweeps for those. */
    const long long since_poll = loop->data.sweep_base_ns - polled;
    if (UNLIKELY(since_poll > 0)) {
        period -= (uint32_t) ((since_poll + LIBUS_TIMEOUT_GRANULARITY_NS - 1) / LIBUS_TIMEOUT_GRANULARITY_NS);
    }
    us_internal_timer_sweep(loop, period);
}

void us_internal_loop_arm_connect_deadline(struct us_loop_t *loop, long long ns) {
    long long cur = loop->data.connect_next_tick_ns;
    if (cur < 0 || ns < cur) loop->data.connect_next_tick_ns = ns;
}

/* -1 if the wakeup async cannot be created; nothing is left allocated in loop->data. */
int us_internal_loop_data_init(struct us_loop_t *loop,
    void (*pre_cb)(struct us_loop_t *loop), void (*post_cb)(struct us_loop_t *loop)) {
    // We allocate with calloc, so we only need to initialize the specific fields in use.
    loop->data.sweep_next_tick_ns = -1;
    loop->data.sweep_wake_period = LIBUS_NO_TIMEOUT;
    us_internal_restart_sweep_timer(loop);
    loop->data.connect_next_tick_ns = -1;
    loop->data.sweep_timer_count = 0;
    loop->data.recv_buf = us_malloc_bytes(LIBUS_RECV_BUFFER_LENGTH + LIBUS_RECV_BUFFER_PADDING * 2);
    loop->data.send_buf = us_malloc(LIBUS_SEND_BUFFER_LENGTH);
    /* Every read on this loop writes into recv_buf; a NULL here makes each one
     * fail with EFAULT for the life of the process. */
    if (!loop->data.recv_buf || !loop->data.send_buf) Bun__outOfMemory();
    loop->data.pre_cb = pre_cb;
    loop->data.post_cb = post_cb;
    loop->data.wakeup_async = us_internal_create_async(loop);
    if (!loop->data.wakeup_async) {
        int err = errno;
        us_free(loop->data.recv_buf);
        us_free(loop->data.send_buf);
        errno = err;
        return -1;
    }
#if ASSERT_ENABLED
    if (Bun__lock__size != sizeof(loop->data.mutex)) {
        BUN_PANIC("The size of the mutex must match the size of the lock");
    }
#endif
    return 0;
}

void us_internal_loop_data_free(struct us_loop_t *loop) {
    if (loop->data.ssl_data) us_internal_free_loop_ssl_data(loop);

    us_free(loop->data.recv_buf);
    us_free(loop->data.send_buf);
    us_free(loop->data.unresumable_sockets);

    us_internal_async_close(loop->data.wakeup_async);
}

__attribute__((always_inline)) void us_wakeup_loop(struct us_loop_t *loop) {
    __atomic_fetch_add(&loop->pending_wakeups, 1, __ATOMIC_RELEASE);
    us_internal_async_wakeup(loop->data.wakeup_async);
}

void us_internal_loop_link_group(struct us_loop_t *loop, struct us_socket_group_t *group) {
    /* Insert this group as the head of loop */
    group->next = loop->data.head;
    group->prev = 0;
    if (loop->data.head) {
        loop->data.head->prev = group;
    }
    loop->data.head = group;
}

/* Unlink is called before the embedding owner frees its storage */
void us_internal_loop_unlink_group(struct us_loop_t *loop, struct us_socket_group_t *group) {
    /* If a timeout callback in us_internal_timer_sweep deinits the current group,
     * advance the sweep iterator before group->next is cleared — otherwise the sweep
     * walks into freed storage and skips active groups. */
    if (group == loop->data.iterator) {
        loop->data.iterator = group->next;
    }
    if (loop->data.head == group) {
        loop->data.head = group->next;
        if (loop->data.head) {
            loop->data.head->prev = 0;
        }
    } else {
        group->prev->next = group->next;
        if (group->next) {
            group->next->prev = group->prev;
        }
    }
}

/* Teardown helper: close every socket in every group currently linked to this
 * loop. Covers Listener/uWS-App-owned groups that the Zig RareData group list
 * doesn't know about — without this, an accepted us_socket_t whose group is
 * embedded in a still-live Listener leaks at process.exit() (LSAN: 88-byte
 * us_create_poll from loop.c:375). closeAll may unlink the group it's called
 * on, so cache `next` before each call. Returns 1 if anything was linked. */
int us_loop_close_all_groups(struct us_loop_t *loop) {
    struct us_socket_group_t *g = loop->data.head;
    int any = 0;
    while (g) {
        struct us_socket_group_t *next = g->next;
        /* Only connecting/connected sockets are stranded here. Listen sockets are
         * 1:1 owned by a Listener / uWS App that holds a raw pointer to them; the
         * runtime's stop phase has already stopped those owners before this sweep,
         * and closing a listen socket from under one that was not would be a UAF. */
        if (g->head_sockets || g->head_connecting_sockets || g->low_prio_count) {
            us_socket_group_close_all_ex(g, /* also_listeners */ 0, /* thread_ends */ 1);
            any = 1;
        }
        /* close_all → unlink may have spliced our cached `next` out too (an
         * on_close handler closing a different group's last socket); re-read
         * from the loop head if `next` is no longer linked. */
        if (next && !next->linked) next = loop->data.head;
        g = next;
    }
    return any;
}

int us_loop_listens_on(struct us_loop_t *loop, LIBUS_SOCKET_DESCRIPTOR fd) {
    for (struct us_socket_group_t *g = loop->data.head; g; g = g->next) {
        for (struct us_listen_socket_t *ls = g->head_listen_sockets; ls; ls = ls->next) {
            if (us_poll_fd(&ls->s.p) == fd) {
                return 1;
            }
        }
    }
    return 0;
}

/* Hold a parked socket's timeouts back for at most 120 s, Node's default TLS handshakeTimeout. */
static const int MAX_LOW_PRIO_TICKS = 120 / LIBUS_TIMEOUT_GRANULARITY;

/* Fires the timeouts that are due in the period `tick`, and sets the deadline to the soonest of the others. `tick` is
 * sweep_period, or an earlier period if a handler has counted periods since the poll of the turn.
 * This functions should never run recursively */
void us_internal_timer_sweep(struct us_loop_t *loop, const uint32_t tick) {
    struct us_internal_loop_data_t *loop_data = &loop->data;
    /* The soonest timeout that the walk passes. us_internal_timeout_tick() arms the deadline for one that a handler sets. */
    uint32_t soonest = LIBUS_NO_TIMEOUT;
    loop_data->sweep_wake_period = LIBUS_NO_TIMEOUT;
    loop_data->sweep_next_tick_ns = -1;
    /* For all socket groups in this loop */
    loop_data->iterator = loop_data->head;
    while (loop_data->iterator) {

        struct us_socket_group_t *group = loop_data->iterator;

        /* Begin at head */
        struct us_socket_t *s = group->head_sockets;
        while (s) {
            /* Seek until end or timeout found (tightest loop) */
            while (1) {
                /* We only read from 1 random cache line here */
                const uint32_t timeout = s->timeout;
                if (tick >= timeout) {
                    break;
                }
                if (timeout < soonest) {
                    soonest = timeout;
                }

                /* Did we reach the end without a find? */
                if ((s = s->next) == 0) {
                    goto next_group;
                }
            }

            /* Here we have a timeout to emit (slow path) */
            group->iterator = s;

            s->timeout = LIBUS_NO_TIMEOUT;
            /* close(2) over unread input is a reset, which drops what the kernel hasn't sent. */
            if (s->lingering) us_internal_socket_close_raw(s, us_socket_queued_input(s) == LIBUS_QUEUED_INPUT_DATA ? LIBUS_ETIMEDOUT : LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
            else s->ssl ? us_internal_ssl_on_timeout(s) : us_dispatch_timeout(s);
            /* An owner must not deinit the embedding group from a timeout handler
             * (see us_socket_group_deinit). Survive one that closed every socket
             * and did it anyway: loop_data->iterator would have been advanced past
             * `group` by unlink_group(); if so, `group` is freed storage and we
             * must not touch it again. */
            if (loop_data->iterator != group) goto outer_continue;

            /* Check for unlink / link (if the event handler did not modify the chain, we step 1) */
            if (s == group->iterator) {
                s = s->next;
            } else {
                /* The iterator was changed by event handler */
                s = group->iterator;
            }
        }
        next_group:
        /* Only safe to write back / step ->next if the group survived dispatch. */
        group->iterator = 0;
        loop_data->iterator = group->next;
        outer_continue:;
    }

    /* Sockets parked in the low-priority queue are unlinked from head_sockets
     * (the queue reuses prev/next), so the walk above never visits them. The
     * loop turned their reads off, so time in the queue doesn't count against
     * the owner's timeouts: push each one back a tick per sweep, for at most
     * MAX_LOW_PRIO_TICKS per us_socket_timeout() call, and not once the peer has ended: giving up on a
     * connection costs it nothing. The library's own wait for a spilled close still
     * fires. low_prio_iterator lets close_raw advance the walk past a socket
     * it unlinks, like group->iterator does for head_sockets. */
    for (loop_data->low_prio_iterator = loop_data->low_prio_head; loop_data->low_prio_iterator; ) {
        struct us_socket_t *s = loop_data->low_prio_iterator;
        if (!s->ssl_close_after_spill && s->low_prio_ticks < MAX_LOW_PRIO_TICKS && !bsd_peer_ended(us_poll_fd(&s->p))) {
            s->low_prio_ticks++;
            if (s->timeout != LIBUS_NO_TIMEOUT) {
                s->timeout++;
            }
        } else if (tick >= s->timeout) {
            s->timeout = LIBUS_NO_TIMEOUT;
            us_internal_ssl_on_timeout(s);
            if (loop_data->low_prio_iterator != s) continue;
        }
        loop_data->low_prio_iterator = s->next;
    }
    /* A parked socket's timeout moves or fires at each period. */
    if (loop_data->low_prio_head) {
        soonest = tick + 1;
    }
    /* A handler may have unlinked the last socket. */
    if (loop_data->sweep_timer_count) {
        us_internal_loop_arm_sweep(loop, soonest);
    }
}

static int us_internal_sweep_deadline_is_late(struct us_loop_t *loop) {
    const uint32_t wake = loop->data.sweep_wake_period;
    for (struct us_socket_group_t *group = loop->data.head; group; group = group->next) {
        for (struct us_socket_t *s = group->head_sockets; s; s = s->next) {
            if (s->timeout < wake) return 1;
        }
    }
    return loop->data.low_prio_head && wake > loop->data.sweep_period + 1;
}

/* For bun:internal-for-testing. A sweep as if a period had passed, whatever the clock says.
 * Returns 0 if the loop would have slept past a socket's timeout: its deadline was later than that socket's period. */
int us_internal_timer_sweep_next_tick(struct us_loop_t *loop) {
    const int late = us_internal_sweep_deadline_is_late(loop);
    loop->data.sweep_period++;
    us_internal_restart_sweep_timer(loop);
    us_internal_timer_sweep(loop, loop->data.sweep_period);
    return !late;
}

/* We do not want to block the loop with tons and tons of CPU-intensive work for SSL handshakes.
 * Spread it out during many loop iterations, prioritizing already open connections, they are far
 * easier on CPU.
 *
 * A socket over the budget is parked in the low-priority queue: unlinked from its group, reads
 * off. Only a socket with unread input is parked, so a FIN doesn't close it (the EOF arm of
 * us_internal_dispatch_ready_poll) and its owner's timeouts wait for up to MAX_LOW_PRIO_TICKS
 * (us_internal_timer_sweep). */
static const int MAX_LOW_PRIO_SOCKETS_PER_LOOP_ITERATION = 5;

/* An accepted socket's handlers run inside the accept loop, so a batch ends for timers and other sockets to run. The listener's poll is
 * level-triggered and reports the rest on the next tick. Past the minimum a batch gets the time that the loop spent on anything but
 * batches since the listener's last one: a fixed count is a fixed rate on a busy loop, and the accept queue overflows. */
static const int MIN_ACCEPTS_PER_BATCH = 32;
static const uint64_t MAX_ACCEPT_BATCH_NS = 50 * 1000 * 1000;

void us_internal_handle_low_priority_sockets(struct us_loop_t *loop) {
    struct us_internal_loop_data_t *loop_data = &loop->data;
    struct us_socket_t *s;

    loop_data->low_prio_budget = MAX_LOW_PRIO_SOCKETS_PER_LOOP_ITERATION;

    for (s = loop_data->low_prio_head; s && loop_data->low_prio_budget > 0; s = loop_data->low_prio_head, loop_data->low_prio_budget--) {
        /* Unlink this socket from the low-priority queue */
        loop_data->low_prio_head = s->next;
        if (s->next) s->next->prev = 0;
        s->next = 0;
        s->group->low_prio_count--;

        if(us_socket_is_closed(s)) {
            s->flags.low_prio_state = 2;
            us_internal_disable_sweep_timer(loop);
            continue;
        }

        us_internal_socket_group_link_socket(s->group, s);
        us_internal_disable_sweep_timer(loop);
        /* The sweeps that moved its timeout back kept a deadline for the queue, and not for that timeout. */
        us_internal_loop_arm_sweep(loop, s->timeout);
        if (s->flags.is_paused) {
            /* us_socket_pause found the reads already off and only set the flag. Hand back an
             * ordinary paused socket: us_socket_resume arms the reads, and the readable dispatch
             * gates it again. */
            s->flags.low_prio_state = 0;
            continue;
        }
        us_poll_change(&s->p, s->group->loop, us_poll_events(&s->p) | LIBUS_SOCKET_READABLE);

        s->flags.low_prio_state = 2;
    }
}

// Called when DNS resolution completes
// Wakes up the loop.
// Can be caleld from any thread.
void us_internal_dns_callback_threadsafe(struct us_connecting_socket_t *c) {
    struct us_loop_t *loop = c->loop;
    Bun__lock(&loop->data.mutex);
    c->next = loop->data.dns_ready_head;
    loop->data.dns_ready_head = c;
    Bun__unlock(&loop->data.mutex);
    us_wakeup_loop(loop);
}

static void us_internal_drain_pending_dns_resolve(struct us_connecting_socket_t *s) {
    while (s) {
        struct us_connecting_socket_t *next = s->next;
        us_internal_socket_after_resolve(s);
        s = next;
    }
}

int us_internal_handle_dns_results(struct us_loop_t *loop) {
    Bun__lock(&loop->data.mutex);
    struct us_connecting_socket_t *s = loop->data.dns_ready_head;
    loop->data.dns_ready_head = NULL;
    Bun__unlock(&loop->data.mutex);
    us_internal_drain_pending_dns_resolve(s);
    return s != NULL;
}

/* The kernel may report nothing for `s`, so wake the loop explicitly. */
void us_internal_loop_close_unresumable_socket(struct us_loop_t *loop, struct us_socket_t *s, int code) {
    struct us_internal_loop_data_t *data = &loop->data;
    struct us_internal_unresumable_socket_t *sockets = us_realloc(data->unresumable_sockets,
        sizeof(*sockets) * ((size_t) data->num_unresumable_sockets + 1));
    if (!sockets) Bun__outOfMemory();
    sockets[data->num_unresumable_sockets].socket = s;
    sockets[data->num_unresumable_sockets].code = code;
    data->unresumable_sockets = sockets;
    data->num_unresumable_sockets++;
    us_wakeup_loop(loop);
}

static void us_internal_close_unresumable_sockets(struct us_loop_t *loop) {
    struct us_internal_loop_data_t *data = &loop->data;
    /* A close handler can queue another socket or close a queued one. */
    while (data->num_unresumable_sockets) {
        struct us_internal_unresumable_socket_t entry = data->unresumable_sockets[--data->num_unresumable_sockets];
        struct us_socket_t *s = us_internal_socket_follow_adopted(entry.socket);
        if (s && !us_socket_is_closed(s)) {
            entry.code ? us_internal_socket_close_raw(s, entry.code, NULL) : us_internal_socket_close_after_rejected_send(s);
        }
    }
}

/* Note: Properly takes the linked list and timeout sweep into account */
void us_internal_free_closed_sockets(struct us_loop_t *loop) {
    /* Remove the sockets freed below from the unresumable list. */
    struct us_internal_loop_data_t *data = &loop->data;
    for (int i = 0; i < data->num_unresumable_sockets; ) {
        struct us_socket_t *s = us_internal_socket_follow_adopted(data->unresumable_sockets[i].socket);
        if (!s || us_socket_is_closed(s)) {
            data->unresumable_sockets[i] = data->unresumable_sockets[--data->num_unresumable_sockets];
        } else {
            data->unresumable_sockets[i++].socket = s;
        }
    }

    /* Free all closed sockets (maybe it is better to reverse order?) */
    for (struct us_socket_t *s = loop->data.closed_head; s; ) {
        struct us_socket_t *next = s->next;
        s->prev = s->next = 0;
        us_poll_free((struct us_poll_t *) s, loop);
        s = next;
    }
    loop->data.closed_head = NULL;

    for (struct us_udp_socket_t *s = loop->data.closed_udp_head; s; ) {
        struct us_udp_socket_t *next = s->next;
        us_poll_free((struct us_poll_t *) s, loop);
        s = next;
    }
    loop->data.closed_udp_head = NULL;

    for (struct us_connecting_socket_t *s = loop->data.closed_connecting_head; s; ) {
        struct us_connecting_socket_t *next = s->next;
        us_free(s);
        s = next;
    }
    loop->data.closed_connecting_head = NULL;
}

/* These may have somewhat different meaning depending on the underlying event library */
void us_internal_loop_pre(struct us_loop_t *loop) {
    loop->data.iteration_nr++;
    us_internal_handle_dns_results(loop);
    us_internal_handle_low_priority_sockets(loop);
    loop->data.pre_cb(loop);
    loop->data.quic_next_tick_us = -1;
#ifdef LIBUS_USE_QUIC
    /* Flush stream writes that JS tasks made before this tick (timers,
     * immediates, promise resolutions outside on_read) so they go out
     * before epoll blocks. loop_post handles what this iteration receives. */
    if (loop->data.quic_head) us_quic_loop_process(loop, US_QUIC_BEFORE_POLL);
#endif
}

void us_internal_loop_post(struct us_loop_t *loop) {
    us_internal_handle_dns_results(loop);
#ifdef LIBUS_USE_QUIC
    if (loop->data.quic_head) us_quic_loop_process(loop, US_QUIC_AFTER_POLL);
#endif
    us_internal_close_unresumable_sockets(loop);
    us_internal_free_closed_sockets(loop);
    loop->data.post_cb(loop);
}

/* Bound `timeout` (NULL == forever) by the loop's own pending work: parked TLS handshakes, and the sweep and staggered-connect deadlines. */
static inline __attribute__((always_inline)) const struct timespec *us_internal_clamp_timeout(struct us_loop_t *loop, const struct timespec *timeout, struct timespec *storage) {
    /* First, on every path: it takes the time that the handlers held the loop off the sweep's clock, and the return of
     * the poll begins that time again. */
    long long ns = us_internal_sweep_timeout_ns(loop);
    /* Only a loop iteration releases a parked socket (us_internal_handle_low_priority_sockets). */
    if (loop->data.low_prio_head) {
        storage->tv_sec = 0;
        storage->tv_nsec = 0;
        return storage;
    }
    if (ns < 0) {
        return timeout;
    }
    long long sweep_sec = ns / 1000000000LL;
    long long sweep_nsec = ns % 1000000000LL;
    if (timeout && (timeout->tv_sec < sweep_sec ||
                    (timeout->tv_sec == sweep_sec && timeout->tv_nsec <= sweep_nsec))) {
        return timeout;
    }
    storage->tv_sec = (time_t) sweep_sec;
    storage->tv_nsec = (long) sweep_nsec;
    return storage;
}

/* Out of line, so that us_loop_run_bun_tick() has one copy of the clamp, inline. */
static __attribute__((noinline, cold)) const struct timespec *us_internal_clamp_timeout_again(struct us_loop_t *loop, const struct timespec *timeout, struct timespec *storage) {
    return us_internal_clamp_timeout(loop, timeout, storage);
}

extern void Bun__JSC_onBeforeWait(void * _Nonnull jsc_vm, int * _Nonnull released_heap_access);
extern void Bun__JSC_acquireHeapAccessAfterWait(void * _Nonnull jsc_vm);

void us_loop_run_bun_tick(struct us_loop_t *loop, const struct timespec* timeout, uint64_t now_ns) {
    if (!us_internal_loop_has_polls(loop))
        return;

    /* Emit pre callback */
    us_internal_loop_pre(loop);

    /* loop_pre ran the QUIC drivers and stored the soonest tick they want, so their timers fire without other I/O. The pass can have freed the last driver. */
    struct timespec quic_ts;
    if (loop->data.quic_next_tick_us >= 0) {
        long long us = loop->data.quic_next_tick_us;
        if (!timeout ||
            (long long) timeout->tv_sec * 1000000 + timeout->tv_nsec / 1000 > us) {
            quic_ts.tv_sec = (time_t)(us / 1000000);
            quic_ts.tv_nsec = (long)((us % 1000000) * 1000);
            timeout = &quic_ts;
        }
    }

    struct timespec sweep_ts;
    timeout = us_internal_clamp_timeout(loop, timeout, &sweep_ts);

    const unsigned int had_wakeups = __atomic_exchange_n(&loop->pending_wakeups, 0, __ATOMIC_ACQUIRE);
    int will_idle_inside_event_loop = had_wakeups == 0 && (!timeout || (timeout->tv_nsec != 0 || timeout->tv_sec != 0));
    /* `now_ns` is the reading the JS side took to pick `timeout`
     * (timer::All::get_timeout), reused here to rate-limit the idle sweep; 0
     * if it had none to share. */
    int released_heap_access = 0;
    if (will_idle_inside_event_loop && loop->data.jsc_vm) {
        const long long sweep_deadline = loop->data.sweep_next_tick_ns;
        Bun__JSC_onBeforeWait(loop->data.jsc_vm, &released_heap_access);
        /* That runs finalizers, and one of them set a socket's timeout. */
        if (UNLIKELY(loop->data.sweep_next_tick_ns != sweep_deadline)) {
            timeout = us_internal_clamp_timeout_again(loop, timeout, &sweep_ts);
        }
    }

    /* Must come after everything that can change a poll. */
    if (us_internal_loop_prepare_wait(loop))
        will_idle_inside_event_loop = 0;

    /* The scavenger sweeps our heaps while we are in the kernel. Must come after
     * Bun__JSC_onBeforeWait, which allocates: nothing may touch our heaps until the matching
     * _end. mimalloc paces the sweep itself, so this costs a compare-and-swap per tick.
     * Only on a tick that really parks: there is no time to sweep in a poll that returns at once.
     * With no scavenger to hand off to, fall back to sweeping inline, rate-limited, because doing
     * it between ticks is what we are avoiding. */
    const int handed_off = will_idle_inside_event_loop && mi_on_thread_idle_start();
    if (!handed_off && will_idle_inside_event_loop) {
        static const uint64_t idle_sweep_interval_ns = 100 * 1000000ULL;
        static _Thread_local uint64_t last_idle_sweep_ns = 0;
        const uint64_t sweep_now_ns = now_ns ? now_ns : us_internal_monotonic_ns();
        if (sweep_now_ns >= last_idle_sweep_ns + idle_sweep_interval_ns) {
            last_idle_sweep_ns = sweep_now_ns;
            mi_on_thread_idle();
        }
    }

    us_internal_loop_wait(loop, timeout, now_ns, will_idle_inside_event_loop);

    /* The one reading of the turn for the loop's deadlines, before the dispatch: a deadline that passes in a handler is
     * for the next turn, after the poll has reported what the sockets were sent meanwhile. */
    const long long poll_return_ns = us_internal_next_tick_ns(loop) >= 0 ? (long long) us_internal_monotonic_ns() : 0;
    loop->data.sweep_hold_ns = poll_return_ns;

    /* Before anything can allocate again. */
    if (handed_off)
        mi_on_thread_idle_end();
    /* Before anything touches the JS heap again (this may run a finished collection's epilogue, i.e. destructors). */
    if (released_heap_access)
        Bun__JSC_acquireHeapAccessAfterWait(loop->data.jsc_vm);

    us_internal_loop_dispatch(loop);
    us_internal_sweep_if_due(loop, poll_return_ns);

    /* Emit post callback */
    us_internal_loop_post(loop);
}

/* The peer's FIN is the end of a socket whose TLS spill still goes out: from here on it only writes, and its writable event closes it. */
static int us_internal_defer_end(struct us_socket_t *s, struct us_loop_t *loop) {
    if (!s || us_socket_is_closed(s) || !s->ssl || !us_internal_ssl_defer_end(s)) {
        return 0;
    }
    s->read_eof = 1;
    us_poll_change(&s->p, loop, LIBUS_SOCKET_WRITABLE);
    return 1;
}

void us_internal_dispatch_ready_poll(struct us_poll_t *p, int error, int eof, int events) {
    switch (us_internal_poll_type(p)) {
    case POLL_TYPE_CALLBACK:
        /* The wakeup async only has to end the wait. */
        break;
    case POLL_TYPE_SEMI_SOCKET: {
            /* Both connect and listen sockets are semi-sockets
             * but they poll for different events. A connecting socket starts
             * out polling WRITABLE only, but a write issued before the connect
             * completes (the kernel buffers it) can partial-write and call
             * us_poll_change(R|W) from us_socket_write*. Test the WRITABLE bit
             * rather than exact equality so the connect-complete is still
             * recognized; listen sockets only ever poll READABLE. */
            if (us_poll_events(p) & LIBUS_SOCKET_WRITABLE) {
                /* The first event carries an error or hangup flag, so SO_ERROR decides,
                 * like libuv's uv__stream_connect. If SO_ERROR is 0 and connect() had
                 * returned 0, the peer accepted and already closed: open the socket, and
                 * the next event reads what the peer sent. If connect() was in progress,
                 * a send() or another SO_ERROR read consumed the error: report ECONNRESET. */
                int connect_error = 0;
                if (error || eof) {
                    connect_error = us_socket_get_error((struct us_socket_t *) p);
                    if (connect_error == 0 && !((struct us_socket_t *) p)->connect_returned_zero) {
                        connect_error = LIBUS_ECONNRESET;
                    }
                }
                us_internal_socket_after_open((struct us_socket_t *) p, connect_error);
            } else {
                struct us_listen_socket_t *listen_socket = (struct us_listen_socket_t *) p;
                struct us_socket_group_t *accept_group = listen_socket->accept_group;
                struct us_loop_t *loop = accept_group->loop;
                struct bsd_addr_t addr;

#ifdef LIBUS_USE_EPOLL
                /* The one hangup a muted listener reports: muting it again would ask for another. */
                if (UNLIKELY(!us_poll_events(p))) {
                    break;
                }
#endif

                LIBUS_SOCKET_DESCRIPTOR client_fd = bsd_accept_socket(us_poll_fd(p), &addr, listen_socket->shared);
                if (client_fd == LIBUS_SOCKET_ERROR) {
#ifdef LIBUS_USE_EPOLL
                    us_internal_accept_failed(listen_socket, loop, error || eof);
#else
                    /* Todo: back off here too. XNU drops the connection it has no descriptor for, FreeBSD does not. */
#ifndef _WIN32
                    if (errno == EMFILE) {
                        us_internal_close_oldest_lingering_sockets(loop);
                    }
#endif
#endif
                } else {
                    int accepted = 0, lingering = 0, last = INT_MAX;
                    const uint64_t start = us_internal_monotonic_ns();
                    const uint64_t budget = start - loop->data.accept_batches_ns - listen_socket->last_batch_ns;
                    const uint64_t deadline = start + (budget < MAX_ACCEPT_BATCH_NS ? budget : MAX_ACCEPT_BATCH_NS);
                    listen_socket->last_batch_ns += budget;
                    do {
                        struct us_poll_t *accepted_p = us_create_poll(loop, sizeof(struct us_socket_t) - sizeof(struct us_poll_t) + listen_socket->socket_ext_size);
                        us_poll_init(accepted_p, client_fd, POLL_TYPE_SOCKET);
                        if (us_poll_start_rc(accepted_p, loop, listen_socket->accept_paused ? 0 : LIBUS_SOCKET_READABLE) != 0) {
                            /* EPOLL_CTL_ADD failed (e.g. ENOSPC). Close the fd so the
                             * peer sees a RST instead of a connection that silently
                             * never answers. */
                            bsd_close_socket(client_fd);
                            us_poll_free(accepted_p, loop);
                            continue;
                        }

                        struct us_socket_t *s = (struct us_socket_t *) accepted_p;

                        us_internal_socket_init(s, accept_group, listen_socket->accept_kind, listen_socket->s.flags.allow_half_open);
                        s->flags.is_paused = listen_socket->accept_paused;

                        /* We always use nodelay */
                        bsd_socket_nodelay(client_fd, 1);

                        us_internal_socket_group_link_socket(accept_group, s);

                        int handshake_budget_spent = 0;
                        if (listen_socket->ssl_ctx) {
                            us_internal_ssl_attach(s, listen_socket->ssl_ctx, /*is_client*/ 0, NULL, listen_socket);
                            us_internal_ssl_on_open(s, 0, bsd_addr_get_ip(&addr), bsd_addr_get_ip_length(&addr));
                            handshake_budget_spent = loop->data.low_prio_budget <= 0;
                        } else {
                            us_dispatch_open(s, 0, bsd_addr_get_ip(&addr), bsd_addr_get_ip_length(&addr));
                        }
                        /* After socket adoption, track the new socket; the old one becomes invalid */
                        s = us_internal_socket_follow_adopted(s);

                        /* When the kernel deferred the accept until data arrived (TCP_DEFER_ACCEPT
                         * on Linux, SO_ACCEPTFILTER on FreeBSD), the request/ClientHello is already
                         * in the buffer. Dispatch readable now instead of returning to epoll just to
                         * learn what we already know. The POLL_TYPE_SOCKET handler tolerates
                         * EWOULDBLOCK for the rare case where the defer timed out with no data.
                         * Once the handshake budget is spent that dispatch parks the socket, and only
                         * a socket with input may be parked, so check for input first. */
                        if (listen_socket->deferred_accept && s && !us_socket_is_closed(s) && !s->flags.is_paused &&
                            (!handshake_budget_spent || us_socket_queued_input(s) == LIBUS_QUEUED_INPUT_DATA)) {
                            us_internal_dispatch_ready_poll((struct us_poll_t *) s, 0, 0, LIBUS_SOCKET_READABLE);
                        }

                        /* Exit accept loop if listen socket was closed in on_open or the request handler */
                        if (us_socket_is_closed(&listen_socket->s)) {
                            break;
                        }

                        /* Only the poll gives these descriptors back, so they pile up if the peers that were just answered fill the queue again. */
                        if (s && s->lingering && ++lingering == MIN_ACCEPTS_PER_BATCH) {
                            const int queued = bsd_accept_queue_length(us_poll_fd(p));
                            if (queued >= 0) last = accepted + queued;
                        }

                    } while ((++accepted < MIN_ACCEPTS_PER_BATCH || (accepted <= last && us_internal_monotonic_ns() < deadline)) &&
                             (client_fd = bsd_accept_socket(us_poll_fd(p), &addr, listen_socket->shared)) != LIBUS_SOCKET_ERROR);
                    loop->data.accept_batches_ns += us_internal_monotonic_ns() - start;
                }
            }
        break;
    }
    case POLL_TYPE_SOCKET_SHUT_DOWN:
    case POLL_TYPE_SOCKET: {
            /* We should only use s, no p after this point */
            struct us_socket_t *s = (struct us_socket_t *) p;
            /* After socket adoption, track the new socket; the old one becomes invalid */
            s = us_internal_socket_follow_adopted(s);
            /* The group can change after calling a callback but the loop is always the same */
            struct us_loop_t* loop = s->group->loop;
            /* Captured before the read loop folds recv()==0 into `eof`; error events keep the error path. */
            const int hangup = (eof & LIBUS_POLL_HANGUP) && !error;
            /* Set once recv() returns 0 below: the only proof that the peer's stream ended with a FIN. The
             * eof hint this dispatch was called with (EPOLLHUP, kqueue's EV_EOF) also rides on a reset. */
            int read_fin = 0;
            if (events & LIBUS_SOCKET_WRITABLE && !error) {
                s->flags.last_write_failed = 0;
                #ifdef LIBUS_USE_KQUEUE
                /* Kqueue EVFILT_WRITE is one-shot so the filter is removed after delivery.
                 * Clear POLLING_OUT to reflect this.
                 * Keep POLLING_IN from the poll's own state, NOT from `events`: kqueue delivers
                 * each filter as a separate kevent, so a pure EVFILT_WRITE event won't have
                 * LIBUS_SOCKET_READABLE set even though the socket is still registered for reads. */
                p->state.poll_type = us_internal_poll_type(p) | (p->state.poll_type & POLL_TYPE_POLLING_IN);
                #endif

                /* Past its FIN a socket polls for writable only when a rejected send asked for this event. */
                if (!s->send_rejected) {
                    s = s->ssl ? us_internal_ssl_on_writable(s) : us_dispatch_writable(s);
                    /* After socket adoption, track the new socket; the old one becomes invalid */
                    s = us_internal_socket_follow_adopted(s);
                }
                /* A send rejected in that dispatch gets no event of its own: the writable interest of a shut-down socket is dropped below. */
                if (s && s->send_rejected && !us_socket_is_closed(s)) {
                    s = us_internal_socket_close_after_rejected_send(s);
                }

                if (!s || us_socket_is_closed(s)) {
                    return;
                }

                /* If we have no failed write or if we shut down, then stop polling for more writable. A spilled close_notify still has to leave. */
                if (!s->flags.last_write_failed || (us_socket_is_shut_down(s) && !s->ssl_spilled)) {
                    us_poll_change(&s->p, loop, us_poll_events(&s->p) & LIBUS_SOCKET_READABLE);
                } else {
                    #ifdef LIBUS_USE_KQUEUE
                    /* Kqueue one-shot writable needs to be re-registered */
                    us_poll_change(&s->p, loop, us_poll_events(&s->p) | LIBUS_SOCKET_WRITABLE);
                    #endif
                }

                /* `events` was masked before the handler ran, and the handler may have paused the socket. */
                if (!(us_poll_events(&s->p) & LIBUS_SOCKET_READABLE)) {
                    events &= ~LIBUS_SOCKET_READABLE;
                }
            }

            /* An error event (EPOLLERR, EV_EOF with the socket error in fflags, an AFD
             * abort) is the connection's death and this dispatch closes the socket with
             * it below. The kernel keeps the receive queue on a reset, so the tail of the
             * peer's stream may still be queued ahead of the error, and closing without
             * reading would discard it (a streamed response cut short although every
             * byte arrived, #39846). So the read loop runs for an error even when this
             * event carried no READABLE bit or the socket is paused: a pause is flow
             * control, and there is no later for a dead connection to flow into. recv()
             * then returns the data and after it the error, which is what libuv reports
             * to node as well. A socket parked in the low-priority queue is not linked
             * where on_data expects it and takes the plain error close. */
            const int drain_for_error = error && !s->read_eof && s->flags.low_prio_state != 1;
            if ((events & LIBUS_SOCKET_READABLE) || drain_for_error) {
                /* Contexts may prioritize down sockets that are currently readable, e.g. when SSL handshake has to be done.
                 * SSL handshakes are CPU intensive, so we limit the number of handshakes per loop iteration, and move the rest
                 * to the low-priority queue */
                struct us_socket_flags* flags = &s->flags;
                /* Only the SSL handshake gate ever returns low-prio. The
                 * non-SSL arm dispatched a full vtable lookup just to read
                 * NULL — no Zig handler defines isLowPrio and every C++ vtable
                 * sets is_low_prio = nullptr — so it's been dropped. */
                if (!error && s->ssl && us_internal_ssl_is_low_prio(s)) {
                    if (flags->low_prio_state == 2) {
                        flags->low_prio_state = 0; /* Socket has been delayed and now it's time to process incoming data for one iteration */
                    } else if (loop->data.low_prio_budget > 0) {
                        loop->data.low_prio_budget--; /* Still having budget for this iteration - do normal processing */
                    } else {
                        struct us_poll_t* poll = &s->p;
                        us_poll_change(poll, loop, us_poll_events(poll) & LIBUS_SOCKET_WRITABLE);
                        /* Already parked: a writable dispatch re-enabled READABLE on
                         * this socket (us_socket_raw_write / us_socket_resume issue
                         * us_poll_change(R|W) without knowing about the queue). It
                         * sits in loop->data.low_prio_head, NOT in g->head_sockets,
                         * so the group unlink below would cross-wire the two lists
                         * (they share prev/next) and the counter bump would leak.
                         * Readable is disabled again above; leave it where it is. */
                        if (flags->low_prio_state == 1) {
                            break;
                        }
                        struct us_socket_group_t *g = s->group;
                        /* Queued sockets aren't in head_sockets while parked, so
                         * the group's emptiness check needs this counter to know
                         * the owner can't deinit yet. Bump BEFORE unlinking so
                         * maybe_unlink() inside it still sees the group as
                         * non-empty. */
                        g->low_prio_count++;
                        /* The queue's count in sweep_timer_count. Before the group's goes, so the count doesn't pass through 0. */
                        us_internal_enable_sweep_timer(loop);
                        /* A sweep in each period, while a socket is parked. */
                        us_internal_loop_arm_sweep(loop, loop->data.sweep_period + 1);
                        us_internal_socket_group_unlink_socket(g, s);

                        /* Link this socket to the low-priority queue - we use a LIFO queue, to prioritize newer clients that are
                         * maybe not already timeouted - sounds unfair, but works better in real-life with smaller client-timeouts
                         * under high load */
                        s->prev = 0;
                        s->next = loop->data.low_prio_head;
                        if (s->next) s->next->prev = s;
                        loop->data.low_prio_head = s;

                        flags->low_prio_state = 1;

                        break;
                    }
                }

                size_t repeat_recv_count = 0;
                char *recv_buf = loop->data.recv_buf;

                do {
                    #ifdef _WIN32
                      const int recv_flags = MSG_PUSH_IMMEDIATE;
                    #else
                      const int recv_flags = MSG_DONTWAIT;
                    #endif

                    int length;
                    #if !defined(_WIN32)
                    if(s->flags.is_ipc) {
                        struct msghdr msg = {0};
                        struct iovec iov = {0};
                        /* The protocol sends one descriptor per message. The buffer has room for more, so that extra ones are received and can be closed. */
                        char cmsg_buf[CMSG_SPACE(64 * sizeof(int))];

                        iov.iov_base = recv_buf + LIBUS_RECV_BUFFER_PADDING;
                        iov.iov_len = LIBUS_RECV_BUFFER_LENGTH;

                        msg.msg_flags = 0;
                        msg.msg_iov = &iov;
                        msg.msg_iovlen = 1;
                        msg.msg_name = NULL;
                        msg.msg_namelen = 0;
                        /* CMSG_SPACE (the full aligned buffer), or FreeBSD truncates and drops the fd. */
                        msg.msg_controllen = sizeof(cmsg_buf);
                        msg.msg_control = cmsg_buf;

                        // Received descriptors must not leak into children we spawn.
                        #ifdef MSG_CMSG_CLOEXEC
                        length = bsd_recvmsg(us_poll_fd(&s->p), &msg, recv_flags | MSG_CMSG_CLOEXEC);
                        #else
                        length = bsd_recvmsg(us_poll_fd(&s->p), &msg, recv_flags);
                        #endif

                        // Extract the file descriptor if present. One per message is the
                        // protocol; close anything else a peer packed into the buffer.
                        if (length > 0 && msg.msg_controllen > 0) {
                            int fd = -1;
                            unsigned char *control_end = (unsigned char *) msg.msg_control + msg.msg_controllen;
                            for (struct cmsghdr *cmsg_ptr = CMSG_FIRSTHDR(&msg); cmsg_ptr; cmsg_ptr = CMSG_NXTHDR(&msg, cmsg_ptr)) {
                                if (cmsg_ptr->cmsg_level != SOL_SOCKET || cmsg_ptr->cmsg_type != SCM_RIGHTS || cmsg_ptr->cmsg_len < CMSG_LEN(0)) {
                                    continue;
                                }
                                unsigned char *fds = CMSG_DATA(cmsg_ptr);
                                size_t nfds = (cmsg_ptr->cmsg_len - CMSG_LEN(0)) / sizeof(int);
                                /* macOS keeps the untruncated cmsg_len in a truncated control message. */
                                size_t received_fds = fds < control_end ? (size_t) (control_end - fds) / sizeof(int) : 0;
                                if (nfds > received_fds) {
                                    nfds = received_fds;
                                }
                                for (size_t i = 0; i < nfds; i++) {
                                    int received;
                                    memcpy(&received, fds + i * sizeof(int), sizeof(int));
                                    #ifndef MSG_CMSG_CLOEXEC
                                    fcntl(received, F_SETFD, FD_CLOEXEC);
                                    #endif
                                    if (fd == -1) {
                                        fd = received;
                                    } else {
                                        close(received);
                                    }
                                }
                            }
                            if (fd != -1) {
                                s = us_dispatch_fd(s, fd);
                                if (!s || us_socket_is_closed(s)) {
                                    break;
                                }
                            }
                        }
                    }else{
                    #endif
                        length = bsd_recv(us_poll_fd(&s->p), recv_buf + LIBUS_RECV_BUFFER_PADDING, LIBUS_RECV_BUFFER_LENGTH, recv_flags);
                    #if !defined(_WIN32)
                    }
                    #endif

                    if (length > 0) {
                        if (length > LIBUS_SCRATCH_KEPT_LENGTH) {
                            us_internal_loop_scratch_did_grow(loop);
                        }
                        if (UNLIKELY(s->lingering) && (s->lingered_bytes += length) >= LIBUS_LINGER_MAX_BYTES) {
                            us_socket_pause(s);
                        }
                        s = s->ssl ? us_internal_ssl_on_data(s, recv_buf + LIBUS_RECV_BUFFER_PADDING, length)
                                   : s->lingering ? s : us_dispatch_data(s, recv_buf + LIBUS_RECV_BUFFER_PADDING, length);
                        /* After socket adoption, track the new socket; the old one becomes invalid */
                        s = us_internal_socket_follow_adopted(s);
                        // rare case: we're reading a lot of data, there's more to be read, and either:
                        // - the socket has hung up, so we will never get more data from it (only applies to macOS, as macOS will send the event the same tick but Linux will not.)
                        // - the event loop isn't very busy, so we can read multiple times in a row
                        #define LOOP_ISNT_VERY_BUSY_THRESHOLD 25
                        /* Hangup or error flagged on this event (kqueue rides EV_EOF on
                         * the final data's readable event): no further readable events
                         * are coming, so drain the kernel buffer now no matter how
                         * short this read was. Stopping early would let the EOF
                         * handling below close the socket and discard whatever is
                         * still queued (a truncated stream). recv() returning 0 or
                         * EAGAIN ends the loop, so this is bounded by the receive
                         * buffer. This is what the comment above always described; it
                         * was keyed on the error flag, which kqueue does not set for
                         * a peer FIN. */
                        if (s && !us_socket_is_closed(s) && (error || (!s->flags.is_paused && (eof || (events & LIBUS_SOCKET_READ_TO_END))))) {
                            continue;
                        }
                        /* Stop if on_data paused us (us_socket_pause from the data
                         * handler, e.g. fetch() receive backpressure or
                         * net.Socket#pause) — keep honoring the pause instead of
                         * pulling bytes the caller asked to defer. */
                        if (
                            s && length >= (LIBUS_RECV_BUFFER_LENGTH - 24 * 1024) && length <= LIBUS_RECV_BUFFER_LENGTH &&
                            loop->num_ready_polls < LOOP_ISNT_VERY_BUSY_THRESHOLD &&
                            !us_socket_is_closed(s) && !s->flags.is_paused
                        ) {
                            repeat_recv_count++;

                            // When not hung up, read a limited number of times: a peer that refills the receive buffer
                            // during on_data keeps every read full, and timers only run once we return to the loop.
                            // We don't bother with ioctl(FIONREAD) because we've set MSG_DONTWAIT
                            if (repeat_recv_count <= LIBUS_MAX_REPEAT_RECV_COUNT) {
                                continue;
                            }
                        }
                        #undef LOOP_ISNT_VERY_BUSY_THRESHOLD
                    } else if (!length) {
                        eof = LIBUS_POLL_EOF; // lets handle EOF in the same place
                        read_fin = 1;
                        break;
                    } else if (length == LIBUS_SOCKET_ERROR && !bsd_would_block()) {
                        /* A read error closes with its errno even when the drain above
                         * delivered data first, which is what libuv reports to node as
                         * well: a reset behind unread data (the kernel keeps the receive
                         * queue, so recv() returns the data and then the error) never
                         * reached a FIN, so there is no end of stream to report. The eof
                         * hint this event carried is the reset's own (EPOLLHUP; EV_EOF
                         * with the error in fflags); a FIN is recv()==0 above.
                         * Peer-initiated TCP error (RST etc.) — go straight to
                         * raw-close. us_socket_close() would route through
                         * us_internal_ssl_close() now that s->ssl is the
                         * discriminator, and that path fires
                         * on_handshake(ECONNRESET) for HANDSHAKE_PENDING — fine
                         * for app-initiated close, wrong here: a Happy-Eyeballs
                         * loser leg RSTing a server's accepted socket would
                         * surface as `tlsClientError` → uncaught in node:http2.
                         * main called us_socket_close(ssl=0, …) at every loop
                         * close site for exactly this reason. */
                        s = us_internal_socket_close_raw(s, LIBUS_ERR, NULL);
                        return;
                    }

                    break;
                } while (s);
            }

            /* A peer that refuses our bytes may never send its FIN, so a plain socket closes once nothing is left to read. */
            if (s && s->send_rejected && !s->ssl && !error && !us_socket_is_closed(s)) {
                s = us_internal_socket_close_after_rejected_send(s);
                if (!s || us_socket_is_closed(s)) {
                    return;
                }
            }

            /* The EOF hint (kqueue EV_EOF riding the final data's readable event,
             * epoll's EPOLLHUP once both directions are down, AFD DISCONNECT on a
             * shut-down socket) can arrive with the tail of the peer's stream still
             * queued in the kernel. Acting on it while the socket is paused would
             * end+close and discard that tail, so defer: resume() re-arms reads and
             * the read loop drains to recv()==0, which re-derives eof with nothing
             * left behind it. This includes sockets we already shut down (a client
             * that end()ed before reading the reply), the case that truncated; once
             * read_eof is set there is nothing left to drain and deferring would only
             * lose the close. Error-flagged events keep the error path. A hangup
             * takes the write side down too, so a hangup_closes_unsent socket does
             * not wait when the write this event retried failed again. Nothing is
             * retried after a rejected send. */
            const int eof_deferrable = eof && s && !error && !us_socket_is_closed(s) && !s->read_eof;
            const int unsent_is_lost = hangup && s && s->hangup_closes_unsent &&
                                       (s->flags.last_write_failed || s->send_rejected);
            if (eof_deferrable && s->flags.is_paused && !unsent_is_lost) {
#ifdef LIBUS_USE_EPOLL
                /* EPOLLHUP is unmaskable: leave epoll while paused so it cannot re-fire; the unread tail stays in
                 * the kernel until resume() re-adds the fd via us_poll_change (end() while paused keeps it parked). */
                if (hangup) {
                    us_poll_stop(&s->p, loop);
                    /* Sync the recorded mask with the DEL (a pause from on_data leaves WRITABLE) so end() is a no-op. */
                    s->p.state.poll_type = us_internal_poll_type(&s->p);
                }
#endif
                eof = 0;
            } else if (eof_deferrable && !(events & LIBUS_SOCKET_READABLE) &&
                       (us_poll_events(&s->p) & LIBUS_SOCKET_READABLE)) {
                /* Collected while the socket was paused, but an earlier dispatch in
                 * this batch resumed it: reads are armed again and nothing was read
                 * here, so let the next poll re-report it together with READABLE and
                 * the read loop drain it, instead of closing over the unread tail. */
                eof = 0;
            } else if (eof_deferrable && !hangup && s->flags.low_prio_state == 1) {
                /* Parked in the low-priority queue, where kqueue's sentinel knote still reports the
                 * peer's FIN. What the peer sent ahead of it is unread: a TLS 1.3 client that ends
                 * right after its handshake has its Finished there, and an end here would fail the
                 * server's handshake and reset that client. Leaving the queue re-arms the reads. */
                eof = 0;
            }
            if (eof && error && !read_fin) {
                /* The eof hint next to an error flag is the reset taking both directions
                 * down (EPOLLHUP beside EPOLLERR; EV_EOF with the error in fflags), not an
                 * end of stream, so it must not take the end path below (a TLS socket's
                 * on_end closes with a clean code itself, and the error would be lost). A
                 * FIN this dispatch did read still delivers its end first; the error
                 * close follows either way. */
                eof = 0;
            }
            if(eof && s) {
                if (UNLIKELY(us_socket_is_closed(s))) {
                    // Do not call on_end after the socket has been closed
                    return;
                }
                const int can_defer_end = !hangup && !error;
                if (can_defer_end && us_internal_defer_end(s, loop)) {
                    return;
                }
                if (us_socket_is_shut_down(s)) {
                    /* We got FIN back after sending it */
                    if (s->send_rejected && unsent_is_lost) {
                        /* This owner reads nothing until the lost bytes drain: left open for what is queued, its hangup would fire for ever. */
                        s = us_internal_socket_close_raw(s, LIBUS_ECONNRESET, NULL);
                        return;
                    }
                    s = s->send_rejected ? us_internal_socket_close_after_rejected_send(s)
                                         : us_internal_socket_close_raw(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
                    return;
                }
                if (s->flags.allow_half_open && !hangup && s->read_eof) {
                    /* on_end already delivered (libuv UV_HANDLE_READ_EOF): just drop the readable interest that re-surfaced it. */
                    us_poll_change(&s->p, loop, us_poll_events(&s->p) & LIBUS_SOCKET_WRITABLE);
                } else if(s->flags.allow_half_open && !hangup) {
                    s->read_eof = 1;
                    /* EOF with half-open allowed: stop polling readable but KEEP
                     * polling writable. Masking with the current events dropped
                     * writable when the EOF landed before the poll had been
                     * switched to writable for a just-queued write (an end()
                     * issued in the same tick as connect): the queued bytes
                     * never flushed, their drain callback never fired, and the
                     * stream's 'finish' never happened - the FIN-terminated
                     * http response tests hung on every Linux target. The
                     * writable dispatch disables writable polling again once
                     * the buffer is drained, so this does not busy-poll.
                     * on_end runs first: an owner that closes there needs no poll
                     * change, and a shutdown there already armed what it needs. */
                    s = s->ssl ? us_internal_ssl_on_end(s) : us_dispatch_end(s);
                    s = us_internal_socket_follow_adopted(s);
                    if (s && !error && us_internal_socket_can_raw_write(s)) {
                        us_poll_change(&s->p, loop, LIBUS_SOCKET_WRITABLE);
                    }
                } else {
                    /* Half-open not allowed, or a hangup (both directions down, level-triggered):
                     * emit end unless a FIN already did, then close so EPOLLHUP stops re-firing. */
                    if (!s->read_eof) {
                        s = s->ssl ? us_internal_ssl_on_end(s) : us_dispatch_end(s);
                    }
                    if (can_defer_end && us_internal_defer_end(s, loop)) {
                        return;
                    }
                    s = us_internal_socket_close_raw(s, LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN, NULL);
                    return;
                }
            }
            /* Such as epollerr or EV_ERROR. A handler above (on_data, on_end, or the
             * close they triggered) may already have closed this socket: its fd number
             * is free again, and a socket that handler opened can own it by now, so the
             * SO_ERROR read below would consume that socket's error (a refused connect
             * then reports ECONNRESET). Nothing is left to close in that case. */
            if (error && s && !us_socket_is_closed(s)) {
                /* Peer-initiated error event — same rationale as the recv-error
                 * branch above: bypass us_internal_ssl_close so on_handshake
                 * isn't fired for a passive close. The poll flag only says THAT
                 * the socket failed; fetch the real errno (like the connect-error
                 * path) so the close code is ECONNRESET and not a poll bit that
                 * callers would either misread as an errno or drop entirely.
                 * Values 0..2 collide with the libus CloseCode enum that JS
                 * filters out as self-initiated; SO_ERROR can't be EPERM/ENOENT
                 * for an established TCP socket, so clamp them defensively.
                 * The fallback must be in LIBUS_ERR's numbering (internal.h):
                 * Windows does not reliably latch a received RST in SO_ERROR
                 * (see us_socket_stalled_write_means_peer_gone), so it is taken
                 * there, and the CRT's ECONNRESET reached JS as ESHUTDOWN. */
                int socket_error = us_socket_get_error(s);
                int code = socket_error > 2 ? socket_error : LIBUS_ECONNRESET;
#ifdef LIBUS_USE_KQUEUE
                /* A unix peer that closes under a stuck write is flagged like a reset. Its FIN was read and the socket has no error: epoll's hangup. */
                if (socket_error <= 2 && s->read_eof) {
                    code = LIBUS_SOCKET_CLOSE_CODE_CLEAN_SHUTDOWN;
                    /* The error flag skipped the retry from which a waiting write learns that it failed. */
                    if (s->flags.last_write_failed && !s->send_rejected) {
                        s = s->ssl ? us_internal_ssl_on_writable(s) : us_dispatch_writable(s);
                        s = us_internal_socket_follow_adopted(s);
                        if (!s || us_socket_is_closed(s)) {
                            return;
                        }
                        if (s->send_rejected) code = LIBUS_ECONNRESET;
                    }
                }
#endif
                s = us_internal_socket_close_raw(s, code, NULL);
                return;
            }
            break;
        }
        case POLL_TYPE_UDP: {
            struct us_udp_socket_t *u = (struct us_udp_socket_t *) p;
            if (u->closed) {
                break;
            }

#if defined(__linux__)
            /* On Linux with IP_RECVERR, EPOLLERR fires when an ICMP error
             * (port unreachable, host unreachable, TTL exceeded, ...) is
             * queued on the socket's error queue. For an *unconnected* UDP
             * socket regular recvmmsg does NOT dequeue these — only
             * recvmsg(MSG_ERRQUEUE) does — so EPOLLERR stays level-triggered
             * until we drain it explicitly. Do that here, surfacing each
             * errno via on_recv_error; the socket stays open. On other
             * platforms only a *poll* error (kqueue EV_ERROR, Windows) is
             * still fatal below; a plain recv failure is reported the same
             * way it is here, not treated as fatal. */
            int recv_error_surfaced = 0;
            int recv_would_block_only = 0;
            if (error) {
                struct msghdr eh; char ectrl[512]; char ebuf[1];
                struct iovec eiov = { ebuf, sizeof(ebuf) };
                while (!u->closed) {
                    memset(&eh, 0, sizeof(eh));
                    eh.msg_iov = &eiov; eh.msg_iovlen = 1;
                    eh.msg_control = ectrl; eh.msg_controllen = sizeof(ectrl);
                    if (recvmsg(us_poll_fd(p), &eh, MSG_ERRQUEUE) < 0) break;
                    recv_error_surfaced = 1;
                    if (u->on_recv_error) {
                        /* The queued ICMP error is in sock_extended_err,
                         * not errno. */
                        int ee = 0;
                        for (struct cmsghdr *cm = CMSG_FIRSTHDR(&eh); cm; cm = CMSG_NXTHDR(&eh, cm)) {
                            if ((cm->cmsg_level == IPPROTO_IP   && cm->cmsg_type == IP_RECVERR) ||
                                (cm->cmsg_level == IPPROTO_IPV6 && cm->cmsg_type == IPV6_RECVERR)) {
                                ee = ((struct sock_extended_err *) CMSG_DATA(cm))->ee_errno;
                                break;
                            }
                        }
                        u->on_recv_error(u, ee ? ee : ECONNREFUSED, 1);
                    }
                }
            }

            /* An EPOLLERR with no EPOLLIN and an empty error queue still has to
             * run the receive path: that is how a pending sk_err — an ICMP for
             * a socket that never enabled IP_RECVERR, e.g. one adopted from an
             * external descriptor by bsd_udp_open() and then connected — is
             * reaped by recvmmsg and reported instead of the socket being
             * closed below. libuv folds a bare EPOLLERR into EPOLLIN for the
             * same reason (uv__io_poll, deps/uv/src/unix/linux.c). */
            const int run_recv =
                (events & LIBUS_SOCKET_READABLE) || (error && !recv_error_surfaced);
#else
            const int run_recv = events & LIBUS_SOCKET_READABLE;
#endif
            if (run_recv && !u->closed) {
                /* Return to the event loop after 32 reads, as libuv's uv__udp_recvmsg does, so timers and other polls run in between. The poll is level-triggered, so the next turn reads on. */
                int reads_left = 32;
                do {
                    struct udp_recvbuf recvbuf;
                    bsd_udp_setup_recvbuf(&recvbuf, u->loop->data.recv_buf, LIBUS_RECV_BUFFER_LENGTH);
                    int npackets = bsd_recvmmsg(us_poll_fd(p), &recvbuf, MSG_DONTWAIT, u->shared_fd ? 1 : LIBUS_UDP_RECV_COUNT);
                    if (npackets > 0) {
                        /* Each packet has a slot of its own. */
                        if (npackets > 1 || bsd_udp_packet_buffer_payload_length(&recvbuf, 0) > LIBUS_SCRATCH_KEPT_LENGTH) {
                            us_internal_loop_scratch_did_grow(u->loop);
                        }
                        u->on_data(u, &recvbuf, npackets);
                    } else {
                        if (npackets == LIBUS_SOCKET_ERROR) {
                            if (!bsd_would_block()) {
#if defined(_WIN32)
                                /* recvfrom's error is in WSAGetLastError(),
                                 * not errno; keep close-on-error here. */
                                error = 1;
#else
                                /* A failing recvmsg is a socket *condition* to
                                 * report, not a fatal event. On the BSDs, which
                                 * have no error queue, this is the ONLY way the
                                 * kernel delivers a connected socket's ICMP
                                 * error (so_error): Node reports it as
                                 * `recvmsg <code>` and keeps the socket open.
                                 * Only a genuine poll error still closes below. */
                                int recv_err = errno;
                                if (u->on_recv_error) {
#if defined(__linux__)
                                    recv_error_surfaced = 1;
#endif
                                    u->on_recv_error(u, recv_err, 0);
                                } else {
                                    /* No error handler (QUIC creates its UDP
                                     * sockets with recv_error_cb = NULL): the
                                     * close is the only handling this path has,
                                     * and a persistent recv error on a still-
                                     * readable fd must not spin the loop. */
                                    error = 1;
                                }
#endif
                            }
#if defined(__linux__)
                            else {
                                recv_would_block_only = 1;
                            }
#endif
                        } else {
                            // 0 messages received, we are done
                            // this case can happen if either:
                            // - the total number of messages pending was not divisible by 8
                            // - recvmsg() was used instead of recvmmsg() and there was no message to read.
                        }

                        break;
                    }
                } while (!u->closed && --reads_left);
#if defined(__linux__)
                /* Datagrams are left, so a residual EPOLLERR is the next turn's to judge. */
                if (reads_left == 0) {
                    recv_would_block_only = 1;
                }
#endif
            }

            if (events & LIBUS_SOCKET_WRITABLE && !u->closed) {
                /* Clear WRITABLE before on_drain so a callback that re-arms it
                 * (e.g. QUIC packets_out hitting EAGAIN) keeps the re-arm. We
                 * still default to one-shot drain semantics for callers that
                 * don't touch the poll mask. Not gated on !error: a queued
                 * ICMP error must not leave WRITABLE armed (level-triggered
                 * EPOLLOUT + EPOLLERR would spin the loop). */
                us_poll_change(&u->p, u->loop, us_poll_events(&u->p) & LIBUS_SOCKET_READABLE);
                u->on_drain(u);
                if (u->closed) {
                    break;
                }
            }

#if defined(__linux__)
            /* Only close on EPOLLERR if we didn't surface the real errno
             * via recvmmsg + on_recv_error above AND recv wasn't just
             * EAGAIN (which means the error queue is already drained,
             * leaving a residual EPOLLERR). Otherwise the socket stays
             * open so the user can keep sending/receiving after a
             * transient ICMP error. */
            if (error && !recv_error_surfaced && !recv_would_block_only && !u->closed) {
                us_udp_socket_close(u);
            }
#else
            if (error && !u->closed) {
                us_udp_socket_close(u);
            }
#endif
            break;
        }
    }
}

__attribute__((always_inline)) void *us_loop_ext(struct us_loop_t *loop) {
    return loop + 1;
}
