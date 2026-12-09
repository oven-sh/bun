"use strict";
const table = binding.newConstants;
const [directory, noFollow, direct] = binding.arch === "x64" ? [65536, 131072, 16384] : [16384, 32768, 65536];
const fs = table(
  "UV_FS_SYMLINK_DIR 1 UV_FS_SYMLINK_JUNCTION 2 O_RDONLY 0 O_WRONLY 1 O_RDWR 2 UV_DIRENT_UNKNOWN 0 UV_DIRENT_FILE 1 " +
    "UV_DIRENT_DIR 2 UV_DIRENT_LINK 3 UV_DIRENT_FIFO 4 UV_DIRENT_SOCKET 5 UV_DIRENT_CHAR 6 UV_DIRENT_BLOCK 7 S_IFMT 61440 " +
    "S_IFREG 32768 S_IFDIR 16384 S_IFCHR 8192 S_IFBLK 24576 S_IFIFO 4096 S_IFLNK 40960 S_IFSOCK 49152 O_CREAT 64 O_EXCL 128 " +
    `UV_FS_O_FILEMAP 0 O_NOCTTY 256 O_TRUNC 512 O_APPEND 1024 O_DIRECTORY ${directory} O_NOATIME 262144 O_NOFOLLOW ${noFollow} O_SYNC 1052672 ` +
    `O_DSYNC 4096 O_DIRECT ${direct} ` +
    "O_NONBLOCK 2048 S_IRWXU 448 S_IRUSR 256 S_IWUSR 128 S_IXUSR 64 S_IRWXG 56 S_IRGRP 32 S_IWGRP 16 " +
    "S_IXGRP 8 S_IRWXO 7 S_IROTH 4 S_IWOTH 2 S_IXOTH 1 F_OK 0 R_OK 4 W_OK 2 X_OK 1 UV_FS_COPYFILE_EXCL 1 COPYFILE_EXCL 1 " +
    "UV_FS_COPYFILE_FICLONE 2 COPYFILE_FICLONE 2 UV_FS_COPYFILE_FICLONE_FORCE 4 COPYFILE_FICLONE_FORCE 4 " +
    "EXTENSIONLESS_FORMAT_JAVASCRIPT 0 EXTENSIONLESS_FORMAT_WASM 1",
);
const signals = table(
  "SIGHUP 1 SIGINT 2 SIGQUIT 3 SIGILL 4 SIGTRAP 5 SIGABRT 6 SIGIOT 6 SIGBUS 7 SIGFPE 8 SIGKILL 9 SIGUSR1 10 SIGSEGV 11 SIGUSR2 12 " +
    "SIGPIPE 13 SIGALRM 14 SIGTERM 15 SIGCHLD 17 SIGSTKFLT 16 SIGCONT 18 SIGSTOP 19 SIGTSTP 20 SIGTTIN 21 SIGTTOU 22 SIGURG 23 " +
    "SIGXCPU 24 SIGXFSZ 25 SIGVTALRM 26 SIGPROF 27 SIGWINCH 28 SIGIO 29 SIGPOLL 29 SIGPWR 30 SIGSYS 31",
);
const errno = table(
  "E2BIG 7 EACCES 13 EADDRINUSE 98 EADDRNOTAVAIL 99 EAFNOSUPPORT 97 EAGAIN 11 EALREADY 114 EBADF 9 EBADMSG 74 EBUSY 16 " +
    "ECANCELED 125 ECHILD 10 ECONNABORTED 103 ECONNREFUSED 111 ECONNRESET 104 EDEADLK 35 EDESTADDRREQ 89 EDOM 33 EDQUOT 122 " +
    "EEXIST 17 EFAULT 14 EFBIG 27 EHOSTUNREACH 113 EIDRM 43 EILSEQ 84 EINPROGRESS 115 EINTR 4 EINVAL 22 EIO 5 EISCONN 106 EISDIR 21 " +
    "ELOOP 40 EMFILE 24 EMLINK 31 EMSGSIZE 90 EMULTIHOP 72 ENAMETOOLONG 36 ENETDOWN 100 ENETRESET 102 ENETUNREACH 101 ENFILE 23 " +
    "ENOBUFS 105 ENODATA 61 ENODEV 19 ENOENT 2 ENOEXEC 8 ENOLCK 37 ENOLINK 67 ENOMEM 12 ENOMSG 42 ENOPROTOOPT 92 ENOSPC 28 ENOSR 63 " +
    "ENOSTR 60 ENOSYS 38 ENOTCONN 107 ENOTDIR 20 ENOTEMPTY 39 ENOTSOCK 88 ENOTSUP 95 ENOTTY 25 ENXIO 6 EOPNOTSUPP 95 EOVERFLOW 75 " +
    "EPERM 1 EPIPE 32 EPROTO 71 EPROTONOSUPPORT 93 EPROTOTYPE 91 ERANGE 34 EROFS 30 ESPIPE 29 ESRCH 3 ESTALE 116 ETIME 62 " +
    "ETIMEDOUT 110 ETXTBSY 26 EWOULDBLOCK 11 EXDEV 18",
);
const MESSAGES =
  "E2BIG 7 argument list too long|EACCES 13 permission denied|EADDRINUSE 98 address already in use|" +
  "EADDRNOTAVAIL 99 address not available|EAFNOSUPPORT 97 address family not supported|EAGAIN 11 resource temporarily unavailable|" +
  "EAI_ADDRFAMILY 3000 address family not supported|EAI_AGAIN 3001 temporary failure|EAI_BADFLAGS 3002 bad ai_flags value|" +
  "EAI_BADHINTS 3013 invalid value for hints|EAI_CANCELED 3003 request canceled|EAI_FAIL 3004 permanent failure|" +
  "EAI_FAMILY 3005 ai_family not supported|EAI_MEMORY 3006 out of memory|EAI_NODATA 3007 no address|" +
  "EAI_NONAME 3008 unknown node or service|EAI_OVERFLOW 3009 argument buffer overflow|" +
  "EAI_PROTOCOL 3014 resolved protocol is unknown|EAI_SERVICE 3010 service not available for socket type|" +
  "EAI_SOCKTYPE 3011 socket type not supported|EALREADY 114 connection already in progress|EBADF 9 bad file descriptor|" +
  "EBUSY 16 resource busy or locked|ECANCELED 125 operation canceled|ECHARSET 4080 invalid Unicode character|" +
  "ECONNABORTED 103 software caused connection abort|ECONNREFUSED 111 connection refused|ECONNRESET 104 connection reset by peer|" +
  "EDESTADDRREQ 89 destination address required|EEXIST 17 file already exists|EFAULT 14 bad address in system call argument|" +
  "EFBIG 27 file too large|EHOSTUNREACH 113 host is unreachable|EINTR 4 interrupted system call|EINVAL 22 invalid argument|" +
  "EIO 5 i/o error|EISCONN 106 socket is already connected|EISDIR 21 illegal operation on a directory|" +
  "ELOOP 40 too many symbolic links encountered|EMFILE 24 too many open files|EMSGSIZE 90 message too long|" +
  "ENAMETOOLONG 36 name too long|ENETDOWN 100 network is down|ENETUNREACH 101 network is unreachable|ENFILE 23 file table overflow|" +
  "ENOBUFS 105 no buffer space available|ENODEV 19 no such device|ENOENT 2 no such file or directory|ENOMEM 12 not enough memory|" +
  "ENONET 64 machine is not on the network|ENOPROTOOPT 92 protocol not available|ENOSPC 28 no space left on device|" +
  "ENOSYS 38 function not implemented|ENOTCONN 107 socket is not connected|ENOTDIR 20 not a directory|" +
  "ENOTEMPTY 39 directory not empty|ENOTSOCK 88 socket operation on non-socket|ENOTSUP 95 operation not supported on socket|" +
  "EOVERFLOW 75 value too large for defined data type|EPERM 1 operation not permitted|EPIPE 32 broken pipe|EPROTO 71 protocol error|" +
  "EPROTONOSUPPORT 93 protocol not supported|EPROTOTYPE 91 protocol wrong type for socket|ERANGE 34 result too large|" +
  "EROFS 30 read-only file system|ESHUTDOWN 108 cannot send after transport endpoint shutdown|ESPIPE 29 invalid seek|" +
  "ESRCH 3 no such process|ETIMEDOUT 110 connection timed out|ETXTBSY 26 text file is busy|EXDEV 18 cross-device link not permitted|" +
  "UNKNOWN 4094 unknown error|EOF 4095 end of file|ENXIO 6 no such device or address|EMLINK 31 too many links|" +
  "EHOSTDOWN 112 host is down|EREMOTEIO 121 remote I/O error|ENOTTY 25 inappropriate ioctl for device|" +
  "EFTYPE 4028 inappropriate file type or format|EILSEQ 84 illegal byte sequence|ESOCKTNOSUPPORT 94 socket type not supported|" +
  "ENODATA 61 no data available|EUNATCH 49 protocol driver not attached|ENOEXEC 8 exec format error";
let errorsByNumber;
/** It is not for scripts. */
const errorMap = () =>
  (errorsByNumber ??= new Map(MESSAGES.matchAll(/(\w+) (\d+) ([^|]+)/g).map(([, name, number, text]) => [-number, [name, text]])));
const dlopen = table(
  "RTLD_LAZY 1 RTLD_NOW 2 RTLD_GLOBAL 256 RTLD_LOCAL 0 RTLD_DEEPBIND 8",
);
const defaultCipherList =
  "TLS_AES_256_GCM_SHA384:TLS_CHACHA20_POLY1305_SHA256:TLS_AES_128_GCM_SHA256:ECDHE-RSA-AES128-GCM-SHA256:" +
  "ECDHE-ECDSA-AES128-GCM-SHA256:ECDHE-RSA-AES256-GCM-SHA384:ECDHE-ECDSA-AES256-GCM-SHA384:" +
  "DHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-SHA256:DHE-RSA-AES128-SHA256:ECDHE-RSA-AES256-SHA384:DHE-RSA-AES256-SHA384:ECDHE-RSA-AE" +
  "S256-SHA256:DHE-RSA-AES256-SHA256:HIGH:!aNULL:!eNULL:!EXPORT:!DES:!RC4:!MD5:!PSK:!SRP:!CAMELLIA";
const crypto = table(
  "OPENSSL_VERSION_NUMBER 269488255 SSL_OP_ALL 4 SSL_OP_ALLOW_NO_DHE_KEX 0 SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION 0 " +
    "SSL_OP_CIPHER_SERVER_PREFERENCE 4194304 SSL_OP_CISCO_ANYCONNECT 0 SSL_OP_COOKIE_EXCHANGE 0 SSL_OP_CRYPTOPRO_TLSEXT_BUG 0 " +
    "SSL_OP_DONT_INSERT_EMPTY_FRAGMENTS 0 SSL_OP_LEGACY_SERVER_CONNECT 4 SSL_OP_NO_COMPRESSION 0 SSL_OP_NO_ENCRYPT_THEN_MAC 0 " +
    "SSL_OP_NO_QUERY_MTU 4096 SSL_OP_NO_RENEGOTIATION 0 SSL_OP_NO_SESSION_RESUMPTION_ON_RENEGOTIATION 0 SSL_OP_NO_SSLv2 0 " +
    "SSL_OP_NO_SSLv3 0 SSL_OP_NO_TICKET 16384 SSL_OP_NO_TLSv1 67108864 SSL_OP_NO_TLSv1_1 268435456 SSL_OP_NO_TLSv1_2 134217728 " +
    "SSL_OP_NO_TLSv1_3 536870912 SSL_OP_PRIORITIZE_CHACHA 0 SSL_OP_TLS_ROLLBACK_BUG 0 SSL_OP_MICROSOFT_SESS_ID_BUG 0 " +
    "SSL_OP_NETSCAPE_CHALLENGE_BUG 0 SSL_OP_NETSCAPE_REUSE_CIPHER_CHANGE_BUG 0 SSL_OP_SSLREF2_REUSE_CERT_TYPE_BUG 0 " +
    "SSL_OP_MICROSOFT_BIG_SSLV3_BUFFER 0 SSL_OP_MSIE_SSLV2_RSA_PADDING 0 SSL_OP_SSLEAY_080_CLIENT_DH_BUG 0 SSL_OP_TLS_D5_BUG 0 " +
    "SSL_OP_TLS_BLOCK_PADDING_BUG 0 SSL_OP_SINGLE_ECDH_USE 0 SSL_OP_SINGLE_DH_USE 0 SSL_OP_EPHEMERAL_RSA 0 SSL_OP_PKCS1_CHECK_1 0 " +
    "SSL_OP_PKCS1_CHECK_2 0 SSL_OP_NETSCAPE_CA_DN_BUG 0 SSL_OP_NETSCAPE_DEMO_CIPHER_CHANGE_BUG 0 ENGINE_METHOD_RSA 1 " +
    "ENGINE_METHOD_DSA 2 ENGINE_METHOD_DH 4 ENGINE_METHOD_RAND 8 ENGINE_METHOD_CIPHERS 64 ENGINE_METHOD_DIGESTS 128 " +
    "ENGINE_METHOD_PKEY_METHS 512 ENGINE_METHOD_PKEY_ASN1_METHS 1024 ENGINE_METHOD_EC 2048 ENGINE_METHOD_ALL 65535 " +
    "ENGINE_METHOD_NONE 0 DH_CHECK_P_NOT_SAFE_PRIME 2 DH_CHECK_P_NOT_PRIME 1 DH_UNABLE_TO_CHECK_GENERATOR 4 " +
    "DH_NOT_SUITABLE_GENERATOR 8 RSA_PKCS1_PADDING 1 RSA_NO_PADDING 3 RSA_PKCS1_OAEP_PADDING 4 RSA_X931_PADDING 5 " +
    "RSA_PKCS1_PSS_PADDING 6 RSA_PSS_SALTLEN_DIGEST -1 RSA_PSS_SALTLEN_MAX_SIGN -2 RSA_PSS_SALTLEN_AUTO -2",
);
Object.assign(crypto, { defaultCoreCipherList: defaultCipherList, defaultCipherList });
Object.assign(crypto, table("TLS1_VERSION 769 TLS1_1_VERSION 770 TLS1_2_VERSION 771 TLS1_3_VERSION 772"));
Object.assign(crypto, table("POINT_CONVERSION_COMPRESSED 2 POINT_CONVERSION_UNCOMPRESSED 4 POINT_CONVERSION_HYBRID 6"));
const priority = table(
  "PRIORITY_LOW 19 PRIORITY_BELOW_NORMAL 10 PRIORITY_NORMAL 0 PRIORITY_ABOVE_NORMAL -7 PRIORITY_HIGH -14 PRIORITY_HIGHEST -20",
);
const os = { __proto__: null, UV_UDP_REUSEADDR: 4, dlopen, errno, signals, priority };
const PHASES = {
  BEGIN: "B", END: "E", COMPLETE: "X", INSTANT: "I", ASYNC_BEGIN: "S", ASYNC_STEP_INTO: "T", ASYNC_STEP_PAST: "p", ASYNC_END: "F",
  NESTABLE_ASYNC_BEGIN: "b", NESTABLE_ASYNC_END: "e", NESTABLE_ASYNC_INSTANT: "n", FLOW_BEGIN: "s", FLOW_STEP: "t", FLOW_END: "f",
  METADATA: "M", COUNTER: "C", SAMPLE: "P", CREATE_OBJECT: "N", SNAPSHOT_OBJECT: "O", DELETE_OBJECT: "D", MEMORY_DUMP: "v", MARK: "R",
  CLOCK_SYNC: "c", ENTER_CONTEXT: "(", LEAVE_CONTEXT: ")", LINK_IDS: "=",
};
const groups = {
  __proto__: null,
  os, fs, crypto,
  get zlib() {
    return require("internal/zlib-constants");
  },
  get trace() {
    const letters = Object.entries(PHASES).map(([name, letter]) => ["TRACE_EVENT_PHASE_" + name, letter.charCodeAt(0)]);
    return Object.defineProperty(this, "trace", { __proto__: null, value: { __proto__: null, ...Object.fromEntries(letters) } }).trace;
  },
};
Object.defineProperties(groups, { errorMap: { __proto__: null, value: errorMap }, signals: { __proto__: null, value: signals } });
module.exports = Object.assign(table("", Object.prototype), dlopen, errno, priority, signals, fs, crypto);
for (const last of [/^SSL_OP_(MICROSOFT|NETSCAPE|SSLREF2|MSIE|SSLEAY|TLS_D5|TLS_BLOCK|SINGLE|EPHEMERAL|PKCS1)/, /^EXTENSIONLESS/]) {
  for (const name of Object.keys(module.exports).filter(name => last.test(name))) {
    delete module.exports[name];
    module.exports[name] = crypto[name] ?? fs[name];
  }
}
Object.freeze(Object.defineProperty(module.exports, binding.privateName("groups"), { __proto__: null, value: groups }));
