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

/* Todo: this file should lie in networking/bsd.cpp */

#define __APPLE_USE_RFC_3542

#include "libusockets.h"
#include "internal/internal.h"
#include "internal/fault_inject.h"

#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <memory>

#if BUN_DEBUG
// Debug network traffic logging
static FILE *debug_recv_file = NULL;
static FILE *debug_send_file = NULL;
static int debug_logging_initialized = 0;

static void init_debug_logging() {
    if (debug_logging_initialized) return;
    debug_logging_initialized = 1;

    const char *recv_path = getenv("BUN_RECV");
    const char *send_path = getenv("BUN_SEND");
    if (recv_path) if (!debug_recv_file) debug_recv_file = fopen(recv_path, "w");
    if (send_path) if (!debug_send_file) debug_send_file = fopen(send_path, "w");
}
#endif

#ifndef _WIN32
// Necessary for the stdint include
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
#include <sys/types.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <poll.h>
#include <string.h>
#include <unistd.h>
#include <fcntl.h>
#include <errno.h>
#include <sys/ioctl.h>
#if defined(__linux__)
#include <linux/sockios.h>
#endif
#else /* _WIN32 */
#include <mstcpip.h>
#include <mswsock.h>
#endif

#if defined(__APPLE__)
extern "C" int Bun__doesMacOSVersionSupportSendRecvMsgX();
/* XNU's sosend() only skips waiting for buffer space for MSG_NBIO (private, 0x20000); MSG_DONTWAIT alone still blocks there. */
#define LIBUS_SEND_DONTWAIT (MSG_DONTWAIT | 0x20000)
#elif defined(_WIN32)
#define LIBUS_SEND_DONTWAIT 0
#else
#define LIBUS_SEND_DONTWAIT MSG_DONTWAIT
#endif

#if defined(_WIN32)
/* Winsock is initialized on first use; every entry point below that creates
 * a socket or resolves an address makes sure that has happened first. */
extern "C" void bsd_winsock_ensure(void);

/* Winsock takes the value as a `const char *`. */
static int setsockopt(SOCKET fd, int level, int name, const void *value, int length) {
    return setsockopt(fd, level, name, (const char *) value, length);
}
#else
#define bsd_winsock_ensure() ((void)0)
#endif

using bsd_addrinfo_ptr = std::unique_ptr<struct addrinfo, decltype([](struct addrinfo *list) { freeaddrinfo(list); })>;

static int bsd_getaddrinfo(const char *host, const char *service, const struct addrinfo *hints, bsd_addrinfo_ptr *result) {
    struct addrinfo *list;
    int rc = getaddrinfo(host, service, hints, &list);
    if (rc == 0) result->reset(list);
    return rc;
}

/* We need to emulate sendmmsg, recvmmsg on platform who don't have it */
int bsd_sendmmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct udp_sendbuf* sendbuf, int flags) {
    ssize_t injected = 0; int unused = 0;
    if (US_FAULT_CHECK(US_FAULT_SENDMSG, fd, injected, unused)) return (int) injected;
    (void) injected; (void) unused;
#if defined(_WIN32)// || defined(__APPLE__)
    for (int i = 0; i < sendbuf->num; i++) {
        while (1) {
            int ret = 0;
            struct sockaddr *addr = (struct sockaddr *)sendbuf->datagrams[i].address;
            if (!addr || addr->sa_family == AF_UNSPEC) {
                ret = send(fd, (const char *) sendbuf->datagrams[i].payload, sendbuf->datagrams[i].length, flags);
            } else if (addr->sa_family == AF_INET) {
                socklen_t len = sizeof(struct sockaddr_in);
                ret = sendto(fd, (const char *) sendbuf->datagrams[i].payload, sendbuf->datagrams[i].length, flags, addr, len);
            } else if (addr->sa_family == AF_INET6) {
                socklen_t len = sizeof(struct sockaddr_in6);
                ret = sendto(fd, (const char *) sendbuf->datagrams[i].payload, sendbuf->datagrams[i].length, flags, addr, len);
            } else {
                errno = EAFNOSUPPORT;
                return -1;
            }
            int err = WSAGetLastError();
            if (ret < 0) {
                if (err == WSAEINTR) continue;
                switch (err) {
                    case WSAEWOULDBLOCK:  errno = EAGAIN; break;
                    case WSAEMSGSIZE:     errno = EMSGSIZE; break;
                    case WSAECONNREFUSED: errno = ECONNREFUSED; break;
                    case WSAENETUNREACH:  errno = ENETUNREACH; break;
                    case WSAEHOSTUNREACH: errno = EHOSTUNREACH; break;
                    default:              errno = EIO; break;
                }
                if (err == WSAEWOULDBLOCK || i > 0) return i;
                return ret;
            }
            break;
        }
    }
    return sendbuf->num;
#elif defined(__APPLE__)
    // sendmsg_x does not support addresses.
    if (!sendbuf->has_empty && !sendbuf->has_addresses && Bun__doesMacOSVersionSupportSendRecvMsgX()) {
        while (1) {
            int ret = sendmsg_x(fd, sendbuf->msgvec, sendbuf->num, flags);
            if (ret >= 0) return ret;
            // If we receive EMSGSIZE, we should use the fallback code.
            if (errno == EMSGSIZE) break;
            if (errno != EINTR) return ret;
        }
    }

    for (size_t i = 0, count = sendbuf->num; i < count; i++) {
        while (1) {
            ssize_t ret = sendmsg(fd, &sendbuf->msgvec[i].msg_hdr, flags);
            if (ret < 0) {
                if (errno == EINTR) continue;
                if (errno == EAGAIN || errno == EWOULDBLOCK || i > 0) return i;
                return ret;
            }
            break;
        }
    }

    return sendbuf->num;
#else
    while (1) {
        int ret = sendmmsg(fd, sendbuf->msgvec, sendbuf->num, flags | MSG_NOSIGNAL);
        if (ret >= 0 || errno != EINTR) return ret;
    }
#endif
}

int bsd_recvmmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct udp_recvbuf *recvbuf, int flags, int max_packets) {
    if (max_packets > LIBUS_UDP_RECV_COUNT) max_packets = LIBUS_UDP_RECV_COUNT;
    ssize_t injected = 0; int unused = 0;
    if (US_FAULT_CHECK(US_FAULT_RECVMSG, fd, injected, unused)) return (int) injected;
    (void) injected; (void) unused;
#if defined(_WIN32)
    for (int i = 0; i < LIBUS_UDP_RECV_COUNT; i++) {
        while (1) {
            socklen_t addr_len = sizeof(struct sockaddr_storage);
            ssize_t ret = recvfrom(fd, recvbuf->buf + (size_t) i * LIBUS_UDP_MAX_SIZE,
                LIBUS_UDP_MAX_SIZE, flags, (struct sockaddr *)&recvbuf->addr[i], &addr_len);
            if (ret < 0) {
                int err = WSAGetLastError();
                if (err == WSAEINTR) continue;
                /* Winsock surfaces ICMP "port/host unreachable" from a previous
                 * sendto as WSAECONNRESET (or WSAENETRESET for TTL-expired) on the
                 * next recv. That's per-destination, not per-socket, so treat it as
                 * "no packet" and retry — bubbling it up makes loop.c close the
                 * socket and tear down every conn that shares it (e.g. the QUIC
                 * client endpoint). Mirrors libuv's uv__udp_recv handling. */
                if (err == WSAECONNRESET || err == WSAENETRESET) continue;
                return i > 0 ? i : (int) ret;
            }
            recvbuf->recvlen[i] = (size_t) ret;
            break;
        }
    }
    return LIBUS_UDP_RECV_COUNT;
#elif defined(__APPLE__)
    if (Bun__doesMacOSVersionSupportSendRecvMsgX()) {
        while (1) {
            int ret = recvmsg_x(fd, recvbuf->msgvec, max_packets, flags);
            if (ret >= 0 || errno != EINTR) return ret;
        }
    }

    for (int i = 0; i < max_packets; ++i) {
        while (1) {
            ssize_t ret = recvmsg(fd, &recvbuf->msgvec[i].msg_hdr, flags);
            if (ret < 0) {
                if (errno == EINTR) continue;
                if (errno == EAGAIN || errno == EWOULDBLOCK) return i;
                return ret;
            }
            recvbuf->msgvec[i].msg_len = ret;
            break;
        }
    }
    return max_packets;
#else
    while (1) {
        int ret = recvmmsg(fd, (struct mmsghdr *)&recvbuf->msgvec, max_packets, flags, 0);
        if (ret >= 0 || errno != EINTR) return ret;
    }
#endif
}

void bsd_udp_setup_recvbuf(struct udp_recvbuf *recvbuf, void *databuf, size_t databuflen) {
#if defined(_WIN32)
    recvbuf->buf = (char *) databuf;
    recvbuf->buflen = databuflen;
#else
    // assert(databuflen > LIBUS_UDP_MAX_SIZE * LIBUS_UDP_RECV_COUNT);
    memset(recvbuf, 0, sizeof(struct udp_recvbuf));
    for (size_t i = 0; i < LIBUS_UDP_RECV_COUNT; i++) {
        recvbuf->iov[i].iov_base = (char*)databuf + i * LIBUS_UDP_MAX_SIZE;
        recvbuf->iov[i].iov_len = LIBUS_UDP_MAX_SIZE;

        struct msghdr mh = {};
        memset(&mh, 0, sizeof(struct msghdr));
        mh.msg_name = &recvbuf->addr[i];
        mh.msg_namelen = sizeof(struct sockaddr_storage);
        mh.msg_iov = &recvbuf->iov[i];
        mh.msg_iovlen = 1;
        mh.msg_control = recvbuf->control[i];
        mh.msg_controllen = sizeof(recvbuf->control[i]);
        recvbuf->msgvec[i].msg_hdr = mh;
    }
#endif
}

int bsd_udp_setup_sendbuf(struct udp_sendbuf *buf, size_t bufsize, const struct us_udp_datagram_t *datagrams, int num) {
#if defined(_WIN32)
    buf->datagrams = datagrams;
    buf->num = num;
    return num;
#else
    // TODO: can we skip empty messages altogether? Do we really need to send 0-length messages?
    buf->has_empty = 0;

    // sendmsg_x docs states it does not support addresses.
    buf->has_addresses = 0;

    struct mmsghdr *msgvec = buf->msgvec;
    // todo check this math
    size_t count = (bufsize - sizeof(struct udp_sendbuf)) / (sizeof(struct mmsghdr) + sizeof(struct iovec));
    if (count > num) {
        count = num;
    }
    struct iovec *iov = (struct iovec *) (msgvec + count);
    for (int i = 0; i < count; i++) {
        struct sockaddr *addr = (struct sockaddr *)datagrams[i].address;
        socklen_t addr_len = 0;
        if (addr) {
            addr_len = addr->sa_family == AF_INET ? sizeof(struct sockaddr_in)
                     : addr->sa_family == AF_INET6 ? sizeof(struct sockaddr_in6)
                     : 0;
            if (addr_len > 0) {
                buf->has_addresses = 1;
            }
        }
        iov[i].iov_base = datagrams[i].payload;
        iov[i].iov_len = datagrams[i].length;
        msgvec[i].msg_hdr.msg_name = addr;
        msgvec[i].msg_hdr.msg_namelen = addr_len;
        msgvec[i].msg_hdr.msg_control = NULL;
        msgvec[i].msg_hdr.msg_controllen = 0;
        msgvec[i].msg_hdr.msg_iov = iov + i;
        msgvec[i].msg_hdr.msg_iovlen = 1;
        msgvec[i].msg_hdr.msg_flags = 0;
        msgvec[i].msg_len = 0;


        if (datagrams[i].length == 0) {
            buf->has_empty = 1;
        }
    }
    buf->num = count;
    return count;
#endif
}

char *bsd_udp_packet_buffer_peer(struct udp_recvbuf *msgvec, int index) {
#if defined(_WIN32)
    return (char *)&msgvec->addr[index];
#else
    return (char *) ((struct mmsghdr *) msgvec)[index].msg_hdr.msg_name;
#endif
}

char *bsd_udp_packet_buffer_payload(struct udp_recvbuf *msgvec, int index) {
#if defined(_WIN32)
    return msgvec->buf + (size_t) index * LIBUS_UDP_MAX_SIZE;
#else
    return (char *) ((struct mmsghdr *) msgvec)[index].msg_hdr.msg_iov[0].iov_base;
#endif
}

int bsd_udp_packet_buffer_payload_length(struct udp_recvbuf *msgvec, int index) {
#if defined(_WIN32)
    return (int) msgvec->recvlen[index];
#else
    /* Clamp to the per-datagram buffer capacity so a truncated datagram can
     * never report more bytes than we actually copied, even if the underlying
     * kernel (e.g. Darwin's recvmsg_x) reports the original datagram length. */
    int len = ((struct mmsghdr *) msgvec)[index].msg_len;
    return len > (int)LIBUS_UDP_MAX_SIZE ? (int)LIBUS_UDP_MAX_SIZE : len;
#endif
}

int bsd_udp_packet_buffer_truncated(struct udp_recvbuf *msgvec, int index) {
#if defined(_WIN32)
    /* On Windows, WSARecvFrom signals truncation via WSAEMSGSIZE on recv,
     * which we don't currently surface here. */
    return 0;
#else
    return (((struct mmsghdr *) msgvec)[index].msg_hdr.msg_flags & MSG_TRUNC) ? 1 : 0;
#endif
}

LIBUS_SOCKET_DESCRIPTOR apple_no_sigpipe(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef __APPLE__
    if (fd != LIBUS_SOCKET_ERROR) {
        int no_sigpipe = 1;
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &no_sigpipe, sizeof(int));
    }
#endif
    return fd;
}

LIBUS_SOCKET_DESCRIPTOR bsd_set_nonblocking(LIBUS_SOCKET_DESCRIPTOR fd) {
    if (LIKELY(fd != LIBUS_SOCKET_ERROR)) {
#ifdef _WIN32
        u_long yes = 1;
        ioctlsocket(fd, FIONBIO, &yes);
#else
        int flags = fcntl(fd, F_GETFL, 0);

        // F_GETFL supports O_NONBLOCK
        fcntl(fd, F_SETFL, flags | O_NONBLOCK);

        flags = fcntl(fd, F_GETFD, 0);

        // F_GETFD supports FD_CLOEXEC
        fcntl(fd, F_SETFD, flags | FD_CLOEXEC);
#endif
    }

    return fd;
}

static int setsockopt_6_or_4(LIBUS_SOCKET_DESCRIPTOR fd, int option4, int option6, const void *option_value, socklen_t option_len) {
    int res = setsockopt(fd, IPPROTO_IPV6, option6, option_value, option_len);

    if (res == 0) {
        return 0;
    }

#ifdef _WIN32
    const int err = WSAGetLastError();
    if (err == WSAENOPROTOOPT || err == WSAEINVAL) {
#else
    if (errno == ENOPROTOOPT || errno == EINVAL) {
#endif
        return setsockopt(fd, IPPROTO_IP, option4, option_value, option_len);
    }

    return res;
}

void bsd_socket_nodelay(LIBUS_SOCKET_DESCRIPTOR fd, int enabled) {
    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &enabled, sizeof(enabled));
}

int bsd_socket_broadcast(LIBUS_SOCKET_DESCRIPTOR fd, int enabled) {
    return setsockopt(fd, SOL_SOCKET, SO_BROADCAST, &enabled, sizeof(enabled));
}

int bsd_socket_multicast_loopback(LIBUS_SOCKET_DESCRIPTOR fd, int enabled) {
    return setsockopt_6_or_4(fd, IP_MULTICAST_LOOP, IPV6_MULTICAST_LOOP, &enabled, sizeof(enabled));
}

int bsd_socket_multicast_interface(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *addr) {
#ifdef _WIN32
    if (fd == SOCKET_ERROR){
        WSASetLastError(WSAEBADF);
        errno = EBADF;
        return -1;
    }
#endif

    if (addr->ss_family == AF_INET) {
        const struct sockaddr_in *addr4 = (const struct sockaddr_in*) addr;
        int first_octet = ntohl(addr4->sin_addr.s_addr) >> 24;
        // 224.0.0.0 through 239.255.255.255 (224.0.0.0/4) are multicast addresses
        // and thus not valid interface addresses.
        if (!(224 <= first_octet && first_octet <= 239)) {
            return setsockopt(fd, IPPROTO_IP, IP_MULTICAST_IF, &addr4->sin_addr, sizeof(addr4->sin_addr));
        }
    }

    if (addr->ss_family == AF_INET6) {
        const struct sockaddr_in6 *addr6 = (const struct sockaddr_in6*) addr;
        return setsockopt(fd, IPPROTO_IPV6, IPV6_MULTICAST_IF, &addr6->sin6_scope_id, sizeof(addr6->sin6_scope_id));
    }

#ifdef _WIN32
    WSASetLastError(WSAEINVAL);
#endif
    errno = EINVAL;
    return -1;
}

static int bsd_socket_set_membership4(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_in *addr, const struct sockaddr_in *iface, int drop) {
    struct ip_mreq mreq;
    memset(&mreq, 0, sizeof(mreq));

    mreq.imr_multiaddr.s_addr = addr->sin_addr.s_addr;

    if (iface != NULL) {
        mreq.imr_interface.s_addr = iface->sin_addr.s_addr;
    } else {
        mreq.imr_interface.s_addr = htonl(INADDR_ANY);
    }

    int option = drop ? IP_DROP_MEMBERSHIP : IP_ADD_MEMBERSHIP;
    return setsockopt(fd, IPPROTO_IP, option, &mreq, sizeof(mreq));
}

static int bsd_socket_set_membership6(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_in6 *addr, const struct sockaddr_in6 *iface, int drop) {
    struct ipv6_mreq mreq;
    memset(&mreq, 0, sizeof(mreq));
    mreq.ipv6mr_multiaddr = addr->sin6_addr;
    if (iface != NULL) {
        mreq.ipv6mr_interface = iface->sin6_scope_id;
    }
    int option = drop ? IPV6_LEAVE_GROUP : IPV6_JOIN_GROUP;
    return setsockopt(fd, IPPROTO_IPV6, option, &mreq, sizeof(mreq));
}

int bsd_socket_set_membership(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *addr, const struct sockaddr_storage *iface, int drop) {
    if (iface != NULL && addr->ss_family != iface->ss_family) {
        errno = EINVAL;
        return -1;
    }

    if (addr->ss_family == AF_INET6) {
        return bsd_socket_set_membership6(fd, (const struct sockaddr_in6*) addr, (const struct sockaddr_in6*) iface, drop);
    } else {
        return bsd_socket_set_membership4(fd, (const struct sockaddr_in*) addr, (const struct sockaddr_in*) iface, drop);
    }
}

static int bsd_socket_set_source_specific_membership4(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_in *source, const struct sockaddr_in *group, const struct sockaddr_in *iface, int drop) {
    struct ip_mreq_source mreq;
    memset(&mreq, 0, sizeof(mreq));

    if (iface != NULL) {
        mreq.imr_interface.s_addr = iface->sin_addr.s_addr;
    } else {
        mreq.imr_interface.s_addr = htonl(INADDR_ANY);
    }

    mreq.imr_sourceaddr.s_addr = source->sin_addr.s_addr;
    mreq.imr_multiaddr.s_addr = group->sin_addr.s_addr;

    int option = drop? IP_DROP_SOURCE_MEMBERSHIP : IP_ADD_SOURCE_MEMBERSHIP;

    return setsockopt(fd, IPPROTO_IP, option, &mreq, sizeof(mreq));
}

static int bsd_socket_set_source_specific_membership6(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_in6 *source, const struct sockaddr_in6 *group, const struct sockaddr_in6 *iface, int drop) {
    struct group_source_req mreq;
    memset(&mreq, 0, sizeof(mreq));

    if (iface != NULL) {
        mreq.gsr_interface = iface->sin6_scope_id;
    }

    memcpy(&mreq.gsr_source, source, sizeof(mreq.gsr_source));
    memcpy(&mreq.gsr_group, group, sizeof(mreq.gsr_group));

    int option = drop? MCAST_LEAVE_SOURCE_GROUP : MCAST_JOIN_SOURCE_GROUP;

    return setsockopt(fd, IPPROTO_IPV6, option, &mreq, sizeof(mreq));
}

int bsd_socket_set_source_specific_membership(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *source, const struct sockaddr_storage *group, const struct sockaddr_storage *iface, int drop) {
    if (source->ss_family == group->ss_family && (iface == NULL || group->ss_family == iface->ss_family)) {
        if (source->ss_family == AF_INET) {
            return bsd_socket_set_source_specific_membership4(fd, (const struct sockaddr_in*) source, (const struct sockaddr_in*) group, (const struct sockaddr_in*) iface, drop);
        } else if (source->ss_family == AF_INET6) {
            return bsd_socket_set_source_specific_membership6(fd, (const struct sockaddr_in6*) source, (const struct sockaddr_in6*) group, (const struct sockaddr_in6*) iface, drop);
        }
    }

#ifdef _WIN32
    WSASetLastError(WSAEINVAL);
#endif
    errno = EINVAL;
    return -1;
}

static int bsd_socket_ttl_any(LIBUS_SOCKET_DESCRIPTOR fd, int ttl, int ipv4, int ipv6) {
    if (ttl < 1 || ttl > 255) {
#ifdef _WIN32
        WSASetLastError(WSAEINVAL);
#endif
        errno = EINVAL;
        return -1;
    }

    return setsockopt_6_or_4(fd, ipv4, ipv6, &ttl, sizeof(ttl));
}

int bsd_socket_ttl_unicast(LIBUS_SOCKET_DESCRIPTOR fd, int ttl) {
    return bsd_socket_ttl_any(fd, ttl, IP_TTL, IPV6_UNICAST_HOPS);
}

int bsd_socket_ttl_multicast(LIBUS_SOCKET_DESCRIPTOR fd, int ttl) {
    return bsd_socket_ttl_any(fd, ttl, IP_MULTICAST_TTL, IPV6_MULTICAST_HOPS);
}

int bsd_socket_keepalive(LIBUS_SOCKET_DESCRIPTOR fd, int on, unsigned int delay) {

#ifndef _WIN32
    if(setsockopt(fd, SOL_SOCKET, SO_KEEPALIVE, &on, sizeof(on))) {
        return errno;
    }

    if (!on)
        return 0;

    /* delay == 0 means "enable SO_KEEPALIVE, keep the kernel-default idle". */
    if (delay == 0)
        return 0;


#ifdef TCP_KEEPIDLE
  if (setsockopt(fd, IPPROTO_TCP, TCP_KEEPIDLE, &delay, sizeof(delay)))
    return errno;
#elif defined(TCP_KEEPALIVE)
  /* Darwin/macOS uses TCP_KEEPALIVE in place of TCP_KEEPIDLE. */
  if (setsockopt(fd, IPPROTO_TCP, TCP_KEEPALIVE, &delay, sizeof(delay)))
    return errno;
#endif

#ifdef TCP_KEEPINTVL
  int intvl = 1;  /*  1 second; same as default on Win32 */
  if (setsockopt(fd, IPPROTO_TCP, TCP_KEEPINTVL, &intvl, sizeof(intvl)))
    return errno;
#endif

#ifdef TCP_KEEPCNT
  int cnt = 10;  /* 10 retries; same as hardcoded on Win32 */
  if (setsockopt(fd, IPPROTO_TCP, TCP_KEEPCNT, &cnt, sizeof(cnt)))
    return errno;
#endif

    return 0;
    #else
    if (setsockopt(fd,
                    SOL_SOCKET,
                    SO_KEEPALIVE,
                    (const char*)&on,
                    sizeof on) == -1) {
        return WSAGetLastError();
    }

    if (!on)
        return 0;

    if (delay == 0)
        return 0;

    if (setsockopt(fd,
                    IPPROTO_TCP,
                    TCP_KEEPALIVE,
                    (const char*)&delay,
                    sizeof delay) == -1) {
        return WSAGetLastError();
    }

    return 0;
    #endif
}

/* IP type-of-service / traffic-class. The option level depends on the socket
 * family (IP_TOS for IPv4, IPV6_TCLASS for IPv6), detected via getsockname.
 * Returns 0 on success or a negative platform errno on failure (the negative
 * convention matches what node:net's ErrnoException expects). */
static int bsd_socket_tos_level(LIBUS_SOCKET_DESCRIPTOR fd, int *level, int *option) {
    struct sockaddr_storage storage;
    socklen_t addrlen = sizeof(storage);
    if (getsockname(fd, (struct sockaddr *) &storage, &addrlen)) {
#ifdef _WIN32
        return -WSAGetLastError();
#else
        return -errno;
#endif
    }
    if (storage.ss_family == AF_INET) {
        *level = IPPROTO_IP;
        *option = IP_TOS;
    } else if (storage.ss_family == AF_INET6) {
        *level = IPPROTO_IPV6;
        *option = IPV6_TCLASS;
    } else {
        return -EINVAL;
    }
    return 0;
}

int bsd_socket_set_tos(LIBUS_SOCKET_DESCRIPTOR fd, int tos) {
    int level, option;
    int err = bsd_socket_tos_level(fd, &level, &option);
    if (err) return err;
#ifdef _WIN32
    if (setsockopt(fd, level, option, (const char *) &tos, sizeof(tos))) {
        return -WSAGetLastError();
    }
#else
    if (setsockopt(fd, level, option, &tos, sizeof(tos))) {
        return -errno;
    }
#endif
    return 0;
}

int bsd_socket_get_tos(LIBUS_SOCKET_DESCRIPTOR fd) {
    int level, option;
    int err = bsd_socket_tos_level(fd, &level, &option);
    if (err) return err;
    int tos = 0;
    socklen_t len = sizeof(tos);
#ifdef _WIN32
    if (getsockopt(fd, level, option, (char *) &tos, (int *) &len)) {
        return -WSAGetLastError();
    }
#else
    if (getsockopt(fd, level, option, &tos, &len)) {
        return -errno;
    }
#endif
    return tos;
}

int bsd_socket_buffer_size(LIBUS_SOCKET_DESCRIPTOR fd, int is_recv, int size, int *out) {
    int option = is_recv ? SO_RCVBUF : SO_SNDBUF;
    if (size != 0) {
#ifdef _WIN32
        int err = setsockopt(fd, SOL_SOCKET, option, (const char *) &size, sizeof(size));
#else
        int err = setsockopt(fd, SOL_SOCKET, option, &size, sizeof(size));
#endif
        if (err) {
            return err;
        }
        *out = size;
        return 0;
    }
    int value = 0;
    socklen_t len = sizeof(value);
#ifdef _WIN32
    int err = getsockopt(fd, SOL_SOCKET, option, (char *) &value, (int *) &len);
#else
    int err = getsockopt(fd, SOL_SOCKET, option, &value, &len);
#endif
    if (err) {
        return err;
    }
    *out = value;
    return 0;
}

int bsd_socket_delivered_bytes(LIBUS_SOCKET_DESCRIPTOR fd, uint64_t *bytes) {
#if defined(__linux__)
    /* The start of the kernel's append-only struct tcp_info. glibc's copy stops before tcpi_bytes_acked. */
    struct {
        uint8_t u8[8];
        uint32_t u32[24];
        uint64_t pacing_rate;
        uint64_t max_pacing_rate;
        uint64_t bytes_acked;
    } info;
    socklen_t len = sizeof(info);
    if (getsockopt(fd, IPPROTO_TCP, TCP_INFO, &info, &len) != 0 || len < sizeof(info)) {
        return -1;
    }
    *bytes = info.bytes_acked;
    return 0;
#elif defined(__APPLE__)
    struct tcp_connection_info info;
    socklen_t len = sizeof(info);
    if (getsockopt(fd, IPPROTO_TCP, TCP_CONNECTION_INFO, &info, &len) != 0) {
        return -1;
    }
    *bytes = info.tcpi_txbytes;
    return 0;
#else
    /* Elsewhere the caller can't tell a slow reader from a stalled one. */
    (void) fd;
    (void) bytes;
    return -1;
#endif
}

void bsd_socket_flush(LIBUS_SOCKET_DESCRIPTOR fd) {
    // Linux TCP_CORK has the same underlying corking mechanism as with MSG_MORE
#ifdef TCP_CORK
    int enabled = 0;
    setsockopt(fd, IPPROTO_TCP, TCP_CORK, &enabled, sizeof(int));
#endif
}

LIBUS_SOCKET_DESCRIPTOR bsd_create_socket(int domain, int type, int protocol, int *err) {
    bsd_winsock_ensure();
    if (err != NULL) {
        *err = 0;
    }

    LIBUS_SOCKET_DESCRIPTOR created_fd;
#if defined(SOCK_CLOEXEC) && defined(SOCK_NONBLOCK)
    const int flags = SOCK_CLOEXEC | SOCK_NONBLOCK;
    do {
        created_fd = socket(domain, type | flags, protocol);
    } while (IS_EINTR(created_fd));

    if (UNLIKELY(created_fd == -1)) {
        if (err != NULL) {
            *err = errno;
        }
        return LIBUS_SOCKET_ERROR;
    }

    return apple_no_sigpipe(created_fd);
#elif defined(_WIN32)
    /* Plain socket() returns an inheritable handle, so any child spawned with
     * bInheritHandles=TRUE (e.g. node:child_process stdio) would duplicate it
     * and keep listen sockets alive after the parent exits. */
    created_fd = WSASocketW(domain, type, protocol, NULL, 0,
                            WSA_FLAG_OVERLAPPED | WSA_FLAG_NO_HANDLE_INHERIT);

    if (UNLIKELY(created_fd == INVALID_SOCKET)) {
        if (err != NULL) {
            *err = WSAGetLastError();
        }
        return LIBUS_SOCKET_ERROR;
    }

    return bsd_set_nonblocking(created_fd);
#else
    do {
        created_fd = socket(domain, type, protocol);
    } while (IS_EINTR(created_fd));

    if (UNLIKELY(created_fd == -1)) {
        if (err != NULL) {
            *err = errno;
        }
        return LIBUS_SOCKET_ERROR;
    }

    return bsd_set_nonblocking(apple_no_sigpipe(created_fd));
#endif
}

void bsd_close_socket(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef _WIN32
    closesocket(fd);
#else
    close(fd);
#endif
}

void bsd_shutdown_socket(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef _WIN32
    shutdown(fd, SD_SEND);
#else
    shutdown(fd, SHUT_WR);
#endif
}

void bsd_shutdown_socket_read(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef _WIN32
    shutdown(fd, SD_RECEIVE);
#else
    shutdown(fd, SHUT_RD);
#endif
}

void internal_finalize_bsd_addr(struct bsd_addr_t *addr) {
    // parse, so to speak, the address
    if (addr->mem.ss_family == AF_INET6) {
        addr->ip = (char *) &((struct sockaddr_in6 *) addr)->sin6_addr;
        addr->ip_length = sizeof(struct in6_addr);
        addr->port = ntohs(((struct sockaddr_in6 *) addr)->sin6_port);
    } else if (addr->mem.ss_family == AF_INET) {
        addr->ip = (char *) &((struct sockaddr_in *) addr)->sin_addr;
        addr->ip_length = sizeof(struct in_addr);
        addr->port = ntohs(((struct sockaddr_in *) addr)->sin_port);
    } else {
        addr->ip_length = 0;
        addr->port = -1;
    }
}

int bsd_local_addr(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr) {
    addr->len = sizeof(addr->mem);
    if (getsockname(fd, (struct sockaddr *) &addr->mem, &addr->len)) {
        return -1;
    }
    internal_finalize_bsd_addr(addr);
    return 0;
}

int bsd_remote_addr(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr) {
    addr->len = sizeof(addr->mem);
    if (getpeername(fd, (struct sockaddr *) &addr->mem, &addr->len)) {
        return -1;
    }
    internal_finalize_bsd_addr(addr);
    return 0;
}

char *bsd_addr_get_ip(struct bsd_addr_t *addr) {
    return addr->ip;
}

int bsd_addr_get_ip_length(struct bsd_addr_t *addr) {
    return addr->ip_length;
}

int bsd_addr_get_port(struct bsd_addr_t *addr) {
    return addr->port;
}

#ifdef _WIN32
/* Winsock's accept() on a non-blocking socket is two steps: it polls, then waits for the
 * connection it saw. If another holder of the socket takes that connection in between, the wait
 * lasts until the next client arrives. An overlapped AcceptEx() can be called off instead. */
static SOCKET win32_accept_shared(SOCKET fd, struct bsd_addr_t *addr) {
    WSAPOLLFD pending = {fd, POLLRDNORM, 0};
    if (WSAPoll(&pending, 1, 0) == 0) {
        WSASetLastError(WSAEWOULDBLOCK);
        return INVALID_SOCKET;
    }

    WSAPROTOCOL_INFOW info;
    int info_length = (int) sizeof(info);
    GUID id = WSAID_ACCEPTEX;
    LPFN_ACCEPTEX accept_ex;
    DWORD bytes, flags;
    /* CancelIoEx() needs a socket that is a kernel handle. */
    if (getsockopt(fd, SOL_SOCKET, SO_PROTOCOL_INFOW, (char *) &info, &info_length) != 0
            || !(info.dwServiceFlags1 & XP1_IFS_HANDLES)
            || info.iProtocol != IPPROTO_TCP
            || WSAIoctl(fd, SIO_GET_EXTENSION_FUNCTION_POINTER, &id, sizeof(id), &accept_ex, sizeof(accept_ex), &bytes, NULL, NULL) != 0) {
        return accept(fd, (struct sockaddr *) addr, &addr->len);
    }

    /* A new socket of the same provider, not a duplicate. */
    info.dwProviderReserved = 0;
    us_fd_t accepted{WSASocketW(FROM_PROTOCOL_INFO, FROM_PROTOCOL_INFO, FROM_PROTOCOL_INFO, &info, 0,
                                WSA_FLAG_OVERLAPPED | WSA_FLAG_NO_HANDLE_INHERIT)};
    if (!accepted) {
        return INVALID_SOCKET;
    }
    WSAEVENT event = WSACreateEvent();
    if (event == WSA_INVALID_EVENT) {
        return INVALID_SOCKET;
    }

    /* The low bit keeps the completion off a port that another holder has tied the socket to. */
    OVERLAPPED overlapped = {};
    overlapped.hEvent = (HANDLE) ((ULONG_PTR) event | 1);
    constexpr DWORD address_length = sizeof(struct sockaddr_storage) + 16;
    char addresses[2 * address_length];
    BOOL ok = accept_ex(fd, accepted.get(), addresses, 0, address_length, address_length, &bytes, &overlapped);
    if (!ok && WSAGetLastError() == WSA_IO_PENDING) {
        /* A queued connection has completed it by now. One that arrives later may still do so. */
        if (!HasOverlappedIoCompleted(&overlapped)) {
            CancelIoEx((HANDLE) fd, &overlapped);
            /* The request writes to this frame until it is over, whatever becomes of fd. */
            WaitForSingleObject(event, INFINITE);
        }
        ok = WSAGetOverlappedResult(fd, &overlapped, &bytes, FALSE, &flags);
    }
    int error = ok ? 0 : WSAGetLastError();
    WSACloseEvent(event);
    if (!ok) {
        WSASetLastError(error == WSA_OPERATION_ABORTED ? WSAEWOULDBLOCK : error);
        return INVALID_SOCKET;
    }

    if (setsockopt(accepted.get(), SOL_SOCKET, SO_UPDATE_ACCEPT_CONTEXT, (char *) &fd, sizeof(fd)) != 0) {
        return INVALID_SOCKET;
    }
    /* A connection that the peer already reset has no address. The first read reports the reset. */
    if (getpeername(accepted.get(), (struct sockaddr *) addr, &addr->len) != 0) {
        addr->mem.ss_family = AF_UNSPEC;
    }
    /* Only accept() is sure to hand the listener's mode on. */
    return bsd_set_nonblocking(accepted.release());
}
#endif

// called by dispatch_ready_poll
LIBUS_SOCKET_DESCRIPTOR bsd_accept_socket(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr, int shared) {
    ssize_t injected = 0; int unused = 0;
    if (US_FAULT_CHECK(US_FAULT_ACCEPT, fd, injected, unused)) return LIBUS_SOCKET_ERROR;
    (void)injected; (void)unused;
#ifndef _WIN32
    /* A POSIX accept() honors O_NONBLOCK on a shared socket too. */
    (void)shared;
#endif

    while (1) {
        addr->len = sizeof(addr->mem);

#if defined(SOCK_CLOEXEC) && defined(SOCK_NONBLOCK)
        // Linux, FreeBSD
        us_fd_t accepted_fd{accept4(fd, (struct sockaddr *) addr, &addr->len, SOCK_CLOEXEC | SOCK_NONBLOCK)};
#elif defined(_WIN32)
        us_fd_t accepted_fd{shared ? win32_accept_shared(fd, addr) : accept(fd, (struct sockaddr *) addr, &addr->len)};
#else
        // OS X
        us_fd_t accepted_fd{accept(fd, (struct sockaddr *) addr, &addr->len)};
#endif

        if (UNLIKELY(IS_EINTR(accepted_fd.get()))) {
            continue;
        }

        /* We cannot rely on addr since it is not initialized if failed */
        if (!accepted_fd) {
            return LIBUS_SOCKET_ERROR;
        }

#ifdef __APPLE__
        /* A bug in XNU (the macOS kernel) can cause accept() to return a socket but addrlen=0.
         * This happens when an IPv4 connection is made to an IPv6 dual-stack listener
         * and the connection is immediately aborted (sends RST packet).
         * However, there might be buffered data from connectx() before the abort. */
        if (addr->len == 0) {
            /* Check if there's any pending data before discarding the socket */
            char peek_buf[1];
            ssize_t has_data = recv(accepted_fd.get(), peek_buf, 1, MSG_PEEK | MSG_DONTWAIT);
            
            if (has_data <= 0) {
                /* No data available, socket is truly dead - discard it */
                continue; /* Try to accept the next connection */
            }
            /* If has_data > 0, let the socket through - there's buffered data to read */
        }
#endif

#ifdef _WIN32
        /* accept() returns an inheritable handle regardless of the listening
         * socket's flags; keep it out of spawned children. */
        SetHandleInformation((HANDLE) accepted_fd.get(), HANDLE_FLAG_INHERIT, 0);
#endif

        internal_finalize_bsd_addr(addr);

#if (defined(SOCK_CLOEXEC) && defined(SOCK_NONBLOCK)) || defined(_WIN32)
        // skip the extra fcntl calls. On Windows the socket inherits non-blocking mode from the listener.
        return accepted_fd.release();
#else
        return bsd_set_nonblocking(apple_no_sigpipe(accepted_fd.release()));
#endif
    }
}

ssize_t bsd_recv(LIBUS_SOCKET_DESCRIPTOR fd, void *buf, int length, int flags) {
    ssize_t injected = 0;
    if (US_FAULT_CHECK(US_FAULT_RECV, fd, injected, length)) return injected;
    while (1) {
        ssize_t ret = recv(fd, (char *) buf, length, flags);

        if (UNLIKELY(IS_EINTR(ret))) {
            continue;
        }

#if BUN_DEBUG
        // Debug logging for received data
        if (ret > 0) {
            init_debug_logging();
            if (debug_recv_file) {
                fwrite(buf, 1, ret, debug_recv_file);
                fflush(debug_recv_file);
            }
        }
#endif

        return ret;
    }
}

int bsd_queued_input(LIBUS_SOCKET_DESCRIPTOR fd) {
    /* Windows has no MSG_DONTWAIT. Every socket uSockets owns there is already
     * non-blocking, which is what bsd_recv relies on too. */
#ifdef _WIN32
    const int peek_flags = MSG_PEEK;
#else
    const int peek_flags = MSG_PEEK | MSG_DONTWAIT;
#endif
    char byte;
    ssize_t ret;
    do {
        ret = recv(fd, &byte, 1, peek_flags);
    } while (UNLIKELY(IS_EINTR(ret)));

    if (ret > 0) {
        return LIBUS_QUEUED_INPUT_DATA;
    }
    if (ret == 0) {
        return LIBUS_QUEUED_INPUT_EOF;
    }
    return bsd_would_block() ? LIBUS_QUEUED_INPUT_NONE : LIBUS_QUEUED_INPUT_ERROR;
}

#ifdef _WIN32
/* SIO_TCP_INFO and TCP_INFO_v0. mstcpip.h has them only for a build whose NTDDI_VERSION is at least Windows 10 1703. */
#define LIBUS_SIO_TCP_INFO _WSAIORW(IOC_VENDOR, 39)
struct us_windows_tcp_info {
    int state;
    ULONG mss;
    ULONG64 connection_time_ms;
    BOOLEAN timestamps_enabled;
    ULONG rtt_us;
    ULONG min_rtt_us;
    ULONG bytes_in_flight;
    ULONG congestion_window;
    ULONG send_window;
    ULONG receive_window;
    ULONG receive_buffer;
    ULONG64 bytes_out;
    ULONG64 bytes_in;
    ULONG bytes_reordered;
    ULONG bytes_retransmitted;
    ULONG fast_retransmits;
    ULONG duplicate_acks_in;
    ULONG timeout_episodes;
    UCHAR syn_retransmits;
};
static_assert(sizeof(struct us_windows_tcp_info) == 88, "TCP_INFO_v0 has 88 bytes");
#endif

int bsd_has_undelivered_output(LIBUS_SOCKET_DESCRIPTOR fd) {
    int bytes = 0;
#if defined(__linux__)
    ioctl(fd, SIOCOUTQ, &bytes);
#elif defined(__APPLE__)
    socklen_t length = sizeof(bytes);
    getsockopt(fd, SOL_SOCKET, SO_NWRITE, &bytes, &length);
#elif defined(__FreeBSD__)
    ioctl(fd, FIONWRITE, &bytes);
#elif defined(_WIN32)
    /* Windows doesn't say how much it has queued. Nothing is in flight while the peer's window is closed, and that is when the rest waits. */
    DWORD version = 0;
    DWORD length = 0;
    struct us_windows_tcp_info info;
    if (WSAIoctl(fd, LIBUS_SIO_TCP_INFO, &version, sizeof(version), &info, sizeof(info), &length, NULL, NULL) == 0) {
        bytes = info.bytes_in_flight > 0 || info.send_window < info.mss;
    }
#endif
    return bytes > 0;
}

#ifdef _WIN32
int bsd_has_delivered(LIBUS_SOCKET_DESCRIPTOR fd, uint64_t sent) {
    DWORD version = 0;
    DWORD length = 0;
    struct us_windows_tcp_info info;
    if (WSAIoctl(fd, LIBUS_SIO_TCP_INFO, &version, sizeof(version), &info, sizeof(info), &length, NULL, NULL) != 0) {
        return 0;
    }
    /* What waits behind a closed window is not in flight, and has not been sent out either. */
    return info.bytes_out >= sent + info.bytes_in_flight + info.bytes_retransmitted;
}
#endif

int bsd_accept_queue_length(LIBUS_SOCKET_DESCRIPTOR fd) {
#if defined(__linux__)
    struct tcp_info info;
    socklen_t len = sizeof(info);
    /* tcp_get_info() puts it there for a listener. */
    return getsockopt(fd, IPPROTO_TCP, TCP_INFO, &info, &len) == 0 ? (int) info.tcpi_unacked : -1;
#elif defined(SO_LISTENQLEN)
    int length;
    socklen_t len = sizeof(length);
    return getsockopt(fd, SOL_SOCKET, SO_LISTENQLEN, &length, &len) == 0 ? length : -1;
#else
    (void) fd;
    return -1;
#endif
}

int bsd_peer_ended(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef _WIN32
    WSAPOLLFD p = { .fd = fd, .events = POLLRDNORM };
    return WSAPoll(&p, 1, 0) == 1 && (p.revents & POLLHUP);
#elif defined(POLLRDHUP)
    struct pollfd p = { .fd = fd, .events = POLLRDHUP };
    return poll(&p, 1, 0) == 1 && (p.revents & (POLLRDHUP | POLLHUP));
#else
    /* XNU reports the read filter's EV_EOF as POLLHUP. */
    struct pollfd p = { .fd = fd, .events = POLLIN };
    return poll(&p, 1, 0) == 1 && (p.revents & POLLHUP);
#endif
}

#if !defined(_WIN32)
ssize_t bsd_recvmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct msghdr *msg, int flags) {
    ssize_t injected = 0; int unused = 0;
    if (US_FAULT_CHECK(US_FAULT_RECVMSG, fd, injected, unused)) return injected;
    (void)unused;
    while (1) {
        ssize_t ret = recvmsg(fd, msg, flags);

        if (UNLIKELY(IS_EINTR(ret))) {
            continue;
        }

        return ret;
    }
}
#endif

#ifndef MSG_NOSIGNAL
#define MSG_NOSIGNAL 0
#endif
/* Every write to a stream socket uses these, vectored or not. */
#define BSD_SEND_FLAGS (MSG_NOSIGNAL | LIBUS_SEND_DONTWAIT)

#if !defined(_WIN32)
#include <sys/uio.h>

/* sendmsg, not writev: writev takes no flags, so a reset peer would raise SIGPIPE on Linux. */
ssize_t bsd_writev(LIBUS_SOCKET_DESCRIPTOR fd, const struct us_iovec_t *iov, int count) {
    /* sendmsg fails with EMSGSIZE above IOV_MAX (1024 on Linux/macOS); cap and
     * let the caller's partial-write handling carry the remainder. */
    if (count > 1024) {
        count = 1024;
    }
    struct msghdr msg = {0};
    msg.msg_iov = (struct iovec *)iov;
    msg.msg_iovlen = count;

#if defined(LIBUS_SOCKET_FAULT_INJECTION) && LIBUS_SOCKET_FAULT_INJECTION
    /* A "short" rule keeps the first `clamp` bytes of the list. */
    struct iovec clamped[1024];
    ssize_t injected = 0; int clamp = INT_MAX;
    if (US_FAULT_CHECK(US_FAULT_WRITEV, fd, injected, clamp)) return injected;
    if (clamp != INT_MAX) {
        size_t left = (size_t)clamp;
        int kept = 0;
        for (; kept < count && left; kept++) {
            clamped[kept].iov_base = iov[kept].iov_base;
            clamped[kept].iov_len = iov[kept].iov_len < left ? iov[kept].iov_len : left;
            left -= clamped[kept].iov_len;
        }
        msg.msg_iov = clamped;
        msg.msg_iovlen = kept;
    }
#endif

    while (1) {
        ssize_t written = sendmsg(fd, &msg, BSD_SEND_FLAGS);
        if (UNLIKELY(IS_EINTR(written))) {
            continue;
        }
        return written;
    }
}

ssize_t bsd_write2(LIBUS_SOCKET_DESCRIPTOR fd, const char *header, int header_length, const char *payload, int payload_length) {
    struct us_iovec_t chunks[2] = {{(void *)header, (size_t)header_length}, {(void *)payload, (size_t)payload_length}};
    return bsd_writev(fd, chunks, 2);
}
#else
ssize_t bsd_writev(LIBUS_SOCKET_DESCRIPTOR fd, const struct us_iovec_t *iov, int count) {
    ssize_t total = 0;
    for (int i = 0; i < count; i++) {
        ssize_t written = bsd_send(fd, (const char *)iov[i].iov_base, (int)iov[i].iov_len);
        if (written > 0) total += written;
        if (written != (ssize_t)iov[i].iov_len) break;
    }
    return total > 0 ? total : -1;
}

ssize_t bsd_write2(LIBUS_SOCKET_DESCRIPTOR fd, const char *header, int header_length, const char *payload, int payload_length) {
    ssize_t written = bsd_send(fd, header, header_length);
    if (written == header_length) {
        ssize_t second_write = bsd_send(fd, payload, payload_length);
        if (second_write > 0) {
            written += second_write;
        }
    }
    return written;
}
#endif

ssize_t bsd_send(LIBUS_SOCKET_DESCRIPTOR fd, const char *buf, int length) {
    ssize_t injected = 0;
    if (US_FAULT_CHECK(US_FAULT_SEND, fd, injected, length)) return injected;
    while (1) {
        ssize_t rc = send(fd, buf, length, BSD_SEND_FLAGS);

        if (UNLIKELY(IS_EINTR(rc))) {
            continue;
        }

#if BUN_DEBUG
        // Debug logging for sent data
        if (rc > 0) {
            init_debug_logging();
            if (debug_send_file) {
                fwrite(buf, 1, rc, debug_send_file);
                fflush(debug_send_file);
            }
        }
#endif

        return rc;
    }
}

#if !defined(_WIN32)
ssize_t bsd_sendmsg(LIBUS_SOCKET_DESCRIPTOR fd, const struct msghdr *msg, int flags) {
    ssize_t injected = 0; int unused = 0;
    if (US_FAULT_CHECK(US_FAULT_SENDMSG, fd, injected, unused)) return injected;
    (void)unused;
    while (1) {
        ssize_t rc = sendmsg(fd, msg, flags | MSG_NOSIGNAL | LIBUS_SEND_DONTWAIT);

        if (UNLIKELY(IS_EINTR(rc))) {
            continue;
        }

        return rc;
    }
}
#endif

int bsd_would_block() {
#ifdef _WIN32
    return WSAGetLastError() == WSAEWOULDBLOCK;
#else
    return errno == EWOULDBLOCK;// || errno == EAGAIN;
#endif
}

/* Transient kernel resource exhaustion from send(): the connection is still
 * healthy and a later retry can succeed. Kept distinct from bsd_would_block()
 * so recv() callers that use that to mean EOF-vs-error do not start spinning
 * on ENOBUFS. */
int bsd_send_is_transient_error() {
#ifdef _WIN32
    return WSAGetLastError() == WSAENOBUFS;
#else
    return errno == ENOBUFS || errno == ENOMEM;
#endif
}

/* A `backlog` of 0 only binds. */
static int us_internal_bind_and_listen(LIBUS_SOCKET_DESCRIPTOR listenFd, struct sockaddr *listenAddr, socklen_t listenAddrLength, int backlog, int* error) {
    int result;
    do
        result = bind(listenFd, listenAddr, listenAddrLength);
    while (IS_EINTR(result));

    if (result == -1) {
        *error = LIBUS_ERR;
        return -1;
    }
    if (backlog == 0) {
        return 0;
    }

    do
        result = listen(listenFd, backlog);
    while (IS_EINTR(result));
    *error = LIBUS_ERR;

    return result;
}

/* libuv's uv__sock_reuseaddr: SO_REUSEPORT on the BSDs where that is what
 * actually allows a second bind of the same address, SO_REUSEADDR elsewhere. */
int bsd_set_reuseaddr(LIBUS_SOCKET_DESCRIPTOR listenFd) {
    const int one = 1;
#if defined(SO_REUSEPORT) && !defined(__linux__) && !defined(__GNU__)
    return setsockopt(listenFd, SOL_SOCKET, SO_REUSEPORT, &one, sizeof(one));
#else
    return setsockopt(listenFd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
#endif
}

static int bsd_set_reuseport(LIBUS_SOCKET_DESCRIPTOR listenFd) {
#if defined(SO_REUSEPORT) && !defined(_WIN32)
    const int one = 1;
    return setsockopt(listenFd, SOL_SOCKET, SO_REUSEPORT, &one, sizeof(one));
#else
#if _WIN32
    WSASetLastError(WSAEOPNOTSUPP);
#endif
    errno = ENOTSUP;
    return -1;
#endif
}

static int bsd_set_reuse(LIBUS_SOCKET_DESCRIPTOR listenFd, int options) {
    int result = 0;

    if ((options & LIBUS_LISTEN_EXCLUSIVE_PORT)) {
#if _WIN32
        const int one = 1;
        result = setsockopt(listenFd, SOL_SOCKET, SO_EXCLUSIVEADDRUSE, &one, sizeof(one));
        if (result != 0) {
            return result;
        }
#endif
    }

    if ((options & LIBUS_LISTEN_REUSE_ADDR)) {
        result = bsd_set_reuseaddr(listenFd);
        if (result != 0) {
            return result;
        }
    }

    if ((options & LIBUS_LISTEN_REUSE_PORT)) {
        result = bsd_set_reuseport(listenFd);
        if (result != 0) {
            if (errno == ENOTSUP) {
                if ((options & LIBUS_LISTEN_DISALLOW_REUSE_PORT_FAILURE) == 0) {
                    errno = 0;
                    return 0;
                }
            }

            return result;
        }
    }

    return 0;
}

static inline __attribute__((always_inline)) LIBUS_SOCKET_DESCRIPTOR bsd_bind_listen_fd(
    LIBUS_SOCKET_DESCRIPTOR listenFd,
    struct addrinfo *listenAddr,
    int options,
    int* error
) {

    if (bsd_set_reuse(listenFd, options) != 0) {
        *error = LIBUS_ERR;
        return LIBUS_SOCKET_ERROR;
    }

#if defined(SO_REUSEADDR) && !_WIN32
    //  Unlike on Unix, here we don't set SO_REUSEADDR, because it doesn't just
    //  allow binding to addresses that are in use by sockets in TIME_WAIT, it
    //  effectively allows 'stealing' a port which is in use by another application.
    //  See libuv issue #1360.
    int one = 1;
    setsockopt(listenFd, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
#endif

#ifdef IPV6_V6ONLY
    if (listenAddr->ai_family == AF_INET6) {
        int enabled = (options & LIBUS_SOCKET_IPV6_ONLY) != 0;
        if (setsockopt(listenFd, IPPROTO_IPV6, IPV6_V6ONLY, &enabled, sizeof(enabled)) != 0) {
            *error = LIBUS_ERR;
            return LIBUS_SOCKET_ERROR;
        }
    }
#endif

    if (us_internal_bind_and_listen(listenFd, listenAddr->ai_addr, (socklen_t) listenAddr->ai_addrlen, 512, error)) {
        return LIBUS_SOCKET_ERROR;
    }

    return listenFd;
}

int bsd_set_defer_accept(LIBUS_SOCKET_DESCRIPTOR listenFd) {
#if defined(TCP_DEFER_ACCEPT)
    /* nginx uses 1 second here: there's no way to know how long a connection sat in the
     * defer queue (or whether it bypassed it via syncookies), so a short timeout lets the
     * application's own idle timeout take over for clients that connect but never send. */
    int timeout = 1;
    return setsockopt(listenFd, IPPROTO_TCP, TCP_DEFER_ACCEPT, &timeout, sizeof(timeout)) == 0;
#elif defined(SO_ACCEPTFILTER)
    struct accept_filter_arg afa;
    memset(&afa, 0, sizeof(afa));
    strcpy(afa.af_name, "dataready");
    return setsockopt(listenFd, SOL_SOCKET, SO_ACCEPTFILTER, &afa, sizeof(afa)) == 0;
#else
    (void) listenFd;
    return 0;
#endif
}

// return LIBUS_SOCKET_ERROR or the fd that represents listen socket
// listen both on ipv6 and ipv4
int bsd_socket_export(LIBUS_SOCKET_DESCRIPTOR fd, unsigned int target_pid, void *info_out) {
#ifdef _WIN32
    static_assert(sizeof(WSAPROTOCOL_INFOW) == 628, "SOCKET_INFO_LEN in src/sys/windows_format/ipc_frame.rs");
    static_assert(alignof(WSAPROTOCOL_INFOW) == 4, "ProtocolInfo in src/runtime/ipc.rs");
    if (WSADuplicateSocketW(fd, (DWORD) target_pid, (WSAPROTOCOL_INFOW *) info_out) != 0) {
        return WSAGetLastError();
    }
    return 0;
#else
    (void) fd; (void) target_pid; (void) info_out;
    return ENOTSUP;
#endif
}

LIBUS_SOCKET_DESCRIPTOR bsd_socket_import(void *info, int *err) {
    bsd_winsock_ensure();
#ifdef _WIN32
    SOCKET s = WSASocketW(FROM_PROTOCOL_INFO, FROM_PROTOCOL_INFO, FROM_PROTOCOL_INFO,
                          (WSAPROTOCOL_INFOW *) info, 0, WSA_FLAG_OVERLAPPED);
    if (s == INVALID_SOCKET) {
        *err = WSAGetLastError();
        return LIBUS_SOCKET_ERROR;
    }
    return s;
#else
    (void) info;
    *err = ENOTSUP;
    return LIBUS_SOCKET_ERROR;
#endif
}

int bsd_socket_is_listening(LIBUS_SOCKET_DESCRIPTOR fd) {
#ifdef _WIN32
    int listening = 0;
    int optlen = (int) sizeof(listening);
    if (getsockopt(fd, SOL_SOCKET, SO_ACCEPTCONN, (char *) &listening, &optlen) != 0) {
        return 0;
    }
    return listening != 0;
#else
    (void) fd;
    return 0;
#endif
}

LIBUS_SOCKET_DESCRIPTOR bsd_create_bound_socket(const char *host, int port, int options, int *out_port, int *error) {
    bsd_winsock_ensure();
    struct addrinfo hints;
    bsd_addrinfo_ptr result;
    memset(&hints, 0, sizeof(struct addrinfo));
    hints.ai_flags = AI_PASSIVE;
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_STREAM;

    char port_string[16];
    snprintf(port_string, 16, "%d", port);

    int gai = bsd_getaddrinfo(host, port_string, &hints, &result);
    if (gai != 0) {
#ifdef _WIN32
        *error = gai;
#else
        *error = EINVAL;
#endif
        return LIBUS_SOCKET_ERROR;
    }

    us_fd_t fd;
    for (int family = AF_INET6; !fd && family >= AF_INET; family -= (AF_INET6 - AF_INET)) {
        for (struct addrinfo *a = result.get(); a != NULL; a = a->ai_next) {
            if (a->ai_family != family) {
                continue;
            }
            us_fd_t candidate{bsd_create_socket(a->ai_family, a->ai_socktype, a->ai_protocol, NULL)};
            if (!candidate) {
                *error = LIBUS_ERR;
                continue;
            }
#if defined(SO_REUSEADDR) && !defined(_WIN32)
            int one = 1;
            setsockopt(candidate.get(), SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
#endif
#ifdef IPV6_V6ONLY
            if (a->ai_family == AF_INET6) {
                int enabled = (options & LIBUS_SOCKET_IPV6_ONLY) != 0;
                setsockopt(candidate.get(), IPPROTO_IPV6, IPV6_V6ONLY, (void *) &enabled, sizeof(enabled));
            }
#endif
            int rc;
            do
                rc = bind(candidate.get(), a->ai_addr, (socklen_t) a->ai_addrlen);
            while (IS_EINTR(rc));
            if (rc != 0) {
                *error = LIBUS_ERR;
                continue;
            }
            fd = std::move(candidate);
            break;
        }
    }
    if (!fd) {
        return LIBUS_SOCKET_ERROR;
    }
#ifdef _WIN32
    /* Windows rejects listen() on a duplicate of an already-listening socket
     * only after another duplicate has listened, so two workers racing on the
     * same shared fd can observe listen() -> WSAEINVAL while SO_ACCEPTCONN
     * still reads 0 (the benign check in us_socket_group_listen_fd then
     * fails). libuv's approach (UV_HANDLE_SHARED_TCP_SOCKET, win/tcp.c) is to
     * listen in the primary before WSADuplicateSocket; every worker's
     * duplicate is then already listening and SO_ACCEPTCONN is reliably set. */
    if (listen(fd.get(), 511) != 0) {
        *error = LIBUS_ERR;
        return LIBUS_SOCKET_ERROR;
    }
#endif
    struct bsd_addr_t tmp;
    if (bsd_local_addr(fd.get(), &tmp) == 0) {
        *out_port = bsd_addr_get_port(&tmp);
    } else {
        *out_port = port;
    }
    return fd.release();
}

/* Looks up the addresses that a listener or a UDP socket for `host` can bind. On failure it returns false, with the
 * out-params as us_socket_group_listen describes them. */
static bool bsd_lookup_bind_addresses(const char *host, int port, int socktype, bsd_addrinfo_ptr *result, int *error, int *dns_error) {
    struct addrinfo hints;
    memset(&hints, 0, sizeof(struct addrinfo));

    hints.ai_flags = AI_PASSIVE;
    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = socktype;

    char port_string[16];
    snprintf(port_string, 16, "%d", port);

#ifndef _WIN32
    errno = 0;
#endif
    int gai = bsd_getaddrinfo(host, port_string, &hints, result);
    if (gai == 0) {
        return true;
    }
#ifndef _WIN32
    /* At the descriptor limit glibc answers EAI_NONAME or EAI_SYSTEM, with the cause in errno. */
    if (errno != 0 && (gai == EAI_SYSTEM || errno == EMFILE || errno == ENFILE)) {
        *error = errno;
        return false;
    }
    /* With no cause in errno, Node reports ENOTFOUND. */
    if (gai == EAI_SYSTEM) {
        gai = EAI_NONAME;
    }
#endif
    if (host && strchr(host, ':')) {
        /* An IPv6 literal needs no lookup. It fails when its %zone names no interface. */
#ifdef _WIN32
        *error = WSAEINVAL;
#else
        *error = EINVAL;
#endif
        return false;
    }
    *dns_error = gai;
    return false;
}

us_fd_t bsd_create_listen_socket(const char *host, int port, int options, int* error, int* dns_error) {
    bsd_winsock_ensure();
    bsd_addrinfo_ptr result;
    if (!bsd_lookup_bind_addresses(host, port, SOCK_STREAM, &result, error, dns_error)) {
        return {};
    }

    /* Fall back to the next address when this host can't bind a family (IPv6 disabled). A named host doesn't fall
     * back on EADDRINUSE, or "localhost" would bind 127.0.0.1 while another server owns the port on ::1. */
    static const int families[] = { AF_INET6, AF_INET };
    for (int i = 0; i < 2; i++) {
        for (struct addrinfo *a = result.get(); a != NULL; a = a->ai_next) {
            if (a->ai_family != families[i]) {
                continue;
            }
            us_fd_t listenFd{bsd_create_socket(a->ai_family, a->ai_socktype, a->ai_protocol, error)};
            if (!listenFd) {
                continue;
            }

            *error = 0;
            if (bsd_bind_listen_fd(listenFd.get(), a, options, error) != LIBUS_SOCKET_ERROR) {
                return listenFd;
            }
            if (host && *error == LIBUS_EADDRINUSE) {
                return {};
            }
        }
    }

    return {};
}

#ifndef _WIN32
#include <sys/un.h>
#else
#include <afunix.h>
#include <io.h>
#endif
#include <sys/stat.h>
#include <stddef.h>

#if defined(__APPLE__)
// Per-thread chdir. Not declared in any public header, but a stable syscall since macOS 10.5.
// Passing -1 clears the per-thread cwd override.
extern "C" int __pthread_fchdir(int fd);
#endif

static LIBUS_SOCKET_DESCRIPTOR bsd_create_unix_socket_address(const char *path, size_t path_len, us_fd_t* dirfd_workaround_for_unix_path_len, struct sockaddr_un *server_address, size_t* addrlen) {
    memset(server_address, 0, sizeof(struct sockaddr_un));
    server_address->sun_family = AF_UNIX;

    if (path_len == 0) {
        #if defined(_WIN32)
            // simulate ENOENT
            SetLastError(ERROR_PATH_NOT_FOUND);
        #else
            errno = ENOENT;
        #endif
        return LIBUS_SOCKET_ERROR;
    }

    // bind() and connect() stop at an embedded NUL, which is a different path.
    // Linux abstract names (leading NUL) may contain them.
    #if defined(__linux__)
        int has_embedded_nul = path[0] != '\0' && memchr(path, '\0', path_len) != NULL;
    #else
        int has_embedded_nul = memchr(path, '\0', path_len) != NULL;
    #endif
    if (has_embedded_nul) {
        #if defined(_WIN32)
            WSASetLastError(WSAEINVAL);
        #else
            errno = EINVAL;
        #endif
        return LIBUS_SOCKET_ERROR;
    }

    *addrlen = sizeof(struct sockaddr_un);

    #if defined(__linux__)
        // Unix socket addresses have a maximum length of 108 bytes on Linux
        // As a workaround, we can use /proc/self/fd/ as a directory to shorten the path
        if (path_len >= sizeof(server_address->sun_path) && path[0] != '\0') {
            size_t dirname_len = path_len;
            // get the basename
            while (dirname_len > 1 && path[dirname_len - 1] != '/') {
                dirname_len--;
            }

            // if the path is just a single character, or the path is too long, we cannot use this method
            if (dirname_len < 2 || (path_len - dirname_len + 1) >= sizeof(server_address->sun_path)) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            char dirname_buf[4096];
            if (dirname_len + 1 > sizeof(dirname_buf)) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            memcpy(dirname_buf, path, dirname_len);
            dirname_buf[dirname_len] = 0;

            us_fd_t socket_dir_fd{open(dirname_buf, O_CLOEXEC | O_PATH | O_DIRECTORY)};
            if (!socket_dir_fd) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            // `path` is a ptr+len pair (not NUL-terminated), so bound the basename copy with %.*s.
            int sun_path_len = snprintf(server_address->sun_path, sizeof(server_address->sun_path), "/proc/self/fd/%d/%.*s", socket_dir_fd.get(), (int)(path_len - dirname_len), path + dirname_len);
            if (sun_path_len >= sizeof(server_address->sun_path) || sun_path_len < 0) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            *dirfd_workaround_for_unix_path_len = std::move(socket_dir_fd);
            return 0;
        } else if (path_len < sizeof(server_address->sun_path)) {
            memcpy(server_address->sun_path, path, path_len);

            // abstract domain sockets
            if (server_address->sun_path[0] == 0) {
                *addrlen = offsetof(struct sockaddr_un, sun_path) + path_len;
            }

            return 0;
        }
    #endif

    #if defined(__APPLE__)
        // sun_path is 104 bytes on macOS. /dev/fd/N/ is not traversable like /proc/self/fd/N/ on Linux,
        // so instead we open the parent directory and let the caller __pthread_fchdir() into it and
        // bind/connect with a relative basename.
        if (path_len >= sizeof(server_address->sun_path)) {
            size_t dirname_len = path_len;
            while (dirname_len > 1 && path[dirname_len - 1] != '/') {
                dirname_len--;
            }

            size_t basename_len = path_len - dirname_len;
            if (dirname_len < 2 || basename_len + 1 >= sizeof(server_address->sun_path)) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            char dirname_buf[4096];
            if (dirname_len + 1 > sizeof(dirname_buf)) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            memcpy(dirname_buf, path, dirname_len);
            dirname_buf[dirname_len] = 0;

            us_fd_t socket_dir_fd{open(dirname_buf, O_CLOEXEC | O_RDONLY | O_DIRECTORY)};
            if (!socket_dir_fd) {
                errno = ENAMETOOLONG;
                return LIBUS_SOCKET_ERROR;
            }

            memcpy(server_address->sun_path, path + dirname_len, basename_len);
            server_address->sun_path[basename_len] = 0;

            *dirfd_workaround_for_unix_path_len = std::move(socket_dir_fd);
            return 0;
        }
    #endif

    if (path_len >= sizeof(server_address->sun_path)) {
        #if defined(_WIN32)
            // simulate ENAMETOOLONG
            SetLastError(ERROR_FILENAME_EXCED_RANGE);
        #else
            errno = ENAMETOOLONG;
        #endif

        return LIBUS_SOCKET_ERROR;
    }

    memcpy(server_address->sun_path, path, path_len);
    return 0;
}

static us_fd_t internal_bsd_create_listen_socket_unix(struct sockaddr_un* server_address, size_t addrlen, int backlog, int* error) {
    us_fd_t listenFd{bsd_create_socket(AF_UNIX, SOCK_STREAM, 0, error)};

    if (!listenFd) {
        return {};
    }

    if (us_internal_bind_and_listen(listenFd.get(), (struct sockaddr *) server_address, (socklen_t) addrlen, backlog, error)) {
        #if defined(_WIN32)
            /* bind() answers WSAENETDOWN when the directory of the path does not exist. */
            if (*error == WSAENETDOWN) {
                *error = ERROR_PATH_NOT_FOUND;
            }
        #endif
        return {};
    }

    return listenFd;
}

static us_fd_t bsd_bind_socket_unix(const char *path, size_t len, int backlog, int* error) {
    us_fd_t dirfd_workaround_for_unix_path_len;
    struct sockaddr_un server_address;
    size_t addrlen = 0;
    if (bsd_create_unix_socket_address(path, len, &dirfd_workaround_for_unix_path_len, &server_address, &addrlen)) {
        /* The path could not be expressed as a sockaddr_un (the basename
         * exceeds sun_path even with the dirfd workaround). That helper
         * reports through SetLastError on Windows and errno elsewhere. */
#if defined(_WIN32)
        *error = (int) GetLastError();
#else
        *error = errno;
#endif
        return {};
    }

#if defined(__APPLE__)
    if (dirfd_workaround_for_unix_path_len) {
        if (__pthread_fchdir(dirfd_workaround_for_unix_path_len.get()) != 0) {
            *error = ENAMETOOLONG;
            return {};
        }
    }
#endif

    us_fd_t listenFd = internal_bsd_create_listen_socket_unix(&server_address, addrlen, backlog, error);

#if defined(__APPLE__)
    if (dirfd_workaround_for_unix_path_len) {
        __pthread_fchdir(-1);
    }
#endif

    return listenFd;
}

us_fd_t bsd_create_listen_socket_unix(const char *path, size_t len, int* error) {
    return bsd_bind_socket_unix(path, len, 512, error);
}

LIBUS_SOCKET_DESCRIPTOR bsd_create_bound_socket_unix(const char *path, size_t len, int* error) {
    return bsd_bind_socket_unix(path, len, 0, error).release();
}


/* Receive-path options every UDP socket needs, whether freshly created or
 * adopted from an existing fd: destination-address and TOS reporting for
 * recvmmsg, Windows ICMP-reset suppression, and Linux IP_RECVERR (opt-in). */
static void bsd_apply_udp_recv_options(LIBUS_SOCKET_DESCRIPTOR fd, int family, int options) {
    /* We need destination address for udp packets in both ipv6 and ipv4 */

/* On FreeBSD this option seems to be called like so */
#ifndef IPV6_RECVPKTINFO
#define IPV6_RECVPKTINFO IPV6_PKTINFO
#endif

    int enabled = 1;
    if (setsockopt(fd, IPPROTO_IPV6, IPV6_RECVPKTINFO, &enabled, sizeof(enabled)) == -1) {
        if (errno == ENOPROTOOPT || errno == EINVAL) {
#if defined(IP_PKTINFO)
            setsockopt(fd, IPPROTO_IP, IP_PKTINFO, &enabled, sizeof(enabled));
#elif defined(IP_RECVDSTADDR)
            setsockopt(fd, IPPROTO_IP, IP_RECVDSTADDR, &enabled, sizeof(enabled));
#endif
        }
    }

    /* These are used for getting the ECN */
    if (setsockopt(fd, IPPROTO_IPV6, IPV6_RECVTCLASS, &enabled, sizeof(enabled)) == -1) {
        if (errno == ENOPROTOOPT || errno == EINVAL) {
            setsockopt(fd, IPPROTO_IP, IP_RECVTOS, &enabled, sizeof(enabled));
        }
    }

#if defined(_WIN32)
    /* By default Winsock reports ICMP "port unreachable" from a previous
     * sendto as WSAECONNRESET on the next recv. bsd_recvmmsg already swallows
     * it, but disabling the report at the source means a queued ICMP can't
     * race ahead of a real packet in WSARecvFrom either. */
    {
        DWORD off = 0, br;
        WSAIoctl(fd, SIO_UDP_CONNRESET, &off, sizeof(off), NULL, 0, &br, NULL, NULL);
#ifdef SIO_UDP_NETRESET
        WSAIoctl(fd, SIO_UDP_NETRESET, &off, sizeof(off), NULL, 0, &br, NULL, NULL);
#endif
    }
#endif

#if defined(__linux__)
    /* IP_RECVERR/IPV6_RECVERR queues ICMP errors on the socket's error queue
     * for on_recv_error to drain. libuv gates this on UV_UDP_LINUX_RECVERR
     * (Node's dgram never passes it). Opt-in only: on a shared unconnected
     * socket (the HTTP/3 fetch client) it also makes a queued ICMP fail the
     * next send to a different, live peer. */
    if (options & LIBUS_UDP_LINUX_RECVERR) {
#ifdef IP_RECVERR
        setsockopt(fd, IPPROTO_IP, IP_RECVERR, &enabled, sizeof(enabled));
#endif
#ifdef IPV6_RECVERR
        if (family == AF_INET6) {
            setsockopt(fd, IPPROTO_IPV6, IPV6_RECVERR, &enabled, sizeof(enabled));
        }
#endif
    }
#else
    (void) options;
#endif
}

int bsd_check_socket_type(LIBUS_SOCKET_DESCRIPTOR fd, int type) {
    int actual = 0;
    socklen_t length = sizeof(actual);
    if (getsockopt(fd, SOL_SOCKET, SO_TYPE, (char *) &actual, &length)) {
        return -1;
    }
    if (actual != type) {
#ifdef _WIN32
        WSASetLastError(WSAEINVAL);
#endif
        errno = EINVAL;
        return -1;
    }
    return 0;
}

/* Prepares an externally created UDP fd for adoption, matching uv_udp_open:
 * nonblock + SO_REUSEADDR only. Recv-path options (IP_RECVERR, PKTINFO,
 * SIO_UDP_CONNRESET) are NOT applied — mutating the caller's fd is observable. */
int bsd_prepare_adopted_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd) {
    if (bsd_check_socket_type(fd, SOCK_DGRAM)) {
        return -1;
    }
    struct sockaddr_storage ss;
    socklen_t len = sizeof(ss);
    if (getsockname(fd, (struct sockaddr *) &ss, (socklen_t *) &len)) {
        return -1;
    }
    /* Only INET datagram sockets: address getters and send destinations all
     * assume AF_INET/AF_INET6. */
    if (ss.ss_family != AF_INET && ss.ss_family != AF_INET6) {
#ifdef _WIN32
        WSASetLastError(WSAEINVAL);
#endif
        errno = EINVAL;
        return -1;
    }
    apple_no_sigpipe(fd);
    if (bsd_set_nonblocking(fd) == LIBUS_SOCKET_ERROR) {
        return -1;
    }
    /* uv_udp_open unconditionally sets SO_REUSEADDR (kept for backwards
     * compat, libuv#4551); best-effort here so a bound-and-already-set fd
     * doesn't fail adoption. */
    (void) bsd_set_reuseaddr(fd);
    return 0;
}

/* Binds a raw datagram descriptor. `flags` uses libuv's UV_UDP_* bits (bit 0
 * IPV6ONLY, bit 2 REUSEADDR). Shared by internal/dgram so it doesn't fork
 * bsd_set_reuseaddr's platform gate. Returns 0 or -1 with the error in errno. */
int bsd_bind_udp_fd(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr *addr, int addrlen, int flags) {
#ifdef IPV6_V6ONLY
    if ((flags & 1) && addr->sa_family == AF_INET6) {
        int on = 1;
        if (setsockopt(fd, IPPROTO_IPV6, IPV6_V6ONLY, (char *) &on, sizeof(on)) != 0) {
            return -1;
        }
    }
#endif
    if (flags & 4) {
        if (bsd_set_reuseaddr(fd) != 0) {
            return -1;
        }
    }
    if (bind(fd, addr, (socklen_t) addrlen) != 0) {
        return -1;
    }
    return 0;
}

#ifdef __APPLE__
static int bsd_bind_error(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_in6 *addr) {
    return bind(fd, (const struct sockaddr *) addr, sizeof(*addr)) == 0 ? 0 : errno;
}

/* macOS picks a port for a dual-stack socket without a look at IPv4 sockets, and one that has the port already
 * gets what is sent there over IPv4. The port that it picks for an IPv4 socket is free for both.
 * Returns 0 or the error. */
static int bsd_bind_dual_stack_to_free_port(LIBUS_SOCKET_DESCRIPTOR fd, struct sockaddr_in6 *addr) {
    for (int attempt = 0; attempt < 8; attempt++) {
        us_fd_t holder{bsd_create_socket(AF_INET, SOCK_DGRAM, 0, NULL)};
        struct sockaddr_in picked = {};
        picked.sin_len = sizeof(picked);
        picked.sin_family = AF_INET;
        socklen_t length = sizeof(picked);
        if (!holder || bind(holder.get(), (struct sockaddr *) &picked, length) != 0
            || getsockname(holder.get(), (struct sockaddr *) &picked, &length) != 0) {
            break;
        }
        addr->sin6_port = picked.sin_port;
        /* The holder keeps the port from other processes meanwhile. If it is in the way itself, it goes first. */
        if (bsd_bind_error(fd, addr) == 0) {
            return 0;
        }
        holder = {};
        if (bsd_bind_error(fd, addr) == 0) {
            return 0;
        }
    }
    addr->sin6_port = 0;
    return bsd_bind_error(fd, addr);
}
#endif

us_fd_t bsd_create_udp_socket(const char *host, int port, int options, int *error, int *dns_error) {
    bsd_winsock_ensure();
    bsd_addrinfo_ptr result;
    if (!bsd_lookup_bind_addresses(host, port, SOCK_DGRAM, &result, error, dns_error)) {
        return {};
    }

    us_fd_t listenFd;
    struct addrinfo *listenAddr = NULL;
    for (struct addrinfo *a = result.get(); a && !listenFd; a = a->ai_next) {
        if (a->ai_family == AF_INET6) {
            listenFd = us_fd_t{bsd_create_socket(a->ai_family, a->ai_socktype, a->ai_protocol, error)};
            listenAddr = a;
        }
    }

    for (struct addrinfo *a = result.get(); a && !listenFd; a = a->ai_next) {
        if (a->ai_family == AF_INET) {
            listenFd = us_fd_t{bsd_create_socket(a->ai_family, a->ai_socktype, a->ai_protocol, error)};
            listenAddr = a;
        }
    }

    if (!listenFd) {
        return {};
    }

    if (bsd_set_reuse(listenFd.get(), options) != 0) {
#ifdef _WIN32
        *error = WSAGetLastError();
#else
        *error = errno;
#endif
        return {};
    }

#ifdef IPV6_V6ONLY
    if (listenAddr->ai_family == AF_INET6) {
        int enabled = (options & LIBUS_SOCKET_IPV6_ONLY) != 0;
        if (setsockopt(listenFd.get(), IPPROTO_IPV6, IPV6_V6ONLY, &enabled, sizeof(enabled)) != 0) {
            *error = LIBUS_ERR;
            return {};
        }
    }
#endif

    bsd_apply_udp_recv_options(listenFd.get(), listenAddr->ai_family, options);

#ifdef __APPLE__
    if (port == 0 && listenAddr->ai_family == AF_INET6 && !(options & LIBUS_SOCKET_IPV6_ONLY)
        && IN6_IS_ADDR_UNSPECIFIED(&((struct sockaddr_in6 *) listenAddr->ai_addr)->sin6_addr)) {
        if (int bind_error = bsd_bind_dual_stack_to_free_port(listenFd.get(), (struct sockaddr_in6 *) listenAddr->ai_addr)) {
            *error = bind_error;
            return {};
        }
        return listenFd;
    }
#endif

    /* We bind here as well */
    if (bind(listenFd.get(), listenAddr->ai_addr, (socklen_t) listenAddr->ai_addrlen)) {
#ifdef _WIN32
        *error = WSAGetLastError();
#else
        *error = errno;
#endif
        return {};
    }

    return listenFd;
}

int bsd_connect_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd, const char *host, int port) {
    bsd_winsock_ensure();
    struct addrinfo hints;
    bsd_addrinfo_ptr result;
    memset(&hints, 0, sizeof(struct addrinfo));

    hints.ai_family = AF_UNSPEC;
    hints.ai_socktype = SOCK_DGRAM;

    char port_string[16];
    snprintf(port_string, 16, "%d", port);

    int gai_error = bsd_getaddrinfo(host, port_string, &hints, &result);

    if (gai_error != 0) {
        return gai_error;
    }

    for (struct addrinfo *rp = result.get(); rp != NULL; rp = rp->ai_next) {
        if (connect(fd, rp->ai_addr, rp->ai_addrlen) == 0) {
            return 0;
        }
    }

    return (int)LIBUS_SOCKET_ERROR;
}

int bsd_disconnect_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd) {
    struct sockaddr addr;
    memset(&addr, 0, sizeof(addr));
    addr.sa_family = AF_UNSPEC;
    #ifdef __APPLE__
    addr.sa_len = sizeof(addr);
    #endif

    int res = connect(fd, &addr, sizeof(addr));
    // EAFNOSUPPORT is harmless in this case - we just want to disconnect
    if (res == 0 ||
#ifdef _WIN32
    WSAGetLastError() == WSAEAFNOSUPPORT
#else
    errno == EAFNOSUPPORT
#endif
    ) {
        return 0;
    } else {
        return -1;
    }
}

/* Returns 0 if the connect succeeded or is in progress. Sets *connected to 1 only if connect() itself returned 0. */
static int bsd_do_connect_raw(LIBUS_SOCKET_DESCRIPTOR fd, struct sockaddr *addr, size_t namelen, int *connected)
{
    ssize_t injected = 0; int unused = 0;
    *connected = 0;
    if (US_FAULT_CHECK(US_FAULT_CONNECT, fd, injected, unused)) return errno;
    (void)injected; (void)unused;
#ifdef _WIN32
    while (1) {
        if (connect(fd, (struct sockaddr *)addr, namelen) == 0) {
            *connected = 1;
            return 0;
        }

        int err = WSAGetLastError();
        switch (err) {
            case WSAEINPROGRESS:
            case WSAEWOULDBLOCK:
            case WSAEALREADY: {
                return 0;
            }
            case WSAEINTR: {
                continue;
            }
            default: {
                return err;
            }
        }
    }


#else
    int r;
     do {
        errno = 0;
        r = connect(fd, (struct sockaddr *)addr, namelen);
    } while (IS_EINTR(r));

    // connect() can return -1 with an errno of 0.
    // the errno is the correct one in that case.
    if (r == -1 && errno != 0) {
        if (errno == EINPROGRESS) {
            return 0;
        }

        return errno;
    }

    *connected = r == 0;
    return 0;
#endif
}

#ifdef _WIN32

static int convert_null_addr(const struct sockaddr_storage *addr, struct sockaddr_storage* result) {
    // 1. check that all addrinfo results are 0.0.0.0 or ::
    if (addr->ss_family == AF_INET) {
        struct sockaddr_in *addr4 = (struct sockaddr_in *) addr;
        if (addr4->sin_addr.s_addr == htonl(INADDR_ANY)) {
            memcpy(result, addr, sizeof(struct sockaddr_in));
            ((struct sockaddr_in *) result)->sin_addr.s_addr = htonl(INADDR_LOOPBACK);
            return 1;
        }
    } else if (addr->ss_family == AF_INET6) {
        struct sockaddr_in6 *addr6 = (struct sockaddr_in6 *) addr;
        if (memcmp(&addr6->sin6_addr, &in6addr_any, sizeof(struct in6_addr)) == 0) {
            memcpy(result, addr, sizeof(struct sockaddr_in6));
            memcpy(&((struct sockaddr_in6 *) result)->sin6_addr, &in6addr_loopback, sizeof(struct in6_addr));
            return 1;
        }
    }
    return 0;
}

static int is_loopback(struct sockaddr_storage *sockaddr) {
    if (sockaddr->ss_family == AF_INET) {
        struct sockaddr_in *addr = (struct sockaddr_in *) sockaddr;
        return addr->sin_addr.s_addr == htonl(INADDR_LOOPBACK);
    } else if (sockaddr->ss_family == AF_INET6) {
        struct sockaddr_in6 *addr = (struct sockaddr_in6 *) sockaddr;
        return memcmp(&addr->sin6_addr, &in6addr_loopback, sizeof(struct in6_addr)) == 0;
    } else {
        return 0;
    }
}
#endif

us_fd_t bsd_create_connect_socket(struct sockaddr_storage *addr, struct sockaddr_storage *local_addr) {
    us_fd_t fd{bsd_create_socket(addr->ss_family, SOCK_STREAM, 0, NULL)};
    if (!fd) {
        return {};
    }

    /* Bind to the requested local address/port before connecting (the
     * `localAddress`/`localPort` connect options). A failure here - typically
     * EADDRINUSE or EADDRNOTAVAIL - fails the connect with that errno. */
    if (local_addr) {
#ifndef _WIN32
        /* Match libuv's uv__tcp_bind: set SO_REUSEADDR so binding the local
         * port succeeds when earlier connections on that port are still in
         * TIME_WAIT. Not set on Windows, where SO_REUSEADDR would allow
         * stealing a port that is actively in use (see libuv win/tcp.c). */
        int on = 1;
        setsockopt(fd.get(), SOL_SOCKET, SO_REUSEADDR, &on, sizeof(on));
#endif
        socklen_t local_len = local_addr->ss_family == AF_INET ? sizeof(struct sockaddr_in) : sizeof(struct sockaddr_in6);
        if (bind(fd.get(), (struct sockaddr *) local_addr, local_len)) {
            return {};
        }
    }

#ifdef _WIN32
    // On windows we can't connect to the null address directly.
    // To match POSIX behavior, we need to connect to localhost instead.
    struct sockaddr_storage converted;
    if (convert_null_addr(addr, &converted)) {
        addr = &converted;
    }

    // This sets the socket to fail quickly if no connection can be established to localhost,
    // instead of waiting for the default 2 seconds. This is necessary because we always try to connect
    // using IPv6 first, but it's possible that whatever we want to connect to is only listening on IPv4.
    // see https://github.com/libuv/libuv/blob/bf61390769068de603e6deec8e16623efcbe761a/src/win/tcp.c#L806
    TCP_INITIAL_RTO_PARAMETERS retransmit_ioctl;
    DWORD bytes;
    if (is_loopback(addr)) {
        memset(&retransmit_ioctl, 0, sizeof(retransmit_ioctl));
        retransmit_ioctl.Rtt = TCP_INITIAL_RTO_NO_SYN_RETRANSMISSIONS;
        retransmit_ioctl.MaxSynRetransmissions = TCP_INITIAL_RTO_NO_SYN_RETRANSMISSIONS;
        WSAIoctl(fd.get(),
                SIO_TCP_INITIAL_RTO,
                &retransmit_ioctl,
                sizeof(retransmit_ioctl),
                NULL,
                0,
                &bytes,
                NULL,
                NULL);
    }

#endif
    int connected;
    int rc = bsd_do_connect_raw(fd.get(), (struct sockaddr*) addr, addr->ss_family == AF_INET ? sizeof(struct sockaddr_in) : sizeof(struct sockaddr_in6), &connected);

    if (rc != 0) {
        return {};
    }
    return fd;
}

static us_fd_t internal_bsd_create_connect_socket_unix(struct sockaddr_un* server_address, const size_t addrlen, int *connected) {
    us_fd_t fd{bsd_create_socket(AF_UNIX, SOCK_STREAM, 0, NULL)};

    if (!fd) {
        return {};
    }

    int rc = bsd_do_connect_raw(fd.get(), (struct sockaddr *)server_address, addrlen, connected);
    if (rc != 0) {
        return {};
    }

    return fd;
}

us_fd_t bsd_create_connect_socket_unix(const char *server_path, size_t len, int *connected) {
    struct sockaddr_un server_address;
    size_t addrlen = 0;
    us_fd_t dirfd_workaround_for_unix_path_len;
    if (bsd_create_unix_socket_address(server_path, len, &dirfd_workaround_for_unix_path_len, &server_address, &addrlen)) {
        return {};
    }

#if defined(__APPLE__)
    if (dirfd_workaround_for_unix_path_len) {
        if (__pthread_fchdir(dirfd_workaround_for_unix_path_len.get()) != 0) {
            errno = ENAMETOOLONG;
            return {};
        }
    }
#endif

    us_fd_t fd = internal_bsd_create_connect_socket_unix(&server_address, addrlen, connected);

#if defined(__APPLE__)
    if (dirfd_workaround_for_unix_path_len) {
        us_keep_last_error_t keep;
        __pthread_fchdir(-1);
    }
#endif

    return fd;
}
