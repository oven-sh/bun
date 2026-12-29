//! Node-compatible on-disk compile cache (`NODE_COMPILE_CACHE`): entries in a
//! version-tagged subdir store the post-transpile source + JSC bytecode; the
//! stored source is byte-compared on load so stale caches recompile normally.

use crate::resolved_source::ModuleSystem;
use crate::{JSGlobalObject, JsResult};
use core::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use bstr::ByteSlice;
use bun_boringssl::c as boring;
use bun_collections::{HashMap, IdentityContext};
use bun_core::String as BunString;
use bun_core::bytes_at;
use bun_core::{Mutex, ZStr, env_var};
use bun_options_types::Format;
use bun_paths::{MAX_PATH_BYTES, SEP};
use bun_sys::{self as sys, Fd, O};

pub const STATUS_FAILED: i32 = 0;
pub const STATUS_ENABLED: i32 = 1;
pub const STATUS_ALREADY_ENABLED: i32 = 2;
pub const STATUS_DISABLED: i32 = 3;

const MAGIC: u32 = 0xb0bcace2;
const HASH_SIZE: usize = 32;
/// `magic u32 | code_size u32 | cache_size u32 | code sha256 | blob sha256`.
const HEADER_SIZE: usize = 3 * 4 + 2 * HASH_SIZE;

// 0 = not initialized from env yet, 1 = off, 2 = on.
static ENABLED: AtomicU8 = AtomicU8::new(0);
static LOG_ENABLED: AtomicBool = AtomicBool::new(false);

static STATE: Mutex<Option<CacheState>> = Mutex::new(None);

struct CacheState {
    /// `<absolute base dir>/<version tag>` — what `getCompileCacheDir()`
    /// returns and where entries live.
    dir: Box<[u8]>,
    dir_handle: sys::Dir,
    /// Portable mode: keys use paths relative to `dir`, so the cache
    /// survives moving the tree (NODE_COMPILE_CACHE_PORTABLE / {portable}).
    portable: bool,
    read_only: bool,
    entries: HashMap<u64, Entry, IdentityContext<u64>>,
}

struct Entry {
    /// `path.text` of the module (absolute file path).
    filename: Box<[u8]>,
    kind: CacheKind,
    code_hash: [u8; HASH_SIZE],
    code_size: u32,
    /// Post-transpile text; `None` when the module never transpiled
    /// successfully (parse error) — mirrors Node's "not initialized" state.
    code: Option<Box<[u8]>>,
    /// Deserialized cache payload: JSC bytecode for `CommonJs`/`Esm` (the
    /// cache was accepted — `ZigSourceProvider` wraps it, no copy), the
    /// transpiled source for `StrippedTypeScript`.
    blob: Option<AlignedBlob>,
    /// `StrippedTypeScript`: what is to be persisted for `code`.
    transpiled: Option<Box<[u8]>>,
    persisted: bool,
}

impl Entry {
    fn new(filename: &[u8], kind: CacheKind, code_hash: [u8; HASH_SIZE], code_size: u32) -> Self {
        Self {
            filename: filename.into(),
            kind,
            code_hash,
            code_size,
            code: None,
            blob: None,
            transpiled: None,
            persisted: false,
        }
    }
}

/// 128-byte-aligned blob. JSC's bytecode decoder reads the blob in place and
/// requires the same alignment the standalone graph provides (see
/// StandaloneModuleGraph.rs "Bytecode alignment" note). Either a heap buffer
/// or a span inside a whole-file mapping.
struct AlignedBlob {
    backing: Backing,
    /// The blob runs from here to the end of `backing`.
    start: usize,
}

enum Backing {
    Heap(Vec<u8>),
    /// `PROT_READ`/`MAP_PRIVATE` mapping of the whole cache file; `start` is
    /// [`blob_file_offset`] inside it, 128-aligned because the mapping base
    /// is page-aligned. Safe against entry rewrites: writers go through
    /// tmpfile + rename, so a replaced file's old inode stays live under the
    /// mapping.
    Map(sys::Mmap),
}

/// Blobs displaced by an entry refresh. JSC providers hold raw spans into accepted blobs past the
/// initial compile, so displaced blobs are retired (leaked), never freed — freeing is a UAF across
/// the FFI boundary. Bounding this needs a JSC-side provider release hook first, not a cap here.
static RETIRED_BLOBS: Mutex<Vec<AlignedBlob>> = Mutex::new(Vec::new());

const BLOB_ALIGN: usize = 128;

impl AlignedBlob {
    fn copy_of(blob: &[u8]) -> Option<Self> {
        let mut bytes = Vec::<u8>::new();
        bytes.try_reserve_exact(blob.len() + BLOB_ALIGN - 1).ok()?;
        let start = bytes.as_ptr().align_offset(BLOB_ALIGN);
        bytes.resize(start, 0);
        bytes.extend_from_slice(blob);
        Some(Self {
            backing: Backing::Heap(bytes),
            start,
        })
    }

    fn as_slice(&self) -> &[u8] {
        let backing = match &self.backing {
            Backing::Heap(bytes) => bytes,
            // SAFETY: see `Backing::Map`.
            Backing::Map(pages) => unsafe { pages.as_slice() },
        };
        &backing[self.start..]
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Logging (NODE_DEBUG_NATIVE=COMPILE_CACHE)
// ──────────────────────────────────────────────────────────────────────────

fn log_str(line: &str) {
    if !LOG_ENABLED.load(Ordering::Relaxed) {
        return;
    }
    let mut buf = line.as_bytes();
    while !buf.is_empty() {
        match sys::write(Fd::stderr(), buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => buf = &buf[n..],
        }
    }
}

macro_rules! cclog {
    ($($arg:tt)*) => {
        if LOG_ENABLED.load(Ordering::Relaxed) {
            log_str(&std::format!($($arg)*));
        }
    };
}

fn errno_name(e: &sys::Error) -> &'static str {
    <&'static str>::from(e.get_errno())
}

/// Read-log tail for an I/O error; ENOENT uses Node's exact wording.
fn errno_tail(e: &sys::Error) -> String {
    if e.get_errno() == sys::E::ENOENT {
        " no such file or directory\n".to_string()
    } else {
        format!(" {}\n", errno_name(e))
    }
}

/// Node's `CachedCodeType`; the discriminants feed the cache key so each
/// (path, type) pair gets its own cache file. `Esm`/`CommonJs` keep the byte
/// values of the old `is_cjs as u8` salt so existing cache dirs stay valid.
#[derive(Clone, Copy, PartialEq, Eq)]
enum CacheKind {
    Esm = 0,
    CommonJs = 1,
    /// Transpilation cache for TypeScript sources (`kStrippedTypeScript`):
    /// `code` is the TypeScript, the payload is an entry of the transpiler's cache.
    StrippedTypeScript = 2,
}

impl From<ModuleSystem> for CacheKind {
    fn from(system: ModuleSystem) -> Self {
        match system {
            ModuleSystem::CommonJs => Self::CommonJs,
            ModuleSystem::Esm => Self::Esm,
        }
    }
}

/// Human-readable module name for logs: plain path for CommonJS and
/// transpilation entries, `file://` URL for ESM — matching Node's output.
fn display_name(filename: &[u8], kind: CacheKind) -> String {
    if kind != CacheKind::Esm {
        filename.as_bstr().to_string()
    } else if cfg!(windows) {
        let mut bytes = Vec::with_capacity(filename.len() + 8);
        bytes.extend_from_slice(b"file:///");
        bytes.extend_from_slice(&bun_paths::to_portable(filename));
        bytes.as_bstr().to_string()
    } else {
        let mut bytes = Vec::with_capacity(filename.len() + 7);
        bytes.extend_from_slice(b"file://");
        bytes.extend_from_slice(filename);
        bytes.as_bstr().to_string()
    }
}

fn type_name(kind: CacheKind) -> &'static str {
    match kind {
        CacheKind::CommonJs => "CommonJS",
        CacheKind::Esm => "ESM",
        CacheKind::StrippedTypeScript => "StrippedTypeScript",
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Hashing / keys / version tag
// ──────────────────────────────────────────────────────────────────────────

fn sha256(bytes: &[u8]) -> [u8; HASH_SIZE] {
    let mut out = [0u8; HASH_SIZE];
    bun_sha_hmac::sha::hashers::SHA256::hash(bytes, &mut out);
    out
}

/// First 8 digest bytes of `SHA256(type byte || filename)`: the in-memory map
/// key and the on-disk entry name (16 hex chars).
fn cache_key(filename: &[u8], kind: CacheKind) -> u64 {
    let type_byte: [u8; 1] = [kind as u8];
    let mut ctx = core::mem::MaybeUninit::<boring::SHA256_CTX>::uninit();
    let mut out = [0u8; HASH_SIZE];
    boring::SHA256_Init(&mut ctx);
    // SAFETY: `SHA256_Init` fully initializes the context; updates/final only
    // read the given byte ranges and write the 32-byte digest.
    unsafe {
        boring::SHA256_Update(ctx.as_mut_ptr(), type_byte.as_ptr().cast(), 1);
        boring::SHA256_Update(ctx.as_mut_ptr(), filename.as_ptr().cast(), filename.len());
        boring::SHA256_Final(out.as_mut_ptr(), ctx.as_mut_ptr());
    }
    u64::from_le_bytes(bytes_at(&out, 0))
}

/// Digest rendering for NODE_DEBUG_NATIVE=COMPILE_CACHE lines.
fn hex(digest: &[u8; HASH_SIZE]) -> String {
    bun_core::fmt::bytes_to_hex_lower_string(digest)
}

/// Portable mode keys on the path relative to the cache dir (Node parity).
/// Falls back to absolute keys when no relative form exists (e.g. different
/// Windows drives, where `relative` returns `to` unchanged — Node parity).
fn key_for(state: &CacheState, filename: &[u8], kind: CacheKind) -> u64 {
    if state.portable {
        let rel: &[u8] = &bun_paths::Path::relative(&state.dir, filename);
        if !rel.is_empty() && !bun_paths::is_absolute(rel) {
            cclog!(
                "[compile cache] using relative path {} from {}\n",
                rel.as_bstr(),
                state.dir.as_bstr()
            );
            return cache_key(rel, kind);
        }
    }
    cache_key(filename, kind)
}

/// Unlike bytecode, transpiled TypeScript has an entry for each `variant` of a file.
fn transpiled_key(state: &CacheState, filename: &[u8], variant: u64) -> u64 {
    key_for(state, filename, CacheKind::StrippedTypeScript).wrapping_add(variant)
}

/// Node's `$VERSION-$ARCH-$CACHE_DATA_VERSION_TAG-$UID`. The third part changes with
/// every Bun build, so a stale JSC bytecode format can never be loaded.
fn version_tag(portable: bool) -> String {
    let build = format!(
        "{}-{}",
        bun_core::Global::package_json_version,
        bun_core::env::GIT_SHA
    );
    let tag = format!(
        "v{}-{}-{:016x}",
        bun_core::env::REPORTED_NODEJS_VERSION,
        bun_core::env::ARCH.node_name(),
        bun_wyhash::hash(build.as_bytes())
    );
    #[cfg(not(windows))]
    if !portable {
        return format!("{tag}-{}", sys::c::getuid());
    }
    #[cfg(windows)]
    let _ = portable;
    tag
}

// ──────────────────────────────────────────────────────────────────────────
// Enable / init
// ──────────────────────────────────────────────────────────────────────────

pub enum EnableResult {
    Failed { message: String },
    Enabled { directory: Vec<u8> },
    AlreadyEnabled { directory: Option<Vec<u8>> },
    Disabled { message: &'static str },
}

#[inline]
pub fn is_enabled() -> bool {
    ENABLED.load(Ordering::Relaxed) == 2
}

/// `NODE_COMPILE_CACHE_PORTABLE=1` (exact match, like Node).
fn portable_from_env() -> bool {
    env_var::NODE_COMPILE_CACHE_PORTABLE::get() == Some(b"1")
}

fn read_only_from_env() -> bool {
    env_var::NODE_COMPILE_CACHE_READONLY::get() == Some(b"1")
}

/// One-time env-driven initialization; called from the module fetch path.
/// Cheap after the first call.
pub fn init_from_env_once() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(|| {
        init_logging();
        if let Some(dir) = env_var::NODE_COMPILE_CACHE::get_not_empty() {
            if env_var::NODE_DISABLE_COMPILE_CACHE::get().is_some() {
                cclog!("[compile cache] Disabled by NODE_DISABLE_COMPILE_CACHE.\n");
                ENABLED.store(1, Ordering::Relaxed);
                return;
            }
            if crate::virtual_machine::standalone_module_graph().is_some() {
                cclog!("[compile cache] Disabled in standalone executables.\n");
                ENABLED.store(1, Ordering::Relaxed);
                return;
            }
            let _ = enable_with_dir(dir, portable_from_env(), read_only_from_env());
        } else {
            ENABLED.store(1, Ordering::Relaxed);
        }
    });
}

/// `node -e` runs before the first fetch. In a standalone executable, the variable alone enables nothing.
pub(crate) fn init_from_env_unless_standalone() {
    if crate::virtual_machine::standalone_module_graph().is_none() {
        init_from_env_once();
    }
}

fn init_logging() {
    if let Some(v) = env_var::NODE_DEBUG_NATIVE::get() {
        let enabled = bun_core::strings::split(v, b",").any(|item| {
            let item = item.trim_ascii();
            item.eq_ignore_ascii_case(b"COMPILE_CACHE") || item == b"*"
        });
        if enabled {
            LOG_ENABLED.store(true, Ordering::Relaxed);
        }
    }
}

fn init_logging_once() {
    static ONCE: std::sync::Once = std::sync::Once::new();
    ONCE.call_once(init_logging);
}

/// `process.env[name]`, or `at_startup` where that must not configure the cache of the whole process:
/// in a Worker, in a standalone executable, and for a variable that a `.env` file has set.
fn current_env(
    global: &JSGlobalObject,
    name: &'static str,
    at_startup: Option<&[u8]>,
) -> JsResult<Option<Vec<u8>>> {
    let vm = global.bun_vm();
    if vm.worker_ref().is_none()
        && crate::virtual_machine::standalone_module_graph().is_none()
        && vm.env_loader().get(name.as_bytes()) == at_startup
        && let Some(env) = global.process_env_if_created()
    {
        return match env.get_own_truthy(global, name)? {
            Some(value) => Ok(Some(
                bun_core::slice_to_nul(value.to_utf8(global)?.slice()).to_vec(),
            )),
            None => Ok(None),
        };
    }
    Ok(at_startup.map(<[u8]>::to_vec))
}

/// `module.enableCompileCache(dir | {directory, portable})`. `None` values
/// resolve like Node: dir from `NODE_COMPILE_CACHE` else the tmpdir default;
/// portable from `NODE_COMPILE_CACHE_PORTABLE=1`.
pub fn enable(
    global: &JSGlobalObject,
    explicit_dir: Option<&[u8]>,
    portable: Option<bool>,
    read_only: Option<bool>,
) -> JsResult<EnableResult> {
    macro_rules! variable {
        ($name:ident) => {
            current_env(global, stringify!($name), env_var::$name::get())?
        };
    }

    init_logging_once();
    init_from_env_unless_standalone();
    if variable!(NODE_DISABLE_COMPILE_CACHE).is_some() {
        cclog!("[compile cache] Disabled by NODE_DISABLE_COMPILE_CACHE.\n");
        // A previously-uninitialized state stays off.
        let _ = ENABLED.compare_exchange(0, 1, Ordering::Relaxed, Ordering::Relaxed);
        return Ok(EnableResult::Disabled {
            message: "Disabled by NODE_DISABLE_COMPILE_CACHE",
        });
    }

    if is_enabled() {
        return Ok(EnableResult::AlreadyEnabled {
            directory: get_dir(),
        });
    }

    let dir_from_env = variable!(NODE_COMPILE_CACHE).filter(|dir| !dir.is_empty());
    let default_buf;
    let dir: &[u8] = match explicit_dir.or(dir_from_env.as_deref()) {
        // "" resolves to cwd, like Node's path.resolve("").
        Some(d) => d,
        None => {
            // Not from `process.env`: `TemporaryFolder::of` panics if the variables keep changing.
            #[cfg(windows)]
            let tmp = platform_tmp_dir();
            // The order of Node's `os.tmpdir()`.
            #[cfg(not(windows))]
            let candidates = [variable!(TMPDIR), variable!(TMP), variable!(TEMP)];
            #[cfg(not(windows))]
            let tmp = (candidates.iter().filter_map(|dir| dir.as_deref()))
                .find(|dir| !dir.is_empty())
                .unwrap_or(b"/tmp");
            default_buf = bun_paths::Path::from_parts(&[tmp, b"node-compile-cache"]);
            &default_buf
        }
    };
    let is_portable = variable!(NODE_COMPILE_CACHE_PORTABLE).as_deref() == Some(b"1");
    let is_read_only = variable!(NODE_COMPILE_CACHE_READONLY).as_deref() == Some(b"1");
    Ok(enable_with_dir(
        dir,
        portable.unwrap_or(is_portable),
        read_only.unwrap_or(is_read_only),
    ))
}

/// Node's order on Windows: TEMP -> TMP -> the folder of Windows. It is used if it belongs to the current user.
#[cfg(windows)]
fn platform_tmp_dir() -> &'static [u8] {
    let preferred = env_var::TEMP::get_not_empty()
        .or_else(env_var::TMP::get_not_empty)
        .unwrap_or(b"C:\\Windows\\Temp");
    bun_sys::windows::private_folder::TemporaryFolder::of(preferred).path()
}

fn enable_with_dir(dir: &[u8], portable: bool, read_only: bool) -> EnableResult {
    let result = try_enable_with_dir(dir, portable, read_only);
    if let EnableResult::Failed { message } = &result {
        cclog!("[compile cache] {message}\n");
    }
    result
}

fn try_enable_with_dir(dir: &[u8], portable: bool, read_only: bool) -> EnableResult {
    // The folder has to belong to the real user, who could put bytecode there.
    if !env_var::is_trusted() {
        return EnableResult::Disabled {
            message: "Disabled under setuid, setgid and file capabilities, or with BUN_UNTRUSTED_CALLER set",
        };
    }
    let tag = version_tag(portable);
    let path_too_long = || EnableResult::Failed {
        message: "Cannot create cache directory: path too long".to_string(),
    };

    // Resolve `dir` to an absolute path against the process cwd.
    let mut cwd_buf = bun_paths::path_buffer_pool::get();
    let resolved = if bun_paths::is_absolute(dir) {
        bun_resolver::resolve_keeping_sep(&[dir])
    } else {
        let cwd_len = match sys::getcwd(&mut cwd_buf[..]) {
            Ok(n) => n,
            Err(e) => {
                return EnableResult::Failed {
                    message: format!("Cannot resolve cache directory: {}", errno_name(&e)),
                };
            }
        };
        bun_resolver::resolve_keeping_sep(&[&cwd_buf[..cwd_len], dir])
    };
    let abs: &[u8] = &resolved;
    if abs.len() + 1 + tag.len() + 2 > MAX_PATH_BYTES {
        return path_too_long();
    }

    let mut tagged = bun_paths::Path::from(abs);
    tagged.push(tag.as_bytes());

    cclog!(
        "[compile cache] resolved path {} + {} -> {}\n",
        dir.as_bstr(),
        tag,
        tagged.as_bstr()
    );

    let failed = |message: String| EnableResult::Failed { message };
    for (scope, name, is_needed) in [
        (sys::permission::Scope::FileSystemWrite, "write", !read_only),
        (sys::permission::Scope::FileSystemRead, "read", true),
    ] {
        if is_needed && !sys::permission::is_granted(scope, &tagged) {
            return failed(format!(
                "Skipping compile cache because {name} permission for {} is not granted",
                tagged.as_bstr()
            ));
        }
    }

    let cwd = sys::Dir::cwd();
    let dir_flags = O::RDONLY | O::CLOEXEC | O::NOFOLLOW;
    let opened = match cwd.open_at_with(&tagged, dir_flags) {
        Err(_) if read_only => {
            cclog!(
                "[compile cache] read-only cache directory {}...not found\n",
                tagged.as_bstr()
            );
            return failed(format!(
                "Cache directory does not exist (read-only): {}",
                tagged.as_bstr()
            ));
        }
        Err(e) if e.get_errno() == sys::E::ENOENT => cwd
            .make_path(&tagged)
            .and_then(|()| cwd.open_at_with(&tagged, dir_flags)),
        result => result,
    };
    let dir_handle = match opened {
        Ok(d) => d,
        Err(e) => {
            let errname = errno_name(&e);
            cclog!(
                "[compile cache] creating cache directory {}...{}\n",
                tagged.as_bstr(),
                errname
            );
            return EnableResult::Failed {
                message: format!("Cannot create cache directory: {errname}"),
            };
        }
    };
    #[cfg(unix)]
    {
        let owned_private = sys::fstat(dir_handle.fd()).is_ok_and(|st| {
            st.st_uid == sys::c::getuid() && (st.st_mode & (libc::S_IWGRP | libc::S_IWOTH)) == 0
        });
        if !owned_private {
            cclog!(
                "[compile cache] creating cache directory {}...not owned by the current user or writable by others\n",
                tagged.as_bstr()
            );
            return EnableResult::Failed {
                message:
                    "Cannot use cache directory: it must be owned by the current user and not be group- or world-writable"
                        .to_string(),
            };
        }
    }
    if read_only {
        cclog!(
            "[compile cache] read-only cache directory {}...found\n",
            tagged.as_bstr()
        );
    } else {
        cclog!(
            "[compile cache] creating cache directory {}...success\n",
            tagged.as_bstr()
        );
    }

    let directory = abs.to_vec();
    {
        let mut state = STATE.lock();
        if let Some(existing) = state.as_ref() {
            // Lost an enable race (env init on another thread vs the API):
            // keep the installed cache — replacing it would drop live blobs.
            return EnableResult::AlreadyEnabled {
                directory: Some(existing.dir.to_vec()),
            };
        }
        if portable {
            // Resolve symlinks (e.g. macOS /var -> /private/var) so relative
            // keys match Bun's realpath'd module paths.
            let mut real_buf = bun_paths::path_buffer_pool::get();
            if let Ok(real) = sys::realpath(&tagged, &mut real_buf) {
                tagged.set(real);
            }
        }
        *state = Some(CacheState {
            dir: tagged.as_bytes().into(),
            dir_handle,
            portable,
            read_only,
            entries: HashMap::new(),
        });
        ENABLED.store(2, Ordering::Relaxed);
    }

    EnableResult::Enabled { directory }
}

/// The version-tagged cache directory (`module.getCompileCacheDir()`), or
/// `None` when the cache is not enabled.
pub fn get_dir() -> Option<Vec<u8>> {
    init_from_env_unless_standalone();
    if !is_enabled() {
        return None;
    }
    let state = STATE.lock();
    state.as_ref().map(|s| s.dir.to_vec())
}

// ──────────────────────────────────────────────────────────────────────────
// Fetch-time hook (read + validate)
// ──────────────────────────────────────────────────────────────────────────

/// Module-fetch hook: register/refresh the entry for `filename`; returns the
/// validated bytecode blob when the on-disk cache matches `code` (post-
/// transpile text). The pointer stays valid for the process (entry map owns it).
pub fn fetch(
    filename: &[u8],
    system: ModuleSystem,
    code: &[u8],
) -> Option<crate::resolved_source::Bytecode> {
    if !is_enabled() || filename.is_empty() || !bun_paths::is_absolute(filename) {
        return None;
    }
    let kind = CacheKind::from(system);
    let Ok(code_size) = u32::try_from(code.len()) else {
        return None;
    };
    let code_hash = sha256(code);

    let mut guard = STATE.lock();
    let state = guard.as_mut()?;
    let key = key_for(state, filename, kind);

    if let Some(entry) = state.entries.get(&key) {
        if entry.code_hash == code_hash && entry.code_size == code_size {
            // Same module, unchanged code (e.g. re-required): reuse.
            return entry
                .blob
                .as_ref()
                .map(|b| crate::resolved_source::Bytecode::persistent(b.as_slice()));
        }
    }

    let mut entry = Entry::new(filename, kind, code_hash, code_size);

    read_cache_file(state, key, &mut entry, Some(code));

    let result = if entry.blob.is_some() {
        // Node: compile_cache.cc `V8 code cache for %s %s was accepted`.
        cclog!(
            "[compile cache] V8 code cache for {} {} was accepted, keeping the in-memory entry\n",
            type_name(kind),
            display_name(filename, kind)
        );
        entry
            .blob
            .as_ref()
            .map(|b| crate::resolved_source::Bytecode::persistent(b.as_slice()))
    } else {
        cclog!(
            "[compile cache] V8 code cache for {} {} was not initialized, initializing the in-memory entry\n",
            type_name(kind),
            display_name(filename, kind)
        );
        if !state.read_only {
            entry.code = Some(code.into());
        }
        None
    };
    if let Some(old) = state.entries.insert(key, entry) {
        if let Some(blob) = old.blob {
            // Never freed; see RETIRED_BLOBS for the invariant.
            RETIRED_BLOBS.lock().push(blob);
        }
    }
    result
}

/// Parse-failure hook: mirrors Node registering an entry before compilation.
/// The entry stays "not initialized" so exit-time persist logs the skip line
/// (and the cache directory exists with zero entries — Node parity).
pub fn note_parse_failure(filename: &[u8], system: ModuleSystem) {
    if !is_enabled() || filename.is_empty() || !bun_paths::is_absolute(filename) {
        return;
    }
    let kind = CacheKind::from(system);
    let mut guard = STATE.lock();
    let Some(state) = guard.as_mut() else { return };
    let key = key_for(state, filename, kind);
    if state.entries.contains_key(&key) {
        return;
    }
    let mut entry = Entry::new(filename, kind, [0u8; HASH_SIZE], 0);
    // The read is attempted (and logged) like Node; without current code the
    // stored entry can never validate, so this only populates the log.
    read_cache_file(state, key, &mut entry, None);
    entry.blob = None;
    state.entries.insert(key, entry);
}

/// What `read` makes of the transpiled form of the TypeScript `source` (`kStrippedTypeScript`). After a miss, `save_transpiled` takes it.
pub(crate) fn fetch_transpiled<T>(
    filename: &[u8],
    variant: u64,
    source: &[u8],
    read: impl FnOnce(&[u8]) -> Option<T>,
) -> Option<T> {
    let code_size = u32::try_from(source.len()).ok()?;
    let code_hash = sha256(source);
    let kind = CacheKind::StrippedTypeScript;

    let mut guard = STATE.lock();
    let state = guard.as_mut()?;
    let key = transpiled_key(state, filename, variant);

    let mut entry = match state.entries.remove(&key) {
        Some(entry) if entry.code_hash == code_hash && entry.code_size == code_size => entry,
        _ => {
            let mut entry = Entry::new(filename, kind, code_hash, code_size);
            read_cache_file(state, key, &mut entry, Some(source));
            entry
        }
    };
    let result = match (&entry.blob, &entry.transpiled) {
        (Some(blob), _) => read(blob.as_slice()),
        (None, Some(transpiled)) => read(transpiled),
        (None, None) => None,
    };
    if result.is_some() {
        cclog!(
            "[compile cache] retrieving transpile cache for {} {}...success\n",
            type_name(kind),
            display_name(filename, kind)
        );
    } else {
        cclog!(
            "[compile cache] no transpile cache for {} {}\n",
            type_name(kind),
            display_name(filename, kind)
        );
        entry.blob = None;
        entry.code = Some(source.into());
    }
    state.entries.insert(key, entry);
    result
}

pub(crate) fn save_transpiled(filename: &[u8], variant: u64, transpiled: Box<[u8]>) {
    let kind = CacheKind::StrippedTypeScript;
    let mut guard = STATE.lock();
    let Some(state) = guard.as_mut() else { return };
    let key = transpiled_key(state, filename, variant);
    let Some(entry) = state.entries.get_mut(&key) else {
        return;
    };
    cclog!(
        "[compile cache] saving transpilation cache for {} {}\n",
        type_name(kind),
        display_name(filename, kind)
    );
    entry.transpiled = Some(transpiled);
    entry.persisted = false;
}

fn cache_basename(key: u64) -> [u8; 16] {
    let mut out = [0u8; 16];
    bun_core::fmt::bytes_to_hex_lower(&key.to_be_bytes(), &mut out);
    out
}

/// Blob's byte offset in the cache file: header + stored code, padded to the
/// decoder's 128-byte alignment so a page-aligned mapping keeps the blob
/// aligned in place.
fn blob_file_offset(code_size: u32) -> u64 {
    (HEADER_SIZE as u64 + u64::from(code_size)).next_multiple_of(BLOB_ALIGN as u64)
}

fn read_cache_file(state: &CacheState, key: u64, entry: &mut Entry, code: Option<&[u8]>) {
    let basename = cache_basename(key);
    let mut line = String::new();
    if LOG_ENABLED.load(Ordering::Relaxed) {
        line = format!(
            "[compile cache] reading cache from {}{}{} for {} {}...",
            state.dir.as_bstr(),
            SEP as char,
            basename.as_bstr(),
            type_name(entry.kind),
            display_name(&entry.filename, entry.kind)
        );
    }
    // Emits `line` + lazily-built `tail` once the outcome is known.
    let finish = |line: String, tail: &dyn Fn() -> String| {
        if LOG_ENABLED.load(Ordering::Relaxed) {
            log_str(&line);
            log_str(&tail());
        }
    };

    let file = match state
        .dir_handle
        .open_file(&basename, O::RDONLY | O::CLOEXEC | O::NOFOLLOW, 0)
    {
        Ok(f) => f,
        Err(e) => {
            finish(line, &|| errno_tail(&e));
            return;
        }
    };
    // `sys::File` closes its fd on drop.

    let total = match file.get_end_pos() {
        Ok(n) => n as usize,
        Err(e) => {
            finish(line, &|| errno_tail(&e));
            return;
        }
    };
    if total < HEADER_SIZE {
        finish(line, &|| "reading header failed\n".into());
        return;
    }

    // Map the file so an accepted blob is handed to JSC zero-copy; fall back
    // to a heap read when mmap is unavailable (Windows) or fails.
    #[cfg(unix)]
    let (prot, flags) = (libc::PROT_READ, libc::MAP_PRIVATE);
    #[cfg(not(unix))]
    let (prot, flags) = (0i32, 0i32);
    let mapped = sys::Mmap::new(total, prot, flags, file.fd(), 0).ok();
    let heap_contents;
    let bytes: &[u8] = match &mapped {
        // SAFETY: see `Backing::Map`.
        Some(mapped) => unsafe { mapped.as_slice() },
        None => {
            let mut contents: Vec<u8> = Vec::new();
            if contents.try_reserve_exact(total).is_err() {
                finish(line, &|| "allocation failed\n".into());
                return;
            }
            let read = bun_core::vec::append_with(&mut contents, total, |spare| {
                file.pread_all_buf(spare, 0)
            });
            if read.ok() != Some(total) {
                finish(line, &|| "reading header failed\n".into());
                return;
            }
            heap_contents = contents;
            &heap_contents
        }
    };

    let magic = u32::from_le_bytes(bytes_at(bytes, 0));
    let code_size = u32::from_le_bytes(bytes_at(bytes, 4));
    let cache_size = u32::from_le_bytes(bytes_at(bytes, 8));
    let code_hash: &[u8; HASH_SIZE] = bytes[12..12 + HASH_SIZE].try_into().expect("32 bytes");
    let cache_hash: &[u8; HASH_SIZE] = bytes[12 + HASH_SIZE..HEADER_SIZE]
        .try_into()
        .expect("32 bytes");
    if LOG_ENABLED.load(Ordering::Relaxed) {
        line.push_str(&format!(
            "[{magic} {code_size} {cache_size} {} {}]...",
            hex(code_hash),
            hex(cache_hash)
        ));
    }

    if magic != MAGIC {
        finish(line, &|| {
            format!("magic number mismatch: expected {MAGIC}, actual {magic}\n")
        });
        return;
    }
    if code_size != entry.code_size {
        finish(line, &|| {
            format!(
                "code size mismatch: expected {}, actual {code_size}\n",
                entry.code_size
            )
        });
        return;
    }
    if code_hash != &entry.code_hash {
        finish(line, &|| {
            format!(
                "code hash mismatch: expected {}, actual {}\n",
                hex(&entry.code_hash),
                hex(code_hash)
            )
        });
        return;
    }
    let blob_off = blob_file_offset(code_size);
    let expected_total = blob_off + u64::from(cache_size);
    if total as u64 != expected_total {
        finish(line, &|| {
            format!(
                "cache size mismatch: expected {cache_size}, actual {}\n",
                (total as u64).saturating_sub(blob_off)
            )
        });
        return;
    }
    let Some(code) = code else {
        // Parse-failure probe: no current code to compare against.
        finish(line, &|| {
            format!(
                "code hash mismatch: expected 0, actual {}\n",
                hex(code_hash)
            )
        });
        return;
    };

    // Stored code: byte-compare against the current post-transpile text so
    // "accepted" is exact, not merely hash-equal.
    if &bytes[HEADER_SIZE..HEADER_SIZE + code_size as usize] != code {
        finish(line, &|| {
            format!(
                "code hash mismatch: expected {}, actual {}\n",
                hex(&entry.code_hash),
                hex(code_hash)
            )
        });
        return;
    }

    let blob_bytes = &bytes[blob_off as usize..][..cache_size as usize];
    let actual_cache_hash = sha256(blob_bytes);
    if &actual_cache_hash != cache_hash {
        finish(line, &|| {
            format!(
                "cache hash mismatch: expected {}, actual {}\n",
                hex(cache_hash),
                hex(&actual_cache_hash)
            )
        });
        return;
    }

    // The decoder requires the blob 128-aligned. The mapping base is
    // page-aligned (every supported page size is a multiple of 128) and
    // `blob_off` is a multiple of 128 by construction, but a miss here would
    // be a JSC assert or segfault, so verify instead of assuming.
    let is_aligned = blob_bytes.as_ptr().addr().is_multiple_of(BLOB_ALIGN);
    let blob = match mapped {
        Some(pages) if is_aligned => AlignedBlob {
            backing: Backing::Map(pages),
            start: blob_off as usize,
        },
        _ => {
            let Some(blob) = AlignedBlob::copy_of(blob_bytes) else {
                finish(line, &|| "allocation failed\n".into());
                return;
            };
            blob
        }
    };
    finish(line, &|| format!(" success, size={cache_size}\n"));
    entry.blob = Some(blob);
}

// ──────────────────────────────────────────────────────────────────────────
// Persist (exit + flush)
// ──────────────────────────────────────────────────────────────────────────

/// Bytecode generation runs on one long-lived worker thread with its own JSC
/// VM (`getVMForBytecodeCache`), mirroring `bun build --bytecode`'s bundler
/// threads, so only a single extra VM ever exists.
struct GenJob {
    format: Format,
    code: Box<[u8]>,
    url: Box<[u8]>,
    resp: std::sync::mpsc::SyncSender<Option<Box<[u8]>>>,
}

fn generate_bytecode(format: Format, code: &[u8], url: &[u8]) -> Option<Box<[u8]>> {
    use std::sync::mpsc;
    static WORKER: Mutex<Option<mpsc::Sender<GenJob>>> = Mutex::new(None);

    let (resp_tx, resp_rx) = mpsc::sync_channel(1);
    {
        let mut guard = WORKER.lock();
        let tx = if let Some(tx) = &*guard {
            tx
        } else {
            let (tx, rx) = mpsc::channel::<GenJob>();
            let spawned = std::thread::Builder::new()
                .name("BunCompileCache".to_string())
                // JSC parsing of large modules needs a deep stack.
                .stack_size(16 * 1024 * 1024)
                .spawn(move || {
                    for job in rx {
                        let url = BunString::clone_utf8(&job.url);
                        // No bytecode optimizer: it doubles the write that lands after
                        // `exit` on every cold start. `bun build --bytecode` pays it once.
                        let result =
                            crate::cached_bytecode::generate(job.format, &job.code, &url, u32::MAX);
                        let _ = job.resp.send(result);
                    }
                });
            match spawned {
                Ok(_) => guard.insert(tx),
                Err(_) => return None,
            }
        };
        if tx
            .send(GenJob {
                format,
                code: code.into(),
                url: url.into(),
                resp: resp_tx,
            })
            .is_err()
        {
            return None;
        }
    }
    resp_rx.recv().ok().flatten()
}

/// One unit of persist work, snapshotted out of `STATE` so bytecode generation runs with the lock
/// dropped. `code` is moved out (concurrent `fetch` sees `code: None` and skips). Keys hash
/// `(kind, filename)` — not content — so Phase 3 re-checks `code_hash` before touching the entry.
struct PersistJob {
    key: u64,
    code: Box<[u8]>,
    filename: Box<[u8]>,
    kind: CacheKind,
    code_size: u32,
    code_hash: [u8; HASH_SIZE],
    transpiled: Option<Box<[u8]>>,
}

/// Phase 1 (locked): decide what needs persisting and move the source code
/// out of the entries.
fn collect_persist_jobs(state: &mut CacheState) -> Vec<PersistJob> {
    let mut jobs = Vec::new();
    let logging = LOG_ENABLED.load(Ordering::Relaxed);
    for (&key, entry) in state.entries.iter_mut() {
        let tname = type_name(entry.kind);
        let name = if logging {
            display_name(&entry.filename, entry.kind)
        } else {
            String::new()
        };
        if entry.persisted {
            cclog!(
                "[compile cache] skip persisting {tname} {name} because cache was already persisted\n"
            );
            continue;
        }
        if entry.blob.is_some() {
            // The on-disk cache was accepted as-is.
            cclog!("[compile cache] skip persisting {tname} {name} because cache was the same\n");
            continue;
        }
        let is_initialized =
            entry.kind != CacheKind::StrippedTypeScript || entry.transpiled.is_some();
        let Some(code) = entry.code.take_if(|_| is_initialized) else {
            cclog!(
                "[compile cache] skip persisting {tname} {name} because the cache was not initialized\n"
            );
            continue;
        };
        jobs.push(PersistJob {
            key,
            code,
            filename: entry.filename.clone(),
            kind: entry.kind,
            code_size: entry.code_size,
            code_hash: entry.code_hash,
            transpiled: entry.transpiled.clone(),
        });
    }
    jobs
}

/// Phase 3 (locked): write one generated blob to disk. `Ok(())` on success;
/// on any I/O failure returns `Err(())` and the caller restores the taken
/// `entry.code` and leaves `persisted` false so a later pass may retry.
fn write_persist_job_locked(
    state: &mut CacheState,
    job: &PersistJob,
    blob: &[u8],
) -> Result<(), ()> {
    let logging = LOG_ENABLED.load(Ordering::Relaxed);
    let tname = type_name(job.kind);
    let name = if logging {
        display_name(&job.filename, job.kind)
    } else {
        String::new()
    };

    let cache_size = blob.len() as u32;
    let cache_hash = sha256(blob);

    let basename = cache_basename(job.key);
    let mut tmpname_buf = bun_paths::path_buffer_pool::get();
    let tmpname_zstr: &ZStr =
        match bun_resolver::fs::FileSystem::tmpname(&basename, &mut tmpname_buf[..], job.key) {
            Ok(z) => z,
            Err(_) => return Err(()),
        };

    cclog!("[compile cache] Creating temporary file for cache of {name} ({tname})...");

    // 0600 like Node: entries contain the module's post-transpile source.
    let tmpfile = match sys::Tmpfile::create_with_mode(state.dir_handle.fd(), tmpname_zstr, 0o600) {
        Ok(t) => t,
        Err(e) => {
            cclog!("failed. {}\n", errno_name(&e));
            return Err(());
        }
    };

    let tmp_display = if logging {
        format!(
            "{}{}{}",
            state.dir.as_bstr(),
            SEP as char,
            tmpname_zstr.as_bytes().as_bstr()
        )
    } else {
        String::new()
    };
    cclog!(" -> {tmp_display}\n");
    cclog!(
        "[compile cache] writing cache for {tname} {name} to temporary file {tmp_display} [{MAGIC} {} {cache_size} {} {}]...",
        job.code_size,
        hex(&job.code_hash),
        hex(&cache_hash)
    );

    let mut header_bytes = [0u8; HEADER_SIZE];
    header_bytes[0..4].copy_from_slice(&MAGIC.to_le_bytes());
    header_bytes[4..8].copy_from_slice(&job.code_size.to_le_bytes());
    header_bytes[8..12].copy_from_slice(&cache_size.to_le_bytes());
    header_bytes[12..12 + HASH_SIZE].copy_from_slice(&job.code_hash);
    header_bytes[12 + HASH_SIZE..HEADER_SIZE].copy_from_slice(&cache_hash);
    let file = &tmpfile.file;
    let write_all = || -> sys::Maybe<()> {
        file.pwrite_all(&header_bytes, 0)?;
        file.pwrite_all(&job.code, HEADER_SIZE as i64)?;
        // The gap up to the 128-aligned blob offset is a hole (zeros).
        file.pwrite_all(blob, blob_file_offset(job.code_size) as i64)?;
        Ok(())
    };
    if let Err(e) = write_all() {
        cclog!("failed: {}\n", errno_name(&e));
        return Err(());
    }
    cclog!("success\n");

    let mut dest_z = [0u8; 17];
    dest_z[..16].copy_from_slice(&basename);
    let dest_zstr = ZStr::from_slice_with_nul(&dest_z);
    let final_display = if logging {
        format!(
            "{}{}{}",
            state.dir.as_bstr(),
            SEP as char,
            basename.as_bstr()
        )
    } else {
        String::new()
    };
    cclog!("[compile cache] Renaming {tmp_display} to {final_display}...");
    if let Err((e, _)) = tmpfile.finish(dest_zstr) {
        cclog!("failed: {}\n", errno_name(&e));
        return Err(());
    }
    cclog!("success\n");
    Ok(())
}

/// Full persist pass. `STATE` is held only for snapshot and file-write phases; bytecode
/// generation runs with the lock dropped so concurrent module loads are not stalled.
fn persist_pass() {
    // Phase 1: snapshot under the lock.
    let jobs = {
        let mut guard = STATE.lock();
        let Some(state) = guard.as_mut() else { return };
        if state.read_only {
            cclog!("[compile cache] read-only, skipping persistence\n");
            return;
        }
        collect_persist_jobs(state)
    };

    // Phase 2: generate bytecode, unlocked.
    let mut generated: Vec<(PersistJob, Option<Box<[u8]>>)> = Vec::with_capacity(jobs.len());
    for mut job in jobs {
        let blob = match job.kind {
            CacheKind::StrippedTypeScript => job.transpiled.take(),
            CacheKind::CommonJs => generate_bytecode(Format::Cjs, &job.code, &job.filename),
            CacheKind::Esm => generate_bytecode(Format::Esm, &job.code, &job.filename),
        };
        if blob.is_none() {
            cclog!(
                "[compile cache] generating cache for {} {} failed, skipping\n",
                type_name(job.kind),
                display_name(&job.filename, job.kind)
            );
        }
        generated.push((job, blob));
    }

    // Phase 3: write files and update entries under the lock.
    let mut guard = STATE.lock();
    let Some(state) = guard.as_mut() else { return };
    for (job, blob) in generated {
        let Some(blob) = blob else {
            // Do not retry on the next persist pass. Skip if the entry now
            // holds different content (file changed and was re-fetched).
            if let Some(entry) = state.entries.get_mut(&job.key) {
                if entry.code_hash == job.code_hash && entry.code_size == job.code_size {
                    entry.persisted = true;
                }
            }
            continue;
        };
        let wrote = write_persist_job_locked(state, &job, &blob);
        let Some(entry) = state.entries.get_mut(&job.key) else {
            continue;
        };
        if entry.code_hash != job.code_hash || entry.code_size != job.code_size {
            // The entry was repopulated with different content mid-pass; the
            // write we just did is stale (the header check corrects it on
            // the next load) and the taken code must not overwrite the new.
            continue;
        }
        match wrote {
            Ok(()) => entry.persisted = true,
            // Keep the source so a later pass can retry, matching the old
            // in-place behavior for failed writes.
            Err(()) => {
                if entry.code.is_none() {
                    entry.code = Some(job.code);
                }
            }
        }
    }

    cclog!("[compile cache] Clear deserialized cache.\n");
    // Drop persisted code copies; blobs stay alive (JSC providers reference
    // them) and entries stay so unchanged re-fetches keep hitting in memory.
    for entry in state.entries.values_mut() {
        if entry.persisted {
            entry.code = None;
        }
    }
}

/// `module.flushCompileCache()`.
pub fn flush() {
    if !is_enabled() {
        return;
    }
    cclog!("[compile cache] module.flushCompileCache() requested.\n");
    persist_pass();
    cclog!("[compile cache] module.flushCompileCache() finished.\n");
}

/// Exit-time persist; runs once, from the main VM's `on_exit`.
pub fn persist_at_exit() {
    static DONE: AtomicBool = AtomicBool::new(false);
    if !is_enabled() || DONE.swap(true, Ordering::Relaxed) {
        return;
    }
    persist_now();
}

/// Non-latching sibling of [`persist_at_exit`] for paths where the process may survive (e.g. a
/// self-directed signal that proves non-fatal). Leaves the exit latch unset so a later real exit
/// still persists modules loaded after this point.
pub fn persist_now() {
    if !is_enabled() {
        return;
    }
    persist_pass();
}

// ──────────────────────────────────────────────────────────────────────────
// C++ API (NodeModuleModule.cpp)
// ──────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub extern "C" fn Bun__NodeCompileCache__enable(
    global: &JSGlobalObject,
    dir: Option<&BunString>,
    // -1 = not specified (fall back to the environment).
    portable: i32,
    read_only: i32,
    out_directory: &mut core::mem::MaybeUninit<BunString>,
    out_message: &mut core::mem::MaybeUninit<BunString>,
) -> i32 {
    let dir_utf8 = dir.map(|d| d.to_utf8());
    let dir_slice = dir_utf8.as_ref().map(|d| d.slice());
    let Ok(result) = enable(
        global,
        dir_slice,
        (portable >= 0).then_some(portable != 0),
        (read_only >= 0).then_some(read_only != 0),
    ) else {
        // The caller sees the exception.
        return STATUS_FAILED;
    };
    match result {
        EnableResult::Failed { message } => {
            out_message.write(BunString::clone_utf8(message.as_bytes()));
            STATUS_FAILED
        }
        EnableResult::Enabled { directory } => {
            out_directory.write(BunString::clone_utf8(&directory));
            STATUS_ENABLED
        }
        EnableResult::AlreadyEnabled { directory } => {
            if let Some(directory) = directory {
                out_directory.write(BunString::clone_utf8(&directory));
            }
            STATUS_ALREADY_ENABLED
        }
        EnableResult::Disabled { message } => {
            out_message.write(BunString::clone_utf8(message.as_bytes()));
            STATUS_DISABLED
        }
    }
}

/// The C++ caller `transferToJS()`s the result.
#[unsafe(no_mangle)]
pub extern "C" fn Bun__NodeCompileCache__getDir() -> BunString {
    match get_dir() {
        Some(dir) => BunString::clone_utf8(&dir),
        None => BunString::EMPTY,
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn Bun__NodeCompileCache__flush() {
    flush();
}
