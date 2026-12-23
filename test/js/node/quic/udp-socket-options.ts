// Reads the options of this process's UDP sockets through libc.
import { dlopen, FFIType, ptr } from "bun:ffi";
import { isFreeBSD, isLinux, isWindows, libcPathForDlopen } from "harness";
import { readdirSync } from "node:fs";

/** `udpSocketFd` needs a /dev/fd that lists every descriptor. FreeBSD's lists 0, 1 and 2 unless fdescfs is mounted. */
export const noDevFd = isWindows || isFreeBSD;

export const [SOL_SOCKET, SO_TYPE, SO_SNDBUF, SO_RCVBUF, IP_TTL, IPV6_V6ONLY] = isLinux
  ? [1, 3, 7, 8, 2, 26]
  : [0xffff, 0x1008, 0x1001, 0x1002, 4, 27];
export const [AF_INET, SOCK_DGRAM, IPPROTO_IP, IPPROTO_IPV6] = [2, 2, 0, 41];

let lib: ReturnType<typeof openLibc> | undefined;
const openLibc = () =>
  dlopen(libcPathForDlopen(), {
    socket: { args: [FFIType.int, FFIType.int, FFIType.int], returns: FFIType.int },
    close: { args: [FFIType.int], returns: FFIType.int },
    getsockopt: { args: [FFIType.int, FFIType.int, FFIType.int, FFIType.ptr, FFIType.ptr], returns: FFIType.int },
    setsockopt: { args: [FFIType.int, FFIType.int, FFIType.int, FFIType.ptr, FFIType.u32], returns: FFIType.int },
    getsockname: { args: [FFIType.int, FFIType.ptr, FFIType.ptr], returns: FFIType.int },
  });
const libc = () => (lib ??= openLibc()).symbols;
process.on("exit", () => lib?.close());

/** What Bun.serve and fetch() ask for on an HTTP/3 socket: US_QUIC_RECV_BUFFER in quic.cpp. */
export const HTTP3_RECV_BUFFER = 1 << 20;

export function getsockopt(fd: number, level: number, option: number) {
  const value = new Int32Array(1);
  return libc().getsockopt(fd, level, option, ptr(value), ptr(new Uint32Array([4]))) === 0 ? value[0] : null;
}

// Finds this process's UDP socket bound to that port. An IPv6-only socket can get the port number that an IPv4 socket
// has, so pass the family when both can exist.
export function udpSocketFd({ family, port }: { family?: string; port: number }) {
  const sizeOfAddress = family === undefined ? undefined : family === "ipv6" ? 28 : 16;
  for (const fd of readdirSync("/dev/fd").map(Number)) {
    if (getsockopt(fd, SOL_SOCKET, SO_TYPE) !== SOCK_DGRAM) continue;
    const addr = new Uint8Array(128);
    const size = new Uint32Array([addr.length]);
    if (libc().getsockname(fd, ptr(addr), ptr(size)) !== 0) continue;
    if (sizeOfAddress !== undefined && size[0] !== sizeOfAddress) continue;
    // sin_port and sin6_port are both at offset 2, in network byte order.
    if (((addr[2] << 8) | addr[3]) === port) return fd;
  }
  throw new Error(`no ${family ?? ""} UDP socket is bound to port ${port}`);
}

// What SO_RCVBUF reports on a new UDP socket of this host, and on one whose buffer was raised to `raiseTo` if that is more.
// Linux clamps a request to net.core.rmem_max and reports twice the result.
export function receiveBufferSizes(raiseTo?: number) {
  const fd = libc().socket(AF_INET, SOCK_DGRAM, 0);
  if (fd < 0) throw new Error("socket() failed");
  try {
    const initial = getsockopt(fd, SOL_SOCKET, SO_RCVBUF)!;
    if (raiseTo !== undefined) libc().setsockopt(fd, SOL_SOCKET, SO_RCVBUF, ptr(new Int32Array([raiseTo])), 4);
    return { initial, raised: Math.max(initial, getsockopt(fd, SOL_SOCKET, SO_RCVBUF)!) };
  } finally {
    libc().close(fd);
  }
}
