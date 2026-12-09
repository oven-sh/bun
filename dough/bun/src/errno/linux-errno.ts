"use on demand";
import { Formatter } from "../../rust/formatting.ts";
import { int } from "dough";
import { lastError } from "./index.ts";

const FMT_TABLE_3: Inline<Lasting<usize[]>, 135> = [
  0, 8, 14, 21, 27, 33, 37, 43, 49, 57, 63, 70, 77, 84, 91, 98, 106, 112, 119, 125, 132, 140, 147, 154, 161, 168, 175, 183, 189, 196, 203,
  209, 216, 222, 227, 234, 242, 255, 262, 269, 279, 285, 297, 304, 310, 317, 326, 333, 340, 347, 355, 362, 369, 375, 381, 388, 395, 403,
  411, 421, 428, 435, 443, 449, 455, 462, 469, 477, 485, 490, 497, 503, 510, 520, 528, 536, 546, 555, 562, 570, 578, 586, 594, 602, 611,
  618, 627, 636, 643, 652, 665, 674, 685, 697, 713, 729, 737, 750, 763, 774, 788, 797, 809, 819, 832, 843, 851, 859, 868, 878, 891, 901,
  914, 924, 937, 946, 958, 965, 973, 981, 989, 996, 1006, 1013, 1023, 1035, 1045, 1052, 1064, 1076, 1089, 1100, 1116, 1124, 1134,
];

export function systemErrnoFmt(self: SystemErrno, f: Formatter): true | null {
  f.add(
    "SUCCESS EPERM ENOENT ESRCH EINTR EIO ENXIO E2BIG ENOEXEC EBADF ECHILD EAGAIN ENOMEM EACCES EFAULT ENOTBLK EBUSY EEXIST EXDEV ENODEV ENOTDIR EISDIR EINVAL ENFILE EMFILE ENOTTY ETXTBSY EFBIG ENOSPC ESPIPE EROFS EMLINK EPIPE EDOM ERANGE EDEADLK ENAMETOOLONG ENOLCK ENOSYS ENOTEMPTY ELOOP EWOULDBLOCK ENOMSG EIDRM ECHRNG EL2NSYNC EL3HLT EL3RST ELNRNG EUNATCH ENOCSI EL2HLT EBADE EBADR EXFULL ENOANO EBADRQC EBADSLT EDEADLOCK EBFONT ENOSTR ENODATA ETIME ENOSR ENONET ENOPKG EREMOTE ENOLINK EADV ESRMNT ECOMM EPROTO EMULTIHOP EDOTDOT EBADMSG EOVERFLOW ENOTUNIQ EBADFD EREMCHG ELIBACC ELIBBAD ELIBSCN ELIBMAX ELIBEXEC EILSEQ ERESTART ESTRPIPE EUSERS ENOTSOCK EDESTADDRREQ EMSGSIZE EPROTOTYPE ENOPROTOOPT EPROTONOSUPPORT ESOCKTNOSUPPORT ENOTSUP EPFNOSUPPORT EAFNOSUPPORT EADDRINUSE EADDRNOTAVAIL ENETDOWN ENETUNREACH ENETRESET ECONNABORTED ECONNRESET ENOBUFS EISCONN ENOTCONN ESHUTDOWN ETOOMANYREFS ETIMEDOUT ECONNREFUSED EHOSTDOWN EHOSTUNREACH EALREADY EINPROGRESS ESTALE EUCLEAN ENOTNAM ENAVAIL EISNAM EREMOTEIO EDQUOT ENOMEDIUM EMEDIUMTYPE ECANCELED ENOKEY EKEYEXPIRED EKEYREVOKED EKEYREJECTED EOWNERDEAD ENOTRECOVERABLE ERFKILL EHWPOISON EUNKNOWN"
      .slice(FMT_TABLE_3[self])
      .split(" ")[0],
  );
  return true;
}

export function strFromSystemErrno(systemErrno: SystemErrno): string {
  switch (systemErrno) {
    case SystemErrno.SUCCESS:
      return "SUCCESS";
    case SystemErrno.EPERM:
      return "EPERM";
    case SystemErrno.ENOENT:
      return "ENOENT";
    case SystemErrno.ESRCH:
      return "ESRCH";
    case SystemErrno.EINTR:
      return "EINTR";
    case SystemErrno.EIO:
      return "EIO";
    case SystemErrno.ENXIO:
      return "ENXIO";
    case SystemErrno.E2BIG:
      return "E2BIG";
    case SystemErrno.ENOEXEC:
      return "ENOEXEC";
    case SystemErrno.EBADF:
      return "EBADF";
    case SystemErrno.ECHILD:
      return "ECHILD";
    case SystemErrno.EAGAIN:
      return "EAGAIN";
    case SystemErrno.ENOMEM:
      return "ENOMEM";
    case SystemErrno.EACCES:
      return "EACCES";
    case SystemErrno.EFAULT:
      return "EFAULT";
    case SystemErrno.ENOTBLK:
      return "ENOTBLK";
    case SystemErrno.EBUSY:
      return "EBUSY";
    case SystemErrno.EEXIST:
      return "EEXIST";
    case SystemErrno.EXDEV:
      return "EXDEV";
    case SystemErrno.ENODEV:
      return "ENODEV";
    case SystemErrno.ENOTDIR:
      return "ENOTDIR";
    case SystemErrno.EISDIR:
      return "EISDIR";
    case SystemErrno.EINVAL:
      return "EINVAL";
    case SystemErrno.ENFILE:
      return "ENFILE";
    case SystemErrno.EMFILE:
      return "EMFILE";
    case SystemErrno.ENOTTY:
      return "ENOTTY";
    case SystemErrno.ETXTBSY:
      return "ETXTBSY";
    case SystemErrno.EFBIG:
      return "EFBIG";
    case SystemErrno.ENOSPC:
      return "ENOSPC";
    case SystemErrno.ESPIPE:
      return "ESPIPE";
    case SystemErrno.EROFS:
      return "EROFS";
    case SystemErrno.EMLINK:
      return "EMLINK";
    case SystemErrno.EPIPE:
      return "EPIPE";
    case SystemErrno.EDOM:
      return "EDOM";
    case SystemErrno.ERANGE:
      return "ERANGE";
    case SystemErrno.EDEADLK:
      return "EDEADLK";
    case SystemErrno.ENAMETOOLONG:
      return "ENAMETOOLONG";
    case SystemErrno.ENOLCK:
      return "ENOLCK";
    case SystemErrno.ENOSYS:
      return "ENOSYS";
    case SystemErrno.ENOTEMPTY:
      return "ENOTEMPTY";
    case SystemErrno.ELOOP:
      return "ELOOP";
    case SystemErrno.EWOULDBLOCK:
      return "EWOULDBLOCK";
    case SystemErrno.ENOMSG:
      return "ENOMSG";
    case SystemErrno.EIDRM:
      return "EIDRM";
    case SystemErrno.ECHRNG:
      return "ECHRNG";
    case SystemErrno.EL2NSYNC:
      return "EL2NSYNC";
    case SystemErrno.EL3HLT:
      return "EL3HLT";
    case SystemErrno.EL3RST:
      return "EL3RST";
    case SystemErrno.ELNRNG:
      return "ELNRNG";
    case SystemErrno.EUNATCH:
      return "EUNATCH";
    case SystemErrno.ENOCSI:
      return "ENOCSI";
    case SystemErrno.EL2HLT:
      return "EL2HLT";
    case SystemErrno.EBADE:
      return "EBADE";
    case SystemErrno.EBADR:
      return "EBADR";
    case SystemErrno.EXFULL:
      return "EXFULL";
    case SystemErrno.ENOANO:
      return "ENOANO";
    case SystemErrno.EBADRQC:
      return "EBADRQC";
    case SystemErrno.EBADSLT:
      return "EBADSLT";
    case SystemErrno.EDEADLOCK:
      return "EDEADLOCK";
    case SystemErrno.EBFONT:
      return "EBFONT";
    case SystemErrno.ENOSTR:
      return "ENOSTR";
    case SystemErrno.ENODATA:
      return "ENODATA";
    case SystemErrno.ETIME:
      return "ETIME";
    case SystemErrno.ENOSR:
      return "ENOSR";
    case SystemErrno.ENONET:
      return "ENONET";
    case SystemErrno.ENOPKG:
      return "ENOPKG";
    case SystemErrno.EREMOTE:
      return "EREMOTE";
    case SystemErrno.ENOLINK:
      return "ENOLINK";
    case SystemErrno.EADV:
      return "EADV";
    case SystemErrno.ESRMNT:
      return "ESRMNT";
    case SystemErrno.ECOMM:
      return "ECOMM";
    case SystemErrno.EPROTO:
      return "EPROTO";
    case SystemErrno.EMULTIHOP:
      return "EMULTIHOP";
    case SystemErrno.EDOTDOT:
      return "EDOTDOT";
    case SystemErrno.EBADMSG:
      return "EBADMSG";
    case SystemErrno.EOVERFLOW:
      return "EOVERFLOW";
    case SystemErrno.ENOTUNIQ:
      return "ENOTUNIQ";
    case SystemErrno.EBADFD:
      return "EBADFD";
    case SystemErrno.EREMCHG:
      return "EREMCHG";
    case SystemErrno.ELIBACC:
      return "ELIBACC";
    case SystemErrno.ELIBBAD:
      return "ELIBBAD";
    case SystemErrno.ELIBSCN:
      return "ELIBSCN";
    case SystemErrno.ELIBMAX:
      return "ELIBMAX";
    case SystemErrno.ELIBEXEC:
      return "ELIBEXEC";
    case SystemErrno.EILSEQ:
      return "EILSEQ";
    case SystemErrno.ERESTART:
      return "ERESTART";
    case SystemErrno.ESTRPIPE:
      return "ESTRPIPE";
    case SystemErrno.EUSERS:
      return "EUSERS";
    case SystemErrno.ENOTSOCK:
      return "ENOTSOCK";
    case SystemErrno.EDESTADDRREQ:
      return "EDESTADDRREQ";
    case SystemErrno.EMSGSIZE:
      return "EMSGSIZE";
    case SystemErrno.EPROTOTYPE:
      return "EPROTOTYPE";
    case SystemErrno.ENOPROTOOPT:
      return "ENOPROTOOPT";
    case SystemErrno.EPROTONOSUPPORT:
      return "EPROTONOSUPPORT";
    case SystemErrno.ESOCKTNOSUPPORT:
      return "ESOCKTNOSUPPORT";
    case SystemErrno.ENOTSUP:
      return "ENOTSUP";
    case SystemErrno.EPFNOSUPPORT:
      return "EPFNOSUPPORT";
    case SystemErrno.EAFNOSUPPORT:
      return "EAFNOSUPPORT";
    case SystemErrno.EADDRINUSE:
      return "EADDRINUSE";
    case SystemErrno.EADDRNOTAVAIL:
      return "EADDRNOTAVAIL";
    case SystemErrno.ENETDOWN:
      return "ENETDOWN";
    case SystemErrno.ENETUNREACH:
      return "ENETUNREACH";
    case SystemErrno.ENETRESET:
      return "ENETRESET";
    case SystemErrno.ECONNABORTED:
      return "ECONNABORTED";
    case SystemErrno.ECONNRESET:
      return "ECONNRESET";
    case SystemErrno.ENOBUFS:
      return "ENOBUFS";
    case SystemErrno.EISCONN:
      return "EISCONN";
    case SystemErrno.ENOTCONN:
      return "ENOTCONN";
    case SystemErrno.ESHUTDOWN:
      return "ESHUTDOWN";
    case SystemErrno.ETOOMANYREFS:
      return "ETOOMANYREFS";
    case SystemErrno.ETIMEDOUT:
      return "ETIMEDOUT";
    case SystemErrno.ECONNREFUSED:
      return "ECONNREFUSED";
    case SystemErrno.EHOSTDOWN:
      return "EHOSTDOWN";
    case SystemErrno.EHOSTUNREACH:
      return "EHOSTUNREACH";
    case SystemErrno.EALREADY:
      return "EALREADY";
    case SystemErrno.EINPROGRESS:
      return "EINPROGRESS";
    case SystemErrno.ESTALE:
      return "ESTALE";
    case SystemErrno.EUCLEAN:
      return "EUCLEAN";
    case SystemErrno.ENOTNAM:
      return "ENOTNAM";
    case SystemErrno.ENAVAIL:
      return "ENAVAIL";
    case SystemErrno.EISNAM:
      return "EISNAM";
    case SystemErrno.EREMOTEIO:
      return "EREMOTEIO";
    case SystemErrno.EDQUOT:
      return "EDQUOT";
    case SystemErrno.ENOMEDIUM:
      return "ENOMEDIUM";
    case SystemErrno.EMEDIUMTYPE:
      return "EMEDIUMTYPE";
    case SystemErrno.ECANCELED:
      return "ECANCELED";
    case SystemErrno.ENOKEY:
      return "ENOKEY";
    case SystemErrno.EKEYEXPIRED:
      return "EKEYEXPIRED";
    case SystemErrno.EKEYREVOKED:
      return "EKEYREVOKED";
    case SystemErrno.EKEYREJECTED:
      return "EKEYREJECTED";
    case SystemErrno.EOWNERDEAD:
      return "EOWNERDEAD";
    case SystemErrno.ENOTRECOVERABLE:
      return "ENOTRECOVERABLE";
    case SystemErrno.ERFKILL:
      return "ERFKILL";
    case SystemErrno.EHWPOISON:
      return "EHWPOISON";
    default:
      return "EUNKNOWN";
  }
}

export function errnoLinuxErrnoStrFromSystemErrno(systemErrno: SystemErrno): string {
  switch (systemErrno) {
    case SystemErrno.SUCCESS:
      return "SUCCESS";
    case SystemErrno.EPERM:
      return "EPERM";
    case SystemErrno.ENOENT:
      return "ENOENT";
    case SystemErrno.ESRCH:
      return "ESRCH";
    case SystemErrno.EINTR:
      return "EINTR";
    case SystemErrno.EIO:
      return "EIO";
    case SystemErrno.ENXIO:
      return "ENXIO";
    case SystemErrno.E2BIG:
      return "E2BIG";
    case SystemErrno.ENOEXEC:
      return "ENOEXEC";
    case SystemErrno.EBADF:
      return "EBADF";
    case SystemErrno.ECHILD:
      return "ECHILD";
    case SystemErrno.EAGAIN:
      return "EAGAIN";
    case SystemErrno.ENOMEM:
      return "ENOMEM";
    case SystemErrno.EACCES:
      return "EACCES";
    case SystemErrno.EFAULT:
      return "EFAULT";
    case SystemErrno.ENOTBLK:
      return "ENOTBLK";
    case SystemErrno.EBUSY:
      return "EBUSY";
    case SystemErrno.EEXIST:
      return "EEXIST";
    case SystemErrno.EXDEV:
      return "EXDEV";
    case SystemErrno.ENODEV:
      return "ENODEV";
    case SystemErrno.ENOTDIR:
      return "ENOTDIR";
    case SystemErrno.EISDIR:
      return "EISDIR";
    case SystemErrno.EINVAL:
      return "EINVAL";
    case SystemErrno.ENFILE:
      return "ENFILE";
    case SystemErrno.EMFILE:
      return "EMFILE";
    case SystemErrno.ENOTTY:
      return "ENOTTY";
    case SystemErrno.ETXTBSY:
      return "ETXTBSY";
    case SystemErrno.EFBIG:
      return "EFBIG";
    case SystemErrno.ENOSPC:
      return "ENOSPC";
    case SystemErrno.ESPIPE:
      return "ESPIPE";
    case SystemErrno.EROFS:
      return "EROFS";
    case SystemErrno.EMLINK:
      return "EMLINK";
    case SystemErrno.EPIPE:
      return "EPIPE";
    case SystemErrno.EDOM:
      return "EDOM";
    case SystemErrno.ERANGE:
      return "ERANGE";
    case SystemErrno.EDEADLK:
      return "EDEADLK";
    case SystemErrno.ENAMETOOLONG:
      return "ENAMETOOLONG";
    case SystemErrno.ENOLCK:
      return "ENOLCK";
    case SystemErrno.ENOSYS:
      return "ENOSYS";
    case SystemErrno.ENOTEMPTY:
      return "ENOTEMPTY";
    case SystemErrno.ELOOP:
      return "ELOOP";
    case SystemErrno.EWOULDBLOCK:
      return "EWOULDBLOCK";
    case SystemErrno.ENOMSG:
      return "ENOMSG";
    case SystemErrno.EIDRM:
      return "EIDRM";
    case SystemErrno.ECHRNG:
      return "ECHRNG";
    case SystemErrno.EL2NSYNC:
      return "EL2NSYNC";
    case SystemErrno.EL3HLT:
      return "EL3HLT";
    case SystemErrno.EL3RST:
      return "EL3RST";
    case SystemErrno.ELNRNG:
      return "ELNRNG";
    case SystemErrno.EUNATCH:
      return "EUNATCH";
    case SystemErrno.ENOCSI:
      return "ENOCSI";
    case SystemErrno.EL2HLT:
      return "EL2HLT";
    case SystemErrno.EBADE:
      return "EBADE";
    case SystemErrno.EBADR:
      return "EBADR";
    case SystemErrno.EXFULL:
      return "EXFULL";
    case SystemErrno.ENOANO:
      return "ENOANO";
    case SystemErrno.EBADRQC:
      return "EBADRQC";
    case SystemErrno.EBADSLT:
      return "EBADSLT";
    case SystemErrno.EDEADLOCK:
      return "EDEADLOCK";
    case SystemErrno.EBFONT:
      return "EBFONT";
    case SystemErrno.ENOSTR:
      return "ENOSTR";
    case SystemErrno.ENODATA:
      return "ENODATA";
    case SystemErrno.ETIME:
      return "ETIME";
    case SystemErrno.ENOSR:
      return "ENOSR";
    case SystemErrno.ENONET:
      return "ENONET";
    case SystemErrno.ENOPKG:
      return "ENOPKG";
    case SystemErrno.EREMOTE:
      return "EREMOTE";
    case SystemErrno.ENOLINK:
      return "ENOLINK";
    case SystemErrno.EADV:
      return "EADV";
    case SystemErrno.ESRMNT:
      return "ESRMNT";
    case SystemErrno.ECOMM:
      return "ECOMM";
    case SystemErrno.EPROTO:
      return "EPROTO";
    case SystemErrno.EMULTIHOP:
      return "EMULTIHOP";
    case SystemErrno.EDOTDOT:
      return "EDOTDOT";
    case SystemErrno.EBADMSG:
      return "EBADMSG";
    case SystemErrno.EOVERFLOW:
      return "EOVERFLOW";
    case SystemErrno.ENOTUNIQ:
      return "ENOTUNIQ";
    case SystemErrno.EBADFD:
      return "EBADFD";
    case SystemErrno.EREMCHG:
      return "EREMCHG";
    case SystemErrno.ELIBACC:
      return "ELIBACC";
    case SystemErrno.ELIBBAD:
      return "ELIBBAD";
    case SystemErrno.ELIBSCN:
      return "ELIBSCN";
    case SystemErrno.ELIBMAX:
      return "ELIBMAX";
    case SystemErrno.ELIBEXEC:
      return "ELIBEXEC";
    case SystemErrno.EILSEQ:
      return "EILSEQ";
    case SystemErrno.ERESTART:
      return "ERESTART";
    case SystemErrno.ESTRPIPE:
      return "ESTRPIPE";
    case SystemErrno.EUSERS:
      return "EUSERS";
    case SystemErrno.ENOTSOCK:
      return "ENOTSOCK";
    case SystemErrno.EDESTADDRREQ:
      return "EDESTADDRREQ";
    case SystemErrno.EMSGSIZE:
      return "EMSGSIZE";
    case SystemErrno.EPROTOTYPE:
      return "EPROTOTYPE";
    case SystemErrno.ENOPROTOOPT:
      return "ENOPROTOOPT";
    case SystemErrno.EPROTONOSUPPORT:
      return "EPROTONOSUPPORT";
    case SystemErrno.ESOCKTNOSUPPORT:
      return "ESOCKTNOSUPPORT";
    case SystemErrno.ENOTSUP:
      return "ENOTSUP";
    case SystemErrno.EPFNOSUPPORT:
      return "EPFNOSUPPORT";
    case SystemErrno.EAFNOSUPPORT:
      return "EAFNOSUPPORT";
    case SystemErrno.EADDRINUSE:
      return "EADDRINUSE";
    case SystemErrno.EADDRNOTAVAIL:
      return "EADDRNOTAVAIL";
    case SystemErrno.ENETDOWN:
      return "ENETDOWN";
    case SystemErrno.ENETUNREACH:
      return "ENETUNREACH";
    case SystemErrno.ENETRESET:
      return "ENETRESET";
    case SystemErrno.ECONNABORTED:
      return "ECONNABORTED";
    case SystemErrno.ECONNRESET:
      return "ECONNRESET";
    case SystemErrno.ENOBUFS:
      return "ENOBUFS";
    case SystemErrno.EISCONN:
      return "EISCONN";
    case SystemErrno.ENOTCONN:
      return "ENOTCONN";
    case SystemErrno.ESHUTDOWN:
      return "ESHUTDOWN";
    case SystemErrno.ETOOMANYREFS:
      return "ETOOMANYREFS";
    case SystemErrno.ETIMEDOUT:
      return "ETIMEDOUT";
    case SystemErrno.ECONNREFUSED:
      return "ECONNREFUSED";
    case SystemErrno.EHOSTDOWN:
      return "EHOSTDOWN";
    case SystemErrno.EHOSTUNREACH:
      return "EHOSTUNREACH";
    case SystemErrno.EALREADY:
      return "EALREADY";
    case SystemErrno.EINPROGRESS:
      return "EINPROGRESS";
    case SystemErrno.ESTALE:
      return "ESTALE";
    case SystemErrno.EUCLEAN:
      return "EUCLEAN";
    case SystemErrno.ENOTNAM:
      return "ENOTNAM";
    case SystemErrno.ENAVAIL:
      return "ENAVAIL";
    case SystemErrno.EISNAM:
      return "EISNAM";
    case SystemErrno.EREMOTEIO:
      return "EREMOTEIO";
    case SystemErrno.EDQUOT:
      return "EDQUOT";
    case SystemErrno.ENOMEDIUM:
      return "ENOMEDIUM";
    case SystemErrno.EMEDIUMTYPE:
      return "EMEDIUMTYPE";
    case SystemErrno.ECANCELED:
      return "ECANCELED";
    case SystemErrno.ENOKEY:
      return "ENOKEY";
    case SystemErrno.EKEYEXPIRED:
      return "EKEYEXPIRED";
    case SystemErrno.EKEYREVOKED:
      return "EKEYREVOKED";
    case SystemErrno.EKEYREJECTED:
      return "EKEYREJECTED";
    case SystemErrno.EOWNERDEAD:
      return "EOWNERDEAD";
    case SystemErrno.ENOTRECOVERABLE:
      return "ENOTRECOVERABLE";
    case SystemErrno.ERFKILL:
      return "ERFKILL";
    case SystemErrno.EHWPOISON:
      return "EHWPOISON";
    default:
      return "EUNKNOWN";
  }
}

export function i32GetErrno(self: i32): SystemErrno {
  "use inline";
  // `as i64` would zero-extend u32, never matching -1. Compare
  // against the type's own all-ones value instead (== -1 for
  // signed, == MAX for unsigned — both are libc's failure rc).
  if (self === -1) return lastError();
  return SystemErrno.SUCCESS;
}

export function isizeGetErrno(self: int): SystemErrno {
  "use inline";
  // `as i64` would zero-extend u32, never matching -1. Compare
  // against the type's own all-ones value instead (== -1 for
  // signed, == MAX for unsigned — both are libc's failure rc).
  if (self === -1) return lastError();
  return SystemErrno.SUCCESS;
}

const E2BIG_DISCRIMINANT: u16 = 7;
const EACCES_DISCRIMINANT: u16 = 13;
const EADDRINUSE_DISCRIMINANT: u16 = 98;
const EADDRNOTAVAIL_DISCRIMINANT: u16 = 99;
const EADV_DISCRIMINANT: u16 = 68;
const EAFNOSUPPORT_DISCRIMINANT: u16 = 97;
const EAGAIN_DISCRIMINANT: u16 = 11;
const EALREADY_DISCRIMINANT: u16 = 114;
const EBADE_DISCRIMINANT: u16 = 52;
const EBADFD_DISCRIMINANT: u16 = 77;
const EBADF_DISCRIMINANT: u16 = 9;
const EBADMSG_DISCRIMINANT: u16 = 74;
const EBADRQC_DISCRIMINANT: u16 = 56;
const EBADR_DISCRIMINANT: u16 = 53;
const EBADSLT_DISCRIMINANT: u16 = 57;
const EBFONT_DISCRIMINANT: u16 = 59;
const EBUSY_DISCRIMINANT: u16 = 16;
const ECANCELED_DISCRIMINANT: u16 = 125;
const ECHILD_DISCRIMINANT: u16 = 10;
const ECHRNG_DISCRIMINANT: u16 = 44;
const ECOMM_DISCRIMINANT: u16 = 70;
const ECONNABORTED_DISCRIMINANT: u16 = 103;
const ECONNREFUSED_DISCRIMINANT: u16 = 111;
const ECONNRESET_DISCRIMINANT: u16 = 104;
const EDEADLK_DISCRIMINANT: u16 = 35;
const EDEADLOCK_DISCRIMINANT: u16 = 58;
const EDESTADDRREQ_DISCRIMINANT: u16 = 89;
const EDOM_DISCRIMINANT: u16 = 33;
const EDOTDOT_DISCRIMINANT: u16 = 73;
const EDQUOT_DISCRIMINANT: u16 = 122;
const EEXIST_DISCRIMINANT: u16 = 17;
const EFAULT_DISCRIMINANT: u16 = 14;
const EFBIG_DISCRIMINANT: u16 = 27;
const EHOSTDOWN_DISCRIMINANT: u16 = 112;
const EHOSTUNREACH_DISCRIMINANT: u16 = 113;
const EHWPOISON_DISCRIMINANT: u16 = 133;
const EIDRM_DISCRIMINANT: u16 = 43;
const EILSEQ_DISCRIMINANT: u16 = 84;
const EINPROGRESS_DISCRIMINANT: u16 = 115;
const EINTR_DISCRIMINANT: u16 = 4;
const EINVAL_DISCRIMINANT: u16 = 22;
const EIO_DISCRIMINANT: u16 = 5;
const EISCONN_DISCRIMINANT: u16 = 106;
const EISDIR_DISCRIMINANT: u16 = 21;
const EISNAM_DISCRIMINANT: u16 = 120;
const EKEYEXPIRED_DISCRIMINANT: u16 = 127;
const EKEYREJECTED_DISCRIMINANT: u16 = 129;
const EKEYREVOKED_DISCRIMINANT: u16 = 128;
const EL2HLT_DISCRIMINANT: u16 = 51;
const EL2NSYNC_DISCRIMINANT: u16 = 45;
const EL3HLT_DISCRIMINANT: u16 = 46;
const EL3RST_DISCRIMINANT: u16 = 47;
const ELIBACC_DISCRIMINANT: u16 = 79;
const ELIBBAD_DISCRIMINANT: u16 = 80;
const ELIBEXEC_DISCRIMINANT: u16 = 83;
const ELIBMAX_DISCRIMINANT: u16 = 82;
const ELIBSCN_DISCRIMINANT: u16 = 81;
const ELNRNG_DISCRIMINANT: u16 = 48;
const ELOOP_DISCRIMINANT: u16 = 40;
const EMEDIUMTYPE_DISCRIMINANT: u16 = 124;
const EMFILE_DISCRIMINANT: u16 = 24;
const EMLINK_DISCRIMINANT: u16 = 31;
const EMSGSIZE_DISCRIMINANT: u16 = 90;
const EMULTIHOP_DISCRIMINANT: u16 = 72;
const ENAMETOOLONG_DISCRIMINANT: u16 = 36;
const ENAVAIL_DISCRIMINANT: u16 = 119;
const ENETDOWN_DISCRIMINANT: u16 = 100;
const ENETRESET_DISCRIMINANT: u16 = 102;
const ENETUNREACH_DISCRIMINANT: u16 = 101;
const ENFILE_DISCRIMINANT: u16 = 23;
const ENOANO_DISCRIMINANT: u16 = 55;
const ENOBUFS_DISCRIMINANT: u16 = 105;
const ENOCSI_DISCRIMINANT: u16 = 50;
const ENODATA_DISCRIMINANT: u16 = 61;
const ENODEV_DISCRIMINANT: u16 = 19;
const ENOENT_DISCRIMINANT: u16 = 2;
const ENOEXEC_DISCRIMINANT: u16 = 8;
const ENOKEY_DISCRIMINANT: u16 = 126;
const ENOLCK_DISCRIMINANT: u16 = 37;
const ENOLINK_DISCRIMINANT: u16 = 67;
const ENOMEDIUM_DISCRIMINANT: u16 = 123;
const ENOMEM_DISCRIMINANT: u16 = 12;
const ENOMSG_DISCRIMINANT: u16 = 42;
const ENONET_DISCRIMINANT: u16 = 64;
const ENOPKG_DISCRIMINANT: u16 = 65;
const ENOPROTOOPT_DISCRIMINANT: u16 = 92;
const ENOSPC_DISCRIMINANT: u16 = 28;
const ENOSR_DISCRIMINANT: u16 = 63;
const ENOSTR_DISCRIMINANT: u16 = 60;
const ENOSYS_DISCRIMINANT: u16 = 38;
const ENOTBLK_DISCRIMINANT: u16 = 15;
const ENOTCONN_DISCRIMINANT: u16 = 107;
const ENOTDIR_DISCRIMINANT: u16 = 20;
const ENOTEMPTY_DISCRIMINANT: u16 = 39;
const ENOTNAM_DISCRIMINANT: u16 = 118;
const ENOTRECOVERABLE_DISCRIMINANT: u16 = 131;
const ENOTSOCK_DISCRIMINANT: u16 = 88;
const ENOTSUP_DISCRIMINANT: u16 = 95;
const ENOTTY_DISCRIMINANT: u16 = 25;
const ENOTUNIQ_DISCRIMINANT: u16 = 76;
const ENXIO_DISCRIMINANT: u16 = 6;
const EOVERFLOW_DISCRIMINANT: u16 = 75;
const EOWNERDEAD_DISCRIMINANT: u16 = 130;
const EPERM_DISCRIMINANT: u16 = 1;
const EPFNOSUPPORT_DISCRIMINANT: u16 = 96;
const EPIPE_DISCRIMINANT: u16 = 32;
const EPROTONOSUPPORT_DISCRIMINANT: u16 = 93;
const EPROTOTYPE_DISCRIMINANT: u16 = 91;
const EPROTO_DISCRIMINANT: u16 = 71;
const ERANGE_DISCRIMINANT: u16 = 34;
const EREMCHG_DISCRIMINANT: u16 = 78;
const EREMOTEIO_DISCRIMINANT: u16 = 121;
const EREMOTE_DISCRIMINANT: u16 = 66;
const ERESTART_DISCRIMINANT: u16 = 85;
const ERFKILL_DISCRIMINANT: u16 = 132;
const EROFS_DISCRIMINANT: u16 = 30;
const ESHUTDOWN_DISCRIMINANT: u16 = 108;
const ESOCKTNOSUPPORT_DISCRIMINANT: u16 = 94;
const ESPIPE_DISCRIMINANT: u16 = 29;
const ESRCH_DISCRIMINANT: u16 = 3;
const ESRMNT_DISCRIMINANT: u16 = 69;
const ESTALE_DISCRIMINANT: u16 = 116;
const ESTRPIPE_DISCRIMINANT: u16 = 86;
const ETIMEDOUT_DISCRIMINANT: u16 = 110;
const ETIME_DISCRIMINANT: u16 = 62;
const ETOOMANYREFS_DISCRIMINANT: u16 = 109;
const ETXTBSY_DISCRIMINANT: u16 = 26;
const EUCLEAN_DISCRIMINANT: u16 = 117;
const EUNATCH_DISCRIMINANT: u16 = 49;
const EUNKNOWN_DISCRIMINANT: u16 = 134;
const EUSERS_DISCRIMINANT: u16 = 87;
const EWOULDBLOCK_DISCRIMINANT: u16 = 41;
const EXDEV_DISCRIMINANT: u16 = 18;
const EXFULL_DISCRIMINANT: u16 = 54;
const SUCCESS_DISCRIMINANT: u16 = 0;

/** Try to create [Self] from the raw representation */
export function systemErrnoFromRepr(discriminant: u16): SystemErrno | null {
  switch (discriminant) {
    case SUCCESS_DISCRIMINANT:
      return SystemErrno.SUCCESS;
    case EPERM_DISCRIMINANT:
      return SystemErrno.EPERM;
    case ENOENT_DISCRIMINANT:
      return SystemErrno.ENOENT;
    case ESRCH_DISCRIMINANT:
      return SystemErrno.ESRCH;
    case EINTR_DISCRIMINANT:
      return SystemErrno.EINTR;
    case EIO_DISCRIMINANT:
      return SystemErrno.EIO;
    case ENXIO_DISCRIMINANT:
      return SystemErrno.ENXIO;
    case E2BIG_DISCRIMINANT:
      return SystemErrno.E2BIG;
    case ENOEXEC_DISCRIMINANT:
      return SystemErrno.ENOEXEC;
    case EBADF_DISCRIMINANT:
      return SystemErrno.EBADF;
    case ECHILD_DISCRIMINANT:
      return SystemErrno.ECHILD;
    case EAGAIN_DISCRIMINANT:
      return SystemErrno.EAGAIN;
    case ENOMEM_DISCRIMINANT:
      return SystemErrno.ENOMEM;
    case EACCES_DISCRIMINANT:
      return SystemErrno.EACCES;
    case EFAULT_DISCRIMINANT:
      return SystemErrno.EFAULT;
    case ENOTBLK_DISCRIMINANT:
      return SystemErrno.ENOTBLK;
    case EBUSY_DISCRIMINANT:
      return SystemErrno.EBUSY;
    case EEXIST_DISCRIMINANT:
      return SystemErrno.EEXIST;
    case EXDEV_DISCRIMINANT:
      return SystemErrno.EXDEV;
    case ENODEV_DISCRIMINANT:
      return SystemErrno.ENODEV;
    case ENOTDIR_DISCRIMINANT:
      return SystemErrno.ENOTDIR;
    case EISDIR_DISCRIMINANT:
      return SystemErrno.EISDIR;
    case EINVAL_DISCRIMINANT:
      return SystemErrno.EINVAL;
    case ENFILE_DISCRIMINANT:
      return SystemErrno.ENFILE;
    case EMFILE_DISCRIMINANT:
      return SystemErrno.EMFILE;
    case ENOTTY_DISCRIMINANT:
      return SystemErrno.ENOTTY;
    case ETXTBSY_DISCRIMINANT:
      return SystemErrno.ETXTBSY;
    case EFBIG_DISCRIMINANT:
      return SystemErrno.EFBIG;
    case ENOSPC_DISCRIMINANT:
      return SystemErrno.ENOSPC;
    case ESPIPE_DISCRIMINANT:
      return SystemErrno.ESPIPE;
    case EROFS_DISCRIMINANT:
      return SystemErrno.EROFS;
    case EMLINK_DISCRIMINANT:
      return SystemErrno.EMLINK;
    case EPIPE_DISCRIMINANT:
      return SystemErrno.EPIPE;
    case EDOM_DISCRIMINANT:
      return SystemErrno.EDOM;
    case ERANGE_DISCRIMINANT:
      return SystemErrno.ERANGE;
    case EDEADLK_DISCRIMINANT:
      return SystemErrno.EDEADLK;
    case ENAMETOOLONG_DISCRIMINANT:
      return SystemErrno.ENAMETOOLONG;
    case ENOLCK_DISCRIMINANT:
      return SystemErrno.ENOLCK;
    case ENOSYS_DISCRIMINANT:
      return SystemErrno.ENOSYS;
    case ENOTEMPTY_DISCRIMINANT:
      return SystemErrno.ENOTEMPTY;
    case ELOOP_DISCRIMINANT:
      return SystemErrno.ELOOP;
    case EWOULDBLOCK_DISCRIMINANT:
      return SystemErrno.EWOULDBLOCK;
    case ENOMSG_DISCRIMINANT:
      return SystemErrno.ENOMSG;
    case EIDRM_DISCRIMINANT:
      return SystemErrno.EIDRM;
    case ECHRNG_DISCRIMINANT:
      return SystemErrno.ECHRNG;
    case EL2NSYNC_DISCRIMINANT:
      return SystemErrno.EL2NSYNC;
    case EL3HLT_DISCRIMINANT:
      return SystemErrno.EL3HLT;
    case EL3RST_DISCRIMINANT:
      return SystemErrno.EL3RST;
    case ELNRNG_DISCRIMINANT:
      return SystemErrno.ELNRNG;
    case EUNATCH_DISCRIMINANT:
      return SystemErrno.EUNATCH;
    case ENOCSI_DISCRIMINANT:
      return SystemErrno.ENOCSI;
    case EL2HLT_DISCRIMINANT:
      return SystemErrno.EL2HLT;
    case EBADE_DISCRIMINANT:
      return SystemErrno.EBADE;
    case EBADR_DISCRIMINANT:
      return SystemErrno.EBADR;
    case EXFULL_DISCRIMINANT:
      return SystemErrno.EXFULL;
    case ENOANO_DISCRIMINANT:
      return SystemErrno.ENOANO;
    case EBADRQC_DISCRIMINANT:
      return SystemErrno.EBADRQC;
    case EBADSLT_DISCRIMINANT:
      return SystemErrno.EBADSLT;
    case EDEADLOCK_DISCRIMINANT:
      return SystemErrno.EDEADLOCK;
    case EBFONT_DISCRIMINANT:
      return SystemErrno.EBFONT;
    case ENOSTR_DISCRIMINANT:
      return SystemErrno.ENOSTR;
    case ENODATA_DISCRIMINANT:
      return SystemErrno.ENODATA;
    case ETIME_DISCRIMINANT:
      return SystemErrno.ETIME;
    case ENOSR_DISCRIMINANT:
      return SystemErrno.ENOSR;
    case ENONET_DISCRIMINANT:
      return SystemErrno.ENONET;
    case ENOPKG_DISCRIMINANT:
      return SystemErrno.ENOPKG;
    case EREMOTE_DISCRIMINANT:
      return SystemErrno.EREMOTE;
    case ENOLINK_DISCRIMINANT:
      return SystemErrno.ENOLINK;
    case EADV_DISCRIMINANT:
      return SystemErrno.EADV;
    case ESRMNT_DISCRIMINANT:
      return SystemErrno.ESRMNT;
    case ECOMM_DISCRIMINANT:
      return SystemErrno.ECOMM;
    case EPROTO_DISCRIMINANT:
      return SystemErrno.EPROTO;
    case EMULTIHOP_DISCRIMINANT:
      return SystemErrno.EMULTIHOP;
    case EDOTDOT_DISCRIMINANT:
      return SystemErrno.EDOTDOT;
    case EBADMSG_DISCRIMINANT:
      return SystemErrno.EBADMSG;
    case EOVERFLOW_DISCRIMINANT:
      return SystemErrno.EOVERFLOW;
    case ENOTUNIQ_DISCRIMINANT:
      return SystemErrno.ENOTUNIQ;
    case EBADFD_DISCRIMINANT:
      return SystemErrno.EBADFD;
    case EREMCHG_DISCRIMINANT:
      return SystemErrno.EREMCHG;
    case ELIBACC_DISCRIMINANT:
      return SystemErrno.ELIBACC;
    case ELIBBAD_DISCRIMINANT:
      return SystemErrno.ELIBBAD;
    case ELIBSCN_DISCRIMINANT:
      return SystemErrno.ELIBSCN;
    case ELIBMAX_DISCRIMINANT:
      return SystemErrno.ELIBMAX;
    case ELIBEXEC_DISCRIMINANT:
      return SystemErrno.ELIBEXEC;
    case EILSEQ_DISCRIMINANT:
      return SystemErrno.EILSEQ;
    case ERESTART_DISCRIMINANT:
      return SystemErrno.ERESTART;
    case ESTRPIPE_DISCRIMINANT:
      return SystemErrno.ESTRPIPE;
    case EUSERS_DISCRIMINANT:
      return SystemErrno.EUSERS;
    case ENOTSOCK_DISCRIMINANT:
      return SystemErrno.ENOTSOCK;
    case EDESTADDRREQ_DISCRIMINANT:
      return SystemErrno.EDESTADDRREQ;
    case EMSGSIZE_DISCRIMINANT:
      return SystemErrno.EMSGSIZE;
    case EPROTOTYPE_DISCRIMINANT:
      return SystemErrno.EPROTOTYPE;
    case ENOPROTOOPT_DISCRIMINANT:
      return SystemErrno.ENOPROTOOPT;
    case EPROTONOSUPPORT_DISCRIMINANT:
      return SystemErrno.EPROTONOSUPPORT;
    case ESOCKTNOSUPPORT_DISCRIMINANT:
      return SystemErrno.ESOCKTNOSUPPORT;
    case ENOTSUP_DISCRIMINANT:
      return SystemErrno.ENOTSUP;
    case EPFNOSUPPORT_DISCRIMINANT:
      return SystemErrno.EPFNOSUPPORT;
    case EAFNOSUPPORT_DISCRIMINANT:
      return SystemErrno.EAFNOSUPPORT;
    case EADDRINUSE_DISCRIMINANT:
      return SystemErrno.EADDRINUSE;
    case EADDRNOTAVAIL_DISCRIMINANT:
      return SystemErrno.EADDRNOTAVAIL;
    case ENETDOWN_DISCRIMINANT:
      return SystemErrno.ENETDOWN;
    case ENETUNREACH_DISCRIMINANT:
      return SystemErrno.ENETUNREACH;
    case ENETRESET_DISCRIMINANT:
      return SystemErrno.ENETRESET;
    case ECONNABORTED_DISCRIMINANT:
      return SystemErrno.ECONNABORTED;
    case ECONNRESET_DISCRIMINANT:
      return SystemErrno.ECONNRESET;
    case ENOBUFS_DISCRIMINANT:
      return SystemErrno.ENOBUFS;
    case EISCONN_DISCRIMINANT:
      return SystemErrno.EISCONN;
    case ENOTCONN_DISCRIMINANT:
      return SystemErrno.ENOTCONN;
    case ESHUTDOWN_DISCRIMINANT:
      return SystemErrno.ESHUTDOWN;
    case ETOOMANYREFS_DISCRIMINANT:
      return SystemErrno.ETOOMANYREFS;
    case ETIMEDOUT_DISCRIMINANT:
      return SystemErrno.ETIMEDOUT;
    case ECONNREFUSED_DISCRIMINANT:
      return SystemErrno.ECONNREFUSED;
    case EHOSTDOWN_DISCRIMINANT:
      return SystemErrno.EHOSTDOWN;
    case EHOSTUNREACH_DISCRIMINANT:
      return SystemErrno.EHOSTUNREACH;
    case EALREADY_DISCRIMINANT:
      return SystemErrno.EALREADY;
    case EINPROGRESS_DISCRIMINANT:
      return SystemErrno.EINPROGRESS;
    case ESTALE_DISCRIMINANT:
      return SystemErrno.ESTALE;
    case EUCLEAN_DISCRIMINANT:
      return SystemErrno.EUCLEAN;
    case ENOTNAM_DISCRIMINANT:
      return SystemErrno.ENOTNAM;
    case ENAVAIL_DISCRIMINANT:
      return SystemErrno.ENAVAIL;
    case EISNAM_DISCRIMINANT:
      return SystemErrno.EISNAM;
    case EREMOTEIO_DISCRIMINANT:
      return SystemErrno.EREMOTEIO;
    case EDQUOT_DISCRIMINANT:
      return SystemErrno.EDQUOT;
    case ENOMEDIUM_DISCRIMINANT:
      return SystemErrno.ENOMEDIUM;
    case EMEDIUMTYPE_DISCRIMINANT:
      return SystemErrno.EMEDIUMTYPE;
    case ECANCELED_DISCRIMINANT:
      return SystemErrno.ECANCELED;
    case ENOKEY_DISCRIMINANT:
      return SystemErrno.ENOKEY;
    case EKEYEXPIRED_DISCRIMINANT:
      return SystemErrno.EKEYEXPIRED;
    case EKEYREVOKED_DISCRIMINANT:
      return SystemErrno.EKEYREVOKED;
    case EKEYREJECTED_DISCRIMINANT:
      return SystemErrno.EKEYREJECTED;
    case EOWNERDEAD_DISCRIMINANT:
      return SystemErrno.EOWNERDEAD;
    case ENOTRECOVERABLE_DISCRIMINANT:
      return SystemErrno.ENOTRECOVERABLE;
    case ERFKILL_DISCRIMINANT:
      return SystemErrno.ERFKILL;
    case EHWPOISON_DISCRIMINANT:
      return SystemErrno.EHWPOISON;
    case EUNKNOWN_DISCRIMINANT:
      return SystemErrno.EUNKNOWN;
  }
  return null;
}

export const enum SystemErrno {
  SUCCESS,
  EPERM,
  ENOENT,
  ESRCH,
  EINTR,
  EIO,
  ENXIO,
  E2BIG,
  ENOEXEC,
  EBADF,
  ECHILD,
  EAGAIN,
  ENOMEM,
  EACCES,
  EFAULT,
  ENOTBLK,
  EBUSY,
  EEXIST,
  EXDEV,
  ENODEV,
  ENOTDIR,
  EISDIR,
  EINVAL,
  ENFILE,
  EMFILE,
  ENOTTY,
  ETXTBSY,
  EFBIG,
  ENOSPC,
  ESPIPE,
  EROFS,
  EMLINK,
  EPIPE,
  EDOM,
  ERANGE,
  EDEADLK,
  ENAMETOOLONG,
  ENOLCK,
  ENOSYS,
  ENOTEMPTY,
  ELOOP,
  EWOULDBLOCK,
  ENOMSG,
  EIDRM,
  ECHRNG,
  EL2NSYNC,
  EL3HLT,
  EL3RST,
  ELNRNG,
  EUNATCH,
  ENOCSI,
  EL2HLT,
  EBADE,
  EBADR,
  EXFULL,
  ENOANO,
  EBADRQC,
  EBADSLT,
  EDEADLOCK,
  EBFONT,
  ENOSTR,
  ENODATA,
  ETIME,
  ENOSR,
  ENONET,
  ENOPKG,
  EREMOTE,
  ENOLINK,
  EADV,
  ESRMNT,
  ECOMM,
  EPROTO,
  EMULTIHOP,
  EDOTDOT,
  EBADMSG,
  EOVERFLOW,
  ENOTUNIQ,
  EBADFD,
  EREMCHG,
  ELIBACC,
  ELIBBAD,
  ELIBSCN,
  ELIBMAX,
  ELIBEXEC,
  EILSEQ,
  ERESTART,
  ESTRPIPE,
  EUSERS,
  ENOTSOCK,
  EDESTADDRREQ,
  EMSGSIZE,
  EPROTOTYPE,
  ENOPROTOOPT,
  EPROTONOSUPPORT,
  ESOCKTNOSUPPORT,
  /**
   * For Linux, EOPNOTSUPP is the real value
   * but it's ~the same and is incompatible across operating systems
   * https://lists.gnu.org/archive/html/bug-glibc/2002-08/msg00017.html
   */
  ENOTSUP,
  EPFNOSUPPORT,
  EAFNOSUPPORT,
  EADDRINUSE,
  EADDRNOTAVAIL,
  ENETDOWN,
  ENETUNREACH,
  ENETRESET,
  ECONNABORTED,
  ECONNRESET,
  ENOBUFS,
  EISCONN,
  ENOTCONN,
  ESHUTDOWN,
  ETOOMANYREFS,
  ETIMEDOUT,
  ECONNREFUSED,
  EHOSTDOWN,
  EHOSTUNREACH,
  EALREADY,
  EINPROGRESS,
  ESTALE,
  EUCLEAN,
  ENOTNAM,
  ENAVAIL,
  EISNAM,
  EREMOTEIO,
  EDQUOT,
  ENOMEDIUM,
  EMEDIUMTYPE,
  ECANCELED,
  ENOKEY,
  EKEYEXPIRED,
  EKEYREVOKED,
  EKEYREJECTED,
  EOWNERDEAD,
  ENOTRECOVERABLE,
  ERFKILL,
  EHWPOISON,
  /** Not a kernel errno: the `fromRaw` result for an undeclared code. */
  EUNKNOWN,
}

/**
 * On Linux `EOPNOTSUPP` and `ENOTSUP` share value 95; the enum defines
 * only `ENOTSUP`. Provide this alias so cross-platform call sites
 * compile against one name.
 */
export const SYSTEM_ERRNO_EOPNOTSUPP: SystemErrno = SystemErrno.ENOTSUP;

export class ThrownSystemErrno {
  constructor(readonly error: SystemErrno) {}
}
