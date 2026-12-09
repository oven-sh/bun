"use on demand";
import { filled } from "../../rust/vec.ts";

/** This map is derived off of uv.h's definitions, and is what Node.js uses in printing errors. */
export const LIBUV_ERROR_MAP: Lasting<string[]> = buildLibuvErrorMap();

function buildLibuvErrorMap(): Lasting<string[]> {
  // Indexing relies on `SystemErrno`'s dense `0..N` discriminants matching the `enum_map::Enum`
  // declaration-order index for every variant referenced below (true on all four targets — see
  // `bun_errno::*_errno`).
  const arr = filled(135, "unknown error");
  arr[7 + 0] = "argument list too long";
  arr[13 + 0] = "permission denied";
  arr[98 + 0] = "address already in use";
  arr[99 + 0] = "address not available";
  arr[97 + 0] = "address family not supported";
  arr[11 + 0] = "resource temporarily unavailable";
  arr[114 + 0] = "connection already in progress";
  arr[9 + 0] = "bad file descriptor";
  arr[16 + 0] = "resource busy or locked";
  arr[125 + 0] = "operation canceled";
  arr[103 + 0] = "software caused connection abort";
  arr[111 + 0] = "connection refused";
  arr[104 + 0] = "connection reset by peer";
  arr[89 + 0] = "destination address required";
  arr[17 + 0] = "file already exists";
  arr[14 + 0] = "bad address in system call argument";
  arr[27 + 0] = "file too large";
  arr[113 + 0] = "host is unreachable";
  arr[4 + 0] = "interrupted system call";
  arr[22 + 0] = "invalid argument";
  arr[5 + 0] = "i/o error";
  arr[106 + 0] = "socket is already connected";
  arr[21 + 0] = "illegal operation on a directory";
  arr[40 + 0] = "too many symbolic links encountered";
  arr[24 + 0] = "too many open files";
  arr[90 + 0] = "message too long";
  arr[36 + 0] = "name too long";
  arr[100 + 0] = "network is down";
  arr[101 + 0] = "network is unreachable";
  arr[23 + 0] = "file table overflow";
  arr[105 + 0] = "no buffer space available";
  arr[19 + 0] = "no such device";
  arr[2 + 0] = "no such file or directory";
  arr[12 + 0] = "not enough memory";
  arr[64 + 0] = "machine is not on the network";
  arr[92 + 0] = "protocol not available";
  arr[28 + 0] = "no space left on device";
  arr[38 + 0] = "function not implemented";
  arr[107 + 0] = "socket is not connected";
  arr[20 + 0] = "not a directory";
  arr[39 + 0] = "directory not empty";
  arr[88 + 0] = "socket operation on non-socket";
  // FreeBSD has no real `ENOTSUP` variant (it aliases `EOPNOTSUPP` via an associated const).
  arr[95 + 0] = "operation not supported on socket";
  arr[75 + 0] = "value too large for defined data type";
  arr[1 + 0] = "operation not permitted";
  arr[32 + 0] = "broken pipe";
  arr[71 + 0] = "protocol error";
  arr[93 + 0] = "protocol not supported";
  arr[91 + 0] = "protocol wrong type for socket";
  arr[34 + 0] = "result too large";
  arr[30 + 0] = "read-only file system";
  arr[108 + 0] = "cannot send after transport endpoint shutdown";
  arr[29 + 0] = "invalid seek";
  arr[3 + 0] = "no such process";
  arr[110 + 0] = "connection timed out";
  arr[26 + 0] = "text file is busy";
  arr[18 + 0] = "cross-device link not permitted";
  arr[6 + 0] = "no such device or address";
  arr[31 + 0] = "too many links";
  arr[112 + 0] = "host is down";
  arr[121 + 0] = "remote I/O error";
  arr[25 + 0] = "inappropriate ioctl for device";
  arr[84 + 0] = "illegal byte sequence";
  arr[94 + 0] = "socket type not supported";
  arr[61 + 0] = "no data available";
  arr[49 + 0] = "protocol driver not attached";
  return arr.slice();
}
