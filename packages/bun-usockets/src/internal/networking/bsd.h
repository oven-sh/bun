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

#ifndef BSD_H
#define BSD_H
#pragma once

// top-most wrapper of bsd-like syscalls

// holds everything you need from the bsd/winsock interfaces, only included by internal libusockets.h
// here everything about the syscalls are inline-wrapped and included

#include "libusockets.h"

#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <winsock2.h>
#include <ws2tcpip.h>
#pragma comment(lib, "ws2_32.lib")
#define LIBUS_SOCKET_ERROR INVALID_SOCKET
#else /* POSIX */
#ifndef _GNU_SOURCE
#define _GNU_SOURCE
#endif
/* For socklen_t */
#include <sys/socket.h>
#include <netdb.h>
#define LIBUS_SOCKET_ERROR -1
#endif

#define LIBUS_UDP_MAX_SIZE (64 * 1024)

struct bsd_addr_t {
    struct sockaddr_storage mem;
    socklen_t len;
    char *ip;
    int ip_length;
    int port;
};

#define LIBUS_UDP_RECV_COUNT (LIBUS_RECV_BUFFER_LENGTH / LIBUS_UDP_MAX_SIZE)

#ifdef __cplusplus
extern "C" {
#endif

#ifdef __APPLE__
/*
 * Extended version for sendmsg_x() and recvmsg_x() calls
 */
struct mmsghdr {
    struct msghdr msg_hdr;
    size_t msg_len;	/* byte length of buffer in msg_iov */
};
/*
 * recvmsg_x() is a system call similar to recvmsg(2) to receive
 * several datagrams at once in the array of message headers "msgp".
 *
 * recvmsg_x() can be used only with protocols handlers that have been specially
 * modified to support sending and receiving several datagrams at once.
 *
 * The size of the array "msgp" is given by the argument "cnt".
 *
 * The "flags" arguments supports only the value MSG_DONTWAIT.
 *
 * Each member of "msgp" array is of type "struct msghdr_x".
 *
 * The "msg_iov" and "msg_iovlen" are input parameters that describe where to
 * store a datagram in a scatter gather locations of buffers -- see recvmsg(2).
 * On output the field "msg_datalen" gives the length of the received datagram.
 *
 * The field "msg_flags" must be set to zero on input. On output, "msg_flags"
 * may have MSG_TRUNC set to indicate the trailing portion of the datagram was
 * discarded because the datagram was larger than the buffer supplied.
 * recvmsg_x() returns as soon as a datagram is truncated.
 *
 * recvmsg_x() may return with less than "cnt" datagrams received based on
 * the low water mark and the amount of data pending in the socket buffer.
 *
 * recvmsg_x() returns the number of datagrams that have been received,
 * or -1 if an error occurred.
 *
 * NOTE: This a private system call, the API is subject to change.
 */
ssize_t recvmsg_x(int s, const struct mmsghdr *msgp, u_int cnt, int flags);

/*
 * sendmsg_x() is a system call similar to send(2) to send
 * several datagrams at once in the array of message headers "msgp".
 *
 * sendmsg_x() can be used only with protocols handlers that have been specially
 * modified to support sending and receiving several datagrams at once.
 *
 * The size of the array "msgp" is given by the argument "cnt".
 *
 * The "flags" arguments supports only the value MSG_DONTWAIT.
 *
 * Each member of "msgp" array is of type "struct msghdr_x".
 *
 * The "msg_iov" and "msg_iovlen" are input parameters that specify the
 * data to be sent in a scatter gather locations of buffers -- see sendmsg(2).
 *
 * sendmsg_x() fails with EMSGSIZE if the sum of the length of the datagrams
 * is greater than the high water mark.
 *
 * Address and ancillary data are not supported so the following fields
 * must be set to zero on input:
 *   "msg_name", "msg_namelen", "msg_control" and "msg_controllen".
 *
 * The field "msg_flags" and "msg_datalen" must be set to zero on input.
 *
 * sendmsg_x() returns the number of datagrams that have been sent,
 * or -1 if an error occurred.
 *
 * NOTE: This a private system call, the API is subject to change.
 */
ssize_t sendmsg_x(int s, const struct mmsghdr *msgp, u_int cnt, int flags);
#endif

struct udp_recvbuf {
#if defined(_WIN32)
    char *buf;
    size_t buflen;
    size_t recvlen[LIBUS_UDP_RECV_COUNT];
    struct sockaddr_storage addr[LIBUS_UDP_RECV_COUNT];
#else
    struct mmsghdr msgvec[LIBUS_UDP_RECV_COUNT];
    struct iovec iov[LIBUS_UDP_RECV_COUNT];
    struct sockaddr_storage addr[LIBUS_UDP_RECV_COUNT];
    char control[LIBUS_UDP_RECV_COUNT][256];
#endif
};

struct udp_sendbuf {
#ifdef _WIN32
    const struct us_udp_datagram_t *datagrams;
    int num;
#else
    unsigned int has_empty : 1;
    unsigned int has_addresses : 1;
    unsigned int num;
    struct mmsghdr msgvec[];
#endif
};

int bsd_sendmmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct udp_sendbuf* sendbuf, int flags);
int bsd_recvmmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct udp_recvbuf *recvbuf, int flags, int max_packets);
void bsd_udp_setup_recvbuf(struct udp_recvbuf *recvbuf, void *databuf, size_t databuflen);
int bsd_udp_setup_sendbuf(struct udp_sendbuf *buf, size_t bufsize, const struct us_udp_datagram_t *datagrams, int num);
int bsd_udp_packet_buffer_payload_length(struct udp_recvbuf *msgvec, int index);
char *bsd_udp_packet_buffer_payload(struct udp_recvbuf *msgvec, int index);
char *bsd_udp_packet_buffer_peer(struct udp_recvbuf *msgvec, int index);
int bsd_udp_packet_buffer_truncated(struct udp_recvbuf *msgvec, int index);

LIBUS_SOCKET_DESCRIPTOR apple_no_sigpipe(LIBUS_SOCKET_DESCRIPTOR fd);
LIBUS_SOCKET_DESCRIPTOR bsd_set_nonblocking(LIBUS_SOCKET_DESCRIPTOR fd);
void bsd_socket_nodelay(LIBUS_SOCKET_DESCRIPTOR fd, int enabled);
int bsd_set_defer_accept(LIBUS_SOCKET_DESCRIPTOR listenFd);
int bsd_socket_broadcast(LIBUS_SOCKET_DESCRIPTOR fd, int enabled);
int bsd_socket_ttl_unicast(LIBUS_SOCKET_DESCRIPTOR fd, int ttl);
int bsd_socket_ttl_multicast(LIBUS_SOCKET_DESCRIPTOR fd, int ttl);
int bsd_socket_multicast_loopback(LIBUS_SOCKET_DESCRIPTOR fd, int enabled);
int bsd_socket_multicast_interface(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *addr);
int bsd_socket_set_membership(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *addr, const struct sockaddr_storage *iface, int drop);
int bsd_socket_set_source_specific_membership(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr_storage *source, const struct sockaddr_storage *group, const struct sockaddr_storage *iface, int drop);
int bsd_socket_keepalive(LIBUS_SOCKET_DESCRIPTOR fd, int on, unsigned int delay);
/* TCP_KEEPINTVL in seconds and TCP_KEEPCNT. 0 leaves one as it is. Returns 0 on success. */
int bsd_socket_keepalive_probes(LIBUS_SOCKET_DESCRIPTOR fd, unsigned int interval, unsigned int count);
/* IP type-of-service (IPv4 IP_TOS / IPv6 IPV6_TCLASS). set returns 0 or a
 * negative platform errno; get returns the value (>= 0) or a negative errno. */
int bsd_socket_set_tos(LIBUS_SOCKET_DESCRIPTOR fd, int tos);
int bsd_socket_get_tos(LIBUS_SOCKET_DESCRIPTOR fd);
/* SO_RCVBUF (is_recv) / SO_SNDBUF. size == 0 reads the current value, non-zero
 * sets it (without re-reading, like libuv). On success returns 0 and writes the
 * resulting value to *out; on failure returns the setsockopt/getsockopt result
 * with the error left in errno (WSAGetLastError on Windows). */
int bsd_socket_buffer_size(LIBUS_SOCKET_DESCRIPTOR fd, int is_recv, int size, int *out);
/* See us_socket_delivered_bytes. */
int bsd_socket_delivered_bytes(LIBUS_SOCKET_DESCRIPTOR fd, uint64_t *bytes);
/* Returns 0, or -1 with EINVAL for a socket that isn't of `type`. */
int bsd_check_socket_type(LIBUS_SOCKET_DESCRIPTOR fd, int type);
int bsd_prepare_adopted_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd);
int bsd_set_reuseaddr(LIBUS_SOCKET_DESCRIPTOR fd);
int bsd_bind_udp_fd(LIBUS_SOCKET_DESCRIPTOR fd, const struct sockaddr *addr, int addrlen, int flags);
void bsd_socket_flush(LIBUS_SOCKET_DESCRIPTOR fd);
LIBUS_SOCKET_DESCRIPTOR bsd_create_socket(int domain, int type, int protocol, int *err);

LIBUS_SOCKET_DESCRIPTOR bsd_set_nonblocking(LIBUS_SOCKET_DESCRIPTOR fd);
void bsd_close_socket(LIBUS_SOCKET_DESCRIPTOR fd);
void bsd_shutdown_socket(LIBUS_SOCKET_DESCRIPTOR fd);
void bsd_shutdown_socket_read(LIBUS_SOCKET_DESCRIPTOR fd);

void internal_finalize_bsd_addr(struct bsd_addr_t *addr);

int bsd_local_addr(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr);
int bsd_remote_addr(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr);

char *bsd_addr_get_ip(struct bsd_addr_t *addr);
int bsd_addr_get_ip_length(struct bsd_addr_t *addr);

int bsd_addr_get_port(struct bsd_addr_t *addr);

// called by dispatch_ready_poll. shared: another process can accept on fd too.
LIBUS_SOCKET_DESCRIPTOR bsd_accept_socket(LIBUS_SOCKET_DESCRIPTOR fd, struct bsd_addr_t *addr, int shared);

ssize_t bsd_recv(LIBUS_SOCKET_DESCRIPTOR fd, void *buf, int length, int flags);
/* One of the LIBUS_QUEUED_INPUT_* codes. Peeks, so it consumes nothing and the
 * next readable event still reports whatever it found. */
int bsd_queued_input(LIBUS_SOCKET_DESCRIPTOR fd);
/* Whether the peer has not acknowledged all that was sent. Windows can't tell, and says no. */
int bsd_has_undelivered_output(LIBUS_SOCKET_DESCRIPTOR fd);
/* How many connections wait for accept(), or -1 where that is unknown. */
int bsd_accept_queue_length(LIBUS_SOCKET_DESCRIPTOR fd);
/* Whether the peer's FIN has arrived, also behind input that is still unread. */
int bsd_peer_ended(LIBUS_SOCKET_DESCRIPTOR fd);
#if !defined(_WIN32)
ssize_t bsd_recvmsg(LIBUS_SOCKET_DESCRIPTOR fd, struct msghdr *msg, int flags);
#endif
ssize_t bsd_send(LIBUS_SOCKET_DESCRIPTOR fd, const char *buf, int length);
#if !defined(_WIN32)
ssize_t bsd_sendmsg(LIBUS_SOCKET_DESCRIPTOR fd, const struct msghdr *msg, int flags);
#endif
struct us_iovec_t;
ssize_t bsd_writev(LIBUS_SOCKET_DESCRIPTOR fd, const struct us_iovec_t *iov, int count);
ssize_t bsd_write2(LIBUS_SOCKET_DESCRIPTOR fd, const char *header, int header_length, const char *payload, int payload_length);
int bsd_would_block();
int bsd_send_is_transient_error();

/* Binds without listening: node:cluster's primary binds the path its workers listen on. */
LIBUS_SOCKET_DESCRIPTOR bsd_create_bound_socket_unix(const char *path, size_t pathlen, int* error);

int bsd_connect_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd, const char *host, int port);
int bsd_disconnect_udp_socket(LIBUS_SOCKET_DESCRIPTOR fd);

int bsd_socket_export(LIBUS_SOCKET_DESCRIPTOR fd, unsigned int target_pid, void *info_out);
LIBUS_SOCKET_DESCRIPTOR bsd_socket_import(void *info, int *err);
int bsd_socket_is_listening(LIBUS_SOCKET_DESCRIPTOR fd);
void bsd_socket_listen_before_export(LIBUS_SOCKET_DESCRIPTOR fd);

LIBUS_SOCKET_DESCRIPTOR bsd_create_bound_socket(const char *host, int port, int options, int is_shared, int *out_port, int *error);

#ifdef __cplusplus
}

#include <errno.h>
#include <utility>

/* Cleaning up after a failure must not replace the error that the caller is about to read. */
struct us_keep_last_error_t {
    int saved_errno = errno;
#ifdef _WIN32
    int saved_wsa_error = WSAGetLastError();
#endif
    ~us_keep_last_error_t() {
        errno = saved_errno;
#ifdef _WIN32
        WSASetLastError(saved_wsa_error);
#endif
    }
};

class [[clang::trivial_abi, nodiscard]] us_fd_t {
    LIBUS_SOCKET_DESCRIPTOR fd = LIBUS_SOCKET_ERROR;

public:
    us_fd_t() = default;
    explicit us_fd_t(LIBUS_SOCKET_DESCRIPTOR fd) : fd(fd) {}
    us_fd_t(us_fd_t &&other) : fd(other.release()) {}
    us_fd_t &operator=(us_fd_t other) {
        std::swap(fd, other.fd);
        return *this;
    }
    ~us_fd_t() {
        if (*this) {
            us_keep_last_error_t keep;
            bsd_close_socket(fd);
        }
    }

    explicit operator bool() const { return fd != LIBUS_SOCKET_ERROR; }
    LIBUS_SOCKET_DESCRIPTOR get() const { return fd; }
    LIBUS_SOCKET_DESCRIPTOR release() { return std::exchange(fd, LIBUS_SOCKET_ERROR); }
};

// listen both on ipv6 and ipv4
us_fd_t bsd_create_listen_socket(const char *host, int port, int options, int* error, int* dns_error);

us_fd_t bsd_create_listen_socket_unix(const char *path, size_t pathlen, int* error);

/* Creates an UDP socket bound to the hostname and port. See us_socket_group_listen for the out-params. */
us_fd_t bsd_create_udp_socket(const char *host, int port, int options, int *error, int *dns_error);

us_fd_t bsd_create_connect_socket(struct sockaddr_storage *addr, struct sockaddr_storage *local_addr, us_fd_t bound = {});

/* Sets *connected to 1 if connect() itself returned 0, so the connection is already established. */
us_fd_t bsd_create_connect_socket_unix(const char *server_path, size_t pathlen, int *connected, us_fd_t bound = {});
#endif

#ifndef MSG_DONTWAIT
#define MSG_DONTWAIT 0
#endif

#endif // BSD_H
