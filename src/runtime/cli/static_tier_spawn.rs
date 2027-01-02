//! What `static_tier/natives/StaticProcesses.cpp` needs to find and start a program as `Bun.spawn` does.

use core::ffi::{CStr, c_char, c_int};

use bun_core::{CStrList, CStrRef};
use bun_sys::Fd;

use crate::api::bun_process::{self as spawn, ExtraPipe, SpawnOptions, Stdio};

/// As `SpawnRequest` in that file.
#[repr(C)]
struct Request {
    path: *const c_char,
    cwd: *const c_char,
    argv: *const *const c_char,
    envp: *const *const c_char,
    stdio: *mut c_int,
    stdio_count: usize,
    uid: i64,
    gid: i64,
    cgroup: c_int,
    detached: bool,
    cgroup_failed: bool,
}

/// # Safety
/// `list` has C strings up to a null, which outlive the result.
unsafe fn strings<'a>(list: *const *const c_char) -> Vec<Option<CStrRef<'a>>> {
    (0..)
        // SAFETY: the caller's contract.
        .map(|n| unsafe { *list.add(n) })
        .take_while(|it| !it.is_null())
        // SAFETY: the caller's contract.
        .map(|it| Some(unsafe { CStr::from_ptr(it) }.into()))
        .collect()
}

/// Returns a pid or a negative errno. Each pipe of `stdio` becomes this process's end of it, and the rest -1.
///
/// # Safety
/// The pointers of `request` are valid, and it has at least three entries of `stdio`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__spawn(request: &mut Request) -> c_int {
    // SAFETY: the caller's contract.
    let (path, cwd, mut argv, mut envp, stdio) = unsafe {
        (
            CStr::from_ptr(request.path),
            CStr::from_ptr(request.cwd),
            strings(request.argv),
            strings(request.envp),
            core::slice::from_raw_parts_mut(request.stdio, request.stdio_count),
        )
    };
    let kind = |code: &c_int| match *code {
        -3 => Stdio::Buffer,
        -2 => Stdio::Inherit,
        fd @ 0.. => Stdio::Pipe(Fd::from_native(fd)),
        _ => Stdio::Ignore,
    };
    let options = SpawnOptions {
        stdin: kind(&stdio[0]),
        stdout: kind(&stdio[1]),
        stderr: kind(&stdio[2]),
        extra_fds: stdio[3..].iter().map(kind).collect(),
        cwd: cwd.to_bytes().into(),
        detached: request.detached,
        uid: u32::try_from(request.uid).ok(),
        gid: u32::try_from(request.gid).ok(),
        argv0: Some(path.into()),
        cgroup_fd: (request.cgroup >= 0).then(|| Fd::from_native(request.cgroup)),
        // The caller opens the pidfd.
        can_block_entire_thread_to_reduce_cpu_usage_in_fast_path: true,
        ..Default::default()
    };
    let argv = CStrList::from_unterminated(&mut argv);
    match spawn::spawn_process(&options, argv, Some(CStrList::from_unterminated(&mut envp))) {
        Ok(Ok(mut child)) => {
            let standard = [child.stdin.take(), child.stdout.take(), child.stderr.take()];
            let extra = child.extra_pipes.drain(..).map(ExtraPipe::into_owned);
            for (slot, end) in stdio.iter_mut().zip(standard.into_iter().chain(extra)) {
                *slot = end.map_or(-1, |file| file.into_raw().native());
            }
            child.pid
        }
        Ok(Err(error)) => {
            request.cgroup_failed = error.syscall == bun_sys::Tag::clone3;
            -c_int::from(error.errno)
        }
        Err(bun_spawn::Error::Sys(errno)) => -(errno as c_int),
        Err(_) => -libc::ENOMEM,
    }
}

/// Returns the length of what it has written to `out`, which is 0 if there is no such program.
///
/// # Safety
/// The first three are C strings.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__which(
    path: *const c_char,
    cwd: *const c_char,
    name: *const c_char,
    out: &mut [u8; libc::PATH_MAX as usize],
) -> usize {
    // SAFETY: the caller's contract.
    let [path, cwd, name] = [path, cwd, name].map(|it| unsafe { CStr::from_ptr(it) }.to_bytes());
    let Some(found) = bun_which::which(path, cwd, name).map(|it| it.to_zbox()) else {
        return 0;
    };
    out.get_mut(..found.as_bytes().len()).map_or(0, |out| {
        out.copy_from_slice(found.as_bytes());
        out.len()
    })
}
