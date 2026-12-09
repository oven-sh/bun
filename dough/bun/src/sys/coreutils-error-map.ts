"use on demand";
import { bytesOf } from "../../rust/bytes.ts";
import { pinned } from "../../rust/vec.ts";
import { addressOfBytes } from "dough";
import { getByName } from "../bun-core/comptime-string-map.ts";
import { SystemErrno, strFromSystemErrno } from "../errno/linux-errno.ts";
import { LazyLock } from "../model/std/sync/lazy-lock.ts";

/**
 * This map is derived off of what coreutils uses in printing errors. This is
 * equivalent to `strerror`, but as strings with constant lifetime.
 */
export const COREUTILS_ERROR_MAP: Pinned<LazyLock<Lasting<string[]>, Lasting<string[]> | null, Lasting<string[]>>> = pinned(
  new LazyLock<Lasting<string[]>, Lasting<string[]> | null, Lasting<string[]>>(null, () => {
    const x = getByName(strFromSystemErrno(SystemErrno.SUCCESS)) ?? UNKNOWN;
    const x2 = getByName(strFromSystemErrno(SystemErrno.EPERM)) ?? UNKNOWN;
    const x3 = getByName(strFromSystemErrno(SystemErrno.ENOENT)) ?? UNKNOWN;
    const x4 = getByName(strFromSystemErrno(SystemErrno.ESRCH)) ?? UNKNOWN;
    const x5 = getByName(strFromSystemErrno(SystemErrno.EINTR)) ?? UNKNOWN;
    const x6 = getByName(strFromSystemErrno(SystemErrno.EIO)) ?? UNKNOWN;
    const x7 = getByName(strFromSystemErrno(SystemErrno.ENXIO)) ?? UNKNOWN;
    const x8 = getByName(strFromSystemErrno(SystemErrno.E2BIG)) ?? UNKNOWN;
    const x9 = getByName(strFromSystemErrno(SystemErrno.ENOEXEC)) ?? UNKNOWN;
    const x10 = getByName(strFromSystemErrno(SystemErrno.EBADF)) ?? UNKNOWN;
    const x11 = getByName(strFromSystemErrno(SystemErrno.ECHILD)) ?? UNKNOWN;
    const x12 = getByName(strFromSystemErrno(SystemErrno.EAGAIN)) ?? UNKNOWN;
    const x13 = getByName(strFromSystemErrno(SystemErrno.ENOMEM)) ?? UNKNOWN;
    const x14 = getByName(strFromSystemErrno(SystemErrno.EACCES)) ?? UNKNOWN;
    const x15 = getByName(strFromSystemErrno(SystemErrno.EFAULT)) ?? UNKNOWN;
    const x16 = getByName(strFromSystemErrno(SystemErrno.ENOTBLK)) ?? UNKNOWN;
    const x17 = getByName(strFromSystemErrno(SystemErrno.EBUSY)) ?? UNKNOWN;
    const x18 = getByName(strFromSystemErrno(SystemErrno.EEXIST)) ?? UNKNOWN;
    const x19 = getByName(strFromSystemErrno(SystemErrno.EXDEV)) ?? UNKNOWN;
    const x20 = getByName(strFromSystemErrno(SystemErrno.ENODEV)) ?? UNKNOWN;
    const x21 = getByName(strFromSystemErrno(SystemErrno.ENOTDIR)) ?? UNKNOWN;
    const x22 = getByName(strFromSystemErrno(SystemErrno.EISDIR)) ?? UNKNOWN;
    const x23 = getByName(strFromSystemErrno(SystemErrno.EINVAL)) ?? UNKNOWN;
    const x24 = getByName(strFromSystemErrno(SystemErrno.ENFILE)) ?? UNKNOWN;
    const x25 = getByName(strFromSystemErrno(SystemErrno.EMFILE)) ?? UNKNOWN;
    const x26 = getByName(strFromSystemErrno(SystemErrno.ENOTTY)) ?? UNKNOWN;
    const x27 = getByName(strFromSystemErrno(SystemErrno.ETXTBSY)) ?? UNKNOWN;
    const x28 = getByName(strFromSystemErrno(SystemErrno.EFBIG)) ?? UNKNOWN;
    const x29 = getByName(strFromSystemErrno(SystemErrno.ENOSPC)) ?? UNKNOWN;
    const x30 = getByName(strFromSystemErrno(SystemErrno.ESPIPE)) ?? UNKNOWN;
    const x31 = getByName(strFromSystemErrno(SystemErrno.EROFS)) ?? UNKNOWN;
    const x32 = getByName(strFromSystemErrno(SystemErrno.EMLINK)) ?? UNKNOWN;
    const x33 = getByName(strFromSystemErrno(SystemErrno.EPIPE)) ?? UNKNOWN;
    const x34 = getByName(strFromSystemErrno(SystemErrno.EDOM)) ?? UNKNOWN;
    const x35 = getByName(strFromSystemErrno(SystemErrno.ERANGE)) ?? UNKNOWN;
    const x36 = getByName(strFromSystemErrno(SystemErrno.EDEADLK)) ?? UNKNOWN;
    const x37 = getByName(strFromSystemErrno(SystemErrno.ENAMETOOLONG)) ?? UNKNOWN;
    const x38 = getByName(strFromSystemErrno(SystemErrno.ENOLCK)) ?? UNKNOWN;
    const x39 = getByName(strFromSystemErrno(SystemErrno.ENOSYS)) ?? UNKNOWN;
    const x40 = getByName(strFromSystemErrno(SystemErrno.ENOTEMPTY)) ?? UNKNOWN;
    const x41 = getByName(strFromSystemErrno(SystemErrno.ELOOP)) ?? UNKNOWN;
    const x42 = getByName(strFromSystemErrno(SystemErrno.EWOULDBLOCK)) ?? UNKNOWN;
    const x43 = getByName(strFromSystemErrno(SystemErrno.ENOMSG)) ?? UNKNOWN;
    const x44 = getByName(strFromSystemErrno(SystemErrno.EIDRM)) ?? UNKNOWN;
    const x45 = getByName(strFromSystemErrno(SystemErrno.ECHRNG)) ?? UNKNOWN;
    const x46 = getByName(strFromSystemErrno(SystemErrno.EL2NSYNC)) ?? UNKNOWN;
    const x47 = getByName(strFromSystemErrno(SystemErrno.EL3HLT)) ?? UNKNOWN;
    const x48 = getByName(strFromSystemErrno(SystemErrno.EL3RST)) ?? UNKNOWN;
    const x49 = getByName(strFromSystemErrno(SystemErrno.ELNRNG)) ?? UNKNOWN;
    const x50 = getByName(strFromSystemErrno(SystemErrno.EUNATCH)) ?? UNKNOWN;
    const x51 = getByName(strFromSystemErrno(SystemErrno.ENOCSI)) ?? UNKNOWN;
    const x52 = getByName(strFromSystemErrno(SystemErrno.EL2HLT)) ?? UNKNOWN;
    const x53 = getByName(strFromSystemErrno(SystemErrno.EBADE)) ?? UNKNOWN;
    const x54 = getByName(strFromSystemErrno(SystemErrno.EBADR)) ?? UNKNOWN;
    const x55 = getByName(strFromSystemErrno(SystemErrno.EXFULL)) ?? UNKNOWN;
    const x56 = getByName(strFromSystemErrno(SystemErrno.ENOANO)) ?? UNKNOWN;
    const x57 = getByName(strFromSystemErrno(SystemErrno.EBADRQC)) ?? UNKNOWN;
    const x58 = getByName(strFromSystemErrno(SystemErrno.EBADSLT)) ?? UNKNOWN;
    const x59 = getByName(strFromSystemErrno(SystemErrno.EDEADLOCK)) ?? UNKNOWN;
    const x60 = getByName(strFromSystemErrno(SystemErrno.EBFONT)) ?? UNKNOWN;
    const x61 = getByName(strFromSystemErrno(SystemErrno.ENOSTR)) ?? UNKNOWN;
    const x62 = getByName(strFromSystemErrno(SystemErrno.ENODATA)) ?? UNKNOWN;
    const x63 = getByName(strFromSystemErrno(SystemErrno.ETIME)) ?? UNKNOWN;
    const x64 = getByName(strFromSystemErrno(SystemErrno.ENOSR)) ?? UNKNOWN;
    const x65 = getByName(strFromSystemErrno(SystemErrno.ENONET)) ?? UNKNOWN;
    const x66 = getByName(strFromSystemErrno(SystemErrno.ENOPKG)) ?? UNKNOWN;
    const x67 = getByName(strFromSystemErrno(SystemErrno.EREMOTE)) ?? UNKNOWN;
    const x68 = getByName(strFromSystemErrno(SystemErrno.ENOLINK)) ?? UNKNOWN;
    const x69 = getByName(strFromSystemErrno(SystemErrno.EADV)) ?? UNKNOWN;
    const x70 = getByName(strFromSystemErrno(SystemErrno.ESRMNT)) ?? UNKNOWN;
    const x71 = getByName(strFromSystemErrno(SystemErrno.ECOMM)) ?? UNKNOWN;
    const x72 = getByName(strFromSystemErrno(SystemErrno.EPROTO)) ?? UNKNOWN;
    const x73 = getByName(strFromSystemErrno(SystemErrno.EMULTIHOP)) ?? UNKNOWN;
    const x74 = getByName(strFromSystemErrno(SystemErrno.EDOTDOT)) ?? UNKNOWN;
    const x75 = getByName(strFromSystemErrno(SystemErrno.EBADMSG)) ?? UNKNOWN;
    const x76 = getByName(strFromSystemErrno(SystemErrno.EOVERFLOW)) ?? UNKNOWN;
    const x77 = getByName(strFromSystemErrno(SystemErrno.ENOTUNIQ)) ?? UNKNOWN;
    const x78 = getByName(strFromSystemErrno(SystemErrno.EBADFD)) ?? UNKNOWN;
    const x79 = getByName(strFromSystemErrno(SystemErrno.EREMCHG)) ?? UNKNOWN;
    const x80 = getByName(strFromSystemErrno(SystemErrno.ELIBACC)) ?? UNKNOWN;
    const x81 = getByName(strFromSystemErrno(SystemErrno.ELIBBAD)) ?? UNKNOWN;
    const x82 = getByName(strFromSystemErrno(SystemErrno.ELIBSCN)) ?? UNKNOWN;
    const x83 = getByName(strFromSystemErrno(SystemErrno.ELIBMAX)) ?? UNKNOWN;
    const x84 = getByName(strFromSystemErrno(SystemErrno.ELIBEXEC)) ?? UNKNOWN;
    const x85 = getByName(strFromSystemErrno(SystemErrno.EILSEQ)) ?? UNKNOWN;
    const x86 = getByName(strFromSystemErrno(SystemErrno.ERESTART)) ?? UNKNOWN;
    const x87 = getByName(strFromSystemErrno(SystemErrno.ESTRPIPE)) ?? UNKNOWN;
    const x88 = getByName(strFromSystemErrno(SystemErrno.EUSERS)) ?? UNKNOWN;
    const x89 = getByName(strFromSystemErrno(SystemErrno.ENOTSOCK)) ?? UNKNOWN;
    const x90 = getByName(strFromSystemErrno(SystemErrno.EDESTADDRREQ)) ?? UNKNOWN;
    const x91 = getByName(strFromSystemErrno(SystemErrno.EMSGSIZE)) ?? UNKNOWN;
    const x92 = getByName(strFromSystemErrno(SystemErrno.EPROTOTYPE)) ?? UNKNOWN;
    const x93 = getByName(strFromSystemErrno(SystemErrno.ENOPROTOOPT)) ?? UNKNOWN;
    const x94 = getByName(strFromSystemErrno(SystemErrno.EPROTONOSUPPORT)) ?? UNKNOWN;
    const x95 = getByName(strFromSystemErrno(SystemErrno.ESOCKTNOSUPPORT)) ?? UNKNOWN;
    const x96 = getByName(strFromSystemErrno(SystemErrno.ENOTSUP)) ?? UNKNOWN;
    const x97 = getByName(strFromSystemErrno(SystemErrno.EPFNOSUPPORT)) ?? UNKNOWN;
    const x98 = getByName(strFromSystemErrno(SystemErrno.EAFNOSUPPORT)) ?? UNKNOWN;
    const x99 = getByName(strFromSystemErrno(SystemErrno.EADDRINUSE)) ?? UNKNOWN;
    const x100 = getByName(strFromSystemErrno(SystemErrno.EADDRNOTAVAIL)) ?? UNKNOWN;
    const x101 = getByName(strFromSystemErrno(SystemErrno.ENETDOWN)) ?? UNKNOWN;
    const x102 = getByName(strFromSystemErrno(SystemErrno.ENETUNREACH)) ?? UNKNOWN;
    const x103 = getByName(strFromSystemErrno(SystemErrno.ENETRESET)) ?? UNKNOWN;
    const x104 = getByName(strFromSystemErrno(SystemErrno.ECONNABORTED)) ?? UNKNOWN;
    const x105 = getByName(strFromSystemErrno(SystemErrno.ECONNRESET)) ?? UNKNOWN;
    const x106 = getByName(strFromSystemErrno(SystemErrno.ENOBUFS)) ?? UNKNOWN;
    const x107 = getByName(strFromSystemErrno(SystemErrno.EISCONN)) ?? UNKNOWN;
    const x108 = getByName(strFromSystemErrno(SystemErrno.ENOTCONN)) ?? UNKNOWN;
    const x109 = getByName(strFromSystemErrno(SystemErrno.ESHUTDOWN)) ?? UNKNOWN;
    const x110 = getByName(strFromSystemErrno(SystemErrno.ETOOMANYREFS)) ?? UNKNOWN;
    const x111 = getByName(strFromSystemErrno(SystemErrno.ETIMEDOUT)) ?? UNKNOWN;
    const x112 = getByName(strFromSystemErrno(SystemErrno.ECONNREFUSED)) ?? UNKNOWN;
    const x113 = getByName(strFromSystemErrno(SystemErrno.EHOSTDOWN)) ?? UNKNOWN;
    const x114 = getByName(strFromSystemErrno(SystemErrno.EHOSTUNREACH)) ?? UNKNOWN;
    const x115 = getByName(strFromSystemErrno(SystemErrno.EALREADY)) ?? UNKNOWN;
    const x116 = getByName(strFromSystemErrno(SystemErrno.EINPROGRESS)) ?? UNKNOWN;
    const x117 = getByName(strFromSystemErrno(SystemErrno.ESTALE)) ?? UNKNOWN;
    const x118 = getByName(strFromSystemErrno(SystemErrno.EUCLEAN)) ?? UNKNOWN;
    const x119 = getByName(strFromSystemErrno(SystemErrno.ENOTNAM)) ?? UNKNOWN;
    const x120 = getByName(strFromSystemErrno(SystemErrno.ENAVAIL)) ?? UNKNOWN;
    const x121 = getByName(strFromSystemErrno(SystemErrno.EISNAM)) ?? UNKNOWN;
    const x122 = getByName(strFromSystemErrno(SystemErrno.EREMOTEIO)) ?? UNKNOWN;
    const x123 = getByName(strFromSystemErrno(SystemErrno.EDQUOT)) ?? UNKNOWN;
    const x124 = getByName(strFromSystemErrno(SystemErrno.ENOMEDIUM)) ?? UNKNOWN;
    const x125 = getByName(strFromSystemErrno(SystemErrno.EMEDIUMTYPE)) ?? UNKNOWN;
    const x126 = getByName(strFromSystemErrno(SystemErrno.ECANCELED)) ?? UNKNOWN;
    const x127 = getByName(strFromSystemErrno(SystemErrno.ENOKEY)) ?? UNKNOWN;
    const x128 = getByName(strFromSystemErrno(SystemErrno.EKEYEXPIRED)) ?? UNKNOWN;
    const x129 = getByName(strFromSystemErrno(SystemErrno.EKEYREVOKED)) ?? UNKNOWN;
    const x130 = getByName(strFromSystemErrno(SystemErrno.EKEYREJECTED)) ?? UNKNOWN;
    const x131 = getByName(strFromSystemErrno(SystemErrno.EOWNERDEAD)) ?? UNKNOWN;
    const x132 = getByName(strFromSystemErrno(SystemErrno.ENOTRECOVERABLE)) ?? UNKNOWN;
    const x133 = getByName(strFromSystemErrno(SystemErrno.ERFKILL)) ?? UNKNOWN;
    const x134 = getByName(strFromSystemErrno(SystemErrno.EHWPOISON)) ?? UNKNOWN;
    const x135 = getByName(strFromSystemErrno(SystemErrno.EUNKNOWN)) ?? UNKNOWN;
    const map: Lasting<string[]> = [
      x,
      x2,
      x3,
      x4,
      x5,
      x6,
      x7,
      x8,
      x9,
      x10,
      x11,
      x12,
      x13,
      x14,
      x15,
      x16,
      x17,
      x18,
      x19,
      x20,
      x21,
      x22,
      x23,
      x24,
      x25,
      x26,
      x27,
      x28,
      x29,
      x30,
      x31,
      x32,
      x33,
      x34,
      x35,
      x36,
      x37,
      x38,
      x39,
      x40,
      x41,
      x42,
      x43,
      x44,
      x45,
      x46,
      x47,
      x48,
      x49,
      x50,
      x51,
      x52,
      x53,
      x54,
      x55,
      x56,
      x57,
      x58,
      x59,
      x60,
      x61,
      x62,
      x63,
      x64,
      x65,
      x66,
      x67,
      x68,
      x69,
      x70,
      x71,
      x72,
      x73,
      x74,
      x75,
      x76,
      x77,
      x78,
      x79,
      x80,
      x81,
      x82,
      x83,
      x84,
      x85,
      x86,
      x87,
      x88,
      x89,
      x90,
      x91,
      x92,
      x93,
      x94,
      x95,
      x96,
      x97,
      x98,
      x99,
      x100,
      x101,
      x102,
      x103,
      x104,
      x105,
      x106,
      x107,
      x108,
      x109,
      x110,
      x111,
      x112,
      x113,
      x114,
      x115,
      x116,
      x117,
      x118,
      x119,
      x120,
      x121,
      x122,
      x123,
      x124,
      x125,
      x126,
      x127,
      x128,
      x129,
      x130,
      x131,
      x132,
      x133,
      x134,
      x135,
    ];
    return map.slice();
  }),
);

/**
 * Sentinel default for errnos with no coreutils label. Stored by pointer
 * identity in `COREUTILS_ERROR_MAP` so `get()` can distinguish "unmapped"
 * from a real entry.
 */
const UNKNOWN: string = "unknown error";

/**
 * The
 * `EnumMap` is total, so we treat the `UNKNOWN` sentinel as `null` so callers
 * can fall through (they format `"unknown error {errno}"`).
 */
export function coreutilsErrorMapGet(errno: SystemErrno): string | null {
  "use inline";
  const s = COREUTILS_ERROR_MAP.deref_2()[errno];
  if (addressOfBytes(bytesOf(s)) === addressOfBytes(bytesOf(UNKNOWN))) return null;
  return s;
}
