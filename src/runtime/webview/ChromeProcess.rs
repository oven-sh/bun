//! Spawns Chrome/Chromium with --remote-debugging-pipe. The child reads CDP
//! JSON from fd 3 and writes replies to fd 4 (NUL-delimited). No separate
//! host process — Chrome IS the IPC peer. One fewer hop than WKWebView.
//!
//! Parent death → Chrome's pipe read EOFs → Chrome exits. Same lifetime
//! coupling as HostProcess.rs's socket EOF path.
//!
//! fd layout (child):
//!   3 = Chrome reads CDP commands from us  (parent writes → child reads)
//!   4 = Chrome writes CDP replies to us    (child writes  → parent reads)
//!
//! POSIX: one socketpair, the child end dup'd to BOTH fd 3 and fd 4. Chrome's
//! DevToolsPipeHandler does read(3) and write(4) — it doesn't care that
//! both fds point at the same socket. usockets' bsd_recv() calls recv()
//! which fails ENOTSOCK on a pipe fd (the earlier two-pipes layout broke
//! here: recv(readFd) returned -1 → loop treated as close → onClose fired
//! before any data); socketpair gives us a proper socket for the read path
//! and the write path can share it.
//! Windows (no inheritable sockets): two pipes driven here instead, see [`PipeEvent`] and `Bun__Chrome__writePipe`.

use core::ffi::CStr;
#[cfg(windows)]
use core::sync::atomic::AtomicU32;
use core::sync::atomic::{AtomicBool, AtomicI32, Ordering};
use std::io::Write as _;
use std::sync::Arc;

use bun_core::{self, CStrList, CStrRef, ZBox, ZStr, env_var, getenv_z, handle_oom, strings, zstr};
#[cfg(windows)]
use bun_io::{
    BufferedReader, IoEvent, Owner, Pipe, PollTag, ReadResult, StreamingWriter, WriteHandler,
    WriteStatus,
};
use bun_jsc::JSGlobalObject;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_output::{declare_scope, scoped_log};
use bun_paths::{self, Path};
use bun_ptr::{AliasableBox, CellExt as _};
use bun_spawn::SpawnResultExt as _;
use bun_spawn::{self, EventLoopHandle, ProcessExit, ProcessHandle, SpawnOptions, Status, Stdio};
use bun_sys::{self, DeleteTreeOnDrop, Dir, Fd, File};
use bun_threading::Mutex;
use bun_threading::work_pool::WorkPool;
use bun_which::which;

declare_scope!(Chrome, hidden);

pub(crate) struct ChromeProcess {
    process: ProcessHandle,
    /// Set by [`Bun__Chrome__retire`]: the exit is reaped but not reported to C++.
    retired: bool,
    /// `kill` has sent its session a SIGKILL.
    #[cfg(unix)]
    group_killed: bool,
    #[cfg(windows)]
    pipes: WindowsPipes,
    /// The `--user-data-dir` that Bun made for this Chrome, deleted after `Drop` has killed. `None` on Windows.
    profile: Option<TempProfile>,
}

/// Armed at the `mkdir`, so that no return after it leaves the directory behind.
type TempProfile = DeleteTreeOnDrop<ZBox>;

/// Our ends of the two pipes.
#[cfg(windows)]
pub(crate) struct WindowsPipes {
    /// Child writes the other end as fd 4.
    reply: BufferedReader,
    /// Child reads the other end as fd 3.
    cmd: StreamingWriter,
    generation: u32,
}

/// Empty in a Worker.
fn unreaped() -> &'static super::Unreaped<ChromeProcess> {
    &crate::jsc_hooks::runtime_state().browsers.chrome
}

/// The temporary profiles of reaped Chromes that are not deleted yet.
fn reaped_profiles() -> &'static core::cell::Cell<Vec<Arc<ReapedProfile>>> {
    &crate::jsc_hooks::runtime_state().browsers.chrome_profiles
}

/// Of the Chrome that C++ talks to, which is the newest of the main thread. 0: none.
/// Negative: the process group of a Chrome that leads a session of its own.
static PID: AtomicI32 = AtomicI32::new(0);

/// The pid killed by id, since `Process` only reports the signal of its own `kill`.
#[cfg(windows)]
static TERMINATED_PID: AtomicI32 = AtomicI32::new(0);

/// The process group that `Bun__Chrome__kill` has sent a SIGKILL, which can be on another thread than the reap.
#[cfg(unix)]
static KILLED_GROUP: AtomicI32 = AtomicI32::new(0);

/// Generation of the Chrome in PID; stamped on every [`PipeEvent`].
#[cfg(windows)]
static GENERATION: AtomicU32 = AtomicU32::new(0);

/// Called from WebView.closeAll() and dispatchOnExit. Chrome spawns its own
/// renderer/gpu/utility children (the "process model" zygote tree) — tracked
/// by Chrome's own ProcessSingleton, they exit when the browser process
/// dies. SIGKILL here takes the browser process, the zygote tree follows.
/// With a temporary profile it takes the whole session, see `PID`: a helper on its way out writes to the profile.
/// The C++ side doesn't touch JS state; EVFILT_PROC → Bun__Chrome__died →
/// rejectAllAndMarkDead handles promise rejection on the next loop tick.
#[unsafe(no_mangle)]
extern "C" fn Bun__Chrome__kill() {
    let pid = PID.load(Ordering::Relaxed);
    if pid == 0 {
        return;
    }
    #[cfg(unix)]
    {
        bun_spawn::ffi::kill(pid, libc::SIGKILL);
        if pid < 0 {
            KILLED_GROUP.store(-pid, Ordering::SeqCst);
        }
    }
    #[cfg(windows)]
    {
        if let Some(state) = crate::jsc_hooks::try_runtime_state() {
            let unreaped = state.browsers.chrome.take();
            let killed = unreaped.last().map(|chrome| chrome.process.kill(9));
            state.browsers.chrome.put_back(unreaped);
            if killed.is_some() {
                return;
            }
        }
        if bun_sys::windows::process::kill_pid(pid as u32, 9).is_ok() {
            TERMINATED_PID.store(pid, Ordering::Relaxed);
        }
    }
}

/// Transport::retireGlobal (`bun test --isolate`): unpublish and kill this Chrome so the next file can spawn its own at once.
#[unsafe(no_mangle)]
extern "C" fn Bun__Chrome__retire() {
    unreaped().with_taken(|unreaped| {
        let Some(chrome) = unreaped.last_mut().filter(|chrome| !chrome.retired) else {
            return;
        };
        PID.store(0, Ordering::Relaxed);
        chrome.retired = true;
        #[cfg(windows)]
        {
            // Queued events from this Chrome carry its generation; `QueuedEvent::deliver` drops them.
            GENERATION.fetch_add(1, Ordering::Relaxed);
            chrome.pipes.close();
        }
        chrome.kill();
    });
}

/// `dispatch_on_exit` only kills, and the loop does not run again to reap.
#[cfg(unix)]
extern "C" fn release_at_exit() {
    bun_removable_features::removable_body_behind_value!(WebView, {
        // `None` off the main JS thread, and after a VM teardown, which has released the same entries.
        if let Some(state) = crate::jsc_hooks::try_runtime_state() {
            state.browsers.release_chrome();
        }
    });
}

/// Returns the parent's socketpair fd (POSIX, owned by usockets from then on), 0 (Windows), or -1 on failure.
///
/// # Safety
/// `extra_argv` must be null or point to `extra_argv_len` valid NUL-terminated string pointers.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Chrome__ensure(
    global: &JSGlobalObject,
    user_data_dir: Option<CStrRef<'_>>,
    path: Option<CStrRef<'_>>,
    extra_argv: *const CStrRef<'_>, // ?[*]const [*:0]const u8
    extra_argv_len: u32,
    stdout_inherit: bool,
    stderr_inherit: bool,
) -> i32 {
    {
        if PID.load(Ordering::Relaxed) != 0 {
            return -1; // C++ already holds the transport
        }

        let extra: &[CStrRef<'_>] = if extra_argv.is_null() {
            &[]
        } else {
            // SAFETY: caller guarantees extra_argv points to extra_argv_len C strings.
            unsafe { core::slice::from_raw_parts(extra_argv, extra_argv_len as usize) }
        };
        let vm = global.bun_vm();
        match spawn(
            vm,
            user_data_dir.map(CStrRef::to_cstr),
            path.map(CStrRef::to_cstr),
            extra,
            stdout_inherit,
            stderr_inherit,
        ) {
            Ok(rc) => rc,
            Err(err) => {
                scoped_log!(Chrome, "spawn failed: {}", err.name());
                -1
            }
        }
    }
}

bun_spawn::link_impl_ProcessExit! {
    ChromeProcess for ChromeProcess => |this| {
        on_process_exit(status, _rusage) => bun_removable_features::removable_body_behind_value!(WebView, {
            ChromeProcess::on_exit(this, &status)
        }),
    }
}

impl ChromeProcess {
    fn on_exit(this: *mut ChromeProcess, status: &Status) {
        scoped_log!(Chrome, "chrome exited: {}", status);
        let Some(mut chrome) = super::remove(unreaped(), this) else {
            return;
        };
        if let Some(profile) = chrome.profile.take() {
            #[cfg(unix)]
            {
                let pid = chrome.process.pid;
                let by_id =
                    KILLED_GROUP.compare_exchange(pid, 0, Ordering::SeqCst, Ordering::SeqCst);
                // It may have ended by itself, with its helpers still running. A group that Bun has killed is gone, and its id may be another group's by now.
                if !chrome.group_killed && by_id.is_err() {
                    bun_spawn::ffi::kill(-pid, libc::SIGKILL);
                }
            }
            delete_off_thread(profile);
        }
        if chrome.retired {
            return;
        }
        PID.store(0, Ordering::Relaxed);
        let signo: i32 = status.signal().map_or(0, |signal| i32::from(signal.0));
        #[cfg(windows)]
        {
            let was_terminated = TERMINATED_PID.swap(0, Ordering::Relaxed) == chrome.process.pid;
            let signo = if was_terminated { 9 } else { signo };
            PipeEvent::Exited { signo }.post(chrome.pipes.generation);
        }
        #[cfg(not(windows))]
        {
            drop(chrome);
            // SAFETY: takes no pointers, and this is the thread that C++ called `Bun__Chrome__ensure` on.
            unsafe { Bun__Chrome__died(signo) };
        }
    }

    /// SIGKILL, of the whole session if the profile is a temporary one.
    fn kill(&mut self) {
        #[cfg(unix)]
        if self.profile.is_some() {
            // Once reaped, the pid may be another process's.
            if !self.process.has_exited() {
                bun_spawn::ffi::kill(-self.process.pid, libc::SIGKILL);
                self.group_killed = true;
            }
            return;
        }
        let _ = self.process.kill(9);
    }
}

impl Drop for ChromeProcess {
    /// Not reaped: a failed attach, the exit of the program, or the teardown of the VM.
    fn drop(&mut self) {
        if self.profile.is_some() {
            // No wait before `profile` deletes the tree: what is killed does not write again.
            self.kill();
        }
    }
}

/// The temporary profile of a reaped Chrome. The work pool deletes it, or the exit of the program if that comes first.
pub(crate) struct ReapedProfile {
    path: ZBox,
    /// Held for a whole walk of the tree: a second walk at the same time fails on what the first removes.
    walk: Mutex,
    /// Set once a walk has removed the tree.
    deleted: AtomicBool,
}

impl ReapedProfile {
    pub(crate) fn delete(&self) {
        let _walk = self.walk.lock_guard();
        if !self.deleted.load(Ordering::SeqCst)
            && Dir::borrow(&Fd::cwd()).delete_tree(&self.path).is_ok()
        {
            self.deleted.store(true, Ordering::SeqCst);
        }
    }
}

/// The reap runs on the JS thread, and a profile is hundreds of files.
fn delete_off_thread(profile: TempProfile) {
    let reaped = Arc::new(ReapedProfile {
        path: profile.keep(),
        walk: Mutex::new(),
        deleted: AtomicBool::new(false),
    });
    reaped_profiles().with_taken(|profiles| {
        profiles.retain(|profile| !profile.deleted.load(Ordering::SeqCst));
        profiles.push(Arc::clone(&reaped));
    });
    // SAFETY: the task holds no state of a VM (a path, a lock and a flag of its own), so it needs no `Ticket`.
    handle_oom(WorkPool::go(reaped, |reaped: Arc<ReapedProfile>| {
        reaped.delete()
    }));
}

/// On Windows `is_executable_file_path` only looks at the extension.
fn is_browser_binary(path: &bun_core::ZStr) -> bool {
    #[cfg(windows)]
    {
        bun_sys::exists_z(path)
    }
    #[cfg(not(windows))]
    {
        bun_sys::is_executable_file_path(path)
    }
}

/// Auto-detect the Chrome binary. chrome-headless-shell is the ~100MB
/// stripped variant (no GPU compositor, no extensions) — ships with
/// playwright installs. Falls through to the full app bundles.
///
/// Playwright registry layout (packages/playwright-core/src/server/registry):
///   mac:   ~/Library/Caches/ms-playwright/chromium_headless_shell-<rev>/
///            chrome-headless-shell-mac-<arch>/chrome-headless-shell
///   linux: ~/.cache/ms-playwright/chromium_headless_shell-<rev>/
///            chrome-headless-shell-linux64/chrome-headless-shell
///            (arm64 non-cft builds use chrome-linux/headless_shell instead)
///   windows: %LOCALAPPDATA%\ms-playwright\chromium_headless_shell-<rev>\chrome-headless-shell-win64\chrome-headless-shell.exe
fn find_chrome(explicit_path: Option<&CStr>) -> Option<ZBox> {
    // Precedence: backend.path > BUN_CHROME_PATH > $PATH > hardcoded > playwright.
    // backend.path is per-Bun.WebView call (first wins — later views reuse
    // the already-spawned Chrome); env var is per-process.
    if let Some(p) = explicit_path {
        return Some(ZBox::from_bytes(p.to_bytes()));
    }
    if let Some(p) = getenv_z(zstr!("BUN_CHROME_PATH")) {
        return Some(ZBox::from_bytes(p));
    }

    // $PATH first — `brew install chromium`, distro packages, manual symlinks
    // all land here. Same precedence as `which` at a shell prompt.
    let path = env_var::PATH.get().unwrap_or(b"");
    #[cfg(not(windows))]
    let names: &[&[u8]] = &[
        b"google-chrome-stable",
        b"google-chrome",
        b"chromium-browser",
        b"chromium",
        b"brave-browser",
        b"microsoft-edge",
        b"chrome", // brew cask symlink, some CI setups
    ];
    #[cfg(windows)]
    let names: &[&[u8]] = &[b"chrome", b"chromium", b"brave", b"msedge"];
    for n in names {
        if let Some(found) = which(path, b"", n) {
            return Some(ZBox::from_bytes(&found[..]));
        }
    }

    // Hardcoded absolute paths — macOS app bundles aren't in $PATH, and
    // snap on Linux doesn't always export /snap/bin. Signed bundles before
    // Playwright: enterprise endpoint-protection (Gatekeeper, Santa)
    // allowlists notarized bundles but blocks unsigned binaries in cache
    // dirs; Playwright's chrome-headless-shell is unsigned and SIGKILLs at
    // exec on a locked-down dev machine while Chrome.app runs.
    #[cfg(target_os = "macos")]
    {
        let bundles: [&[u8]; 5] = [
            b"Google Chrome.app/Contents/MacOS/Google Chrome",
            b"Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
            b"Chromium.app/Contents/MacOS/Chromium",
            b"Brave Browser.app/Contents/MacOS/Brave Browser",
            b"Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ];
        // /Applications then ~/Applications — per-user installs (non-admin
        // or drag-to-home-folder) land in the latter.
        let home = env_var::HOME.get().unwrap_or(b"");
        for b in bundles {
            let sys = Path::join(&[b"/Applications", b]).to_zbox();
            if is_browser_binary(&sys) {
                return Some(sys);
            }
            if !home.is_empty() {
                let user = Path::join(&[home, b"Applications", b]).to_zbox();
                if is_browser_binary(&user) {
                    return Some(user);
                }
            }
        }
    }
    #[cfg(any(target_os = "linux", target_os = "android"))]
    {
        let absolute: [&ZStr; 8] = [
            zstr!("/usr/bin/google-chrome-stable"),
            zstr!("/usr/bin/google-chrome"),
            zstr!("/usr/bin/chromium-browser"),
            zstr!("/usr/bin/chromium"),
            zstr!("/snap/bin/chromium"),
            zstr!("/usr/bin/brave-browser"),
            zstr!("/snap/bin/brave"),
            zstr!("/usr/bin/microsoft-edge"),
        ];
        for c in absolute {
            if is_browser_binary(c) {
                return Some(ZBox::from_bytes(&c[..]));
            }
        }
    }
    #[cfg(windows)]
    {
        // Edge lives under ProgramFiles(x86) even on 64-bit; per-user installs (always Canary, "SxS") under LOCALAPPDATA.
        let relative: [&[u8]; 7] = [
            b"Google\\Chrome\\Application\\chrome.exe",
            b"Google\\Chrome Beta\\Application\\chrome.exe",
            b"Google\\Chrome Dev\\Application\\chrome.exe",
            b"Google\\Chrome SxS\\Application\\chrome.exe",
            b"Chromium\\Application\\chrome.exe",
            b"BraveSoftware\\Brave-Browser\\Application\\brave.exe",
            b"Microsoft\\Edge\\Application\\msedge.exe",
        ];
        let roots: [Option<&[u8]>; 3] = [
            getenv_z(zstr!("ProgramFiles")),
            getenv_z(zstr!("ProgramFiles(x86)")),
            getenv_z(zstr!("LOCALAPPDATA")),
        ];
        for rel in relative {
            for &root in roots.iter().flatten() {
                if root.is_empty() {
                    continue;
                }
                let candidate = Path::join(&[root, rel]).to_zbox();
                if is_browser_binary(&candidate) {
                    return Some(candidate);
                }
            }
        }
    }

    // Playwright cache — readdir for the newest chromium_headless_shell-<rev>.
    // Last resort: smaller binary (~100MB), but unsigned. CI Linux runners
    // usually have this and nothing else.
    if let Some(p) = find_playwright_shell() {
        return Some(p);
    }

    None
}

/// Scan the Playwright cache dir for chromium_headless_shell-<rev> entries,
/// pick the highest rev, stat the binary inside. Returns null if no cache
/// dir, no matching entries, or binary missing.
fn find_playwright_shell() -> Option<ZBox> {
    #[cfg(windows)]
    let (root, cache_subpath): (&[u8], &[u8]) =
        (getenv_z(zstr!("LOCALAPPDATA"))?, b"ms-playwright");
    #[cfg(target_os = "macos")]
    let (root, cache_subpath): (&[u8], &[u8]) =
        (env_var::HOME.get()?, b"Library/Caches/ms-playwright");
    #[cfg(not(any(windows, target_os = "macos")))]
    let (root, cache_subpath): (&[u8], &[u8]) = (env_var::HOME.get()?, b".cache/ms-playwright");

    let cache_dir = Path::join(&[root, cache_subpath]);

    let dir = File::from_fd(bun_sys::open_dir_absolute(&cache_dir[..]).ok()?);

    // Scan for chromium_headless_shell-<rev> and track max rev.
    let mut best_rev: u32 = 0;
    let mut best_name = [0u8; 64];
    let mut best_len: usize = 0;
    const PREFIX: &[u8] = b"chromium_headless_shell-";

    let mut iter = bun_sys::iterate_dir(dir.fd());
    loop {
        let entry = match iter.next() {
            Ok(Some(e)) => e,
            Ok(None) => break,
            Err(_) => return None,
        };
        if entry.kind != bun_sys::EntryKind::Directory {
            continue;
        }
        // The iterator requests UTF-8 names
        // even on Windows. `slice_u8()` is the cross-platform `&[u8]` borrow.
        let name = entry.name.slice_u8();
        if !name.starts_with(PREFIX) {
            continue;
        }
        let rev_str = &name[PREFIX.len()..];
        let rev: u32 = match bun_core::fmt::parse_int(rev_str, 10).ok() {
            Some(r) => r,
            None => continue,
        };
        if rev > best_rev {
            best_rev = rev;
            best_len = name.len().min(best_name.len());
            best_name[..best_len].copy_from_slice(&name[..best_len]);
        }
    }
    if best_rev == 0 {
        return None;
    }

    // Build the binary path. Possible subdir layouts:
    //   cft:     chrome-headless-shell-<plat>-<arch>/chrome-headless-shell
    //   windows: chrome-headless-shell-win64/chrome-headless-shell.exe
    //   non-cft: chrome-linux/headless_shell   (linux arm64 only)
    #[cfg(windows)]
    let subdir_cft: &[u8] = b"chrome-headless-shell-win64/chrome-headless-shell.exe";
    #[cfg(not(windows))]
    let subdir_cft_owned: Vec<u8> = {
        let arch: &str = if cfg!(target_arch = "aarch64") {
            "arm64"
        } else {
            "x64"
        };
        let plat: &str = if cfg!(target_os = "macos") {
            "mac"
        } else {
            "linux"
        };
        let mut v: Vec<u8> = Vec::new();
        write!(
            &mut v,
            "chrome-headless-shell-{}-{}/chrome-headless-shell",
            plat, arch
        )
        .ok()?;
        v
    };
    #[cfg(not(windows))]
    let subdir_cft: &[u8] = &subdir_cft_owned;

    let cache_dir: &[u8] = &cache_dir[..];
    let bin = Path::join(&[cache_dir, &best_name[..best_len], subdir_cft]).to_zbox();
    if is_browser_binary(&bin) {
        return Some(bin);
    }

    // Fall back to the non-cft linux arm64 layout.
    #[cfg(all(
        any(target_os = "linux", target_os = "android"),
        target_arch = "aarch64"
    ))]
    {
        let bin_parts2: [&[u8]; 3] = [
            cache_dir,
            &best_name[..best_len],
            b"chrome-linux/headless_shell",
        ];
        let bin2 = Path::join(&bin_parts2).to_zbox();
        if is_browser_binary(&bin2) {
            return Some(bin2);
        }
    }
    None
}

/// Returns `Bun__Chrome__ensure`'s success value.
fn spawn(
    vm: &VirtualMachine,
    user_data_dir: Option<&CStr>,
    explicit_path: Option<&CStr>,
    extra_argv: &[CStrRef<'_>],
    stdout_inherit: bool,
    stderr_inherit: bool,
) -> crate::Result<i32> {
    {
        let chrome = find_chrome(explicit_path).ok_or(crate::Error::ChromeNotFound)?;
        scoped_log!(
            Chrome,
            "using chrome: {}",
            bstr::BStr::new(chrome.as_bytes())
        );

        let event_loop = EventLoopHandle::init(vm.event_loop_ptr());
        let mut endpoints = Endpoints::create(event_loop)?;

        // Minimal flags. --remote-debugging-pipe is the one that matters;
        // --headless works on both full Chrome (switches to headless mode) and
        // chrome-headless-shell (no-op, it's already headless). --headless=new
        // breaks chrome-headless-shell (it IS the new headless mode; =new is a
        // full-Chrome-only switch). Playwright passes plain --headless
        // (chromium.js:293).
        //
        // Exactly one --user-data-dir is passed, wherever it stands: the caller's, or else a temporary one. With none, Chrome locks the default profile.
        let argv_names_profile = extra_argv
            .iter()
            .any(|arg| is_user_data_dir_switch(arg.to_cstr().to_bytes()));
        let profile = if user_data_dir.is_none() && !argv_names_profile {
            Some(make_temp_profile()?)
        } else {
            None
        };
        let data_dir: Option<ZBox> = user_data_dir
            .map(CStr::to_bytes)
            .or_else(|| profile.as_deref().map(ZStr::as_bytes))
            .map(|dir| {
                let mut v = Vec::with_capacity(16 + dir.len());
                v.extend_from_slice(b"--user-data-dir=");
                v.extend_from_slice(dir);
                ZBox::from_vec(v)
            });

        let mut argv: Vec<Option<CStrRef<'_>>> = vec![
            Some(chrome.as_zstr().into()),
            Some(c"--remote-debugging-pipe".into()),
            Some(c"--headless".into()),
            Some(c"--no-first-run".into()),
            Some(c"--no-default-browser-check".into()),
            Some(c"--disable-gpu".into()), // headless CI has no GPU context
            // Enterprise policy can force-install extensions (webRequest spam on
            // stderr). --disable-extensions is best-effort; mandatory extensions
            // may still load. --disable-background-networking shuts up GCM/update.
            Some(c"--disable-extensions".into()),
            Some(c"--disable-background-networking".into()),
            // Throttling suite (playwright's chromiumSwitches.ts subset). These
            // gate rAF/setTimeout firing when the tab thinks it's backgrounded.
            // A headless target is "occluded" by definition; without these Chrome
            // throttles timers to 1 Hz and pauses rAF entirely.
            Some(c"--disable-background-timer-throttling".into()),
            Some(c"--disable-backgrounding-occluded-windows".into()),
            Some(c"--disable-renderer-backgrounding".into()),
            // CDP message rate limiter — a burst of evaluates/clicks in a test
            // loop hits it otherwise. Playwright and puppeteer both ship this.
            Some(c"--disable-ipc-flooding-protection".into()),
            // No startup window — targets are Target.createTarget'd, not the
            // default about:blank. Saves one tab and the visual-complete wait.
            Some(c"--no-startup-window".into()),
        ];
        // User extras last so they can override built-in flags (Chrome's
        // CommandLine last-wins for duplicate switches). Memory is the caller's
        // CString Vector — lives until Bun__Chrome__ensure returns, after which
        // posix_spawn has copied argv into the child.
        argv.extend(extra_argv.iter().copied().map(Some));
        if let Some(data_dir) = &data_dir {
            argv.insert(1, Some(data_dir.as_zstr().into()));
        }
        let argv = CStrList::from_unterminated(&mut argv);

        let env = vm.env_loader().map.to_envp();

        let opts = SpawnOptions {
            stdin: Stdio::Ignore,
            stdout: if stdout_inherit {
                Stdio::Inherit
            } else {
                Stdio::Ignore
            },
            stderr: if stderr_inherit {
                Stdio::Inherit
            } else {
                Stdio::Ignore
            },
            extra_fds: endpoints.child_fds(), // dup2'd to child fd 3 and 4, in order
            argv0: argv.first(),
            // A session of its own, so that one kill takes the helpers too. Not for a profile of the caller.
            #[cfg(unix)]
            detached: profile.is_some(),
            // Out of Bun's process group, a Chrome that does not act on the EOF of its pipe would outlive a killed Bun.
            #[cfg(any(target_os = "linux", target_os = "android"))]
            linux_pdeathsig: profile.is_some().then_some(libc::SIGKILL as u8),
            ..SpawnOptions::default()
        };

        let spawned = bun_spawn::spawn_process(&opts, argv, Some(env.as_list()))??;

        // Keeping our copies of the child's ends would mask Chrome's death (no EOF).
        endpoints.close_child_ends();

        // Windows: the helpers of a Chrome that has just ended still hold files of the profile, so it stays, as before.
        #[cfg(windows)]
        let profile = profile.and_then(|made| {
            made.keep();
            None
        });

        endpoints.attach(spawned.to_process_handle(event_loop), profile)
    }
}

/// Chrome's command line takes a switch with `--` or `-`, and on Windows with `/` too.
fn is_user_data_dir_switch(arg: &[u8]) -> bool {
    let prefixes: &[&[u8]] = if cfg!(windows) {
        &[b"--", b"-", b"/"]
    } else {
        &[b"--", b"-"]
    };
    prefixes
        .iter()
        .find_map(|prefix| arg.strip_prefix(*prefix))
        .is_some_and(|name| name == b"user-data-dir" || name.starts_with(b"user-data-dir="))
}

/// A fresh directory in the temp directory, deleted with the Chrome that it is for.
fn make_temp_profile() -> crate::Result<TempProfile> {
    let mut name_buf = [0u8; 64];
    let name =
        bun_paths::fs::FileSystem::tmpname(b"bun-chrome", &mut name_buf, bun_core::fast_random())?;
    // Absolute: a relative temp directory names another place after a `process.chdir()`.
    let dir = Path::resolve(&[
        Path::from_top_level_dir().as_bytes(),
        bun_resolver::fs::RealFS::tmpdir_path(),
        name.as_bytes(),
    ]);
    bun_sys::mkdir(&dir, 0o700)?;
    let profile = DeleteTreeOnDrop::new(Fd::cwd(), dir.to_zbox());
    #[cfg(unix)]
    bun_core::add_exit_callback(release_at_exit);
    Ok(profile)
}

// Implemented in ChromeBackend.cpp. Rejects all pending CDP promises.
unsafe extern "C" {
    fn Bun__Chrome__died(signo: i32);
}

// --- POSIX transport: one socketpair --------------------------------------

#[cfg(not(windows))]
struct Endpoints {
    parent: File,
    /// `None` once closed.
    child: Option<File>,
}

#[cfg(not(windows))]
impl Endpoints {
    fn create(_event_loop: EventLoopHandle) -> crate::Result<Endpoints> {
        // Only our end goes nonblocking (for usockets); Chrome's reader thread wants its end blocking.
        let [parent, child] = bun_sys::socketpair(
            libc::AF_UNIX as i32,
            libc::SOCK_STREAM as i32,
            0,
            false, // .blocking
        )?;
        let endpoints = Endpoints {
            parent: File::from_fd(parent),
            child: Some(File::from_fd(child)),
        };
        bun_sys::set_nonblocking(parent)?;
        Ok(endpoints)
    }

    fn child_fds(&self) -> Box<[Stdio]> {
        let child = self.child.as_ref().expect("endpoints live").fd();
        // The one socket at both fd 3 (Chrome reads) and fd 4 (Chrome writes).
        vec![Stdio::Pipe(child), Stdio::Pipe(child)].into_boxed_slice()
    }

    fn close_child_ends(&mut self) {
        self.child = None;
    }

    /// Publishes the singleton and returns our fd for C++ to adopt.
    fn attach(self, process: ProcessHandle, profile: Option<TempProfile>) -> crate::Result<i32> {
        let kill_target = if profile.is_some() {
            -process.pid
        } else {
            process.pid
        };
        let chrome = AliasableBox::new(ChromeProcess {
            process,
            retired: false,
            group_killed: false,
            profile,
        });
        let process = &chrome.process;
        // SAFETY: `chrome` owns `process`, whose `Drop` detaches the handler.
        let handler = unsafe { ProcessExit::of(chrome.as_ptr()) };
        process.set_exit_handler(handler);
        if let Err(e) = process.watch() {
            scoped_log!(Chrome, "watch failed: {}", e);
            return Err(crate::Error::WatchFailed);
        }
        // Same weak-handle reasoning as HostProcess: parent exit → Chrome's
        // fd 3 EOFs → DevToolsPipeHandler::Shutdown → exit. dispatchOnExit
        // also SIGKILLs via Bun__Chrome__kill.
        process.disable_keeping_event_loop_alive();
        PID.store(kill_target, Ordering::Relaxed);
        unreaped().with_taken(|unreaped| unreaped.push(chrome));

        debug_assert!(self.child.is_none());
        // usockets owns the fd from here on; this module only owns the process.
        Ok(self.parent.into_raw().native())
    }
}

// --- Windows transport: two pipes -----------------------------------------

#[cfg(windows)]
struct Endpoints {
    /// The child's fds 3 and 4; `None` once closed.
    child: Option<[File; 2]>,
    cmd: Pipe,
    reply: Pipe,
}

#[cfg(windows)]
impl Endpoints {
    fn create(event_loop: EventLoopHandle) -> crate::Result<Endpoints> {
        use bun_sys::windows::{PipeDirection, PipeMode, create_pipe_pair};
        let create_pipe = |direction| {
            let pair = create_pipe_pair(PipeMode::Overlapped, PipeMode::Synchronous, direction)
                .map_err(|err| bun_sys::Error::from_win32(err, bun_sys::Tag::uv_pipe))?;
            let ours = Pipe::new_exclusive(event_loop.loop_().port(), pair.ours);
            // Pending commands keep the loop alive (Transport::updateKeepAlive), not the pipes.
            ours.update_ref(false);
            bun_sys::Result::Ok((ours, File::from(pair.theirs)))
        };
        let (cmd, cmd_child) = create_pipe(PipeDirection::Outbound)?;
        let (reply, reply_child) = create_pipe(PipeDirection::Inbound)?;
        Ok(Endpoints {
            child: Some([cmd_child, reply_child]),
            cmd,
            reply,
        })
    }

    fn child_fds(&self) -> Box<[Stdio]> {
        let child = self.child.as_ref().expect("endpoints live");
        child.iter().map(|file| Stdio::Pipe(file.fd())).collect()
    }

    fn close_child_ends(&mut self) {
        self.child = None;
    }

    /// Moves our ends into a [`ChromeProcess`], starts reading replies, and publishes it.
    fn attach(self, process: ProcessHandle, profile: Option<TempProfile>) -> crate::Result<i32> {
        let generation = GENERATION.load(Ordering::Relaxed).wrapping_add(1);
        let chrome = AliasableBox::new(ChromeProcess {
            process,
            retired: false,
            pipes: WindowsPipes {
                reply: BufferedReader::init(),
                cmd: StreamingWriter::default(),
                generation,
            },
            profile,
        });
        let self_ptr = chrome.as_ptr();
        let process = &chrome.process;
        let pipes = &chrome.pipes;

        // SAFETY: `owner` points to the boxed `pipes`, which holds the reader and the writer.
        unsafe {
            let owner = Owner::new(PollTag::ChromePipes, (&raw mut (*self_ptr).pipes).cast());
            pipes.reply.set_owner(owner);
            pipes.cmd.set_owner(owner);
        }
        pipes.cmd.set_pipe(self.cmd);
        // Unlike POSIX the exit can't be delivered before we return (it comes
        // through this thread's loop), so the exit handler is installed after.
        let started = pipes
            .reply
            .start_with_pipe(self.reply)
            .and_then(|()| process.watch());
        if let Err(err) = started {
            scoped_log!(Chrome, "read_start/watch failed: {}", err);
            let _ = process.kill(9);
            return Err(err.into());
        }

        // SAFETY: `chrome` owns `process`, whose `Drop` detaches the handler.
        let handler = unsafe { ProcessExit::of(self_ptr) };
        process.set_exit_handler(handler);
        process.disable_keeping_event_loop_alive();
        PID.store(process.pid, Ordering::Relaxed);
        unreaped().with_taken(|unreaped| unreaped.push(chrome));
        GENERATION.store(generation, Ordering::Relaxed);
        Ok(0)
    }
}

#[cfg(windows)]
impl WindowsPipes {
    fn close(&self) {
        self.reply.deinit();
        self.cmd.close(self);
    }

    pub(crate) fn on_io(&self, event: IoEvent) {
        if let IoEvent::Write(_) = event {
            return self.cmd.on_io(self, event);
        }
        let result = self
            .reply
            .read_chunks(bun_io::js_vm_ctx(), Some(event), |chunk, _| {
                scoped_log!(Chrome, "read {} bytes", chunk.len());
                PipeEvent::Data(Box::from(&*chunk)).post(self.generation);
                true
            });
        if !matches!(result, ReadResult::Pending) {
            PipeEvent::Closed.post(self.generation);
        }
    }
}

#[cfg(windows)]
impl WriteHandler for WindowsPipes {
    fn on_write(&self, _: usize, _: WriteStatus) {}

    fn on_error(&self, err: bun_sys::Error) {
        scoped_log!(Chrome, "command pipe write failed: {}", err);
        PipeEvent::Closed.post(self.generation);
    }

    fn on_close(&self) {}
}

/// What the reply pipe produced, handed to C++ from an event-loop task.
#[cfg(windows)]
enum PipeEvent {
    Data(Box<[u8]>),
    Closed,
    Exited { signo: i32 },
}

#[cfg(windows)]
pub(crate) struct QueuedEvent {
    generation: u32,
    event: PipeEvent,
}

#[cfg(windows)]
impl PipeEvent {
    fn post(self, generation: u32) {
        // Not dispatched from `on_io`: C++ runs JS, which may retire this Chrome.
        VirtualMachine::get().enqueue_task(bun_jsc::Task::from_boxed(Box::new(QueuedEvent {
            generation,
            event: self,
        })));
    }
}

#[cfg(windows)]
impl bun_event_loop::BoxedTask for QueuedEvent {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::ChromePipeEvent;
    fn release_unrun(self: Box<Self>) {}
    /// Enters no context.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

#[cfg(windows)]
impl QueuedEvent {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub(crate) fn deliver(self: Box<Self>) -> bun_jsc::JsResult<()> {
        let queued = self;
        if queued.generation != GENERATION.load(Ordering::Relaxed) {
            scoped_log!(
                Chrome,
                "dropping event from replaced chrome (generation {})",
                queued.generation
            );
            return Ok(());
        }
        // SAFETY: plain FFI; onData copies `bytes` before returning.
        unsafe {
            match queued.event {
                PipeEvent::Data(bytes) => Bun__Chrome__onPipeData(bytes.as_ptr(), bytes.len()),
                PipeEvent::Closed => Bun__Chrome__onPipeClosed(),
                PipeEvent::Exited { signo } => Bun__Chrome__died(signo),
            }
        }
        Ok(())
    }
}

/// Transport::writeRaw on Windows. A write that fails surfaces as a Closed event, like any other loss of the transport. Safety: `data` points to `len` readable bytes.
#[cfg(windows)]
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Chrome__writePipe(data: *const u8, len: usize) {
    // SAFETY: caller contract.
    let bytes = unsafe { bun_core::ffi::slice(data, len) };
    unreaped().with_taken(|unreaped| {
        let Some(chrome) = unreaped.last().filter(|chrome| !chrome.retired) else {
            return; // Chrome already exited; the Exited event is on its way to C++
        };
        scoped_log!(Chrome, "write {} bytes", len);
        let cmd = &chrome.pipes.cmd;
        if cmd.has_pending_data() {
            cmd.enqueue(bytes);
        } else {
            cmd.try_write(&chrome.pipes, &[bytes]);
        }
    });
}

// Implemented in ChromeBackend.cpp.
#[cfg(windows)]
unsafe extern "C" {
    fn Bun__Chrome__onPipeData(data: *const u8, len: usize);
    fn Bun__Chrome__onPipeClosed();
}

// --- DevToolsActivePort discovery -------------------------------------------
// Chrome writes <port>\n/devtools/browser/<id> to DevToolsActivePort in its
// profile dir when remote debugging is on (via --remote-debugging-port OR
// the chrome://inspect toggle). Sync file read — instant answer, no network.
// The new chrome://inspect toggle does NOT expose /json/version (404), so
// this file is the ONLY discovery mechanism for that mode. chrome-devtools-
// mcp does the same.

/// Read DevToolsActivePort from Chrome's default profile directory.
/// Chrome writes this when --remote-debugging-port is set OR when the
/// user flips the "Allow remote debugging" toggle in chrome://inspect.
/// Two lines: port, then path (/devtools/browser/<id>). Returns the
/// full ws:// URL in out_buf, or null if the file doesn't exist /
/// is malformed / the profile dir is non-standard.
fn read_dev_tools_active_port(out_buf: &mut Vec<u8>) -> Option<()> {
    // Default profile locations. Multiple Chrome channels (stable/beta/
    // canary) have distinct dirs; try each. Chromium and Edge also
    // respond to the same debugging protocol.
    // Windows roots under %LOCALAPPDATA%; POSIX under $HOME. The subdir
    // names come from each browser's installer — hardcoded, not
    // discoverable. Edge uses the same CDP + file format as Chrome.
    #[cfg(windows)]
    let root = getenv_z(zstr!("LOCALAPPDATA"))?;
    #[cfg(not(windows))]
    let root = getenv_z(zstr!("HOME"))?;
    if !bun_paths::is_absolute(root) {
        return None;
    }

    #[cfg(target_os = "macos")]
    let candidates: &[&[u8]] = &[
        b"Library/Application Support/Google/Chrome/DevToolsActivePort",
        b"Library/Application Support/Google/Chrome Canary/DevToolsActivePort",
        b"Library/Application Support/Google/Chrome Beta/DevToolsActivePort",
        b"Library/Application Support/Chromium/DevToolsActivePort",
        b"Library/Application Support/BraveSoftware/Brave-Browser/DevToolsActivePort",
        b"Library/Application Support/Microsoft Edge/DevToolsActivePort",
    ];
    #[cfg(any(target_os = "linux", target_os = "android"))]
    let candidates: &[&[u8]] = &[
        b".config/google-chrome/DevToolsActivePort",
        b".config/google-chrome-beta/DevToolsActivePort",
        b".config/google-chrome-unstable/DevToolsActivePort",
        b".config/chromium/DevToolsActivePort",
        b".config/BraveSoftware/Brave-Browser/DevToolsActivePort",
        b".config/microsoft-edge/DevToolsActivePort",
    ];
    #[cfg(windows)]
    let candidates: &[&[u8]] = &[
        // Windows installer layout: <vendor>\<channel>\User Data\
        b"Google\\Chrome\\User Data\\DevToolsActivePort",
        b"Google\\Chrome SxS\\User Data\\DevToolsActivePort", // Canary
        b"Google\\Chrome Beta\\User Data\\DevToolsActivePort",
        b"Chromium\\User Data\\DevToolsActivePort",
        b"BraveSoftware\\Brave-Browser\\User Data\\DevToolsActivePort",
        b"Microsoft\\Edge\\User Data\\DevToolsActivePort",
    ];
    #[cfg(not(any(
        target_os = "macos",
        target_os = "linux",
        target_os = "android",
        windows
    )))]
    let candidates: &[&[u8]] = &[];

    for rel in candidates {
        let path = Path::resolve(&[root, rel]);
        let contents: Vec<u8> = match bun_sys::File::read_from(Fd::cwd(), &path) {
            Err(_) => continue, // ENOENT or EACCES — try next
            Ok(c) => c,
        };

        // Parse: line 1 = port, line 2 = path.
        let mut lines = strings::split(&contents, b"\n");
        let port_str = match lines.next() {
            Some(s) => strings::trim(s, b" \r\t"),
            None => continue,
        };
        let ws_path = match lines.next() {
            Some(s) => strings::trim(s, b" \r\t"),
            None => continue,
        };
        // Validate port (catch stale/corrupt files).
        let port: u16 = match bun_core::fmt::parse_int(port_str, 10).ok() {
            Some(p) => p,
            None => continue,
        };
        if port == 0 || ws_path.is_empty() || ws_path[0] != b'/' {
            continue;
        }

        out_buf.clear();
        write!(out_buf, "ws://127.0.0.1:{}", port).ok()?;
        out_buf.extend_from_slice(ws_path);
        return Some(());
    }
    None
}

/// Auto-discover a running Chrome's WebSocket debugger URL by reading
/// DevToolsActivePort (instant, no network). Writes the ws:// URL into
/// out_buf and returns its length, or 0 if no file found.
///
/// C++ calls this from the constructor when backend:"chrome" has no
/// explicit path or url — if we get a URL back, connect to the existing
/// Chrome; else spawn our own. Sync file read means the constructor
/// stays synchronous and the decision is made before any I/O kicks off.
///
/// The file can be stale — Chrome crashed without cleaning up, or was
/// restarted with a different browser-id. The subsequent WS connect
/// fails with a close code; C++ falls back to spawn in that case
/// (m_wasAutoDetected gate in onWebSocketClose). We don't pre-validate here
/// because that'd need a network round-trip which defeats the file.
///
/// # Safety
/// `out_buf` must point to at least `out_cap` writable bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__Chrome__autoDetect(out_buf: *mut u8, out_cap: usize) -> usize {
    let mut buf: Vec<u8> = Vec::new();
    if read_dev_tools_active_port(&mut buf).is_some() {
        if buf.len() > out_cap {
            return 0;
        }
        // SAFETY: caller guarantees out_buf points to at least out_cap writable bytes.
        unsafe {
            core::ptr::copy_nonoverlapping(buf.as_ptr(), out_buf, buf.len());
        }
        return buf.len();
    }
    0
}
