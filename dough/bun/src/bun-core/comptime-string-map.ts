"use on demand";
import { orderOfBytes } from "../../rust/buf.ts";
import { type Bytes, bytesOf } from "../../rust/bytes.ts";
import { Formatter } from "../../rust/formatting.ts";
import { asUtf8 } from "../../rust/highway.ts";
import { isUtf8 } from "../../simd/utf8.ts";
import { latin1 } from "dough";
import { bunErrnoSystemErrnoName } from "../errno/index.ts";

/** Returns the GNU-coreutils-style short label for an errno, if known. */
export function coreutilsErrorMapGet(errno: i32): string | null {
  const name = bunErrnoSystemErrnoName(errno);
  return name !== null ? getByName(name) : null;
}

/**
 * Look up by `SystemErrno` variant name (e.g. `"ENOENT"`). Used by
 * `coreutils_error_map` to populate its typed `EnumMap` without
 * duplicating the per-OS string tables.
 */
export function getByName(name: string): string | null {
  "use inline";
  return baseGet(bytesOf(name));
}

export function describedFmt(self: string, f: Formatter): true | null {
  const bytes = bytesOf(self);
  const text = isUtf8(bytes) ? getByName(latin1(bytes)) : null;
  if (text !== null) {
    f.add(`${text} (${self})`);
    return true;
  }
  f.add(`${self}`);
  return true;
}

export function describedFmt_U8s(self: Bytes, f: Formatter): true | null {
  const text = isUtf8(self) ? getByName(latin1(self)) : null;
  if (text !== null) {
    f.add(`${text} (${asUtf8(self)})`);
    return true;
  }
  f.add(asUtf8(self));
  return true;
}

/**
 * Lookup for large maps, which store their keys as data instead of as an
 * inlined compare tree: keys are sorted by `(len, bytes)` and concatenated
 * into `blob`; `buckets[len]` is `(blob offset, first sorted position)` of
 * the run of keys with that length (with one sentinel entry past the longest
 * key), and `order[sorted position]` is the key's declaration index. Returns
 * the declaration index, or `u32::MAX` on a miss.
 */
export function sortedKeyIndex(key: Bytes, blob: Bytes, buckets: Lasting<[u32, u32][]>, order: Lasting<u16[]>): u32 {
  "use inline";
  const keyPosition = sortedKeyPosition(key, blob, buckets);
  if (keyPosition !== null) {
    const position = keyPosition[0];
    return order[position];
  }
  return 0xffffffff;
}

/**
 * The interned copy of `key` in a sorted key blob (same layout as above), for
 * tables that only need membership plus a `'static` spelling of the key.
 */
export function sortedKeySlice(key: Bytes, blob: Bytes, buckets: Lasting<[u32, u32][]>): Bytes | null {
  "use inline";
  const keyPosition = sortedKeyPosition(key, blob, buckets);
  if (keyPosition === null) return null;
  const offset = keyPosition[1];
  return blob.subarray(offset, offset + key.length);
}

/** `(sorted position, blob offset)` of `key`, if present. */
function sortedKeyPosition(key: Bytes, blob: Bytes, buckets: Lasting<[u32, u32][]>): [usize, usize] | null {
  const len = key.length;
  if (len + 1 >= buckets.length) return null;
  const [offset, first] = buckets[len];
  const count = (buckets[len + 1][1] - first) >>> 0;
  const keys = blob.subarray(offset, offset + count * len);
  // Binary search over `count` fixed-width keys.
  let lo: usize = 0;
  let hi: usize = count;
  while (lo < hi) {
    const mid = lo + Math.trunc((hi - lo) / 2);
    const candidate = keys.subarray(mid * len, (mid + 1) * len);
    const order = orderOfBytes(candidate, key);
    if (order < 0) lo = mid + 1;
    else if (order > 0) hi = mid;
    else return [first + mid, offset + mid * len];
  }
  return null;
}

const SORTED_BUCKETS_BASE: Lasting<[u32, u32][]> = [
  [0, 0],
  [0, 0],
  [0, 0],
  [0, 0],
  [3, 1],
  [11, 3],
  [101, 21],
  [347, 62],
  [522, 87],
  [602, 97],
  [701, 108],
  [751, 113],
  [817, 119],
  [925, 128],
  [938, 129],
  [938, 129],
  [983, 132],
];

const SORTED_KEYS_BASE: Bytes = bytesOf(
  "EIOEADVEDOME2BIGEBADEEBADFEBADREBUSYECOMMEFBIGEIDRMEINTRELOOPENOSRENXIOEPERMEPIPEEROFSESRCHETIMEEXDEVEACCESEAGAINEBADFDEBFONTECHILDECHRNGEDQUOTEEXISTEFAULTEILSEQEINVALEISDIREISNAMEL2HLTEL3HLTEL3RSTELNRNGEMFILEEMLINKENFILEENOANOENOCSIENODEVENOENTENOKEYENOLCKENOMEMENOMSGENONETENOPKGENOSPCENOSTRENOSYSENOTTYEPROTOERANGEESPIPEESRMNTESTALEEUSERSEXFULLEBADMSGEBADRQCEBADSLTEDEADLKEDOTDOTEISCONNELIBACCELIBBADELIBMAXELIBSCNENAVAILENOBUFSENODATAENOEXECENOLINKENOTBLKENOTDIRENOTNAMENOTSUPEREMCHGEREMOTEERFKILLETXTBSYEUCLEANEUNATCHEALREADYEL2NSYNCELIBEXECEMSGSIZEENETDOWNENOTCONNENOTSOCKENOTUNIQERESTARTESTRPIPEECANCELEDEHOSTDOWNEHWPOISONEMULTIHOPENETRESETENOMEDIUMENOTEMPTYEOVERFLOWEREMOTEIOESHUTDOWNETIMEDOUTEADDRINUSEECONNRESETEOPNOTSUPPEOWNERDEADEPROTOTYPEEINPROGRESSEKEYEXPIREDEKEYREVOKEDEMEDIUMTYPEENETUNREACHENOPROTOOPTEAFNOSUPPORTECONNABORTEDECONNREFUSEDEDESTADDRREQEHOSTUNREACHEKEYREJECTEDENAMETOOLONGEPFNOSUPPORTETOOMANYREFSEADDRNOTAVAILENOTRECOVERABLEEPROTONOSUPPORTESOCKTNOSUPPORT",
);

const SORTED_ORDER_BASE: Lasting<u16[]> = [
  4, 65, 32, 6, 50, 8, 51, 15, 67, 26, 41, 3, 39, 60, 5, 0, 31, 29, 2, 59, 17, 12, 10, 74, 56, 9, 42, 120, 16, 13, 81, 21, 20, 118, 49, 44,
  45, 46, 23, 30, 22, 53, 48, 18, 1, 124, 36, 11, 40, 61, 62, 27, 57, 37, 24, 68, 33, 28, 66, 114, 84, 52, 71, 54, 55, 34, 70, 104, 76, 77,
  79, 78, 117, 103, 58, 7, 64, 14, 19, 116, 93, 75, 63, 130, 25, 115, 47, 112, 43, 80, 87, 98, 105, 85, 73, 82, 83, 123, 110, 131, 69, 100,
  121, 38, 72, 119, 106, 108, 96, 102, 92, 128, 88, 113, 125, 126, 122, 99, 89, 95, 101, 109, 86, 111, 127, 35, 94, 107, 97, 129, 90, 91,
];

const VALUES_BASE: Lasting<string[]> = [
  "Operation not permitted",
  "No such file or directory",
  "No such process",
  "Interrupted system call",
  "Input/output error",
  "No such device or address",
  "Argument list too long",
  "Exec format error",
  "Bad file descriptor",
  "No child processes",
  "Resource temporarily unavailable",
  "Cannot allocate memory",
  "Permission denied",
  "Bad address",
  "Block device required",
  "Device or resource busy",
  "File exists",
  "Invalid cross-device link",
  "No such device",
  "Not a directory",
  "Is a directory",
  "Invalid argument",
  "Too many open files in system",
  "Too many open files",
  "Inappropriate ioctl for device",
  "Text file busy",
  "File too large",
  "No space left on device",
  "Illegal seek",
  "Read-only file system",
  "Too many links",
  "Broken pipe",
  "Numerical argument out of domain",
  "Numerical result out of range",
  "Resource deadlock avoided",
  "File name too long",
  "No locks available",
  "Function not implemented",
  "Directory not empty",
  "Too many levels of symbolic links",
  "No message of desired type",
  "Identifier removed",
  "Channel number out of range",
  "Level 2 not synchronized",
  "Level 3 halted",
  "Level 3 reset",
  "Link number out of range",
  "Protocol driver not attached",
  "No CSI structure available",
  "Level 2 halted",
  "Invalid exchange",
  "Invalid request descriptor",
  "Exchange full",
  "No anode",
  "Invalid request code",
  "Invalid slot",
  "Bad font file format",
  "Device not a stream",
  "No data available",
  "Timer expired",
  "Out of streams resources",
  "Machine is not on the network",
  "Package not installed",
  "Object is remote",
  "Link has been severed",
  "Advertise error",
  "Srmount error",
  "Communication error on send",
  "Protocol error",
  "Multihop attempted",
  "RFS specific error",
  "Bad message",
  "Value too large for defined data type",
  "Name not unique on network",
  "File descriptor in bad state",
  "Remote address changed",
  "Can not access a needed shared library",
  "Accessing a corrupted shared library",
  ".lib section in a.out corrupted",
  "Attempting to link in too many shared libraries",
  "Cannot exec a shared library directly",
  "Invalid or incomplete multibyte or wide character",
  "Interrupted system call should be restarted",
  "Streams pipe error",
  "Too many users",
  "Socket operation on non-socket",
  "Destination address required",
  "Message too long",
  "Protocol wrong type for socket",
  "Protocol not available",
  "Protocol not supported",
  "Socket type not supported",
  "Operation not supported",
  "Operation not supported",
  "Protocol family not supported",
  "Address family not supported by protocol",
  "Address already in use",
  "Cannot assign requested address",
  "Network is down",
  "Network is unreachable",
  "Network dropped connection on reset",
  "Software caused connection abort",
  "Connection reset by peer",
  "No buffer space available",
  "Transport endpoint is already connected",
  "Transport endpoint is not connected",
  "Cannot send after transport endpoint shutdown",
  "Too many references: cannot splice",
  "Connection timed out",
  "Connection refused",
  "Host is down",
  "No route to host",
  "Operation already in progress",
  "Operation now in progress",
  "Stale file handle",
  "Structure needs cleaning",
  "Not a XENIX named type file",
  "No XENIX semaphores available",
  "Is a named type file",
  "Remote I/O error",
  "Disk quota exceeded",
  "No medium found",
  "Wrong medium type",
  "Operation canceled",
  "Required key not available",
  "Key has expired",
  "Key has been revoked",
  "Key was rejected by service",
  "Owner died",
  "State not recoverable",
  "Operation not possible due to RF-kill",
  "Memory page has hardware error",
];

function baseGet(key: Bytes): string | null {
  "use inline";
  const at = baseKeyIndex(key);
  return at < 132 ? VALUES_BASE[at] : null;
}

/** Declaration-order index of `key`, or `u32::MAX` for a miss. */
function baseKeyIndex(key: Bytes): u32 {
  "use inline";
  return sortedKeyIndex(key, SORTED_KEYS_BASE, SORTED_BUCKETS_BASE, SORTED_ORDER_BASE);
}

// From src/bun_core/comptime_string_map.rs:
// Rust port of Zig's `ComptimeStringMap`. Declared via
// [`comptime_string_map!`] / [`comptime_string_set!`]; lookups compile to a
// `match key.len()` jump table plus constant-length byte compares (word-sized
// loads against immediates) — no hashing at runtime.
