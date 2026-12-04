//! How much more the OS lets this process have.

#[derive(Clone, Copy)]
pub struct Headroom {
    pub threads: u64,
    pub descriptors: u64,
}

impl Headroom {
    /// A number that is `enough` or more can be too low.
    pub fn read(enough: u64) -> Headroom {
        imp::read_headroom(enough)
    }
}

#[cfg(unix)]
fn soft_limit(resource: crate::posix::RlimitResource) -> u64 {
    match crate::posix::getrlimit(resource) {
        Ok(limit) if limit.cur != libc::RLIM_INFINITY as u64 => limit.cur,
        _ => u64::MAX,
    }
}

#[cfg(any(target_os = "linux", target_os = "android"))]
mod imp {
    use bun_core::fmt::parse_decimal;
    use bun_core::{ZStr, strings, zstr};
    use bun_paths::Path;

    use super::{Headroom, soft_limit};
    use crate::posix::RlimitResource;
    use crate::{E, File, O, dir_iterator};

    fn read(path: &ZStr) -> crate::Maybe<Vec<u8>> {
        let mut text = Vec::new();
        File::open_above_stdio(path, O::RDONLY)?.read_to_end_into(&mut text)?;
        Ok(text)
    }

    fn read_number(path: &ZStr) -> Option<u64> {
        parse_decimal(read(path).ok()?.trim_ascii())
    }

    /// The number after `name:` at the start of a line.
    pub(super) fn field(text: &[u8], name: &[u8]) -> Option<u64> {
        let value = strings::split(text, b"\n")
            .find_map(|line| line.strip_prefix(name)?.strip_prefix(b":"))?;
        parse_decimal(strings::tokenize_any(value, b" \t").next()?)
    }

    /// `running/total` is the fourth field.
    pub(super) fn parse_loadavg(text: &[u8]) -> Option<u64> {
        let threads = strings::split(text, b" ").nth(3)?;
        parse_decimal(strings::split_once_char(threads, b'/')?.1)
    }

    /// Where the `pids` controller is mounted, and this process's group below that.
    pub(super) fn parse_cgroup_line(line: &[u8]) -> Option<(&'static [u8], &[u8])> {
        let (_, rest) = strings::split_once_char(line, b':')?;
        let (controllers, group) = strings::split_once_char(rest, b':')?;
        if controllers.is_empty() {
            return Some((b"/sys/fs/cgroup", group));
        }
        strings::split(controllers, b",")
            .any(|it| it == b"pids")
            .then_some((b"/sys/fs/cgroup/pids", group))
    }

    fn left_in_cgroups() -> Option<u64> {
        let groups = read(zstr!("/proc/self/cgroup")).ok()?;
        let groups = strings::split(&groups, b"\n").filter_map(parse_cgroup_line);
        let left = groups.flat_map(|(root, group)| {
            bun_paths::ancestors(group).filter_map(move |group| {
                let read_file = |name: &[u8]| read_number(&Path::from_parts(&[root, group, name]));
                Some(read_file(b"pids.max")?.saturating_sub(read_file(b"pids.current")?))
            })
        });
        left.min()
    }

    fn for_each_entry(path: &ZStr, mut visit: impl FnMut(crate::Fd, &ZStr)) -> Option<()> {
        let dir = File::open_above_stdio(path, O::RDONLY | O::DIRECTORY).ok()?;
        let mut entries = dir_iterator::iterate(dir.fd());
        while let Some(entry) = entries.next().ok()? {
            visit(dir.fd(), entry.name.as_zstr());
        }
        Some(())
    }

    /// What `RLIMIT_NPROC` counts, as far as `/proc` shows it.
    fn threads_of_user() -> Option<u64> {
        let user = crate::c::getuid();
        let mut count = 0;
        for_each_entry(zstr!("/proc"), |proc, name| {
            if name.as_bytes()[0].is_ascii_digit()
                && let Ok(task) =
                    crate::fstatat(proc, &Path::from_parts(&[name.as_bytes(), b"task"]))
                && task.st_uid == user
            {
                // `.`, `..` and a directory for each thread.
                count += (task.st_nlink as u64).saturating_sub(2);
            }
        })?;
        Some(count)
    }

    fn left_for_user(own: u64, on_system: Option<u64>, enough: u64) -> u64 {
        let limit = soft_limit(RlimitResource::NPROC);
        match on_system.map(|count| limit.saturating_sub(count)) {
            Some(at_least) if at_least >= enough => at_least,
            _ => limit.saturating_sub(threads_of_user().unwrap_or(0).max(own)),
        }
    }

    fn descriptors_left(table_size: Option<u64>, enough: u64) -> u64 {
        let limit = soft_limit(RlimitResource::NOFILE);
        let at_least = limit.saturating_sub(table_size.unwrap_or(limit));
        if at_least >= enough {
            return at_least;
        }
        // Since Linux 6.2 the size is the count.
        let fds = zstr!("/proc/self/fd");
        let open = match crate::stat(fds) {
            Ok(it) if it.st_size > 0 => Some(it.st_size as u64),
            _ => {
                let mut count = 0;
                for_each_entry(fds, |_, _| count += 1).map(|()| count)
            }
        };
        limit.saturating_sub(open.or(table_size).unwrap_or(0))
    }

    pub(super) fn read_headroom(enough: u64) -> Headroom {
        let status = match read(zstr!("/proc/self/status")) {
            Ok(status) => status,
            Err(err) if matches!(err.get_errno(), E::EMFILE | E::ENFILE) => {
                return Headroom {
                    threads: u64::MAX,
                    descriptors: 0,
                };
            }
            Err(_) => Vec::new(),
        };
        let on_system = (read(zstr!("/proc/loadavg")).ok()).and_then(|it| parse_loadavg(&it));
        let left_on_system = |limit| Some(read_number(limit)?.saturating_sub(on_system?));
        let own = field(&status, b"Threads").unwrap_or(1);
        let threads = [
            left_in_cgroups(),
            left_on_system(zstr!("/proc/sys/kernel/threads-max")),
            left_on_system(zstr!("/proc/sys/kernel/pid_max")),
        ];
        Headroom {
            threads: (threads.into_iter().flatten())
                .fold(left_for_user(own, on_system, enough), u64::min),
            descriptors: descriptors_left(field(&status, b"FDSize"), enough),
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use core::ffi::{CStr, c_int};

    use super::{Headroom, soft_limit};
    use crate::posix::{RlimitResource, sysctl_read};

    fn read_number(name: &CStr) -> u64 {
        let mut number: c_int = 0;
        sysctl_read(name, &mut number).map_or(u64::MAX, |()| number as u64)
    }

    /// Returns the bytes written, or without a buffer at least as many as it would write.
    fn own_info<T>(flavor: c_int, buf: &mut [core::mem::MaybeUninit<T>]) -> usize {
        let size = size_of_val(buf);
        let buf = match size {
            0 => core::ptr::null_mut(),
            _ => buf.as_mut_ptr().cast(),
        };
        // SAFETY: `buf` is null or writable for `size` bytes.
        unsafe { libc::proc_pidinfo(libc::getpid(), flavor, 0, buf, size as c_int) }.max(0) as usize
    }

    fn own_threads() -> u64 {
        let mut info = [core::mem::MaybeUninit::<libc::proc_taskinfo>::uninit()];
        if own_info(libc::PROC_PIDTASKINFO, &mut info) != size_of_val(&info) {
            return 1;
        }
        // SAFETY: all of it was written.
        unsafe { info[0].assume_init_ref() }.pti_threadnum as u64
    }

    fn descriptors_left(enough: u64) -> u64 {
        let count = |buf: &mut [_]| {
            own_info::<libc::proc_fdinfo>(libc::PROC_PIDLISTFDS, buf)
                / size_of::<libc::proc_fdinfo>()
        };
        let limit = soft_limit(RlimitResource::NOFILE).min(read_number(c"kern.maxfilesperproc"));
        let at_most = count(&mut []);
        match limit.saturating_sub(at_most as u64) {
            at_least if at_least >= enough => at_least,
            _ => limit.saturating_sub(count(&mut Box::new_uninit_slice(at_most)) as u64),
        }
    }

    pub(super) fn read_headroom(enough: u64) -> Headroom {
        Headroom {
            threads: read_number(c"kern.num_taskthreads").saturating_sub(own_threads()),
            descriptors: descriptors_left(enough),
        }
    }
}

#[cfg(target_os = "freebsd")]
mod imp {
    use core::ffi::c_int;
    use core::mem::MaybeUninit;

    use super::{Headroom, soft_limit};
    use crate::posix::{RlimitResource, sysctl_read};

    /// SAFETY: the kernel answers `kern.proc.<what>.<pid>` with a `T`.
    unsafe fn own_info<T>(what: c_int, pid: c_int) -> Option<T> {
        let name = [libc::CTL_KERN, libc::KERN_PROC, what, pid];
        let mut info = MaybeUninit::<T>::uninit();
        let mut len = size_of::<T>();
        // SAFETY: `info` is writable for `len` bytes, and it is read if all of them were written.
        unsafe {
            let rc = libc::sysctl(
                name.as_ptr(),
                name.len() as _,
                info.as_mut_ptr().cast(),
                &raw mut len,
                core::ptr::null(),
                0,
            );
            (rc == 0 && len == size_of::<T>()).then(|| info.assume_init())
        }
    }

    pub(super) fn read_headroom(_: u64) -> Headroom {
        // SAFETY: the types of `sysctl_kern_proc` and `sysctl_kern_proc_nfds`, which only takes 0.
        let (process, open) = unsafe {
            (
                own_info::<libc::kinfo_proc>(libc::KERN_PROC_PID, libc::getpid()),
                own_info::<c_int>(libc::KERN_PROC_NFDS, 0),
            )
        };
        let mut limit = c_int::MAX;
        let _ = sysctl_read(c"kern.threads.max_threads_per_proc", &mut limit);
        let threads = limit.saturating_sub(process.map_or(1, |it| it.ki_numthreads));
        Headroom {
            threads: threads.max(0) as u64,
            descriptors: soft_limit(RlimitResource::NOFILE)
                .saturating_sub(open.unwrap_or(0) as u64),
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::Headroom;
    use crate::windows::{system, thread};

    pub(super) fn read_headroom(_: u64) -> Headroom {
        Headroom {
            threads: system::available_commit()
                .map_or(u64::MAX, |bytes| bytes / thread::SMALL_COMMIT as u64),
            descriptors: u64::MAX,
        }
    }
}

#[cfg(all(test, any(target_os = "linux", target_os = "android")))]
mod tests {
    use super::*;

    #[test]
    fn reads_the_files_of_proc() {
        let status = b"Name:\tThreads: 9\nThreadsX:\t8\nThreads:\t7\n";
        assert_eq!(imp::field(status, b"Threads"), Some(7));
        assert_eq!(imp::field(status, b"FDSize"), None);
        assert_eq!(imp::parse_loadavg(b"0.20 0.18 0.12 1/80 11206\n"), Some(80));
        assert_eq!(imp::parse_loadavg(b""), None);
    }

    #[test]
    fn finds_the_pids_controller() {
        let parse = imp::parse_cgroup_line;
        assert_eq!(
            parse(b"0::/a/b"),
            Some((&b"/sys/fs/cgroup"[..], &b"/a/b"[..]))
        );
        assert_eq!(
            parse(b"4:pids:/a:b"),
            Some((&b"/sys/fs/cgroup/pids"[..], &b"/a:b"[..]))
        );
        assert_eq!(
            parse(b"4:cpu,pids:/"),
            Some((&b"/sys/fs/cgroup/pids"[..], &b"/"[..]))
        );
        assert_eq!(parse(b"5:memory:/a"), None);
        assert_eq!(parse(b""), None);
    }

    #[test]
    fn a_process_that_runs_has_room() {
        let left = Headroom::read(u64::MAX);
        let max_descriptors = soft_limit(crate::posix::RlimitResource::NOFILE);
        assert!((1..max_descriptors).contains(&left.descriptors));
        assert!((1..u64::MAX).contains(&left.threads));
    }
}
