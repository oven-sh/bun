//! What `bun_sema`'s tests and the `bun-sema` command line tool need to link and to measure. The product doesn't use
//! it.

#![feature(linkage)]

// Defines the `__bun_crash_handler_*` symbols that `bun_alloc` and `bun_core` declare.
use bun_crash_handler as _;

pub mod native;
pub mod native_libraries;
#[cfg(any(test, feature = "test_support"))]
#[path = "../../runtime/cli/typescript_libs.rs"]
mod typescript_libs;

/// TypeScript's `lib.*.d.ts` files as Bun ships them.
#[cfg(any(test, feature = "test_support"))]
pub const TYPESCRIPT_LIBS: bun_sema_driver::host::BundledLibs = typescript_libs::BUNDLED;

/// Runs `work(i)` for every `i` below `count` on `threads` threads, which have the stack of a thread of `bun check`.
#[cfg(any(test, feature = "test_support"))]
pub fn for_each_parallel(threads: usize, count: usize, work: impl Fn(usize) + Sync) {
    let checked = bun_threading::thread_pool::DEFAULT_THREAD_STACK_SIZE as usize;
    // What a test does with a tree checks no stack, and a frame is many times as large without optimization.
    let stack = checked * if cfg!(debug_assertions) { 16 } else { 1 };
    let next = std::sync::atomic::AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..threads.max(1) {
            std::thread::Builder::new()
                .stack_size(stack)
                .spawn_scoped(scope, || {
                    native::set_stack_size(checked - (256 << 10));
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                        if i >= count {
                            break;
                        }
                        work(i);
                    }
                })
                .unwrap();
        }
    });
}

/// Returns the column count of the terminal attached to standard output, or 0 if it isn't a terminal.
pub fn terminal_width() -> usize {
    let size = bun_core::output::File::from(bun_core::Fd::stdout()).winsize();
    size.map_or(0, |size| usize::from(size.col))
}

/// Returns the process's peak memory as the operating system accounts for it. Excludes memory that
/// has been released but not yet reclaimed, which `getrusage` counts.
pub fn peak_memory() -> u64 {
    #[cfg(target_os = "macos")]
    {
        let mut info: libc::rusage_info_v4 = bun_core::ffi::zeroed();
        // SAFETY: `info` has the type that `RUSAGE_INFO_V4` fills in, and it outlives the call.
        let failed = unsafe {
            libc::proc_pid_rusage(libc::getpid(), libc::RUSAGE_INFO_V4, (&raw mut info).cast())
        };
        if failed == 0 {
            return info.ri_lifetime_max_phys_footprint;
        }
    }
    peak_rss()
}

/// Returns the process's peak resident memory in bytes.
#[cfg(unix)]
fn peak_rss() -> u64 {
    let mut usage: libc::rusage = bun_core::ffi::zeroed();
    if bun_sys::c::getrusage(libc::RUSAGE_SELF, &mut usage) != 0 {
        return 0;
    }
    // `ru_maxrss` is in bytes on macOS and in kilobytes on Linux.
    if cfg!(target_os = "macos") {
        usage.ru_maxrss as u64
    } else {
        usage.ru_maxrss as u64 * 1024
    }
}

/// Windows has no `getrusage`.
#[cfg(windows)]
fn peak_rss() -> u64 {
    0
}

// These tests aren't next to the code they test because only this crate has what a test binary
// needs to link (`native`).
#[cfg(all(test, not(windows)))]
mod tests {
    use bun_sema::resolve::{displayed_path, join};
    use bun_sema_driver::host::{from_argument, from_native, to_native};

    #[test]
    fn directory_in_root_can_be_named_like_a_typescript_root() {
        for native in [
            &b"/c:/a/b.ts"[..],
            b"/c:",
            b"/^/a",
            b"/^",
            b"/usr/c:/a",
            b"/",
        ] {
            let path = from_native(native);
            assert_eq!(to_native(&path), native);
            assert_eq!(&*displayed_path(&path), native);
            assert_eq!(from_native(to_native(&path)), path);
            assert_eq!(join(b"/", &path), path);
        }
        // A path that TypeScript treats as starting with a drive is a different path. The OS resolves
        // it against the working directory.
        let drive = join(b"/x", b"c:/a");
        assert_ne!(drive, from_native(b"/c:/a"));
        assert_eq!(to_native(&drive), b"c:/a");
        // `..` stops at `/`.
        let inside = from_native(b"/c:/a");
        assert_eq!(to_native(&join(&inside, b"../b")), b"/c:/b");
        assert_eq!(&*displayed_path(&join(&inside, b"../..")), b"/");
        assert_eq!(&*displayed_path(&join(&inside, b"../../..")), b"/");
        // Command-line arguments.
        assert_eq!(
            from_argument(&inside, b"/c:/a/b.ts"),
            from_native(b"/c:/a/b.ts")
        );
        assert_eq!(from_argument(&inside, b"b.ts"), from_native(b"/c:/a/b.ts"));
        assert_eq!(from_argument(&inside, b"c:/a"), drive);
    }

    #[test]
    fn a_declaration_file_imports_a_global_that_it_spreads() {
        use bun_sema_driver::declaration_imports::resolve_imports;
        bun_core::output::stdio::init();
        let cases: [(&[u8], &str, bool); 5] = [
            (b"/a/plain.ts", "export type A = [Tuple];\n", true),
            (b"/a/spread.ts", "export type A = [...Tuple, 1];\n", true),
            (
                b"/a/parameter.ts",
                "export type A<Tuple extends 1[]> = [...Tuple];\n",
                false,
            ),
            (
                b"/a/member.ts",
                "export type A = import(\"./other\").Tuple;\n",
                false,
            ),
            (
                b"/a/member-spread.ts",
                "export type A = [...import(\"./other\").Tuple];\n",
                false,
            ),
        ];
        let mut files: Vec<(Vec<u8>, Vec<u8>)> = (cases.iter())
            .map(|it| (it.0.to_vec(), it.1.into()))
            .collect();
        files.push((b"/a/globals.d.ts".to_vec(), b"type Tuple = [1];\n".to_vec()));
        files.push((
            b"/a/other.ts".to_vec(),
            b"export type Tuple = [2];\n".to_vec(),
        ));
        let paths: Vec<Vec<u8>> = files.iter().map(|it| it.0.clone()).collect();
        let written = bun_threading::Guarded::new(Vec::new());
        let after_file = |checker: &mut bun_sema::check::Checker<'_, '_>, file| {
            let path = checker.file_path(file).to_vec();
            if cases.iter().any(|it| it.0 == path) {
                let text = checker.emit_declaration_file(file).unwrap();
                let text = resolve_imports(checker, file, &text, &|_| None).text;
                written.lock().push((path, text));
            }
        };
        let options = bun_sema_driver::parse_command_line(&[b"--declaration"], b"/a");
        let request = bun_sema_driver::Request {
            compiler_options: &options.compiler_options,
            cwd: b"/a",
            project: None,
            listed_projects: None,
            build: false,
            errors: &[],
            paths: &paths,
            are_entry_points: false,
            threads: 0,
            libs: bun_sema_driver::Libs::Bundled(crate::TYPESCRIPT_LIBS),
            progress: None,
            order: 1,
            plan_options: Default::default(),
            script_kinds: &[],
            script_kinds_by_extension: &[],
            conditions: &[],
            stops_like_tsc: true,
            uses_typescript_wording: false,
            after_file: Some(&after_file),
        };
        let provided = bun_sema_driver::host::Provided {
            already_read: files.into_iter().collect(),
            ..Default::default()
        };
        bun_sema_driver::check_provided_then(&request, provided, |report| assert!(report.is_ok()));
        let written = written.lock();
        assert_eq!(written.len(), cases.len());
        for (path, text) in &*written {
            let (_, source, names_global) = cases.iter().find(|it| it.0 == *path).unwrap();
            let import = "import { Tuple } from \"\";\n";
            let expected = format!("{source}{}", if *names_global { import } else { "" });
            assert_eq!(str::from_utf8(text).unwrap(), expected);
        }
    }
}
