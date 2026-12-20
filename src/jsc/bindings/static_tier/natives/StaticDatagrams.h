// The part of StaticNetwork.cpp for datagrams.js. It has the sockets of uSockets, without its loop.
#pragma once

extern "C" bool Bun__StaticUDP__parseAddress(const Slice&, uint16_t port, sockaddr_storage&);
extern "C" void Bun__StaticUDP__noteDescriptor(int fd, bool isOpen);

// Its family is AF_UNSPEC if the text is not an address.
static sockaddr_storage udpAddress(const std::string& text, uint16_t port = 0)
{
    sockaddr_storage address {};
    return Bun__StaticUDP__parseAddress(sliceOf(text), port, address) ? address : sockaddr_storage {};
}
static int udpFamily(std::string address) { return udpAddress(address).ss_family; }

// A descriptor or an errno. Nothing if the name was not found.
static Value udpOpen(std::string host, uint16_t port, int flags)
{
    int error = 0, nameError = 0;
    auto made = bsd_create_udp_socket(host.c_str(), port, flags | LIBUS_UDP_LINUX_RECVERR, &error, &nameError);
    if (!made)
        return nameError || !error ? Value() : Value(-error);
    int fd = made.release();
    Bun__StaticUDP__noteDescriptor(fd, true);
    return fd;
}
static void udpClose(int fd)
{
    Bun__StaticUDP__noteDescriptor(fd, false);
    close(fd);
}
static int udpConnect(int fd, std::string host, uint16_t port) { return bsd_connect_udp_socket(fd, host.c_str(), port); }
static int udpDisconnect(int fd) { return bsd_disconnect_udp_socket(fd); }

// Port 0 is the connected peer. Gives a size or an errno, or nothing for an invalid address.
static Value udpSend(int fd, Argument data, uint16_t port, std::string text)
{
    auto address = port ? udpAddress(text, port) : sockaddr_storage {};
    if (port && address.ss_family == AF_UNSPEC)
        return {};
    socklen_t size = address.ss_family == AF_INET ? sizeof(sockaddr_in) : sizeof(sockaddr_in6);
    int64_t result = -EMSGSIZE;
    withSlice(data, [&](Slice bytes) {
        result = checked([&] { return sendto(fd, bytes.data, bytes.size, MSG_DONTWAIT | MSG_NOSIGNAL, port ? reinterpret_cast<sockaddr*>(&address) : nullptr, port ? size : 0); });
    });
    return result;
}
// The bytes, the port and the address of the sender, and whether there was more. Or an errno.
static Value udpReceive(int fd)
{
    auto room = roomForInput();
    sockaddr_in6 sender {};
    socklen_t size = sizeof sender;
    int64_t count = checked([&] { return recvfrom(fd, room.data(), room.size(), MSG_DONTWAIT | MSG_TRUNC, reinterpret_cast<sockaddr*>(&sender), &size); });
    if (count < 0)
        return count;
    auto address = textOfAddress(&sender);
    if (char name[IF_NAMESIZE]; sender.sin6_family == AF_INET6 && sender.sin6_scope_id)
        address = makeString(address, '%', if_indextoname(sender.sin6_scope_id, name) ? decode(name) : String::number(sender.sin6_scope_id));
    std::span<const uint8_t> bytes = room.first(std::min<size_t>(count, room.size()));
    List out { Value(), ntohs(sender.sin6_port), address, bytes.size() < static_cast<size_t>(count) };
    out[0] = Buffer(bytes);
    return out;
}
// The next errno that the network has reported for what was sent, or 0.
static int udpTakeError(int fd)
{
    alignas(cmsghdr) char control[512];
    msghdr message {};
    message.msg_control = control;
    message.msg_controllen = sizeof control;
    if (recvmsg(fd, &message, MSG_ERRQUEUE) < 0)
        return 0;
    for (auto* part = CMSG_FIRSTHDR(&message); part; part = CMSG_NXTHDR(&message, part)) {
        if ((part->cmsg_level == IPPROTO_IP && part->cmsg_type == IP_RECVERR) || (part->cmsg_level == IPPROTO_IPV6 && part->cmsg_type == IPV6_RECVERR))
            return -(static_cast<int>(reinterpret_cast<sock_extended_err*>(CMSG_DATA(part))->ee_errno) ?: ECONNREFUSED);
    }
    return -ECONNREFUSED;
}

// These give an errno if they fail.

static int udpOption(int fd, unsigned option, int value)
{
    static constexpr std::array setters { bsd_socket_broadcast, bsd_socket_multicast_loopback, bsd_socket_ttl_unicast, bsd_socket_ttl_multicast };
    if (option >= setters.size())
        return -EINVAL;
    return setters[option](fd, value) < 0 ? -errno : 0;
}
static int udpBufferSize(int fd, int size, bool isForInput)
{
    int value = 0;
    return bsd_socket_buffer_size(fd, isForInput, size, &value) < 0 ? -errno : value;
}
static int udpInterface(int fd, std::string text)
{
    auto address = udpAddress(text);
    return bsd_socket_multicast_interface(fd, &address) < 0 ? -errno : 0;
}
// The source and the interface are left out unless they are addresses.
static int udpMembership(int fd, bool drops, std::string groupText, std::string sourceText, std::string interfaceText)
{
    auto group = udpAddress(groupText), source = udpAddress(sourceText), interface = udpAddress(interfaceText);
    auto* chosen = interface.ss_family == AF_UNSPEC ? nullptr : &interface;
    int result = source.ss_family == AF_UNSPEC ? bsd_socket_set_membership(fd, &group, chosen, drops) : bsd_socket_set_source_specific_membership(fd, &source, &group, chosen, drops);
    return result < 0 ? -errno : 0;
}
