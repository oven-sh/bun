/* SO_REUSEPORT picks a listener by a hash, so a few long-lived connections leave some threads with none.
 * The listeners of this process that share an address take turns instead. */

#include "libusockets.h"
#include "internal/internal.h"

#ifdef LIBUS_USE_EPOLL

#include <string.h>

/* Beyond this rate the hash is even enough, and waking another thread only costs. */
#define MAX_TURNS_PER_SECOND 64
/* A listener loses its turns while it has left this many connections waiting, or one for this long. */
#define INBOX_SIZE 16
#define MAX_WAIT_NS 2000000

struct connection {
    LIBUS_SOCKET_DESCRIPTOR fd;
    struct bsd_addr_t peer;
    uint64_t accepted_ns;
};

struct us_accept_turns_t {
    /* NULL once it is closing. */
    struct us_listen_socket_t *listener;
    struct us_loop_t *loop;
    struct bsd_addr_t address;
    int options;

    /* Only for the listener's thread. */
    struct us_accept_turns_t *next_of_thread;
    uint64_t second;
    unsigned int turns_in_second;
    unsigned int left_to_open;

    /* Under the mutex. The listener's thread also reads `waiting` without it. */
    struct us_accept_turns_t *next;
    int had_turn;
    unsigned int waiting;
    struct connection inbox[INBOX_SIZE];
};

static zig_mutex_t mutex;
static struct us_accept_turns_t *all;
static _Thread_local struct us_accept_turns_t *of_thread;

static int share_address(const struct us_accept_turns_t *a, const struct us_accept_turns_t *b) {
    return a->options == b->options && a->address.len == b->address.len && !memcmp(&a->address.mem, &b->address.mem, a->address.len);
}

static int give_to_next_in_turn(struct us_accept_turns_t *from, const struct connection *connection) {
    for (struct us_accept_turns_t *to = all; to; to = to->next) {
        if (to->had_turn || to->waiting == INBOX_SIZE || !share_address(from, to)) continue;
        if (from->listener && to->waiting && to->inbox[0].accepted_ns + MAX_WAIT_NS < connection->accepted_ns) continue;
        to->had_turn = 1;
        to->inbox[__atomic_fetch_add(&to->waiting, 1, __ATOMIC_SEQ_CST)] = *connection;
        us_wakeup_loop(to->loop);
        return 1;
    }
    return 0;
}

static void open_connection(struct us_listen_socket_t *listener, struct connection *connection) {
    /* It points into itself, and has been copied. */
    internal_finalize_bsd_addr(&connection->peer);
    us_internal_open_accepted_socket(listener, connection->fd, &connection->peer);
}

static void begin_round(struct us_accept_turns_t *from) {
    for (struct us_accept_turns_t *each = all; each; each = each->next) {
        if (share_address(from, each)) each->had_turn = 0;
    }
}

void us_internal_accept_turns_join(struct us_listen_socket_t *listener, int options) {
    struct us_accept_turns_t *self = us_xcalloc(1, sizeof(struct us_accept_turns_t));
    if (bsd_local_addr(us_poll_fd(&listener->s.p), &self->address)) {
        us_free(self);
        return;
    }
    self->listener = listener;
    self->loop = listener->accept_group->loop;
    self->options = options;
    self->next_of_thread = of_thread;
    listener->turns = of_thread = self;

    Bun__lock(&mutex);
    self->next = all;
    all = self;
    Bun__unlock(&mutex);
}

void us_internal_accept_turns_leave(struct us_listen_socket_t *listener, int keeps_connections) {
    struct us_accept_turns_t *self = listener->turns, **link;
    listener->turns = NULL;
    self->listener = NULL;
    for (link = &of_thread; *link != self; link = &(*link)->next_of_thread) {}
    *link = self->next_of_thread;

    Bun__lock(&mutex);
    for (link = &all; *link != self; link = &(*link)->next) {}
    *link = self->next;
    for (unsigned int i = 0; !keeps_connections && i < self->waiting; i++) {
        if (give_to_next_in_turn(self, &self->inbox[i])) continue;
        begin_round(self);
        if (!give_to_next_in_turn(self, &self->inbox[i])) bsd_close_socket(self->inbox[i].fd);
    }
    Bun__unlock(&mutex);

    /* This can be inside a handler, so reading is left to the loop. */
    listener->deferred_accept = 0;
    for (unsigned int i = 0; keeps_connections && i < self->waiting; i++) open_connection(listener, &self->inbox[i]);
    us_free(self);
}

int us_internal_accept_turns_pass_on(struct us_accept_turns_t *self, LIBUS_SOCKET_DESCRIPTOR fd, const struct bsd_addr_t *peer, uint64_t batch_ns) {
    if (self->second != batch_ns / 1000000000) {
        self->second = batch_ns / 1000000000;
        self->turns_in_second = 0;
    }
    if (self->turns_in_second == MAX_TURNS_PER_SECOND) return 0;
    self->turns_in_second++;

    Bun__lock(&mutex);
    const int is_passed_on = self->had_turn && give_to_next_in_turn(self, &(struct connection) { fd, *peer, us_internal_monotonic_ns() });
    if (self->had_turn && !is_passed_on) begin_round(self);
    self->had_turn = 1;
    Bun__unlock(&mutex);
    return is_passed_on;
}

void us_internal_accept_turns_open_inbox(struct us_loop_t *loop) {
    /* What comes meanwhile wakes the loop again, so its other work gets a turn. */
    for (struct us_accept_turns_t *self = of_thread; self; self = self->next_of_thread) {
        if (self->loop == loop) self->left_to_open = __atomic_load_n(&self->waiting, __ATOMIC_SEQ_CST);
    }
    for (struct us_accept_turns_t *self = of_thread; self;) {
        if (self->loop != loop || !self->left_to_open) {
            self = self->next_of_thread;
            continue;
        }
        self->left_to_open--;
        Bun__lock(&mutex);
        struct connection first = self->inbox[0];
        memmove(self->inbox, self->inbox + 1, __atomic_sub_fetch(&self->waiting, 1, __ATOMIC_SEQ_CST) * sizeof(first));
        Bun__unlock(&mutex);

        open_connection(self->listener, &first);
        /* That can have closed any listener. */
        self = of_thread;
    }
}

#endif
