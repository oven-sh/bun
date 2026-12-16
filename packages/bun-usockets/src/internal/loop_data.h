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
    /* Absolute monotonic ns at which sweep_wake_period begins, or -1 while no timeout is set. Folded into the poll
     * timeout — no timerfd, no EVFILT_TIMER. */
    long long sweep_next_tick_ns;
    /* The sockets a sweep visits: linked in a group, connecting, or parked in the low-priority queue. Plus one per QUIC context.
     * It starts no sweep: only a timeout that is set does. The Date header timer runs while it isn't 0. */
    int sweep_timer_count;
    /* The period of LIBUS_TIMEOUT_GRANULARITY that the sweep's clock is in. us_socket_t.timeout is the period in which that
     * socket's timeout is due. Not a count of sweeps, and not current: the clock is read only when a timeout is set or a sweep
     * is due, so only us_internal_timeout_tick() gives a period that counts from now. */
    uint32_t sweep_period;
    /* us_internal_coarse_ms() when sweep_period began. */
    uint64_t sweep_time_ms;
    /* The same moment on the monotonic clock. Period T begins at sweep_base_ns + (T - sweep_period) periods. */
    long long sweep_base_ns;
    /* The period that sweep_next_tick_ns is for, or LIBUS_NO_TIMEOUT. Never later than the timeout of a socket that a sweep
     * visits. A sweep sets it again from those sockets alone, so a period that is kept anywhere else has to be armed with
     * us_internal_loop_arm_sweep() when it is brought back to a socket. */
    uint32_t sweep_wake_period;
    /* Monotonic ns when the loop last returned from its poll, or 0 if it took no reading. It moves with sweep_base_ns, so it
     * is that moment on the sweep's clock. Of the time since, in which the loop did not poll, the sweep's clock counts one
     * period at most (us_internal_sweep_discount_hold()), and a sweep counts no period that began after it. */
    long long sweep_hold_ns;
    /* Monotonic ns when the loop last chose the wait of its poll for a deadline, on the sweep's clock like sweep_hold_ns.
     * A sweep runs only if its deadline had passed by then, so the poll before it did not wait for that deadline. */
    long long sweep_asked_ns;
    /* The time that all listeners have spent in their accept loops. */
    uint64_t accept_batches_ns;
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
