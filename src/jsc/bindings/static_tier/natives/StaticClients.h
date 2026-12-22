// The part of StaticNetwork.cpp for shedding.h. It asks the kernel, which knows the connections of every kind of server.
#pragma once

static int optionOf(int fd, int name)
{
    int value;
    socklen_t size = sizeof value;
    return getsockopt(fd, SOL_SOCKET, name, &value, &size) ? -errno : value;
}
// Listing them in /proc would take a descriptor, and there may be none left.
static Vector<int> allSockets(bool thatListen)
{
    Vector<int> found;
    for (int fd = 0, last = 0; fd - last < 1 << 16; fd++) {
        int listens = optionOf(fd, SO_ACCEPTCONN);
        if (listens >= 0 || listens == -ENOTSOCK)
            last = fd;
        if (listens == thatListen)
            found.append(fd);
    }
    return found;
}
// Zero unless it is for TCP.
static uint16_t localPortOf(int fd)
{
    sockaddr_in6 address {};
    socklen_t size = sizeof address;
    return optionOf(fd, SO_PROTOCOL) != IPPROTO_TCP || getsockname(fd, reinterpret_cast<sockaddr*>(&address), &size) ? 0 : address.sin6_port;
}
// As tcp_info of the kernel. That of an older libc ends before these.
struct Traffic {
    uint8_t state;
    uint64_t skipped[15], received, segments;
    uint32_t unsent;
};
static_assert(offsetof(Traffic, received) == 128 && offsetof(Traffic, unsent) == 144);

bool isServer() { return hasAccepted || !allSockets(true).isEmpty(); }
void resetClients(Clients which)
{
    auto ports = allSockets(true).map(localPortOf);
    ports.removeAll(0);
    auto trafficOf = [&](int fd) {
        Traffic traffic {};
        socklen_t size = sizeof traffic;
        bool isClient = ports.contains(localPortOf(fd)) && !getsockopt(fd, IPPROTO_TCP, TCP_INFO, &traffic, &size);
        return isClient && traffic.state != TCP_CLOSE && traffic.state != TCP_LISTEN ? std::optional(traffic) : std::nullopt;
    };
    auto sockets = allSockets(false);
    uint64_t much = which == Clients::All ? 0 : 16 << 10;
    for (int fd : sockets)
        if (auto traffic = which == Clients::Heaviest ? trafficOf(fd) : std::nullopt)
            much = std::max(much, traffic->received / 4);
    unsigned count = 0;
    for (int fd : sockets) {
        auto traffic = trafficOf(fd);
        if (!traffic || !(traffic->unsent || traffic->received >= much || (which == Clients::Busy && socketHasData(fd))))
            continue;
        // The descriptor stays open. To its owner, the two calls look like a reset from the peer.
        sockaddr nobody { AF_UNSPEC, {} };
        if (!connect(fd, &nobody, sizeof nobody))
            shutdown(fd, SHUT_RDWR), count++;
    }
    if (count)
        fprintf(stderr, "warn: the heap is nearly full, so the server has reset %u of its connections\n", count);
}
