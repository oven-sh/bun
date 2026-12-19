//! Unified module for controlling and managing environment variables in Bun.
//!
//! This library uses metaprogramming to achieve type-safe accessors for environment variables.
//! Calling .get() on any of the environment variables will return the correct environment variable
//! type, whether it's a string, unsigned or boolean. This library also caches the environment
//! variables for you, for slightly faster access.
//!
//! If default values are provided, the .get() method is guaranteed not to return a nullable type,
//! whereas if no default is provided, the .get() method will return an optional type.
//!
//! Note that environment variables may fail to parse silently. If they do fail to parse, the
//! default is to show a debug warning and treat them as not set. This behavior can be customized,
//! but environment variables are not meant to be a robust configuration mechanism. If you do think
//! your feature needs more customization, consider using other means. The reason we have decided
//! upon this behavior is to avoid panics due to environment variable pollution.
//!
//! TODO(markovejnovic): It would be neat if this library supported loading floats as
//!                      well as strings, integers and booleans, but for now this will do.
//!
//! TODO(markovejnovic): As this library migrates away from bun.getenvZ, it should return
//!                      NUL-terminated slices, rather than plain slices. Perhaps there should be a
//!                      .getZ() accessor?
//!
//! TODO(markovejnovic): This current implementation kind of does redundant work. Instead of
//!                      scanning envp, and preparing everything on bootup, we lazily load
//!                      everything. This means that we potentially scan through envp a lot of
//!                      times, even though we could only do it once.

// `New`/`PlatformSpecificNew` are `macro_rules!` that emit a module per env var; the macros
// must be defined (or `#[macro_use]`d) before the declarations.

use core::sync::atomic::{AtomicPtr, AtomicU8, AtomicU64, AtomicUsize, Ordering};

// MOVE_DOWN: bun_core::ZStr → bun_core (move-in pass).
use crate::ZStr;

/// Parses the value of a boolean variable that can also be set in a `.env` file. The accessors
/// below only read the process environment.
pub use kind::boolean::string_is_truthy;

/// Whether whoever started the process has all of its privileges. If not (setuid, setgid, file capabilities), the
/// environment and the working directory are those of somebody with fewer. `main` asks before a script can change the ids.
/// A Bun that such a program starts finds the same working directory, but its environment is what the program gives it.
pub fn is_trusted() -> bool {
    #[cfg(unix)]
    return untrusted_caller().is_none();
    #[cfg(not(unix))]
    true
}

#[cfg(unix)]
struct Caller {
    /// `None` if there are several, or if the variable does not name one.
    uid: Option<libc::uid_t>,
    /// For the environment of a child. After `setuid(0)`, the kernel no longer tells it.
    variable: crate::ZBox,
}

#[cfg(unix)]
fn untrusted_caller() -> Option<&'static Caller> {
    static CALLER: crate::Once<Option<Caller>> = crate::Once::new();
    let caller = CALLER.get_or_init(|| {
        // SAFETY: no precondition.
        let real_ids = || unsafe { (libc::getuid(), libc::getgid()) };
        // SAFETY: no precondition.
        let effective_ids = || unsafe { (libc::geteuid(), libc::getegid()) };
        let inherited = inherited_caller();
        // macOS does not mark a child that has only inherited the effective ids of its parent.
        let has_inherited_effective_ids = inherited.is_some() && effective_ids() != real_ids();
        // With the ids of the caller, there is nothing to keep from them.
        let earlier = inherited.filter(|caller| *caller != Some(real_ids()));
        let ids = match has_elevated_privileges() || has_inherited_effective_ids {
            // To name only the nearer of two callers would be to trust the folder and the files of the other.
            true => earlier.is_none().then(real_ids),
            false => earlier?,
        };
        let uid = ids.map(|(uid, _)| uid);
        let variable = crate::ZBox::from_bytes(match ids {
            Some((uid, gid)) => format!("BUN_UNTRUSTED_CALLER={uid}:{gid}"),
            None => "BUN_UNTRUSTED_CALLER=unknown".into(),
        });
        Some(Caller { uid, variable })
    });
    caller.as_ref()
}

/// Anybody can set the variable for a process without elevated privileges, which then only trusts less.
/// `None` if it is missing or empty, `Some(None)` if it is not `uid:gid`.
#[cfg(unix)]
fn inherited_caller() -> Option<Option<(libc::uid_t, libc::gid_t)>> {
    // SAFETY: `main` is the first to ask, before there is a thread that changes the environment.
    let value = unsafe {
        let value = libc::getenv(c"BUN_UNTRUSTED_CALLER".as_ptr());
        (!value.is_null()).then(|| core::ffi::CStr::from_ptr(value))?
    };
    let id = |digits: &[u8]| {
        crate::fmt::parse_decimal(digits).filter(|_| digits.iter().all(u8::is_ascii_digit))
    };
    let parse = || {
        let (uid, gid) = crate::strings::split_once_char(value.to_bytes(), b':')?;
        Some((id(uid)?, id(gid)?))
    };
    (!value.is_empty()).then(parse)
}

/// The `BUN_UNTRUSTED_CALLER=` entry to add to the explicit environment of a child, unless it has one. An empty value tells
/// the child that it can trust its working directory.
#[cfg(unix)]
pub fn missing_caller_env_entry(
    environment: &[Option<crate::CStrRef<'_>>],
) -> Option<crate::CStrRef<'static>> {
    let caller = untrusted_caller()?;
    let is_caller = |entry: &crate::CStrRef<'_>| {
        (entry.to_cstr().to_bytes()).starts_with(b"BUN_UNTRUSTED_CALLER=")
    };
    (!environment.iter().flatten().any(is_caller)).then(|| caller.variable.as_zstr().into())
}

/// # Safety
/// `environment` points to `len` C strings or null pointers.
#[cfg(unix)]
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__missingCallerEnvEntry(
    environment: *const Option<crate::CStrRef<'_>>,
    len: usize,
) -> Option<crate::CStrRef<'static>> {
    // SAFETY: per the contract.
    missing_caller_env_entry(unsafe { core::slice::from_raw_parts(environment, len) })
}

/// The condition of `SafeGetenv` in Node.js. Unlike `has_elevated_privileges()`, a mark of SELinux or AppArmor counts.
#[cold]
pub fn node_trusts_environment() -> bool {
    static IS_TRUSTED: crate::Once<bool> = crate::Once::new();
    *IS_TRUSTED.get_or_init(|| {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            auxv_entry(libc::AT_SECURE) == 0
                || (!started_setuid_or_setgid()
                    && permitted_capabilities() == Some(1 << NET_BIND_SERVICE))
        }
        #[cfg(all(unix, not(any(target_os = "linux", target_os = "android"))))]
        // SAFETY: none has a precondition.
        unsafe {
            libc::getuid() == libc::geteuid() && libc::getgid() == libc::getegid()
        }
        #[cfg(windows)]
        true
    })
}

#[cfg(any(target_os = "linux", target_os = "android"))]
const NET_BIND_SERVICE: u64 = 10;

#[cfg(any(target_os = "linux", target_os = "android"))]
fn auxv_entry(name: libc::c_ulong) -> libc::c_ulong {
    // SAFETY: it only reads the vector that the kernel gave the process.
    unsafe { libc::getauxval(name) }
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn started_setuid_or_setgid() -> bool {
    [libc::AT_UID, libc::AT_GID].map(auxv_entry) != [libc::AT_EUID, libc::AT_EGID].map(auxv_entry)
}

#[cfg(any(target_os = "linux", target_os = "android"))]
fn permitted_capabilities() -> Option<u64> {
    const CAPABILITY_VERSION_3: u32 = 0x2008_0522;
    let mut header = [CAPABILITY_VERSION_3, 0];
    // Twice effective, permitted, inheritable.
    let mut sets = [[0u32; 3]; 2];
    // SAFETY: the layouts of `__user_cap_header_struct` and of two `__user_cap_data_struct`.
    let result = unsafe { libc::syscall(libc::SYS_capget, &raw mut header, &raw mut sets) };
    (result == 0).then(|| u64::from(sets[0][1]) | u64::from(sets[1][1]) << 32)
}

/// By setuid, setgid or file capabilities. A service that SELinux or AppArmor has marked keeps its variables.
#[cfg(any(target_os = "linux", target_os = "android"))]
pub fn has_elevated_privileges() -> bool {
    if auxv_entry(libc::AT_SECURE) == 0 {
        return false;
    }
    if started_setuid_or_setgid() {
        return true;
    }
    if auxv_entry(libc::AT_UID) == 0 {
        return false;
    }
    let Some(permitted) = permitted_capabilities() else {
        return true;
    };
    // The parent hands down ambient capabilities, and a file with capabilities clears them.
    let is_ambient = |capability: u64| {
        let is_set = libc::PR_CAP_AMBIENT_IS_SET as libc::c_ulong;
        let (capability, unused) = (capability as libc::c_ulong, 0 as libc::c_ulong);
        // SAFETY: integers only.
        unsafe { libc::prctl(libc::PR_CAP_AMBIENT, is_set, capability, unused, unused) == 1 }
    };
    (0..64).any(|it| permitted >> it & 1 != 0 && it != NET_BIND_SERVICE && !is_ambient(it))
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "android"))))]
pub fn has_elevated_privileges() -> bool {
    // SAFETY: no precondition.
    unsafe { libc::issetugid() != 0 }
}

/// With a borrowed group or capability, new files still belong to whoever started the process, who can rewrite them.
pub fn can_store_code_on_disk() -> bool {
    #[cfg(unix)]
    // SAFETY: no precondition.
    return untrusted_caller()
        .is_none_or(|caller| (caller.uid).is_some_and(|uid| uid != unsafe { libc::geteuid() }));
    #[cfg(not(unix))]
    true
}

/// `dlopen()` looks for a relative name with a slash in the working directory. On macOS, also for one without.
pub fn can_load_library(name: &[u8]) -> bool {
    is_trusted()
        || name.starts_with(b"/")
        || !(cfg!(target_os = "macos") || crate::strings::contains_char(name, b'/'))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__canLoadLibrary(name: *const core::ffi::c_char) -> bool {
    // SAFETY: C++ passes a C string.
    can_load_library(unsafe { core::ffi::CStr::from_ptr(name) }.to_bytes())
}

/// What Bun, a library in it, or the libc, shell or interpreter of a child reads to load code, write a file, trust a peer
/// or pick a route. `HOME` and `PATH` stay, as under any other setuid program.
#[cfg(unix)]
fn is_unsafe_variable_name(name: &[u8]) -> bool {
    const PREFIXES: &str = "\
        ANSIBLE_ ASDF_ AWS_ BASH BAT_ BAZELISK_ BUNDLE_ BUN_ BZR_ CARGO CCACHE_ CGO_ CLOUDSDK_ \
        CMAKE_ COMPLUS_ COMPOSER CONDA_ CONTAINERS_ CORECLR_ COREPACK_ CUDA_INJECTION CURL_ \
        DATABASE DBUS_ DENO_ DOCKER_ DOTNET_ DYLD_ ELECTRON_ ELIXIR_ EMACS ERL_ ESBUILD_ \
        FZF_DEFAULT GCC_ GDK_PIXBUF_ GEM_ GHC_ GIGACAGE_ GIO_ GIT_ GOCACHE GRADLE_ GROFF_ GSS \
        GST_ GTK_ GUILE_ HELM_ HOMEBREW_ ICU_ JAVA_ JDK_ JSC_ JULIA_ JUPYTER_ JavaScriptCore KRB5 \
        KUBECTL_ LDAP LD_ LESS LIBGL_ LIBPAS LIBVA_ LSQUIC_ LUAROCKS_ LUA_ MAGICK_ MALLOC MARIADB \
        MAVEN_ MIMALLOC_ MISE_ MONO_ MSBUILD MYSQL NAPI_RS_ NIX_ NODENV_ NODE_ NPM_CONFIG_ NUGET_ \
        NVM_ OCAML OCL_ICD_ ODBC OPAM OPENSSL_ PAS_ PERL PG PHP PIP_ PKG_CONFIG PLAYWRIGHT_ PNPM_ \
        POETRY_ POSTGRES PRISMA_ PSQL PUPPETEER_ PYENV_ PYTHON QML QT_ RBENV_ RPM_ RSYNC_ RUBY \
        RUSTC RUSTDOC RUSTUP_ R_ENVIRON R_LIBS R_PROFILE S3_ SASL_ SIMDUTF_ SQLITE SSH_ASKPASS \
        SSH_SK_ SSL_CERT_ SVN_ SYSPROF_ SYSTEMD_ TERMINFO TEXMF TF_CLI_ TLS_ TS_NODE_ TZONE_ UV_ \
        VIM VK_ VOLTA_ WEBKIT WTF_ XDG_ YARN_ ZIG_ _JAVA_ __EGL_ bmalloc_";
    const NAMES: &str = "\
        ALL_PROXY ANT_ARGS ANT_HOME ANT_OPTS APT_CONFIG AR AS AWKLIBPATH AWKPATH AZURE_CONFIG_DIR \
        AZURE_EXTENSION_DIR BIOME_BINARY BROWSER CC CDPATH CFLAGS CHROME_BIN CHROME_DEVEL_SANDBOX \
        CHROME_PATH CLASSPATH COMPILER_PATH CPATH CPLUS_INCLUDE_PATH CPP CPPFLAGS CVSEDITOR \
        CVSROOT CVS_RSH CXX CXXFLAGS C_INCLUDE_PATH DEPENDENCIES_OUTPUT EDITOR ENV EXINIT FCEDIT \
        FFREPORT FPATH FTP_PROXY GCONV_PATH GEMRC GETCONF_DIR GHCRTS GH_CONFIG_DIR GH_EDITOR \
        GH_PAGER GI_TYPELIB_PATH GLIBC_TUNABLES GNUMAKEFLAGS GNUPGHOME GOAUTH GOBIN GODEBUG GOENV \
        GOFLAGS GOINSECURE GOMODCACHE GONOPROXY GONOSUMDB \
        GOOGLE_EXTERNAL_ACCOUNT_ALLOW_EXECUTABLES GOPACKAGESDRIVER GOPATH GOPRIVATE GOPROXY GOROOT \
        GOSUMDB GOTMPDIR GOTOOLCHAIN GOTOOLDIR GOVCS GOWORK GS_LIB GS_OPTIONS HGEDITOR HGMERGE \
        HGRCPATH HOSTALIASES HTTPS_PROXY HTTP_PROXY IFS IPYTHONDIR JRE_HOME KUBECONFIG KUBE_EDITOR \
        LD LDFLAGS LIBRARY_PATH LOCALDOMAIN LOCPATH MAILCAPS MAKE MAKEFILES MAKEFLAGS MANPAGER \
        MEMUSAGE_OUTPUT MIX_ARCHIVES MIX_HOME MI_VERBOSE NETRC NIS_PATH NLSPATH NMAPDIR NO_PROXY \
        NPM_EXECPATH NPM_NODE_EXECPATH NULLCMD OBJC_INCLUDE_PATH P4CONFIG P4DIFF P4EDITOR P4MERGE \
        PAGER PATH_LOCALE PS4 READNULLCMD REDIS_URL REQUESTS_CA_BUNDLE RESOLV_HOST_CONF \
        RES_OPTIONS RIPGREP_CONFIG_PATH RUSTFLAGS SCREENRC SDKROOT SHELL SHELLOPTS \
        SSH_PKCS11_HELPER SSLKEYLOGFILE SUDO_ASKPASS SUDO_EDITOR SUNPRO_DEPENDENCIES \
        SWC_BINARY_PATH SYSTEM_WGETRC TAR_OPTIONS TCLLIBPATH TCL_LIBRARY TEMP TERMCAP TERMPATH \
        TEXINPUTS TK_LIBRARY TMP TMPDIR TURBO_BINARY_PATH TZDIR VALKEY_URL VIRTUAL_ENV VISUAL \
        WGETRC ZDOTDIR ZIPOPT";
    // `fork()` and `node:cluster` tell a child about its parent with five of these. `main` has checked who the parent is.
    const KEPT: [&[u8]; 11] = [
        b"BUN_CHANNEL_NOT_CLUSTER",
        b"BUN_CHANNEL_V8",
        b"BUN_DEBUG_QUIET_LOGS",
        b"BUN_ENV",
        b"NODE_CHANNEL_FD",
        b"NODE_CHANNEL_SERIALIZATION_MODE",
        b"NODE_DISABLE_COLORS",
        b"NODE_ENV",
        b"NODE_NO_WARNINGS",
        b"NODE_UNIQUE_ID",
        b"UV_THREADPOOL_SIZE",
    ];
    let starts_with = |prefix: &str| {
        (name.get(..prefix.len())).is_some_and(|it| it.eq_ignore_ascii_case(prefix.as_bytes()))
    };
    let is_kept =
        KEPT.contains(&name) && (name != b"NODE_UNIQUE_ID" || NODE_CHANNEL_FD::get().is_some());
    !is_kept
        && (PREFIXES.split_ascii_whitespace().any(starts_with)
            || (NAMES.split_ascii_whitespace()).any(|it| it.as_bytes().eq_ignore_ascii_case(name)))
}

/// Takes them out of `environ`, as glibc does with `LD_PRELOAD`. To hide them from each reader would leave them to
/// `process.env`, to the libraries, and to a child that is started after `setuid(0)` and so trusts what it inherits. Adds
/// what tells a child about the caller.
///
/// # Safety
/// There is no other thread that reads the environment.
#[cfg(unix)]
#[cold]
pub unsafe fn remove_unsafe_variables() {
    let environ = crate::c_environ().cast_mut();
    if environ.is_null() {
        return;
    }
    let (mut read, mut kept) = (environ, environ);
    // SAFETY: `environ` is a writable array of C strings that ends in null, and `kept` never passes `read`.
    unsafe {
        while !(*read).is_null() {
            let entry = core::ffi::CStr::from_ptr(*read).to_bytes();
            let name_len = crate::strings::index_of_char_usize(entry, b'=').unwrap_or(entry.len());
            if !is_unsafe_variable_name(&entry[..name_len]) {
                *kept = *read;
                kept = kept.add(1);
            }
            read = read.add(1);
        }
        *kept = core::ptr::null();
        if let Some(caller) = untrusted_caller() {
            libc::putenv(caller.variable.as_ptr().cast_mut());
        }
    }
}

fn read(key: &ZStr) -> Option<&'static [u8]> {
    crate::getenv_z(key).filter(|_| {
        let is_guarded = matches!(
            key.as_bytes(),
            b"NODE_OPTIONS"
                | b"NODE_PRESERVE_SYMLINKS"
                | b"NODE_USE_ENV_PROXY"
                | b"NODE_V8_COVERAGE"
        );
        !is_guarded || node_trusts_environment()
    })
}

// ──────────────────────────────────────────────────────────────────────────────
// Declarations
// ──────────────────────────────────────────────────────────────────────────────

new!(pub AGENT: string, "AGENT", {});
new!(pub ANDROID_ROOT: string, "ANDROID_ROOT", {});
new!(pub BUN_AGENT_RULE_DISABLED: boolean, "BUN_AGENT_RULE_DISABLED", { default: false });
// A compiled executable decodes ALL of its embedded bytecode at exit and writes one digest line per module here: for
// comparing two builds of the same sources whose bytecode payloads are laid out differently.
new!(pub BUN_BYTECODE_DIGEST_OUT: string, "BUN_BYTECODE_DIGEST_OUT", {});
// For the tests (`bun_bundler::bytecode_order::names_out`): a build with `--bytecode-order`, and a compiled executable
// that writes an order file (`%p` as in its path), write what they call each function here, to be compared.
new!(pub BUN_BYTECODE_ORDER_NAMES_OUT: string, "BUN_BYTECODE_ORDER_NAMES_OUT", {});
// A compiled executable writes the payload order file of this run here at exit; `%p` in the path becomes the pid.
new!(pub BUN_BYTECODE_ORDER_OUT: string, "BUN_BYTECODE_ORDER_OUT", {});
new!(pub BUN_COMPILE_TARGET_TARBALL_URL: string, "BUN_COMPILE_TARGET_TARBALL_URL", {});
// JavaScriptCore's option of that name: the engine logs the phases of an AOT build. The front end logs its stages beside them.
new!(pub BUN_JSC_logAOTPhaseTimes: boolean, "BUN_JSC_logAOTPhaseTimes", { default: false });
new!(pub BUN_CONFIG_DISABLE_COPY_FILE_RANGE: boolean, "BUN_CONFIG_DISABLE_COPY_FILE_RANGE", { default: false });
new!(pub BUN_CONFIG_DISABLE_ioctl_ficlonerange: boolean, "BUN_CONFIG_DISABLE_ioctl_ficlonerange", { default: false });
// TODO(markovejnovic): Legacy usage had the default at 30, even though a the attached comment
// quoted: Amazon Web Services recommends 5 seconds:
// https://docs.aws.amazon.com/sdk-for-java/v1/developer-guide/jvm-ttl-dns.html
//
// It's unclear why this was done.
new!(pub BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS: unsigned, "BUN_CONFIG_DNS_TIME_TO_LIVE_SECONDS", { default: 30 });
// RFC 8305 §5 connection attempt delay; 0 dials the first four addresses at once instead.
new!(pub BUN_CONFIG_CONNECT_ATTEMPT_DELAY_MS: unsigned, "BUN_CONFIG_CONNECT_ATTEMPT_DELAY_MS", { default: 250 });
// Idle timeout for HTTP client sockets (fetch / `bun install`), in seconds.
// The timer is armed when the socket opens and re-armed on every read/write;
// if it fires the request fails with `error.Timeout`. Covers the TLS
// handshake through the response body. 0 disables. See `src/http/lib.rs`.
new!(pub BUN_CONFIG_HTTP_IDLE_TIMEOUT: unsigned, "BUN_CONFIG_HTTP_IDLE_TIMEOUT", { default: 300 });
// Opening-handshake timeout for the `new WebSocket()` client, in seconds.
// A peer that accepts the TCP connection but never answers the upgrade fails
// with error + close(1006). 0 disables; uSockets' 4 s sweep rounds small values up.
new!(pub BUN_CONFIG_WS_HANDSHAKE_TIMEOUT: unsigned, "BUN_CONFIG_WS_HANDSHAKE_TIMEOUT", { default: 120 });
// Seconds the `new WebSocket()` client waits for the server's TCP close after its close event. 0 disables.
new!(pub BUN_CONFIG_WS_CLOSE_TIMEOUT: unsigned, "BUN_CONFIG_WS_CLOSE_TIMEOUT", { default: 30 });
new!(pub BUN_CRASH_REPORT_URL: string, "BUN_CRASH_REPORT_URL", {});
#[cfg(not(bun_locked_environment))]
new!(pub BUN_AOT_VERBOSE: boolean, "BUN_AOT_VERBOSE", { default: false });
#[cfg(not(bun_locked_environment))]
new!(pub BUN_AOT_ORDER_OUT: string, "BUN_AOT_ORDER_OUT", {});
// Bun's own tests, behind BUN_FEATURE_FLAG_INTERNAL_FOR_TESTING: `bun build --compile --aot` writes the program alone where it would write an
// executable.
#[cfg(not(bun_locked_environment))]
new!(pub BUN_AOT_WRITES_PROGRAM_ALONE: boolean, "BUN_AOT_WRITES_PROGRAM_ALONE", { default: false });
new!(pub BUN_DEBUG: string, "BUN_DEBUG", {});
new!(pub BUN_DEBUG_ALL: boolean, "BUN_DEBUG_ALL", {});
new!(pub BUN_DEBUG_CSS_ORDER: boolean, "BUN_DEBUG_CSS_ORDER", { default: false });
new!(pub BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE: boolean, "BUN_DEBUG_ENABLE_RESTORE_FROM_TRANSPILER_CACHE", { default: false });
// Testing hook for `bun build --compile`: force `hostUsesNixStoreInterpreter()`
// to return true without mutating `/etc/NIXOS` on the shared rootfs. Used by
// `test/regression/issue/29290.test.ts` to exercise the Nix-host branch.
new!(pub BUN_DEBUG_FORCE_NIX_HOST: boolean, "BUN_DEBUG_FORCE_NIX_HOST", { default: false });
// Testing hook for #15753: enable the glibc-addon pre-dlopen check on glibc hosts.
new!(pub BUN_INTERNAL_NAPI_FORCE_MUSL_CHECK: boolean, "BUN_INTERNAL_NAPI_FORCE_MUSL_CHECK", { default: false });
new!(pub BUN_DEBUG_HASH_RANDOM_SEED: unsigned, "BUN_DEBUG_HASH_RANDOM_SEED", { deser: { error_handling: NotSet } });
new!(pub BUN_DEBUG_QUIET_LOGS: boolean, "BUN_DEBUG_QUIET_LOGS", {});
// Testing hook for `bun build --compile`, debug builds only: lowers the 4 GiB
// size limit of the embedded module graph (`StandaloneModuleGraph::to_bytes`)
// so a test can reach it without a 4 GiB input.
new!(pub BUN_DEBUG_TEST_STANDALONE_GRAPH_MAX_BYTES: unsigned, "BUN_DEBUG_TEST_STANDALONE_GRAPH_MAX_BYTES", {});
// Testing hook for `bun build --compile --aot --trim`: the build also writes, under this name, the executable that the
// same command line makes without `--trim`, so a test that holds the two against each other compiles its program once.
new!(pub BUN_DEBUG_TEST_UNTRIMMED_OUTFILE: string, "BUN_DEBUG_TEST_UNTRIMMED_OUTFILE", {});
// Testing hook for `bun test --aot`, which takes no developer flags: words of the compiler, split at commas, as `bun build` takes them.
// `disable=flow-results` builds tests as a program that is too large to analyze is built.
new!(pub BUN_DEBUG_TEST_AOT_WORDS: string, "BUN_DEBUG_TEST_AOT_WORDS", {});
// Testing hook for `bun run --aot` and `bun test --aot`: `shared-memory` or `deleted` is the first kind of file they try for the
// compiled program, as where the kinds before it do not work.
new!(pub BUN_DEBUG_TEST_AOT_PROGRAM_FILE: string, "BUN_DEBUG_TEST_AOT_PROGRAM_FILE", {});
// How long `bun check` runs before it draws its progress line (default 300), so a test can see the line on a small project.
new!(pub BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS: unsigned, "BUN_DEBUG_TEST_CHECK_PROGRESS_DELAY_MS", {});
// How long `bun check --runExternalCode` waits for a content mapper's first answer (default 5000), so a test doesn't.
new!(pub BUN_DEBUG_TEST_CONTENT_MAPPER_TIMEOUT_MS: unsigned, "BUN_DEBUG_TEST_CONTENT_MAPPER_TIMEOUT_MS", {});
// How long a client waits for a busy Windows named pipe, so a test does not take half a minute.
new!(pub BUN_DEBUG_TEST_PIPE_CONNECT_TIMEOUT_MS: unsigned, "BUN_DEBUG_TEST_PIPE_CONNECT_TIMEOUT_MS", { default: 30_000 });
new!(pub BUN_DEV_SERVER_TEST_RUNNER: string, "BUN_DEV_SERVER_TEST_RUNNER", {});
// Debug-only: when set, `NumberRenamer` dumps the symbol table before
// renaming (`src/js_printer/renamer.rs`). Presence-checked, value ignored.
new!(pub BUN_DUMP_SYMBOLS: string, "BUN_DUMP_SYMBOLS", {});
new!(pub BUN_ENABLE_CRASH_REPORTING: boolean, "BUN_ENABLE_CRASH_REPORTING", {});
// Opt-in: when truthy, Bun watches its original parent pid and exits as soon
// as that process dies (even if the parent was SIGKILLed and couldn't forward
// a signal), and on its own clean exit recursively SIGKILLs every descendant
// so nothing it spawned outlives it. See `src/io/ParentDeathWatchdog.rs`.
new!(pub BUN_FEATURE_FLAG_NO_ORPHANS: boolean, "BUN_FEATURE_FLAG_NO_ORPHANS", { default: false });
new!(pub BUN_FEATURE_FLAG_DUMP_CODE: string, "BUN_FEATURE_FLAG_DUMP_CODE", {});
// Counted down on each idle event-loop poll; while >0 the poll runs `heap.stopIfNecessary()` so pending finalizers get a turn (see `Bun__JSC_onBeforeWait`).
new!(pub BUN_GC_RUNS_UNTIL_SKIP_RELEASE_ACCESS: unsigned, "BUN_GC_RUNS_UNTIL_SKIP_RELEASE_ACCESS", {});
new!(pub BUN_GC_TIMER_DISABLE: boolean, "BUN_GC_TIMER_DISABLE", {});
new!(pub BUN_GC_TIMER_INTERVAL: unsigned, "BUN_GC_TIMER_INTERVAL", {});
new!(pub BUN_IDLE_GC_SECONDS: string, "BUN_IDLE_GC_SECONDS", {});
// TODO(markovejnovic): It's unclear why the default here is 100_000, but this was legacy behavior
// so we'll keep it for now.
new!(pub BUN_INOTIFY_COALESCE_INTERVAL: unsigned, "BUN_INOTIFY_COALESCE_INTERVAL", { default: 100_000 });
new!(pub BUN_INSPECT: string, "BUN_INSPECT", { default: b"" });
new!(pub BUN_INSPECT_CONNECT_TO: string, "BUN_INSPECT_CONNECT_TO", { default: b"" });
new!(pub BUN_INSPECT_PRELOAD: string, "BUN_INSPECT_PRELOAD", {});
new!(pub BUN_INSTALL: string, "BUN_INSTALL", {});
new!(pub BUN_INSTALL_BIN: string, "BUN_INSTALL_BIN", {});
new!(pub BUN_INSTALL_GLOBAL_DIR: string, "BUN_INSTALL_GLOBAL_DIR", {});
// Minimum response `Content-Length` (in bytes) for `bun install` to
// stream a tarball directly into the extractor instead of buffering the
// whole body first. Smaller tarballs stay on the buffered path where
// the fixed overhead of the resumable state machine isn't worth it.
new!(pub BUN_INSTALL_STREAMING_MIN_SIZE: unsigned, "BUN_INSTALL_STREAMING_MIN_SIZE", { default: 2 * 1024 * 1024 });
// Compressed bytes to buffer in `TarballStream.incoming` before the HTTP
// thread schedules a drain; collapses the per-chunk thread-pool futex wake
// into roughly one per `threshold` bytes.
new!(pub BUN_INSTALL_STREAMING_DRAIN_THRESHOLD: unsigned, "BUN_INSTALL_STREAMING_DRAIN_THRESHOLD", { default: 256 * 1024 });
// How long `bun install` retries a rename Windows refuses while a scanner holds a file open.
new!(pub BUN_INSTALL_WINDOWS_RENAME_RETRY_MS: unsigned, "BUN_INSTALL_WINDOWS_RENAME_RETRY_MS", { default: 5_000 });
new!(pub BUN_NEEDS_PROC_SELF_WORKAROUND: boolean, "BUN_NEEDS_PROC_SELF_WORKAROUND", { default: false });
new!(pub BUN_OPTIONS: string, "BUN_OPTIONS", {});
new!(pub BUN_POSTGRES_SOCKET_MONITOR: string, "BUN_POSTGRES_SOCKET_MONITOR", {});
new!(pub BUN_POSTGRES_SOCKET_MONITOR_READER: string, "BUN_POSTGRES_SOCKET_MONITOR_READER", {});
new!(pub BUN_RUNTIME_TRANSPILER_CACHE_PATH: string, "BUN_RUNTIME_TRANSPILER_CACHE_PATH", {});
new!(pub BUN_SSG_DISABLE_STATIC_ROUTE_VISITOR: boolean, "BUN_SSG_DISABLE_STATIC_ROUTE_VISITOR", { default: false });
new!(pub BUN_TCC_OPTIONS: string, "BUN_TCC_OPTIONS", {});
// Standard C compiler environment variable for include paths (colon-separated).
// Used by bun:ffi's TinyCC integration for systems like NixOS.
platform_specific_new!(pub C_INCLUDE_PATH: string, posix = "C_INCLUDE_PATH", windows = None, {});
// Standard C compiler environment variable for library paths (colon-separated).
// Used by bun:ffi's TinyCC integration for systems like NixOS.
platform_specific_new!(pub LIBRARY_PATH: string, posix = "LIBRARY_PATH", windows = None, {});
// Drain the event loop after a file's tests finish so node-style
// `process.on('exit')` checks (e.g. common.mustCall) see completed async work.
// Opt-in for the vendored node:test suite and run() children.
new!(pub BUN_TEST_DRAIN_EVENT_LOOP: boolean, "BUN_TEST_DRAIN_EVENT_LOOP", { default: false });
new!(pub BUN_TMPDIR: string, "BUN_TMPDIR", {});
new!(pub BUN_WATCHER_TRACE: string, "BUN_WATCHER_TRACE", {});
new!(pub CI: boolean, "CI", {});
new!(pub CI_COMMIT_SHA: string, "CI_COMMIT_SHA", {});
new!(pub CI_JOB_URL: string, "CI_JOB_URL", {});
new!(pub CLAUDE_CODE_AGENT_RULE_DISABLED: boolean, "CLAUDE_CODE_AGENT_RULE_DISABLED", { default: false });
new!(pub CLAUDECODE: boolean, "CLAUDECODE", { default: false });
new!(pub COLORTERM: string, "COLORTERM", {});
new!(pub COLUMNS: unsigned, "COLUMNS", {});
new!(pub CURSOR_AGENT_RULE_DISABLED: boolean, "CURSOR_AGENT_RULE_DISABLED", { default: false });
new!(pub CURSOR_TRACE_ID: boolean, "CURSOR_TRACE_ID", { default: false });
new!(pub DO_NOT_TRACK: boolean, "DO_NOT_TRACK", { default: false });
platform_specific_new!(pub DYLD_ROOT_PATH: string, posix = "DYLD_ROOT_PATH", windows = None, {});
// TODO(markovejnovic): We should support enums in this library, and force_color's usage is,
// indeed, an enum. The 80-20 is to make it an unsigned value (which also works well).
new!(pub FORCE_COLOR: unsigned, "FORCE_COLOR", { deser: { error_handling: TruthyCast { empty_string_as: 1 } } });
platform_specific_new!(pub fpath: string, posix = "fpath", windows = None, {});
new!(pub GIT_SHA: string, "GIT_SHA", {});
new!(pub GITHUB_ACTIONS: boolean, "GITHUB_ACTIONS", { default: false });
new!(pub GITHUB_REPOSITORY: string, "GITHUB_REPOSITORY", {});
new!(pub GITHUB_RUN_ID: string, "GITHUB_RUN_ID", {});
new!(pub GITHUB_SERVER_URL: string, "GITHUB_SERVER_URL", {});
new!(pub GITHUB_SHA: string, "GITHUB_SHA", {});
new!(pub GITHUB_WORKSPACE: string, "GITHUB_WORKSPACE", {});
platform_specific_new!(pub HOME: string, posix = "HOME", windows = "USERPROFILE", {});
new!(pub HOSTALIASES: string, "HOSTALIASES", {});
new!(pub HYPERFINE_RANDOMIZED_ENVIRONMENT_OFFSET: string, "HYPERFINE_RANDOMIZED_ENVIRONMENT_OFFSET", {});
new!(pub IS_BUN_AUTO_UPDATE: boolean, "IS_BUN_AUTO_UPDATE", { default: false });
new!(pub JENKINS_URL: string, "JENKINS_URL", {});
new!(pub LOCALDOMAIN: string, "LOCALDOMAIN", {});
// Dump mimalloc statistics at the end of the process. Note that this is not the same as
// `MIMALLOC_VERBOSE`, documented here: https://microsoft.github.io/mimalloc/environment.html
new!(pub MI_VERBOSE: boolean, "MI_VERBOSE", { default: false });
new!(pub NO_COLOR: boolean, "NO_COLOR", { default: false });
// Set by `Bun.spawn`: NODE_UNIQUE_ID is the parent's own, and the channel does not lead to a cluster primary.
new!(pub BUN_CHANNEL_NOT_CLUSTER: string, "BUN_CHANNEL_NOT_CLUSTER", {});
// Set by `node:child_process`: NODE_CHANNEL_SERIALIZATION_MODE=advanced means what it means to Node.js. "2": both ends are Bun.
new!(pub BUN_CHANNEL_V8: string, "BUN_CHANNEL_V8", {});
new!(pub NODE_CHANNEL_FD: string, "NODE_CHANNEL_FD", {});
new!(pub NODE_CHANNEL_SERIALIZATION_MODE: string, "NODE_CHANNEL_SERIALIZATION_MODE", {});
// A string, not a boolean: node suppresses warnings only when the value is
// exactly "1" (lib/internal/process/pre_execution.js).
new!(pub NODE_NO_WARNINGS: string, "NODE_NO_WARNINGS", {});
new!(pub NODE_UNIQUE_ID: string, "NODE_UNIQUE_ID", {});
new!(pub NODE_V8_COVERAGE: string, "NODE_V8_COVERAGE", {});
new!(pub NODE_COMPILE_CACHE: string, "NODE_COMPILE_CACHE", {});
new!(pub NODE_COMPILE_CACHE_PORTABLE: string, "NODE_COMPILE_CACHE_PORTABLE", {});
new!(pub NODE_COMPILE_CACHE_READONLY: string, "NODE_COMPILE_CACHE_READONLY", {});
new!(pub NODE_DEBUG: string, "NODE_DEBUG", {});
new!(pub NODE_DEBUG_NATIVE: string, "NODE_DEBUG_NATIVE", {});
new!(pub NODE_EXTRA_CA_CERTS: string, "NODE_EXTRA_CA_CERTS", {});
new!(pub NODE_DISABLE_COMPILE_CACHE: string, "NODE_DISABLE_COMPILE_CACHE", {});
// Set by `bunx` for the `bun add` it spawns, to the directory that `bun add` installs into.
// A command that inherits it but runs in any other directory ignores it.
new!(pub BUN_INTERNAL_BUNX_INSTALL: string, "BUN_INTERNAL_BUNX_INSTALL", {});
// Set by `bun run`: the scripts that are running. In a package whose script `check` is one of them,
// `bun check` is the type checker and not the script again.
new!(pub BUN_INTERNAL_SCRIPTS_OF_COMMANDS: string, "BUN_INTERNAL_SCRIPTS_OF_COMMANDS", {});
// What a Bun that has `bun check` and not the other two sets in its place. Only read.
new!(pub BUN_INTERNAL_CHECK_SCRIPTS: string, "BUN_INTERNAL_CHECK_SCRIPTS", {});
// Set by HostProcess.rs when spawning the WebView host subprocess. The
// child's CLI entrypoint checks this before anything else and hands off to
// C++ Bun__WebView__hostMain. Never returns — no JSC, no VM.
new!(pub BUN_INTERNAL_WEBVIEW_HOST: string, "BUN_INTERNAL_WEBVIEW_HOST", {});
new!(pub NODE_OPTIONS: string, "NODE_OPTIONS", {});
new!(pub NODE_PATH: string, "NODE_PATH", {});
new!(pub BUN_INTERNAL_WATCHER_PID: unsigned, "BUN_INTERNAL_WATCHER_PID", {});
new!(pub BUN_INTERNAL_WATCHER_FD: unsigned, "BUN_INTERNAL_WATCHER_FD", {});
new!(pub NODE_PENDING_DEPRECATION: string, "NODE_PENDING_DEPRECATION", {});
new!(pub NODE_PRESERVE_SYMLINKS: string, "NODE_PRESERVE_SYMLINKS", {});
new!(pub NODE_PRESERVE_SYMLINKS_MAIN: boolean, "NODE_PRESERVE_SYMLINKS_MAIN", { default: false });
new!(pub NODE_USE_ENV_PROXY: string, "NODE_USE_ENV_PROXY", {});
new!(pub NODE_USE_SYSTEM_CA: boolean, "NODE_USE_SYSTEM_CA", { default: false });
new!(pub npm_lifecycle_event: string, "npm_lifecycle_event", {});
new!(pub npm_package_json: string, "npm_package_json", {});
new!(pub PATH: string, "PATH", {});
platform_specific_new!(pub PWD: string, posix = "PWD", windows = None, {});
new!(pub REPL_ID: boolean, "REPL_ID", { default: false });
new!(pub RES_OPTIONS: string, "RES_OPTIONS", {});
new!(pub RUNNER_DEBUG: boolean, "RUNNER_DEBUG", { default: false });
platform_specific_new!(pub SDKROOT: string, posix = "SDKROOT", windows = None, {});
platform_specific_new!(pub SHELL: string, posix = "SHELL", windows = None, {});
// OpenSSL's overrides for its default certificate file and directory. Set but empty means none.
new!(pub SSL_CERT_DIR: string, "SSL_CERT_DIR", {});
new!(pub SSL_CERT_FILE: string, "SSL_CERT_FILE", {});
// C:\Windows, for example.
platform_specific_new!(pub SYSTEMROOT: string, posix = None, windows = "SYSTEMROOT", {});
platform_specific_new!(pub TEMP: string, posix = "TEMP", windows = "TEMP", {});
new!(pub TERM: string, "TERM", {});
new!(pub TERM_PROGRAM: string, "TERM_PROGRAM", {});
platform_specific_new!(pub TMP: string, posix = "TMP", windows = "TMP", {});
platform_specific_new!(pub TMPDIR: string, posix = "TMPDIR", windows = "TMPDIR", {});
new!(pub TMUX: string, "TMUX", {});
new!(pub TODIUM: string, "TODIUM", {});
platform_specific_new!(pub USER: string, posix = "USER", windows = "USERNAME", {});
new!(pub WANTS_LOUD: boolean, "WANTS_LOUD", { default: false });
// The same as system_root.
// TODO(markovejnovic): Perhaps we could add support for aliases in the library, so you could
//                      specify both WINDIR and SYSTEMROOT and the loader would check both?
platform_specific_new!(pub WINDIR: string, posix = None, windows = "WINDIR", {});
// XDG Base Directory Specification variables.
// For some reason, legacy usage respected these even on Windows. To avoid compatibility issues,
// we respect them too.
new!(pub XDG_CACHE_HOME: string, "XDG_CACHE_HOME", {});
new!(pub XDG_CONFIG_HOME: string, "XDG_CONFIG_HOME", {});
new!(pub XDG_DATA_HOME: string, "XDG_DATA_HOME", {});
new!(pub ZDOTDIR: string, "ZDOTDIR", {});

pub mod feature_flag {
    use super::*;

    new_feature_flag!(pub BUN_ASSUME_PERFECT_INCREMENTAL, "BUN_ASSUME_PERFECT_INCREMENTAL", { default: None });
    new_feature_flag!(pub BUN_BE_BUN, "BUN_BE_BUN", {});
    new_feature_flag!(pub BUN_DEBUG_NO_DUMP, "BUN_DEBUG_NO_DUMP", {});
    // Run the full VM teardown when the main thread exits (workers always do).
    // The CI runner turns it on for LeakSanitizer-validated files on ASAN.
    new_feature_flag!(pub BUN_DESTRUCT_VM_ON_EXIT, "BUN_DESTRUCT_VM_ON_EXIT", {});
    // Test suite only, builds with debug assertions: a worker VM holds every
    // cross-thread completion until its teardown is waiting, so the "arrived
    // during teardown" paths run deterministically (bun_jsc::vm_handle::test_gate).
    new_feature_flag!(pub BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE, "BUN_DEBUG_TEST_WORKER_TEARDOWN_GATE", {});

    // Disable "nativeDependencies"
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER, "BUN_FEATURE_FLAG_DISABLE_NATIVE_DEPENDENCY_LINKER", {});

    // Disable "ignoreScripts" in package.json
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS, "BUN_FEATURE_FLAG_DISABLE_IGNORE_SCRIPTS", {});

    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_ADDRCONFIG, "BUN_FEATURE_FLAG_DISABLE_ADDRCONFIG", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER, "BUN_FEATURE_FLAG_DISABLE_ASYNC_TRANSPILER", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_DEFERRED_REQUIRE, "BUN_FEATURE_FLAG_DISABLE_DEFERRED_REQUIRE", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT, "BUN_FEATURE_FLAG_DISABLE_SETTLED_FORMAT", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE, "BUN_FEATURE_FLAG_DISABLE_ISOLATION_SOURCE_CACHE", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_DNS_CACHE, "BUN_FEATURE_FLAG_DISABLE_DNS_CACHE", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE, "BUN_FEATURE_FLAG_DISABLE_FETCH_TLS_SESSION_CACHE", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_DNS_CACHE_LIBINFO, "BUN_FEATURE_FLAG_DISABLE_DNS_CACHE_LIBINFO", {});
    // Force the event loop to use epoll_pwait(2) instead of epoll_pwait2(2).
    // Escape hatch for seccomp policies that block syscall 441 without
    // returning a checkable errno (Android app sandbox, some container
    // runtimes). epoll_kqueue.c already falls back on ENOSYS/EPERM/EOPNOTSUPP/
    // EACCES/EFAULT when the syscall returns; this covers environments where
    // it faults instead.
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2, "BUN_FEATURE_FLAG_DISABLE_EPOLL_PWAIT2", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX, "BUN_FEATURE_FLAG_DISABLE_INSTALL_INDEX", {});
    // Disable streaming tarball extraction in `bun install`. When disabled,
    // the whole .tgz is buffered in memory before being decompressed and
    // extracted. Useful for bisecting streaming-specific bugs.
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL, "BUN_FEATURE_FLAG_DISABLE_STREAMING_INSTALL", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_IO_POOL, "BUN_FEATURE_FLAG_DISABLE_IO_POOL", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_IPV4, "BUN_FEATURE_FLAG_DISABLE_IPV4", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_IPV6, "BUN_FEATURE_FLAG_DISABLE_IPV6", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_MEMFD, "BUN_FEATURE_FLAG_DISABLE_MEMFD", {});
    // The RedisClient supports auto-pipelining by default. This flag disables that behavior.
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_REDIS_AUTO_PIPELINING, "BUN_FEATURE_FLAG_DISABLE_REDIS_AUTO_PIPELINING", {});
    // No `openat2` or `O_RESOLVE_BENEATH`, as on a kernel without them. For seccomp policies that kill on `openat2`.
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH, "BUN_FEATURE_FLAG_DISABLE_RESOLVE_BENEATH", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_RWF_NONBLOCK, "BUN_FEATURE_FLAG_DISABLE_RWF_NONBLOCK", {});
    // Fall back to the scalar byte-at-a-time VLQ decode in
    // bun_sourcemap::mapping::parse (skips the Highway-dispatched path).
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP, "BUN_FEATURE_FLAG_DISABLE_SIMD_SOURCEMAP", {});
    // Set by the test harness so stderr assertions don't flake on slow CI filesystems.
    new_feature_flag!(pub BUN_DISABLE_SLOW_FILESYSTEM_WARNING, "BUN_DISABLE_SLOW_FILESYSTEM_WARNING", {});
    new_feature_flag!(pub BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING, "BUN_DISABLE_SLOW_LIFECYCLE_SCRIPT_LOGGING", {});
    new_feature_flag!(pub BUN_DISABLE_SOURCE_CODE_PREVIEW, "BUN_DISABLE_SOURCE_CODE_PREVIEW", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS, "BUN_FEATURE_FLAG_DISABLE_SOURCE_MAPS", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_SPAWNSYNC_FAST_PATH, "BUN_FEATURE_FLAG_DISABLE_SPAWNSYNC_FAST_PATH", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING, "BUN_FEATURE_FLAG_DISABLE_SQL_AUTO_PIPELINING", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE, "BUN_FEATURE_FLAG_DISABLE_STANDALONE_MADVISE", {});
    new_feature_flag!(pub BUN_DISABLE_TRANSPILED_SOURCE_CODE_PREVIEW, "BUN_DISABLE_TRANSPILED_SOURCE_CODE_PREVIEW", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE, "BUN_FEATURE_FLAG_DISABLE_UV_FS_COPYFILE", {});
    new_feature_flag!(pub BUN_DUMP_STATE_ON_CRASH, "BUN_DUMP_STATE_ON_CRASH", {});
    new_feature_flag!(pub BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS, "BUN_ENABLE_EXPERIMENTAL_SHELL_BUILTINS", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_EXPERIMENTAL_BAKE, "BUN_FEATURE_FLAG_EXPERIMENTAL_BAKE", {});
    // Offer "h2" in the fetch() TLS ALPN list and speak HTTP/2 when the
    // server selects it. Off by default while the client implementation
    // matures. `--experimental-http2-fetch` is the CLI equivalent.
    new_feature_flag!(pub BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT, "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT", {});
    // Honor `Alt-Svc: h3` from fetch() responses: subsequent requests to the
    // same origin go over QUIC/HTTP-3 instead of TCP. Off by default while
    // the client implementation matures. `--experimental-http3-fetch` is the
    // CLI equivalent.
    new_feature_flag!(pub BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT, "BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_FORCE_IO_POOL, "BUN_FEATURE_FLAG_FORCE_IO_POOL", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS, "BUN_FEATURE_FLAG_FORCE_WINDOWS_JUNCTIONS", {});
    new_feature_flag!(pub BUN_INSTRUMENTS, "BUN_INSTRUMENTS", {});
    new_feature_flag!(pub BUN_INTERNAL_BUNX_HAS_COPY, "BUN_INTERNAL_BUNX_HAS_COPY", {});
    new_feature_flag!(pub BUN_INTERNAL_CHECK_COMPRESSION, "BUN_INTERNAL_CHECK_COMPRESSION", {});
    // Debug-only fault injection for test/js/bun/spawn/spawn-pipe-start-error.test.ts.
    new_feature_flag!(pub BUN_INTERNAL_FAIL_PIPE_READER_START, "BUN_INTERNAL_FAIL_PIPE_READER_START", {});
    // Test-only: bypass the stdin isatty gate in `bun update --interactive` so
    // tests can drive the multi-select by writing keystrokes to a pipe.
    new_feature_flag!(pub BUN_INTERNAL_INTERACTIVE_ASSUME_TTY, "BUN_INTERNAL_INTERACTIVE_ASSUME_TTY", {});
    new_feature_flag!(pub BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN, "BUN_INTERNAL_SUPPRESS_CRASH_IN_BUN_RUN", {});
    new_feature_flag!(pub BUN_INTERNAL_SUPPRESS_CRASH_ON_NAPI_ABORT, "BUN_INTERNAL_SUPPRESS_CRASH_ON_NAPI_ABORT", {});
    new_feature_flag!(pub BUN_INTERNAL_SUPPRESS_CRASH_ON_UV_STUB, "BUN_INTERNAL_SUPPRESS_CRASH_ON_UV_STUB", {});
    new_feature_flag!(pub BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304, "BUN_FEATURE_FLAG_LAST_MODIFIED_PRETEND_304", {});
    new_feature_flag!(pub BUN_NO_CODESIGN_MACHO_BINARY, "BUN_NO_CODESIGN_MACHO_BINARY", {});
    new_feature_flag!(pub BUN_TRACE, "BUN_TRACE", {});
}

// ──────────────────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────────────────

/// Interface between each of the different EnvVar types and the common logic.
pub(crate) enum CacheOutput<V> {
    /// The environment variable hasn't been loaded yet.
    Unknown,
    /// The environment variable has been loaded but its not set.
    NotSet,
    /// The environment variable is set to a value.
    Value(V),
}

pub(crate) struct CacheConfiguration<O> {
    pub var_name: &'static [u8],
    pub opts: O,
}

/// Structure which encodes the different types of environment variables supported.
///
/// This requires the following static members:
///
///   - `ValueType`: The underlying environment variable type if one is set. For
///                              example, a string `$PATH` ought return a `[]const u8` when set.
///   - `Cache`: A struct implementing the following methods:
///       - `get_cached() -> CacheOutput<ValueType>`: Retrieve the cached value of the
///                                                               environment variable, if any.
///       - `deser_and_invalidate(raw_env: Option<&[u8]>) -> Option<ValueType>`
///   - `CtorOptions`: A struct containing the options passed to the constructor of the environment
///                 variable definition.
///
/// This type will communicate with the common logic via the `CacheOutput` type.
pub(crate) mod kind {
    use super::*;

    pub(crate) mod string {
        use super::*;

        pub(crate) type ValueType = &'static [u8];
        pub(crate) type Output = CacheOutput<ValueType>;

        // A single Cache struct; per-var uniqueness comes from each var owning its own
        // `static CACHE: Cache`.
        pub(crate) struct Cache {
            ptr_value: AtomicPtr<u8>,
            len_value: AtomicUsize,
        }

        type PointerType = *mut u8; // AtomicPtr requires *mut
        type LenType = usize;

        const NOT_LOADED_PTR: PointerType = core::ptr::null_mut();
        const NOT_LOADED_LEN: LenType = LenType::MAX;
        const NOT_SET_PTR: PointerType = core::ptr::null_mut();
        const NOT_SET_LEN: LenType = LenType::MAX - 1;

        impl Cache {
            pub(crate) const fn new() -> Self {
                Self {
                    ptr_value: AtomicPtr::new(NOT_LOADED_PTR),
                    len_value: AtomicUsize::new(NOT_LOADED_LEN),
                }
            }

            pub(crate) fn get_cached(&self) -> Output {
                let len = self.len_value.load(Ordering::Acquire);

                if len == NOT_LOADED_LEN {
                    return CacheOutput::Unknown;
                }

                if len == NOT_SET_LEN {
                    return CacheOutput::NotSet;
                }

                let ptr = self.ptr_value.load(Ordering::Relaxed);

                // SAFETY: ptr/len were stored together in deser_and_invalidate from a valid
                // &'static [u8] returned by getenv_z (envp memory lives for process lifetime).
                CacheOutput::Value(unsafe { core::slice::from_raw_parts(ptr, len) })
            }

            #[inline]
            pub(crate) fn deser_and_invalidate(
                &self,
                raw_env: Option<&'static [u8]>,
            ) -> Option<ValueType> {
                // The implementation is racy and allows two threads to both set the value at
                // the same time, as long as the value they are setting is the same. This is
                // difficult to write an assertion for since it requires the DEV path take a
                // .swap() path rather than a plain .store().

                if let Some(ev) = raw_env {
                    self.ptr_value
                        .store(ev.as_ptr().cast_mut(), Ordering::Relaxed);
                    self.len_value.store(ev.len(), Ordering::Release);
                } else {
                    self.ptr_value.store(NOT_SET_PTR, Ordering::Relaxed);
                    self.len_value.store(NOT_SET_LEN, Ordering::Release);
                }

                raw_env
            }
        }
    }

    pub(crate) mod boolean {
        use super::*;

        pub(crate) type ValueType = bool;
        pub(crate) type Output = CacheOutput<ValueType>;

        pub fn string_is_truthy(s: &[u8]) -> bool {
            // Most values are considered truthy, except for "", "0", "false", "no", and "off".
            !crate::strings::eql_any_case_insensitive_ascii(
                s,
                &[b"", b"0", b"false", b"no", b"off"],
            )
        }

        // This is a template which ignores its parameter, but is necessary so that a separate
        // Cache type is emitted for every environment variable.
        // (In Rust, per-var statics give us per-var caches without distinct types.)
        pub(crate) struct Cache {
            value: AtomicU8, // StoredType
        }

        #[repr(u8)]
        #[derive(Clone, Copy, PartialEq, Eq)]
        pub(crate) enum StoredType {
            Unknown = 0,
            NotSet = 1,
            No = 2,
            Yes = 3,
        }

        impl Cache {
            pub(crate) const fn new() -> Self {
                Self {
                    value: AtomicU8::new(StoredType::Unknown as u8),
                }
            }

            #[inline]
            pub(crate) fn get_cached(&self) -> Output {
                // only ever stored from StoredType discriminants
                let cached: StoredType = match self.value.load(Ordering::Relaxed) {
                    1 => StoredType::NotSet,
                    2 => StoredType::No,
                    3 => StoredType::Yes,
                    _ => StoredType::Unknown,
                };
                match cached {
                    StoredType::Unknown => {
                        crate::hint::cold();
                        CacheOutput::Unknown
                    }
                    StoredType::NotSet => CacheOutput::NotSet,
                    StoredType::No => CacheOutput::Value(false),
                    StoredType::Yes => CacheOutput::Value(true),
                }
            }

            #[inline]
            pub(crate) fn deser_and_invalidate(&self, raw_env: Option<&[u8]>) -> Option<ValueType> {
                let Some(raw_env) = raw_env else {
                    self.value
                        .store(StoredType::NotSet as u8, Ordering::Relaxed);
                    return None;
                };

                let string_is_truthy = string_is_truthy(raw_env);
                self.value.store(
                    if string_is_truthy {
                        StoredType::Yes as u8
                    } else {
                        StoredType::No as u8
                    },
                    Ordering::Relaxed,
                );
                Some(string_is_truthy)
            }
        }
    }

    pub(crate) mod unsigned {
        use super::*;

        pub(crate) type ValueType = u64;
        pub(crate) type Input = CacheConfiguration<CtorOptions>;
        pub(crate) type Output = CacheOutput<ValueType>;

        #[derive(Clone, Copy)]
        pub(crate) struct CtorOptions {
            pub deser: DeserOpts,
        }
        impl CtorOptions {
            pub(crate) const DEFAULT: Self = Self {
                deser: DeserOpts::DEFAULT,
            };
        }

        /// Control how deserializing and deserialization errors are handled.
        ///
        /// Note that deserialization errors cannot panic. If you need more robust means of
        /// handling inputs, consider not using environment variables.
        #[derive(Clone, Copy, PartialEq, Eq)]
        pub(crate) enum ErrorHandling {
            /// debug_warn on deserialization errors.
            DebugWarn,
            /// Ignore deserialization errors and treat the variable as not set.
            NotSet,
            /// Formatting errors are treated as truthy values.
            ///
            /// If this library fails to parse the value as an integer and truthy cast is
            /// enabled, truthy values will be set to 1 or 0.
            ///
            /// Note: Most values are considered truthy, except for "0", "false", "no", and "off".
            TruthyCast { empty_string_as: ValueType },
        }

        #[derive(Clone, Copy)]
        pub(crate) struct DeserOpts {
            pub error_handling: ErrorHandling,
        }
        impl DeserOpts {
            const DEFAULT: Self = Self {
                error_handling: ErrorHandling::DebugWarn,
            };
        }

        // `ip` (var_name + opts) lives on the struct so handle_error can read it; it is
        // passed at `const fn new()` time.
        pub(crate) struct Cache {
            value: AtomicU64,
            ip: Input,
        }

        type StoredType = ValueType;

        /// The value meaning an environment variable that hasn't been loaded yet.
        const UNKNOWN_SENTINEL: StoredType = StoredType::MAX;
        /// The unique value representing an environment variable that is not set.
        const NOT_SET_SENTINEL: StoredType = StoredType::MAX - 1;

        impl Cache {
            pub(crate) const fn new(ip: Input) -> Self {
                Self {
                    value: AtomicU64::new(UNKNOWN_SENTINEL),
                    ip,
                }
            }

            #[inline]
            pub(crate) fn get_cached(&self) -> Output {
                match self.value.load(Ordering::Relaxed) {
                    UNKNOWN_SENTINEL => {
                        crate::hint::cold();
                        CacheOutput::Unknown
                    }
                    NOT_SET_SENTINEL => CacheOutput::NotSet,
                    v => CacheOutput::Value(v),
                }
            }

            #[inline]
            pub(crate) fn deser_and_invalidate(&self, raw_env: Option<&[u8]>) -> Option<ValueType> {
                let Some(raw_env) = raw_env else {
                    self.value.store(NOT_SET_SENTINEL, Ordering::Relaxed);
                    return None;
                };

                if raw_env == b"" {
                    return self.handle_error(raw_env, "is an empty string");
                }

                // Distinguishes Overflow vs InvalidCharacter; '-0'→0, '-N'→Overflow,
                // leading/trailing-`_` reject.
                let formatted = match crate::fmt::parse_int::<u64>(raw_env, 10) {
                    Ok(v) => v,
                    Err(crate::fmt::ParseIntError::Overflow) => {
                        return self.handle_error(raw_env, "overflows u64");
                    }
                    Err(crate::fmt::ParseIntError::InvalidCharacter) => {
                        return self.handle_error(raw_env, "is not a valid integer");
                    }
                };

                if formatted == NOT_SET_SENTINEL || formatted == UNKNOWN_SENTINEL {
                    return self.handle_error(raw_env, "is a reserved value");
                }

                self.value.store(formatted, Ordering::Relaxed);
                Some(formatted)
            }

            fn handle_error(&self, raw_env: &[u8], reason: &'static str) -> Option<ValueType> {
                match self.ip.opts.deser.error_handling {
                    ErrorHandling::DebugWarn => {
                        crate::debug_warn!(
                            "Environment variable '{}' has value '{}' which {}.",
                            bstr::BStr::new(self.ip.var_name),
                            bstr::BStr::new(raw_env),
                            reason,
                        );
                        self.value.store(NOT_SET_SENTINEL, Ordering::Relaxed);
                        None
                    }
                    ErrorHandling::NotSet => {
                        self.value.store(NOT_SET_SENTINEL, Ordering::Relaxed);
                        None
                    }
                    ErrorHandling::TruthyCast { empty_string_as } => {
                        let value = match raw_env {
                            [] => empty_string_as,
                            _ => super::boolean::string_is_truthy(raw_env).into(),
                        };
                        self.value.store(value, Ordering::Relaxed);
                        Some(value)
                    }
                }
            }
        }
    }
}

/// Create a new environment variable definition.
///
/// The resulting type has methods for interacting with the environment variable.
///
/// Technically, none of the operations here are thread-safe, so writing to environment variables
/// does not guarantee that other threads will see the changes. You should avoid writing to
/// environment variables.
#[macro_export]
#[doc(hidden)]
macro_rules! new {
    ($vis:vis $name:ident : $kind:ident, $key:literal, { $($opts:tt)* }) => {
        $crate::env_var::platform_specific_new!(
            $vis $name : $kind, posix = $key, windows = $key, { $($opts)* }
        );
    };
}
pub(crate) use new;

/// Identical to new, except it allows you to specify different keys for POSIX and Windows.
///
/// If the current platform does not have a key specified, all methods that attempt to read the
/// environment variable will fail at compile time, except for `platform_get` and `platform_key`,
/// which will return None instead.
#[macro_export]
#[doc(hidden)]
macro_rules! platform_specific_new {
    // Expands to a `pub mod $name { pub fn get() / key() / platform_get() / ... }` so call
    // sites read `env_var::HOME::get()`. The opts-parsing arms below cover
    // exactly the option shapes used in this file; new shapes need new arms.
    (
        $vis:vis $name:ident : $kind:ident,
        posix = $posix:tt, windows = $windows:tt,
        { $($opts:tt)* }
    ) => {
        #[allow(non_upper_case_globals)]
        $vis const $name: $name::Accessor = $name::Accessor;
        #[allow(non_snake_case)]
        $vis mod $name {
            use super::*;
            use $crate::env_var::kind::$kind as K;
            use $crate::env_var::CacheOutput;

            // (Compile-error when both keys are None is enforced by having no matching macro arm.)
            static CACHE: K::Cache = $crate::env_var::__make_cache!(
                $kind, $crate::env_var::__first_key!($posix, $windows), { $($opts)* }
            );

            // A `macro_rules!` expansion can't vary the return type on an optional opt, so
            // `get()` always returns `Option<ValueType>` (always `Some` when `DEFAULT` is
            // `Some`).
            pub(crate) const DEFAULT: Option<K::ValueType> =
                $crate::env_var::__default_opt!($kind, { $($opts)* });

            /// Attempt to retrieve the value of the environment variable for the current platform, if
            /// the current platform has a supported definition. Returns None otherwise, unlike the
            /// other methods which will fail at compile time if the platform is unsupported.
            pub fn platform_get() -> Option<K::ValueType> {
                // If platform doesn't have a key, return None
                let k = platform_key()?;

                // Inline the logic from get() without calling assert_platform_supported()
                match CACHE.get_cached() {
                    CacheOutput::Unknown => {
                        $crate::hint::cold();

                        let env_var = $crate::env_var::read(k);
                        let maybe_reloaded = CACHE.deser_and_invalidate(env_var);

                        if let Some(v) = maybe_reloaded {
                            return Some(v);
                        }
                        if let Some(d) = DEFAULT {
                            return Some(d);
                        }

                        None
                    }
                    CacheOutput::NotSet => {
                        if let Some(d) = DEFAULT {
                            return Some(d);
                        }
                        None
                    }
                    CacheOutput::Value(v) => Some(v),
                }
            }

            /// Equal to `.platform_key()` except fails to compile if current platform is supported.
            pub(crate) fn key() -> &'static ZStr {
                assert_platform_supported();
                platform_key().unwrap()
            }

            /// Retrieve the key of the environment variable for the current platform, if any.
            pub(crate) fn platform_key() -> Option<&'static ZStr> {
                #[cfg(unix)]
                { return $crate::env_var::__key_opt!($posix); }
                #[cfg(windows)]
                { return $crate::env_var::__key_opt!($windows); }
                #[allow(unreachable_code)]
                None
            }

            // `get_not_empty` only makes sense for string-kind vars (it calls `.len`). The
            // `HasLen` bound gates this — calls on non-string kinds fail to compile.
            pub fn get_not_empty() -> Option<K::ValueType>
            where
                K::ValueType: $crate::env_var::HasLen,
            {
                if let Some(v) = get() {
                    if $crate::env_var::HasLen::len(&v) == 0 {
                        return None;
                    }
                    return Some(v);
                }
                None
            }

            /// Retrieve the value of the environment variable, loading it if necessary.
            /// Fails if the current platform is unsupported.
            pub fn get() -> Option<K::ValueType> {
                assert_platform_supported();

                let cached_result = CACHE.get_cached();

                match cached_result {
                    // First lookup is *always* Unknown (CACHE starts zeroed),
                    // so don't cold-hint this arm — it pessimises the only
                    // call that happens on the startup path.
                    CacheOutput::Unknown => get_force_reload(),
                    CacheOutput::NotSet => {
                        if let Some(d) = DEFAULT {
                            return Some(d);
                        }
                        None
                    }
                    CacheOutput::Value(v) => Some(v),
                }
            }

            /// Retrieve the value of the environment variable, reloading it from the environment.
            /// Fails if the current platform is unsupported.
            fn get_force_reload() -> Option<K::ValueType> {
                assert_platform_supported();
                let env_var = $crate::env_var::read(key());
                let maybe_reloaded = CACHE.deser_and_invalidate(env_var);

                if let Some(v) = maybe_reloaded {
                    return Some(v);
                }

                if let Some(d) = DEFAULT {
                    return Some(d);
                }

                None
            }

            /// Fetch the default value of this environment variable, if any.
            ///
            /// It is safe to compare the result of .get() to default to test if the variable is set to
            /// its default value.
            // Exposed above as `DEFAULT: Option<ValueType>`.

            /// Unit value so call sites read `env_var::FOO.get()`. The module-path form
            /// `FOO::get()` also works.
            pub struct Accessor;
            impl Accessor {
                #[inline] pub fn get(&self) -> Option<K::ValueType> { get() }
                #[inline] pub fn platform_get(&self) -> Option<K::ValueType> { platform_get() }
                #[inline] pub fn get_not_empty(&self) -> Option<K::ValueType>
                    where K::ValueType: $crate::env_var::HasLen { get_not_empty() }
                #[inline] pub fn key(&self) -> &'static $crate::ZStr { key() }
                #[inline] pub fn platform_key(&self) -> Option<&'static $crate::ZStr> { platform_key() }
            }

            fn assert_platform_supported() {
                // A `compile_error!` here would fire unconditionally on the unsupported
                // platform even when nothing calls `get()`, so this is a debug assertion.
                debug_assert!(
                    platform_key().is_some(),
                    "Cannot retrieve the value of {} since no key is associated with it on this platform.",
                    ::core::str::from_utf8($crate::env_var::__first_key!($posix, $windows))
                        .unwrap_or("<env var>")
                );
            }
        }
    };
}
pub(crate) use platform_specific_new;

// ─── helper macros for platform_specific_new! ───

#[doc(hidden)]
#[macro_export]
macro_rules! __key_opt {
    (None) => {
        None
    };
    ($lit:literal) => {
        Some($crate::zstr!($lit))
    };
}
pub(crate) use __key_opt;

#[doc(hidden)]
#[macro_export]
macro_rules! __first_key {
    (None, None) => { compile_error!("Environment variable has no keys for POSIX nor Windows specified. Provide a key for either POSIX or Windows.") };
    (None, $w:literal) => { $w.as_bytes() };
    ($p:literal, $($rest:tt)*) => { $p.as_bytes() };
}
pub(crate) use __first_key;

#[doc(hidden)]
#[macro_export]
macro_rules! __make_cache {
    (string, $name:expr, { $($opts:tt)* }) => {
        $crate::env_var::kind::string::Cache::new()
    };
    (boolean, $name:expr, { $($opts:tt)* }) => {
        $crate::env_var::kind::boolean::Cache::new()
    };
    (unsigned, $name:expr, { $($opts:tt)* }) => {
        $crate::env_var::kind::unsigned::Cache::new($crate::env_var::CacheConfiguration {
            var_name: $name,
            opts: $crate::env_var::__unsigned_opts!({ $($opts)* }),
        })
    };
}
pub(crate) use __make_cache;

#[doc(hidden)]
#[macro_export]
macro_rules! __unsigned_opts {
    ({ }) => {
        $crate::env_var::kind::unsigned::CtorOptions::DEFAULT
    };
    ({ default: $d:expr }) => {
        $crate::env_var::kind::unsigned::CtorOptions::DEFAULT
    };
    ({ deser: { error_handling: $($eh:tt)+ } }) => {
        $crate::env_var::kind::unsigned::CtorOptions {
            deser: $crate::env_var::kind::unsigned::DeserOpts {
                error_handling: $crate::env_var::kind::unsigned::ErrorHandling::$($eh)+,
            },
        }
    };
}
pub(crate) use __unsigned_opts;

#[doc(hidden)]
#[macro_export]
macro_rules! __default_opt {
    (string, { }) => {
        None
    };
    (string, { default: $d:expr }) => {
        Some($d as &'static [u8])
    };
    (boolean, { }) => {
        None
    };
    (boolean, { default: $d:expr }) => {
        Some($d)
    };
    (unsigned, { }) => {
        None
    };
    (unsigned, { default: $d:expr }) => {
        Some($d)
    };
    (unsigned, { deser: { $($rest:tt)* } }) => {
        None
    };
}
pub(crate) use __default_opt;

/// Helper trait so `get_not_empty` (which only makes sense for string-kind) can compile
/// generically inside the macro body. Non-string kinds report len 1 (always non-empty);
/// callers never invoke `get_not_empty` on non-strings — the impl only satisfies the bound.
#[doc(hidden)]
pub trait HasLen {
    fn len(&self) -> usize;
}
impl HasLen for &'static [u8] {
    #[inline]
    fn len(&self) -> usize {
        <[u8]>::len(self)
    }
}
impl HasLen for bool {
    #[inline]
    fn len(&self) -> usize {
        1
    }
}
impl HasLen for u64 {
    #[inline]
    fn len(&self) -> usize {
        1
    }
}

#[macro_export]
#[doc(hidden)]
macro_rules! new_feature_flag {
    ($vis:vis $name:ident, $key:literal, { }) => {
        // FeatureFlagOpts default: Some(false)
        $crate::env_var::new!($vis $name : boolean, $key, { default: false });
    };
    ($vis:vis $name:ident, $key:literal, { default: None }) => {
        $crate::env_var::new!($vis $name : boolean, $key, { });
    };
    ($vis:vis $name:ident, $key:literal, { default: $d:expr }) => {
        $crate::env_var::new!($vis $name : boolean, $key, { default: $d });
    };
}
pub(crate) use new_feature_flag;
