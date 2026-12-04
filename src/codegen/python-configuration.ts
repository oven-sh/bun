// What `configure` and `make install` generate for CPython: the files that `sysconfig` and build tools read.
import { readFileSync } from "fs";
import { join } from "path";

const words = (text: string) => text.trim().split(/\s+/);

// Every other HAVE_* of pyconfig.h.in is defined.
const neverThere = words(`
  ALIGNED_REQUIRED ALTZONE BLUETOOTH_BLUETOOTH_H BLUETOOTH_H BROKEN_MBSTOWCS BROKEN_NICE BROKEN_PIPE_BUF BROKEN_POLL
  BROKEN_POSIX_SEMAPHORES BROKEN_PTHREAD_SIGMASK BROKEN_UNSETENV BZLIB_H CONIO_H DB_H DECL_RTLD_MEMBER DECL_TZNAME
  DEV_PTC DIRECT_H EDITLINE_READLINE_H EXPLICIT_MEMSET FDWALK FORK1 FSEEK64 FTELL64 GCC_ASM_FOR_MC68881
  GDBM_DASH_NDBM_H GDBM_H GDBM_NDBM_H GETHOSTBYNAME_R_3_ARG GETHOSTBYNAME_R_5_ARG GLIBC_MEMMOVE_BUG IO_H
  IPA_PURE_CONST_BUG LARGEFILE_SUPPORT LIBDB LIBDLD LIBIEEE LIBSENDFILE LZMA_H MINIX_CONFIG_H NCURSES
  NCURSES_CURSES_H NCURSES_NCURSES_H NCURSES_PANEL_H NDIR_H NETCAN_CAN_H NETLINK_NETLINK_H
  NON_UNICODE_WCHAR_T_REPRESENTATION PANEL PLOCK PROCESS_H PTHREAD_DESTRUCTOR PTHREAD_INIT
  PTHREAD_STUBS READLINE_READLINE_H RTPSPAWN STROPTS_H
  STRUCT_STATX_STX_ATOMIC_WRITE_UNIT_MAX_OPT STRUCT_STATX_STX_ATOMIC_WRITE_UNIT_MIN
  STRUCT_STATX_STX_DIO_READ_OFFSET_ALIGN STRUCT_STATX_STX_SUBVOL SYS_AUDIOIO_H SYS_BSDTTY_H SYS_DEVPOLL_H SYS_DIR_H
  SYS_LOADAVG_H SYS_MEMFD_H SYS_MKDEV_H SYS_MODEM_H SYS_NDIR_H SYS_TERMIO_H TZNAME
  UUID_GENERATE_TIME_SAFE_STABLE_MAC ZDICT_H ZLIB_H ZSTD_H _GETPTY`);
const onlyOnDarwin = words(`
  BROKEN_SEM_GETVALUE DYLD_SHARED_CACHE_CONTAINS_PATH PTHREAD_COND_TIMEDWAIT_RELATIVE_NP SYS_KERN_CONTROL_H
  SYS_SYS_DOMAIN_H UTIL_H UUID_UUID_H`);
const onlyOnFreeBSD = words(`
  LIBUTIL_H PTHREAD_GET_NAME_NP PTHREAD_NP_H PTHREAD_SET_NAME_NP SYS_ENDIAN_H UUID_CREATE UUID_ENC_BE`);
const notOnFreeBSD = words(`ALLOCA_H POSIX_SPAWN_SETSID SYS_XATTR_H TMPNAM_R SEM_CLOCKWAIT SYS_PIDFD_H DLADDR1 UTMP_H`);
const notOnLinux = words(`
  CHFLAGS CTERMID_R KQUEUE LCHFLAGS LCHMOD MAXLOGNAME NDBM_H SOCKADDR_SA_LEN STAT_TV_NSEC2 STRUCT_STAT_ST_BIRTHTIME
  STRUCT_STAT_ST_FLAGS STRUCT_STAT_ST_GEN SYSCTLBYNAME SYS_EVENT_H SYS_LOCK_H SYS_SYSCTL_H`);
const notOnDarwin = words(`
  ACCEPT4 CLEARENV CLOCK_NANOSLEEP COPY_FILE_RANGE DL_ITERATE_PHDR DUP3 ENDIAN_H EVENTFD EXPLICIT_BZERO FDATASYNC
  FEXECVE FUTIMESAT GETHOSTBYNAME_R GETHOSTBYNAME_R_6_ARG GETRANDOM GETRESGID GETRESUID HTOLE64 LINK_H MEMFD_CREATE
  MEMRCHR PIPE2 POSIX_FADVISE POSIX_FALLOCATE PPOLL PTHREAD_CONDATTR_SETCLOCK PTHREAD_GETCPUCLOCKID
  SCHED_RR_GET_INTERVAL SCHED_SETAFFINITY SCHED_SETPARAM SCHED_SETSCHEDULER SEM_TIMEDWAIT SETRESGID SETRESUID
  SIGTIMEDWAIT SIGWAITINFO STAT_TV_NSEC SYS_AUXV_H SYS_EVENTFD_H SYS_SOUNDCARD_H SYS_TIMERFD_H TIMERFD_CREATE UUID_H`);
const onlyOnLinux = words(`
  ASM_TYPES_H BIND_TEXTDOMAIN_CODESET DECL_PR_SET_VMA_ANON_NAME EPOLL EPOLL_CREATE1 GETRANDOM_SYSCALL GETSPENT GETSPNAM
  LIBINTL_H MREMAP NCURSESW_CURSES_H NCURSESW_NCURSES_H NCURSESW_PANEL_H NETPACKET_PACKET_H PREADV2 PRLIMIT
  PROCESS_VM_READV PTHREAD_GETATTR_NP PTY_H PWRITEV2 SETNS SHADOW_H SOCKADDR_ALG SPLICE STATX
  STRUCT_STATX_STX_DIO_MEM_ALIGN STRUCT_STATX_STX_MNT_ID SYS_EPOLL_H SYS_SENDFILE_H SYS_SYSMACROS_H UNSHARE
  UUID_GENERATE_TIME_SAFE`);
const onlyInGlibc = words(`
  CLOSEFROM CLOSE_RANGE DECL_RTLD_DEEPBIND DLADDR1 POSIX_SPAWN_FILE_ACTIONS_ADDCLOSEFROM_NP SEM_CLOCKWAIT SYS_PIDFD_H
  TMPNAM_R`);
const notInMusl = words(`BACKTRACE EXECINFO_H GETWD`);
const switchedOn = words(`
  DOUBLE_IS_LITTLE_ENDIAN_IEEE754 ENABLE_IPV6 MVWDELCH_IS_EXPRESSION PTHREAD_SYSTEM_SCHED_SUPPORTED
  PY_COERCE_C_LOCALE PY_SQLITE_ENABLE_LOAD_EXTENSION PY_SQLITE_HAVE_SERIALIZE PY_SSL_DEFAULT_CIPHERS Py_REMOTE_DEBUG
  SIZEOF__BOOL STDC_HEADERS SYS_SELECT_WITH_SYS_TIME WITH_DECIMAL_CONTEXTVAR WITH_DOC_STRINGS WITH_MIMALLOC
  WITH_PYMALLOC _ALL_SOURCE _DARWIN_C_SOURCE _GNU_SOURCE _HPUX_ALT_XOPEN_SOCKET_API _LARGEFILE_SOURCE _NETBSD_SOURCE
  _OPENBSD_SOURCE _POSIX_PTHREAD_SEMANTICS _Py_FFI_SUPPORT_C_COMPLEX _Py_HAVE_STRERROR_R _Py_STACK_GROWS_DOWN
  _Py_WITH_FRAME_POINTERS _REENTRANT _TANDEM_SOURCE __BSD_VISIBLE __EXTENSIONS__`);

/** The names are relative to the prefix, which the runtime replaces in what it finds as `<name>.in`. */
export function configurationFiles(cpython: string, prefix: string, arch: string, system: string) {
  const read = (name: string) => readFileSync(join(cpython, name), "utf8");
  const [darwin, freebsd, linux] = ["darwin", "freebsd", "linux"].map(name => system.startsWith(name));
  const multiarch = darwin ? system : `${arch}-${system.replace(/[\d.]+$/, "")}`;
  const musl = multiarch.endsWith("musl");
  const x64 = arch === "x86_64";
  const absent = new Set([
    ...neverThere,
    ...(linux ? notOnLinux : onlyOnLinux),
    ...(darwin ? notOnDarwin : onlyOnDarwin),
    ...(freebsd ? notOnFreeBSD : onlyOnFreeBSD),
    ...(darwin || musl ? onlyInGlibc : []),
    ...(musl ? notInMusl : []),
    ...(x64 ? [] : ["GCC_ASM_FOR_X64", "GCC_ASM_FOR_X87"]),
    ...(x64 || darwin ? ["USABLE_WCHAR_T"] : []),
  ]);
  const longDouble = darwin && !x64 ? 8 : 16;
  const values: Record<string, string | number> = {
    ...Object.fromEntries(switchedOn.map(name => [name, 1])),
    ...Object.fromEntries(words("FLOAT INT PID_T WCHAR_T").map(type => [`SIZEOF_${type}`, 4])),
    ...Object.fromEntries(
      words("DOUBLE LONG LONG_LONG OFF_T PTHREAD_T SIZE_T TIME_T UINTPTR_T VOID_P").map(type => [`SIZEOF_${type}`, 8]),
    ),
    ALIGNOF_LONG: 8,
    ALIGNOF_MAX_ALIGN_T: longDouble,
    ALIGNOF_SIZE_T: 8,
    PY_BUILTIN_HASHLIB_HASHES: '"md5,sha1,sha2,sha3,blake2"',
    RETSIGTYPE: "void",
    SIZEOF_FPOS_T: linux ? 16 : 8,
    SIZEOF_LONG_DOUBLE: longDouble,
    SIZEOF_PTHREAD_KEY_T: darwin ? 8 : 4,
    SIZEOF_SHORT: 2,
    SOABI_PLATFORM: `"${multiarch}"`,
    _FILE_OFFSET_BITS: 64,
    _PYTHONFRAMEWORK: '""',
    _PYTHREAD_NAME_MAXLEN: darwin ? 63 : freebsd ? 19 : 15,
    ...(linux && { MAJOR_IN_SYSMACROS: 1, _Py_HAVE_PR_SET_VMA_ANON_NAME: 1 }),
    ...(!freebsd && { PY_HAVE_PERF_TRAMPOLINE: 1 }),
    ...(darwin
      ? { WITH_DYLD: 1 }
      : {
          PTHREAD_KEY_T_IS_COMPATIBLE_WITH_INT: 1,
          _POSIX_C_SOURCE: "202405L",
          _XOPEN_SOURCE: 800,
          _XOPEN_SOURCE_EXTENDED: 1,
        }),
  };
  function valueOf(name: string) {
    if (name.startsWith("__STDC_WANT_")) return 1;
    if (!name.startsWith("HAVE_")) return values[name];
    if (!absent.has(name.slice(5)) && (linux || !name.startsWith("HAVE_LINUX_"))) return 1;
    return /^HAVE_DECL_(?!TZNAME)/.test(name) ? 0 : undefined;
  }

  const [major, minor, micro] = read("Include/patchlevel.h")
    .match(/PY_VERSION +"(.*)"/)![1]
    .split(".")
    .map(Number);
  const version = `${major}.${minor}`;
  const library = `lib/python${version}`;
  const config = `${library}/config-${version}-${multiarch}`;
  const shared = darwin ? "-bundle -undefined dynamic_lookup" : "-shared";
  const [base, optimize] = ["-fno-strict-overflow -Wsign-compare", "-DNDEBUG -g -O3 -Wall"];
  const host = darwin ? `${arch}-apple-darwin` : `${arch}-${x64 && linux ? "pc" : "unknown"}-${system}`;
  const make: Record<string, string | number> = {
    ...Object.fromEntries(
      words(`
        ABIFLAGS ABI_THREAD BASECPPFLAGS BASEMODLIBS BUILDEXE CFLAGSFORSHARED CONFIGURE_CFLAGS CONFIGURE_CPPFLAGS
        CONFIGURE_LDFLAGS CONFIG_ARGS CPPFLAGS EXE EXTRA_CFLAGS HOSTRUNNER LDFLAGS LIBC LIBPYTHON LINKFORSHARED
        LOCALMODLIBS MODLIBS PY3LIBRARY PYTHONFRAMEWORK PYTHONFRAMEWORKINSTALLDIR PYTHONFRAMEWORKPREFIX
        PY_CFLAGS_NODIST PY_CORE_LDFLAGS PY_CPPFLAGS PY_LDFLAGS PY_LDFLAGS_NODIST RUNSHARED UNIVERSALSDK VPATH
        WHEEL_PKG_DIR`).map(name => [name, ""]),
    ),
    ...Object.fromEntries(
      Object.entries({
        "prefix exec_prefix host_prefix host_exec_prefix": prefix,
        "BINLIBDEST DESTLIB LIBDEST MACHDESTLIB": `${prefix}/${library}`,
        "CONFINCLUDEDIR INCLUDEDIR": `${prefix}/include`,
        "CONFINCLUDEPY INCLUDEPY": `${prefix}/include/python${version}`,
        "LIBDIR SCRIPTDIR": `${prefix}/lib`,
        "LIBPL srcdir abs_srcdir abs_builddir": `${prefix}/${config}`,
        "BLDLIBRARY INSTSONAME LDLIBRARY LIBRARY": `libpython${version}.a`,
        "BLDSHARED LDSHARED": `cc ${shared}`,
        "BUILDPYTHON PYTHON": "python",
        "BUILD_GNU_TYPE HOST_GNU_TYPE": host,
        "CC LINKCC": "cc",
        "CFLAGS PY_CFLAGS PY_CORE_CFLAGS": `${base} ${optimize}`,
        "LDVERSION VERSION": version,
        "LIBM SYSLIBS": darwin ? "" : "-lm",
        "LIBS SHLIBS": "-ldl",
        "PY_ENABLE_SHARED STATIC_LIBPYTHON": 0,
      }).flatMap(([names, value]) => words(names).map(name => [name, value])),
    ),
    AR: "ar",
    ARFLAGS: "rcs",
    BASECFLAGS: base,
    BINDIR: `${prefix}/bin`,
    CCSHARED: darwin ? "" : "-fPIC",
    CXX: "c++",
    DESTSHARED: `${prefix}/${library}/lib-dynload`,
    EXENAME: `${prefix}/bin/python${version}`,
    EXT_SUFFIX: `.bun-${major}${minor}-${multiarch}.so`,
    GNULD: darwin ? "no" : "yes",
    LDCXXSHARED: `c++ ${shared}`,
    LIBPC: `${prefix}/lib/pkgconfig`,
    MACHDEP: system.split(/[-.]/)[0],
    MACOSX_DEPLOYMENT_TARGET: darwin ? "13.0" : "",
    MANDIR: `${prefix}/share/man`,
    MULTIARCH: multiarch,
    OPT: optimize,
    PLATLIBDIR: "lib",
    PYTHONFRAMEWORKDIR: "no-framework",
    SHELL: "/bin/sh -e",
    SHLIB_SUFFIX: ".so",
    SOABI: `bun-${major}${minor}-${multiarch}`,
    TEST_MODULES: "yes",
    TZPATH: "/usr/share/zoneinfo:/usr/lib/zoneinfo:/usr/share/lib/zoneinfo:/etc/zoneinfo",
    datarootdir: `${prefix}/share`,
  };

  const variables = { ...make };
  const header = read("pyconfig.h.in").replace(/^#( *)undef (\w+)$/gm, (line, indent, name) => {
    const value = valueOf(name);
    if (!indent && /^([A-Z]|_Py_)/.test(name)) variables[name] = value?.replaceAll?.('"', "") ?? value ?? 0;
    return value === undefined ? `/* ${line} */` : `#${indent}define ${name} ${value}`;
  });
  const sorted = Object.entries(variables).sort(([a], [b]) => (a < b ? -1 : 1));
  const inPython = (value: string | number) => JSON.stringify(value).replace(`"${prefix}`, 'prefix + "');
  const installed = {
    ...Object.fromEntries(words("base platbase installed_base installed_platbase").map(name => [name, prefix])),
    ...Object.fromEntries(words("abi_thread abiflags py_version_nodot_plat").map(name => [name, ""])),
    implementation: "Python",
    implementation_lower: "python",
    platlibdir: "lib",
    projectbase: make.BINDIR,
    py_version: `${version}.${micro}`,
    py_version_nodot: `${major}${minor}`,
    py_version_short: version,
  };
  const versionInfo = { major, minor, micro, releaselevel: "final", serial: 0 };
  const stableSuffix = `.abi3t-${multiarch}.so`;
  const details = {
    schema_version: "1.0",
    base_prefix: prefix,
    base_interpreter: make.EXENAME,
    platform: darwin
      ? `macosx-${make.MACOSX_DEPLOYMENT_TARGET}-${x64 ? arch : "arm64"}`
      : freebsd
        ? `freebsd-${system.slice(7)}-RELEASE-${x64 ? "amd64" : "arm64"}`
        : `linux-${arch}`,
    language: { version, version_info: versionInfo },
    implementation: {
      name: "bun",
      cache_tag: `bun-${major}${minor}`,
      version: versionInfo,
      hexversion: (major << 24) | (minor << 16) | (micro << 8) | 0xf0,
      _multiarch: multiarch,
      supports_isolated_interpreters: true,
    },
    abi: { flags: [], extension_suffix: make.EXT_SUFFIX, stable_abi_suffix: stableSuffix },
    suffixes: { source: [".py"], bytecode: [".pyc"], extensions: [make.EXT_SUFFIX, stableSuffix, ".abi3t.so", ".so"] },
    c_api: { headers: make.INCLUDEPY, pkgconfig_path: make.LIBPC },
  };
  const directories = { libdir: make.LIBDIR, includedir: make.INCLUDEDIR };
  const fillIn = (name: string) => read(name).replace(/@(\w+)@/g, (_, name) => `${directories[name] ?? make[name]}`);
  // A program that embeds Python is a library that names a loader.
  const hosted = `-shared ${make.CCSHARED} ${make.INCLUDEPY}/hosted.c`;
  const embed = fillIn("Misc/python-embed.pc.in")
    .replace(/^Libs: .*/m, `Libs: ${hosted}`)
    .replace(/^Cflags: .*/m, `$& ${make.CCSHARED}`);
  const data = `_${make.MACHDEP}_${multiarch}`;
  return {
    [`include/python${version}/pyconfig.h`]: header,
    [`lib/pkgconfig/python-${version}.pc.in`]: fillIn("Misc/python.pc.in"),
    [`lib/pkgconfig/python${major}.pc.in`]: fillIn("Misc/python.pc.in"),
    [`${config}/Makefile.in`]: Object.entries(make)
      .map(([name, value]) => `${name}=\t${value}\n`)
      .join(""),
    [`${config}/python-config.py.in`]: fillIn("Misc/python-config.in")
      .replace("'-lpython' + pyver + sys.abiflags", JSON.stringify(hosted))
      .replace("getvar('CFLAGS').split()", "$& + [getvar('CCSHARED')]"),
    [`include/python${version}/hosted.c.in`]:
      `static const char loader[] __attribute__((section(".interp"), used)) = "${prefix}/libexec/loader";\n` +
      `int hosted(void) __asm__("main");\n__attribute__((visibility("default"))) int (*_Py_HostedMain)(void) = hosted;\n`,
    [`lib/pkgconfig/python-${version}-embed.pc.in`]: embed,
    [`lib/pkgconfig/python${major}-embed.pc.in`]: embed,
    [`${library}/build-details.json.in`]: JSON.stringify(details, null, 2) + "\n",
    [`${library}/_sysconfig_vars_${data}.json.in`]: JSON.stringify({ ...variables, ...installed }, null, 2),
    [`${library}/_sysconfigdata_${data}.py`]:
      "from sys import base_prefix as prefix\nbuild_time_vars = {\n" +
      sorted.map(([name, value]) => `    "${name}": ${inPython(value)},\n`).join("") +
      "}\n",
  };
}
