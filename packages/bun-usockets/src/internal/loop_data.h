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

#ifndef LOOP_DATA_H
#define LOOP_DATA_H

#include <stdint.h>

#if defined(__APPLE__)
#include <os/lock.h>
typedef os_unfair_lock zig_mutex_t;
#elif defined(__linux__) || defined(__FreeBSD__)
typedef uint32_t zig_mutex_t;
#elif defined(_WIN32)
// SRWLOCK
typedef void* zig_mutex_t;
#else
#error "Unsupported platform"
#endif

// IMPORTANT: When changing this, don't forget to update the Rust mirror in src/uws_sys/InternalLoopData.rs as well!
struct us_quic_driver_s;

/* A socket that us_socket_resume() failed to re-register with the kernel, and
 * its close code. With the code 0, a plain socket whose send was rejected. */
struct us_internal_unresumable_socket_t {
    struct us_socket_t *socket;
    int code;
};

struct us_internal_loop_data_t {
    /* Absolute monotonic ns of the next sweep, or -1. Folded into the poll
     * timeout — no timerfd, no EVFILT_TIMER. */
    long long sweep_next_tick_ns;
    /* The sockets a sweep visits: linked in a group, connecting, or parked in the low-priority queue. Plus one per QUIC context. The sweep timer is armed while this isn't 0. */
    int sweep_timer_count;
    /* Counts the sweeps. us_socket_t.timeout is the count at which that socket's timeout is due. */
    uint32_t sweep_tick;
    /* us_internal_coarse_ms() at the last sweep, or at the first socket if there was none since. */
    uint64_t sweep_time_ms;
    /* The time that all listeners have spent in their accept loops. */
    uint64_t accept_batches_ns;
    /* us_internal_monotonic_ns() less the above, at the last us_loop_accept_backlogs or at the end of a sleep. 0 until the first listen. */
    uint64_t work_start_ns;
    /* The slowest iteration that accept batches get time for. Behind one stall among quick iterations the loop is back at once, so a long batch gains nothing. */
    uint64_t expected_work_ns;
    /* Above 0 only inside of us_loop_accept_backlogs. Ahead of it, what the batches in the poll have used up. */
    int64_t accept_time_ns;
    /* Listeners whose queue has outlasted a batch in the poll, and has not been found empty since. */
    struct us_listen_socket_t *backlogged_head;
    struct us_internal_async *wakeup_async;
    struct us_socket_group_t *head;
    /* QUIC engines on this loop. us_quic_loop_process walks the list from
     * loop_post / drainMicrotasks; the lazy fallthrough timer only wakes the
     * loop for lsquic's time-driven state (RTO, ACK delay) — its callback
     * just calls us_quic_loop_process. */
    struct us_quic_driver_s *quic_head;
    int quic_walk_depth;
    /* µs until a driver wants its next pass, or -1. us_quic_loop_process writes it, and us_loop_run_bun_tick bounds the poll timeout with it right after loop_pre. */
    long long quic_next_tick_us;
    struct us_socket_group_t *iterator;
    char *recv_buf;
    char *send_buf;
    void *ssl_data;
    void (*pre_cb)(struct us_loop_t *);
    void (*post_cb)(struct us_loop_t *);
    struct us_udp_socket_t *closed_udp_head;
    struct us_socket_t *closed_head;
    struct us_socket_t *low_prio_head;
    struct us_socket_t *low_prio_iterator;
    int low_prio_budget;
    struct us_connecting_socket_t *dns_ready_head;
    struct us_connecting_socket_t *closed_connecting_head;
    zig_mutex_t mutex;
    void *parent_ptr;
    char parent_tag;
    /* We do not care if this flips or not, it doesn't matter */
    size_t iteration_nr;
    void* jsc_vm;
    /* Filled by us_socket_resume(), closed by us_internal_loop_post(). */
    int num_unresumable_sockets;
    struct us_internal_unresumable_socket_t *unresumable_sockets;
    /* A second after the last large read or write, monotonic ns, or 0: when the pages that it left resident in
     * the buffers of this loop are given back. Folded into the poll timeout. Linux only. */
    long long scratch_trim_ns;
    /* 0 when the deadline is only a wakeup, for a buffer that the embedder trims. */
    int scratch_has_grown;
    /* Absolute monotonic ns at which the listeners that backed off after a
     * failed accept() are polled again, or 0 if there are none. epoll only. */
    long long accept_retry_ns;
    size_t num_lingering;
    /* No later than the earliest staggered connect attempt on this loop, monotonic ns, or -1.
     * Folded into the poll timeout with the sweep. */
    long long connect_next_tick_ns;
};

#endif // LOOP_DATA_H
