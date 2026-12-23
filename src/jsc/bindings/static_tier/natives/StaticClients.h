// The part of StaticNetwork.cpp for shedding.h.
#pragma once

extern "C" bool uws_socket_ends_body_by_closing(us_socket_t*);
extern "C" bool Bun__StaticTier__isOfHttpServer(uint8_t kind);

bool isClient(us_socket_t* socket) { return socket->group->head_listen_sockets || Bun__StaticTier__isOfHttpServer(socket->kind); }

struct Client {
    int fd;
    bool isFramed;
};
// Only this thread closes them. Those of the engine, of workers and of addons are not among them.
static Vector<Client> ownClients()
{
    Vector<Client> found;
    for (size_t fd = 0; accepted && fd < accepted->size(); fd++)
        if (accepted->get(fd))
            found.append({ static_cast<int>(fd), framed->get(fd) });
    for (auto* group = serving ? serving->data.head : nullptr; group; group = group->next)
        for (auto* socket = group->head_sockets; socket; socket = socket->next)
            found.append({ us_socket_get_fd(socket), !uws_socket_ends_body_by_closing(socket) });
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
// A Unix socket has no reset, so both sides see an ordinary end. Nor does the kernel count its input. Returns whether it was cut.
static bool cutIfLocal(int fd, Clients which)
{
    int family, unread;
    socklen_t size = sizeof family;
    pollfd ended { fd, 0, 0 };
    if (getsockopt(fd, SOL_SOCKET, SO_DOMAIN, &family, &size) || family != AF_UNIX || poll(&ended, 1, 0) || ioctl(fd, TIOCOUTQ, &unread))
        return false;
    if (!(unread >= 32 << 10 || which == Clients::All || (which == Clients::Busy && hasUnreadInput(fd))) || shutdown(fd, SHUT_RDWR))
        return false;
    // As after a reset, no further request is served.
    for (char input[4096]; recv(fd, input, sizeof input, MSG_DONTWAIT) > 0;) {
    }
    return true;
}

// The descriptor stays open. To its owner, the two calls look like a reset from the peer.
static bool breakConnection(int fd)
{
    sockaddr nobody { AF_UNSPEC, {} };
    return !connect(fd, &nobody, sizeof nobody) && (shutdown(fd, SHUT_RDWR), true);
}
static void reportResets(const char* what, unsigned count)
{
    if (count)
        fprintf(stderr, "warn: the %s is nearly full, so the server has reset %u of its connections. BUN_STATIC_KEEP_CLIENTS=1 turns that off.\n", what, count);
}

bool resetSomeClients()
{
    if (!mayResetClients())
        return false;
    Vector<std::pair<uint64_t, int>> heavy;
    auto weigh = [&](int fd) {
        auto traffic = trafficOf(fd);
        int unread = 0;
        if (!traffic || ioctl(fd, FIONREAD, &unread))
            return;
        if (uint64_t weight = traffic->received - std::min<uint64_t>(unread, traffic->received) + traffic->unsent; weight >= 16 << 10)
            heavy.append({ weight, fd });
    };
    for (auto client : ownClients())
        weigh(client.fd);
    for (auto* group = servingInEngine ? servingInEngine->data.head : nullptr; group; group = group->next)
        for (auto* socket = group->head_sockets; socket; socket = socket->next)
            if (isClient(socket))
                weigh(us_socket_get_fd(socket));
    std::ranges::sort(heavy);
    unsigned count = 0;
    for (auto [weight, fd] : heavy.span().last((heavy.size() + 7) / 8))
        count += breakConnection(fd);
    return reportResets("memory", count), count;
}

void resetClients(Clients which)
{
    auto sockets = ownClients();
    uint64_t much = which == Clients::All ? 0 : 16 << 10;
    for (auto [fd, isFramed] : sockets)
        if (auto traffic = which == Clients::Heaviest ? trafficOf(fd) : std::nullopt)
            much = std::max(much, traffic->received / 4);
    unsigned count = 0;
    for (auto [fd, isFramed] : sockets) {
        auto traffic = trafficOf(fd);
        count += !traffic && isFramed && cutIfLocal(fd, which);
        if (!traffic || !(traffic->unsent || traffic->received >= much || (which == Clients::Busy && hasUnreadInput(fd))))
            continue;
        count += breakConnection(fd);
    }
    reportResets("heap", count);
}
