//! What Node's permission model (`--permission`) grants.
//! <https://github.com/nodejs/node/tree/v26.12.1/src/permission>
//!
//! Node keeps this for each thread. Here it is the process's, so a Worker cannot shed it.

use core::cell::Cell;
use core::sync::atomic::{AtomicBool, AtomicU16, Ordering};

use bun_core::{CStrList, CStringList};
use bun_core::{RwLock, ZBox, strings};

use crate::{E, Error, Fd, Maybe, O, Tag};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[repr(u8)]
pub enum Scope {
    FileSystem,
    FileSystemRead,
    FileSystemWrite,
    ChildProcess,
    Wasi,
    WorkerThreads,
    Inspector,
    Net,
    Addon,
    Ffi,
    OpenSslStore,
}

static IS_ENABLED: AtomicBool = AtomicBool::new(false);
static IS_AUDIT: AtomicBool = AtomicBool::new(false);
static IS_STARTING: AtomicBool = AtomicBool::new(true);
/// A bit for each of the scopes that take no path.
static GRANTED: AtomicU16 = AtomicU16::new(0);
static READ: RwLock<Paths> = RwLock::new(Paths::NONE);
static WRITE: RwLock<Paths> = RwLock::new(Paths::NONE);

thread_local! {
    static IS_THREAD_EXEMPT: Cell<bool> = const { Cell::new(false) };
}

#[inline(always)]
pub fn is_enabled() -> bool {
    IS_ENABLED.load(Ordering::Relaxed)
}

/// `--permission-audit`: what is not granted is reported, and then goes ahead.
pub fn is_audit() -> bool {
    IS_AUDIT.load(Ordering::Relaxed)
}

/// Before any script runs, and after the grants.
pub fn enable(is_audit: bool) {
    IS_AUDIT.store(is_audit, Ordering::Relaxed);
    IS_ENABLED.store(true, Ordering::Release);
}

/// Up to here the runtime reads what the command line and the project's configuration name.
pub fn finish_startup() {
    IS_STARTING.store(false, Ordering::Relaxed);
}

/// For a thread of the runtime's own that scripts cannot give orders to.
pub fn exempt_this_thread() {
    IS_THREAD_EXEMPT.set(true);
}

/// Until it is dropped, this thread acts for the runtime. No script may run, nor have chosen what is opened.
#[must_use]
pub struct Exemption(bool, core::marker::PhantomData<*const ()>);

pub fn exempt() -> Exemption {
    Exemption(IS_THREAD_EXEMPT.replace(true), core::marker::PhantomData)
}

impl Drop for Exemption {
    fn drop(&mut self) {
        IS_THREAD_EXEMPT.set(self.0);
    }
}

struct Paths {
    covers_all: bool,
    /// Absolute. `*` stands for whatever follows.
    patterns: Vec<Vec<u8>>,
}

impl Paths {
    const NONE: Paths = Paths {
        covers_all: false,
        patterns: Vec::new(),
    };

    fn covers(&self, path: &[u8]) -> bool {
        if self.covers_all {
            return true;
        }
        if path.is_empty() || self.patterns.is_empty() || strings::contains_char(path, 0) {
            return false;
        }
        let path = resolve(path);
        self.patterns.iter().any(|pattern| matches(pattern, &path))
    }
}

/// Whether Win32 takes the last name for a device, as it does in every directory unless the path starts with `\\?\`.
fn is_win32_device_path(resolved: &[u8]) -> bool {
    const DEVICES: [&[u8]; 6] = [b"CON", b"PRN", b"AUX", b"NUL", b"CONIN$", b"CONOUT$"];
    let last = strings::split(resolved, b"\\").last().unwrap_or_default();
    let stem = strings::split_any(last, b".:").next();
    let stem = stem.unwrap_or_default().trim_ascii_end();
    let is_port = stem.split_at_checked(3).is_some_and(|(kind, number)| {
        (kind.eq_ignore_ascii_case(b"COM") || kind.eq_ignore_ascii_case(b"LPT"))
            && matches!(number, [b'0'..=b'9'] | [0xC2, 0xB2 | 0xB3 | 0xB9])
    });
    is_port || DEVICES.iter().any(|name| stem.eq_ignore_ascii_case(name))
}

/// `ABCDEF~1.TXT`
fn may_be_short_name(name: &[u8]) -> bool {
    let (stem, extension) = strings::split_once_char(name, b'.').unwrap_or((name, b""));
    let characters = |text: &[u8]| text.iter().filter(|&&byte| byte & 0xC0 != 0x80).count();
    let number = strings::last_index_of_char(stem, b'~').map_or(&b""[..], |at| &stem[at + 1..]);
    !number.is_empty()
        && number.iter().all(u8::is_ascii_digit)
        && characters(stem) <= 8
        && characters(extension) <= 3
}

/// Whether what Windows opens for `resolved` starts with `resolved[..star]` too.
fn keeps_prefix_on_windows(resolved: &[u8], star: usize) -> bool {
    let start = strings::last_index_of_char(&resolved[..star], b'\\').map_or(0, |sep| sep + 1);
    let mut is_split_by_wildcard = start < star;
    strings::split(&resolved[start..], b"\\").all(|name| {
        let file = strings::split(name, b":").next().unwrap_or_default();
        // Win32 and some file systems drop the dots and spaces that end a name.
        let is_respelled = match core::mem::take(&mut is_split_by_wildcard) {
            true => matches!(file, [.., b'.' | b' ']) || may_be_short_name(file),
            false => !file.is_empty() && file.iter().all(|byte| matches!(byte, b'.' | b' ')),
        };
        // `openat_windows` opens the device for `nul`.
        !is_respelled && !name.eq_ignore_ascii_case(b"nul")
    })
}

fn paths(scope: Scope) -> &'static [&'static RwLock<Paths>] {
    static BOTH: [&RwLock<Paths>; 2] = [&READ, &WRITE];
    match scope {
        Scope::FileSystem => &BOTH,
        Scope::FileSystemRead => &BOTH[..1],
        Scope::FileSystemWrite => &BOTH[1..],
        _ => &[],
    }
}

/// `FSPermission::RadixTree::Lookup`
fn matches(pattern: &[u8], path: &[u8]) -> bool {
    let Some(star) = strings::index_of_char_usize(pattern, b'*') else {
        return pattern == path;
    };
    let prefix = &pattern[..star];
    path.starts_with(prefix) && (cfg!(not(windows)) || keeps_prefix_on_windows(path, star))
        || matches!(prefix.split_last(), Some((&bun_paths::SEP, directory)) if directory == path)
}

/// `path.resolve(path)`
pub fn resolve(path: &[u8]) -> Vec<u8> {
    let mut buffer = bun_paths::path_buffer_pool::get();
    // Without a working directory a relative path stays relative, which no pattern covers.
    let cwd = crate::getcwd(&mut buffer[..]).map_or(&b""[..], |length| &buffer[..length]);
    let mut resolved: bun_paths::Path = bun_paths::Path::resolve(&[cwd, path]);
    resolved.strip_nt_prefix();
    resolved.to_vec()
}

/// What to check and then to hand to the system in place of `path`, so that both mean the same.
#[inline]
pub fn pin(path: &[u8]) -> Option<Vec<u8>> {
    #[cold]
    fn slow(path: &[u8]) -> Option<Vec<u8>> {
        let mut names = path.rsplit(|&byte| bun_paths::is_sep(byte));
        if path.is_empty() || strings::contains_char(path, 0) {
            return None;
        }
        let needs_namespace = cfg!(windows)
            && (matches!(path, [b'\\' | b'/', _, b'?', ..])
                || is_win32_device_path(&resolve(path)));
        if !needs_namespace
            && bun_paths::is_fully_qualified(path)
            && !names.clone().any(|name| name == b"..")
        {
            return None;
        }
        let mut pinned: bun_paths::Path = bun_paths::Path::from(&resolve(path)[..]);
        if needs_namespace {
            pinned.make_long_path();
        }
        pinned.copy_trailing_sep_from(path);
        let mut pinned = pinned.to_vec();
        if cfg!(not(windows)) && matches!(names.next(), Some(b"." | b"..")) {
            pinned.extend_from_slice(b"/.");
        }
        bun_paths::is_fully_qualified(&pinned).then_some(pinned)
    }
    if is_enabled() { slow(path) } else { None }
}

/// `pin`, for a path that starts at `directory`.
#[inline]
pub(crate) fn pin_at(directory: Fd, path: &[u8]) -> Option<ZBox> {
    if !is_enabled() || (directory != Fd::cwd() && !bun_paths::is_absolute(path)) {
        return None;
    }
    pin(path).map(ZBox::from_bytes)
}

/// The file of a socket that this process has bound to `path`.
pub fn unlink_socket(path: &bun_core::ZStr) {
    // The socket closes whether or not its file can be removed.
    #[cfg_attr(mordant, allow(result_let_go))]
    match pin(path.as_bytes()) {
        Some(pinned) if refuses(Scope::FileSystemWrite, &pinned) => {}
        Some(pinned) => drop(crate::unlink(&ZBox::from_bytes(pinned))),
        None => drop(crate::unlink(path)),
    }
}

/// `ToNamespacedPath`
pub fn namespaced(path: &[u8]) -> Vec<u8> {
    if !cfg!(windows) || path.is_empty() {
        return path.to_vec();
    }
    let mut resolved: bun_paths::Path = bun_paths::Path::from(&resolve(path)[..]);
    resolved.make_long_path();
    resolved.to_vec()
}

/// `WildcardIfDir`
#[optimize(size)]
fn pattern_for(path: &[u8]) -> Vec<u8> {
    let mut pattern = resolve(path);
    let is_directory = !strings::contains_char(&pattern, 0)
        && crate::stat(&ZBox::from_bytes(&pattern))
            .is_ok_and(|stat| crate::S::ISDIR(stat.st_mode as _));
    if is_directory {
        if pattern.last() != Some(&bun_paths::SEP) {
            pattern.push(bun_paths::SEP);
        }
        pattern.push(b'*');
    }
    pattern
}

#[optimize(size)]
pub fn grant(scope: Scope) {
    GRANTED.fetch_or(1 << scope as u8, Ordering::Relaxed);
}

#[optimize(size)]
pub fn grant_path(scope: Scope, path: &[u8]) {
    for paths in paths(scope) {
        let mut paths = paths.write();
        if path == b"*" {
            paths.covers_all = true;
        } else if !paths.covers_all {
            let pattern = pattern_for(path);
            if !paths.patterns.contains(&pattern) {
                paths.patterns.push(pattern);
            }
        }
    }
}

/// `process.permission.drop()`. A path has to be one that was granted by that name.
#[optimize(size)]
pub fn revoke(scope: Scope, path: &[u8]) {
    GRANTED.fetch_and(!(1 << scope as u8), Ordering::Relaxed);
    for paths in paths(scope) {
        let mut paths = paths.write();
        if path.is_empty() {
            *paths = Paths::NONE;
        } else if !paths.covers_all {
            let pattern = pattern_for(path);
            paths.patterns.retain(|granted| *granted != pattern);
        }
    }
}

/// An empty `path` asks about all paths.
pub fn is_granted(scope: Scope, path: &[u8]) -> bool {
    if !is_enabled() || IS_THREAD_EXEMPT.get() {
        return true;
    }
    match scope {
        Scope::FileSystem => paths(scope).iter().all(|it| it.read().covers_all),
        Scope::FileSystemRead => READ.read().covers(path),
        Scope::FileSystemWrite => WRITE.read().covers(path),
        _ => GRANTED.load(Ordering::Relaxed) & (1 << scope as u8) != 0,
    }
}

/// Whether one grant covers all that is below `directory`, which is resolved.
pub fn is_tree_readable(directory: &[u8]) -> bool {
    let has_star = |pattern: &[u8]| strings::contains_char(pattern, b'*');
    (READ.read().patterns.iter()).any(|pattern| has_star(pattern) && matches(pattern, directory))
}

/// For code that has no JavaScript caller to report to.
#[inline]
pub fn refuses(scope: Scope, path: &[u8]) -> bool {
    #[cold]
    fn slow(scope: Scope, path: &[u8]) -> bool {
        if scope == Scope::FileSystemRead && IS_STARTING.load(Ordering::Relaxed) {
            return false;
        }
        !is_audit() && !is_granted(scope, path)
    }
    is_enabled() && slow(scope, path)
}

/// `CheckOpenPermissions`
pub fn required_open_scopes(flags: i32) -> &'static [Scope] {
    let access = flags & (O::WRONLY | O::RDWR);
    #[cfg(windows)]
    use crate::windows_format::open_flags::TEMPORARY;
    #[cfg(not(windows))]
    const TEMPORARY: i32 = 0;
    let has_side_effect = flags & (O::APPEND | O::CREAT | O::TRUNC | TEMPORARY) != 0;
    match (access != O::WRONLY, access != O::RDONLY || has_side_effect) {
        (true, true) => &[Scope::FileSystemRead, Scope::FileSystemWrite],
        (true, false) => &[Scope::FileSystemRead],
        (false, _) => &[Scope::FileSystemWrite],
    }
}

/// What the runtime opens to answer calls like `os.cpus()` or `dns.resolve()`.
fn is_runtime_file(path: &[u8], scope: Scope) -> bool {
    const DEVICES: [&[u8]; 3] = [b"/dev/null", b"/dev/tty", b"/dev/ptmx"];
    const FILES: [&[u8]; 16] = [
        b"/etc/hosts",
        b"/etc/nsswitch.conf",
        b"/etc/resolv.conf",
        b"/etc/services",
        b"/proc/cpuinfo",
        b"/proc/loadavg",
        b"/proc/meminfo",
        b"/proc/self/cgroup",
        b"/proc/self/io",
        b"/proc/self/maps",
        b"/proc/self/mountinfo",
        b"/proc/self/stat",
        b"/proc/self/statm",
        b"/proc/self/status",
        b"/proc/stat",
        b"/proc/uptime",
    ];
    const DIRECTORIES: [&[u8]; 2] = [b"/sys/devices/system/cpu/", b"/sys/fs/cgroup/"];
    if cfg!(windows) {
        return false;
    }
    DEVICES.contains(&path)
        || scope == Scope::FileSystemRead
            && (FILES.contains(&path)
                || DIRECTORIES.iter().any(|it| path.starts_with(it))
                    && !strings::contains(path, b".."))
}

/// The last line of defense: a file that no grant covers stays closed whichever API named it.
/// The APIs that list a directory or go by a directory's descriptor ask for themselves.
#[inline]
pub(crate) fn check_open(directory: Fd, path: &[u8], flags: i32) -> Maybe<()> {
    #[cold]
    fn slow(directory: Fd, path: &[u8], flags: i32) -> Maybe<()> {
        let is_directory_or_path_only =
            flags & (O::DIRECTORY | O::PATH) != 0 && flags & (O::WRONLY | O::RDWR) == O::RDONLY;
        if is_directory_or_path_only || directory != Fd::cwd() && !bun_paths::is_absolute(path) {
            return Ok(());
        }
        let is_refused = |&scope: &Scope| !is_runtime_file(path, scope) && refuses(scope, path);
        if required_open_scopes(flags).iter().any(is_refused) {
            return Err(Error::from_code(E::EACCES, Tag::open).with_path(path));
        }
        Ok(())
    }
    if is_enabled() {
        return slow(directory, path, flags);
    }
    Ok(())
}

/// `refuses`, for a path that the system gets as it is written: it goes up from where a link leads.
pub fn refuses_unpinned(scope: Scope, path: &[u8]) -> bool {
    let mut names = (path.split(|&byte| bun_paths::is_sep(byte))).skip_while(|name| *name == b"..");
    let leads_elsewhere = is_enabled()
        && (names.any(|name| name == b"..")
            || cfg!(windows) && is_win32_device_path(&resolve(path)));
    refuses(scope, if leads_elsewhere { b"" } else { path })
}

/// For `mkdir -p`. Answers what to make in place of `path`.
#[inline]
pub(crate) fn check_make_path(directory: Fd, path: &[u8]) -> Maybe<Option<ZBox>> {
    if !is_enabled() || (directory != Fd::cwd() && !bun_paths::is_absolute(path)) {
        return Ok(None);
    }
    let pinned = pin_at(directory, path);
    let checked = pinned.as_ref().map_or(path, ZBox::as_bytes);
    if refuses(Scope::FileSystemWrite, checked) {
        return Err(Error::from_code(E::EACCES, Tag::mkdir).with_path(path));
    }
    Ok(pinned)
}

static FLAGS_FOR_CHILDREN: std::sync::OnceLock<Box<[u8]>> = std::sync::OnceLock::new();

/// In the syntax of `NODE_OPTIONS`.
#[optimize(size)]
pub fn set_flags_for_children(flags: Vec<u8>) {
    let _ = FLAGS_FOR_CHILDREN.set(flags.into());
}

/// What a child gets in place of `envp`, unless it is given the flag some other way.
#[inline]
pub fn environment_for_child(
    argv: CStrList<'_>,
    envp: Option<CStrList<'_>>,
) -> Option<CStringList> {
    #[cold]
    fn slow(flags: &[u8], argv: CStrList<'_>, envp: Option<CStrList<'_>>) -> Option<CStringList> {
        const PREFIX: &[u8] = b"NODE_OPTIONS=";
        let is_flag = |word: &[u8]| matches!(word, b"--permission" | b"--permission-audit");
        let is_options = |entry: &[u8]| {
            let name = entry.get(..PREFIX.len()).unwrap_or_default();
            name == PREFIX || (cfg!(windows) && name.eq_ignore_ascii_case(PREFIX))
        };
        let entries: Vec<_> = match envp {
            Some(envp) => envp.unterminated().iter().flatten().collect(),
            // SAFETY: copied here. Bun only calls `setenv` on the main thread, while it starts.
            None => unsafe { crate::environ() }.iter().collect(),
        };
        let entries = entries.into_iter();
        let (options, mut rest): (Vec<&[u8]>, Vec<&[u8]>) =
            (entries.map(|entry| entry.to_cstr().to_bytes())).partition(|entry| is_options(entry));
        let options = options.first().map_or(&b""[..], |it| &it[PREFIX.len()..]);
        if options.split(u8::is_ascii_whitespace).any(is_flag)
            || (argv.unterminated().iter().flatten()).any(|word| is_flag(word.to_cstr().to_bytes()))
        {
            return None;
        }
        let space: &[u8] = if options.is_empty() { b"" } else { b" " };
        let options = [PREFIX, options, space, flags].concat();
        rest.push(&options);
        Some(CStringList::from_parts(rest.iter().map(|&it| [it])))
    }
    let flags = FLAGS_FOR_CHILDREN.get()?;
    slow(flags, argv, envp)
}

/// uSockets asks before it makes a socket.
#[unsafe(no_mangle)]
extern "C" fn Bun__Permission__refusesNet() -> bool {
    refuses(Scope::Net, b"")
}

/// uSockets asks before it gives a socket a file.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Permission__refusesWrite(path: *const u8, len: usize) -> bool {
    // SAFETY: the caller passes a live span.
    let path = unsafe { core::slice::from_raw_parts(path, len) };
    refuses_unpinned(Scope::FileSystemWrite, path)
}

#[cfg(test)]
mod tests {
    use super::{is_win32_device_path, keeps_prefix_on_windows};

    #[test]
    fn finds_win32_devices() {
        for name in ["nul", "Con.txt", "aux .txt", "com1:", "LPT²", "CONOUT$"] {
            let path = format!(r"C:\a\{name}");
            assert!(is_win32_device_path(path.as_bytes()), "{path}");
        }
        for path in [r"C:\", r"C:\con\a", r"C:\console", r"C:\com10", r"C:\com"] {
            assert!(!is_win32_device_path(path.as_bytes()), "{path}");
        }
    }

    #[test]
    fn finds_names_that_keep_the_prefix() {
        for (prefix, rest, keeps) in [
            (r"C:\a\", "", true),
            (r"C:\a\", ".b", true),
            (r"C:\a\", r"b..c\aux.js", true),
            (r"C:\a\", r"B~1\c:d", true),
            (r"C:\a\b", r"c\D~1", true),
            (r"\\.\pipe\", "a", true),
            (r"C:\a\", r"Vol. 1 etc.\v1.\x ", true),
            (r"C:\a\b", r"c\d.", true),
            (r"C:\a\f", "ile.txt~", true),
            (r"C:\a\f", "ile~tmp.log", true),
            (r"C:\a\f", "ilename~1", true),
            (r"C:\a\f", "~1.json", true),
            (r"C:\a\~", "$a.docx", true),
            (r"C:\a\", ".. ", false),
            (r"C:\a\", r"...\b", false),
            (r"C:\a\", r"b\ ", false),
            (r"C:\a\", "..:c", false),
            (r"C:\a\b", ".:c", false),
            (r"C:\a\", "Nul", false),
            (r"C:\a\b.", "", false),
            (r"C:\a\b.", r"\c", false),
            (r"C:\a\b", "c~1", false),
            (r"C:\a\b", "cde~123.txt::$DATA", false),
            (r"C:\a\é", "ééééé~1.ééé", false),
        ] {
            let path = [prefix, rest].concat();
            let found = keeps_prefix_on_windows(path.as_bytes(), prefix.len());
            assert_eq!(found, keeps, "{path}");
        }
    }
}
