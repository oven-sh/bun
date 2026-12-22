// The part of StaticNetwork.cpp for shedding.h.
#pragma once

// Only this thread closes them. Those of the engine, of workers and of addons are not among them.
static Vector<int> ownClients()
{
    Vector<int> found;
    for (size_t fd = 0; accepted && fd < accepted->size(); fd++)
        if (accepted->get(fd))
            found.append(fd);
    for (auto* group = serving ? serving->data.head : nullptr; group; group = group->next)
        for (auto* socket = group->head_sockets; socket; socket = socket->next)
            found.append(us_socket_get_fd(socket));
    return found;
}
// As tcp_info of the kernel. That of an older libc ends before these.
struct Traffic {
    uint8_t state;
    uint64_t skipped[15], received, segments;
    uint32_t unsent;
};
static_assert(offsetof(Traffic, received) == 128 && offsetof(Traffic, unsent) == 144);
static std::optional<Traffic> trafficOf(int fd)
{
    Traffic traffic {};
    socklen_t size = sizeof traffic;
    // In another state, the kernel would drop unread input without an error.
    constexpr unsigned open = 1 << TCP_ESTABLISHED | 1 << TCP_CLOSE_WAIT | 1 << TCP_FIN_WAIT1 | 1 << TCP_FIN_WAIT2;
    return !getsockopt(fd, IPPROTO_TCP, TCP_INFO, &traffic, &size) && open >> traffic.state & 1 ? std::optional(traffic) : std::nullopt;
}
// A peek could take the error of a reset away from the owner.
static bool hasUnreadInput(int fd)
{
    int count;
    return !ioctl(fd, FIONREAD, &count) && count;
}

void resetClients(Clients which)
{
    auto sockets = ownClients();
    uint64_t much = which == Clients::All ? 0 : 16 << 10;
    for (int fd : sockets)
        if (auto traffic = which == Clients::Heaviest ? trafficOf(fd) : std::nullopt)
            much = std::max(much, traffic->received / 4);
    unsigned count = 0;
    for (int fd : sockets) {
        auto traffic = trafficOf(fd);
        if (!traffic || !(traffic->unsent || traffic->received >= much || (which == Clients::Busy && hasUnreadInput(fd))))
            continue;
        // The descriptor stays open. To its owner, the two calls look like a reset from the peer.
        sockaddr nobody { AF_UNSPEC, {} };
        if (!connect(fd, &nobody, sizeof nobody))
            shutdown(fd, SHUT_RDWR), count++;
    }
    if (count)
        fprintf(stderr, "warn: the heap is nearly full, so the server has reset %u of its connections. BUN_STATIC_KEEP_CLIENTS=1 turns that off.\n", count);
}
