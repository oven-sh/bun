//! What the kernel says about another thread of this process.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Activity {
    /// It has run, is ready to run, or was stopped from outside.
    Running,
    Waiting,
    /// It has not run, and may wait for no more than a lock.
    Unclear,
}

/// Changes when the thread runs.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Progress(pub u64);

/// Can outlive its thread, and then reports anything.
pub struct ThreadProbe(imp::Probe);

impl ThreadProbe {
    pub fn of_current_thread() -> ThreadProbe {
        ThreadProbe(imp::Probe::of_current_thread())
    }

    pub fn progress(&self) -> Progress {
        Progress(self.0.progress())
    }

    /// What the thread has been doing since it was at `earlier`. Does not block.
    pub fn activity_since(&self, earlier: Progress) -> Activity {
        self.0.activity_since(earlier.0)
    }
}

#[cfg(any(target_os = "linux", target_os = "android", target_os = "freebsd"))]
mod imp {
    use super::Activity;

    unsafe extern "C" {
        safe fn clock_gettime(clock: libc::clockid_t, time: &mut libc::timespec) -> libc::c_int;
    }

    pub(super) struct Probe {
        cpu_clock: Option<libc::clockid_t>,
        #[cfg(not(target_os = "freebsd"))]
        id: libc::pid_t,
    }

    impl Probe {
        pub(super) fn of_current_thread() -> Probe {
            let mut clock = 0;
            // SAFETY: the calling thread, and an out-param.
            let rc = unsafe { libc::pthread_getcpuclockid(libc::pthread_self(), &raw mut clock) };
            Probe {
                cpu_clock: (rc == 0).then_some(clock),
                #[cfg(not(target_os = "freebsd"))]
                // SAFETY: no arguments.
                id: unsafe { libc::syscall(libc::SYS_gettid) } as libc::pid_t,
            }
        }

        pub(super) fn progress(&self) -> u64 {
            let mut time = libc::timespec {
                tv_sec: 0,
                tv_nsec: 0,
            };
            if let Some(clock) = self.cpu_clock {
                clock_gettime(clock, &mut time);
            }
            (time.tv_sec as u64 * bun_core::time::NS_PER_S).wrapping_add(time.tv_nsec as u64)
        }

        pub(super) fn activity_since(&self, earlier: u64) -> Activity {
            match self.progress() == earlier {
                true => self.state(),
                false => Activity::Running,
            }
        }

        #[cfg(target_os = "freebsd")]
        fn state(&self) -> Activity {
            Activity::Unclear
        }

        #[cfg(not(target_os = "freebsd"))]
        fn state(&self) -> Activity {
            let mut path = bun_paths::Path::new();
            write!(path, "/proc/self/task/{}/stat", self.id);
            // An id, a name of up to 15 bytes in parentheses, and the state.
            let mut stat = [0; 64];
            let len =
                crate::File::open(&path, crate::O::RDONLY, 0).and_then(|it| it.read(&mut stat));
            len.map_or(Activity::Unclear, |len| super::parse_stat(&stat[..len]))
        }
    }
}

/// `proc_pid_stat(5)`
#[cfg(any(target_os = "linux", target_os = "android"))]
fn parse_stat(stat: &[u8]) -> Activity {
    match bun_core::strings::rsplit_once_char(stat, b')') {
        Some((_, [b' ', b'S' | b'D' | b'I', ..])) => Activity::Waiting,
        Some((_, [b' ', b'R' | b'T' | b't', ..])) => Activity::Running,
        _ => Activity::Unclear,
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::Activity;
    use libc::{kern_return_t, mach_port_t};

    unsafe extern "C" {
        safe fn mach_thread_self() -> mach_port_t;
        fn mach_port_deallocate(task: mach_port_t, name: mach_port_t) -> kern_return_t;
    }

    /// Owns a send right, so that the name is not given to another port when the thread ends.
    pub(super) struct Probe(mach_port_t);

    impl Drop for Probe {
        fn drop(&mut self) {
            // SAFETY: the right that `mach_thread_self` added.
            unsafe { mach_port_deallocate(crate::c::mach_task_self(), self.0) };
        }
    }

    impl Probe {
        pub(super) fn of_current_thread() -> Probe {
            Probe(mach_thread_self())
        }

        fn query(&self) -> (Activity, u64) {
            let mut info = core::mem::MaybeUninit::<libc::thread_basic_info>::uninit();
            let mut count = libc::THREAD_BASIC_INFO_COUNT;
            // SAFETY: `info` is writable for `count` integers.
            let rc = unsafe {
                libc::thread_info(
                    self.0,
                    libc::THREAD_BASIC_INFO as _,
                    info.as_mut_ptr().cast(),
                    &raw mut count,
                )
            };
            if rc != libc::KERN_SUCCESS {
                return (Activity::Unclear, 0);
            }
            // SAFETY: success fills it.
            let info = unsafe { info.assume_init() };
            let micros = |time: libc::time_value_t| {
                time.seconds as u64 * bun_core::time::US_PER_S + time.microseconds as u64
            };
            let activity = match info.run_state {
                libc::TH_STATE_RUNNING | libc::TH_STATE_STOPPED => Activity::Running,
                libc::TH_STATE_WAITING => Activity::Waiting,
                // `TH_STATE_UNINTERRUPTIBLE` is also a wait for the lock that every `open()` takes.
                _ => Activity::Unclear,
            };
            (activity, micros(info.user_time) + micros(info.system_time))
        }

        pub(super) fn progress(&self) -> u64 {
            self.query().1
        }

        pub(super) fn activity_since(&self, earlier: u64) -> Activity {
            match self.query() {
                (activity, now) if now == earlier => activity,
                _ => Activity::Running,
            }
        }
    }
}

#[cfg(windows)]
mod imp {
    use core::ffi::c_void;
    use std::os::windows::io::{AsRawHandle as _, HandleOrNull, OwnedHandle};

    use super::Activity;
    use crate::windows::kernel32::GetCurrentThreadId;
    use crate::windows::{BOOL, DWORD, FALSE, HANDLE, NT_SUCCESS, NTSTATUS, ULONG};

    #[repr(C)]
    struct SYSTEM_THREAD_INFORMATION {
        KernelTime: i64,
        UserTime: i64,
        CreateTime: i64,
        WaitTime: u32,
        StartAddress: usize,
        ClientId: [usize; 2],
        Priority: i32,
        BasePriority: i32,
        ContextSwitches: u32,
        ThreadState: u32,
        WaitReason: u32,
    }

    bun_core::impl_zeroable!(SYSTEM_THREAD_INFORMATION);

    const _: () = assert!(size_of::<SYSTEM_THREAD_INFORMATION>() == 80);

    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtQueryInformationThread(
            ThreadHandle: HANDLE,
            ThreadInformationClass: u32,
            ThreadInformation: *mut c_void,
            ThreadInformationLength: ULONG,
            ReturnLength: *mut ULONG,
        ) -> NTSTATUS;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        safe fn OpenThread(
            dwDesiredAccess: DWORD,
            bInheritHandle: BOOL,
            dwThreadId: DWORD,
        ) -> HandleOrNull;
        safe fn QueryThreadCycleTime(ThreadHandle: HANDLE, CycleTime: &mut u64) -> BOOL;
    }

    pub(super) struct Probe(Option<OwnedHandle>);

    impl Probe {
        pub(super) fn of_current_thread() -> Probe {
            const THREAD_QUERY_LIMITED_INFORMATION: DWORD = 0x0800;
            let id = GetCurrentThreadId();
            Probe(
                OwnedHandle::try_from(OpenThread(THREAD_QUERY_LIMITED_INFORMATION, FALSE, id)).ok(),
            )
        }

        fn query(&self) -> (Activity, u64) {
            const ThreadSystemThreadInformation: u32 = 40;
            let Some(thread) = self.0.as_ref().map(OwnedHandle::as_raw_handle) else {
                return (Activity::Unclear, 0);
            };
            let mut info: SYSTEM_THREAD_INFORMATION = bun_core::ffi::zeroed();
            // SAFETY: `info` is writable for the length given.
            let status = unsafe {
                NtQueryInformationThread(
                    thread,
                    ThreadSystemThreadInformation,
                    (&raw mut info).cast(),
                    size_of::<SYSTEM_THREAD_INFORMATION>() as ULONG,
                    core::ptr::null_mut(),
                )
            };
            if NT_SUCCESS(status) {
                let activity = activity_of(info.ThreadState, info.WaitReason);
                return (activity, info.ContextSwitches.into());
            }
            let mut cycles = 0;
            QueryThreadCycleTime(thread, &mut cycles);
            (Activity::Unclear, cycles)
        }

        pub(super) fn progress(&self) -> u64 {
            self.query().1
        }

        pub(super) fn activity_since(&self, earlier: u64) -> Activity {
            match self.query() {
                (activity, now) if now == earlier => activity,
                _ => Activity::Running,
            }
        }
    }

    /// `KTHREAD_STATE` and `KWAIT_REASON`
    fn activity_of(state: u32, wait_reason: u32) -> Activity {
        const Waiting: u32 = 5;
        const Suspended: u32 = 5;
        const WrSuspended: u32 = 12;
        const WrKeyedEvent: u32 = 21;
        const WrCpuRateControl: u32 = 24;
        const WrResource: u32 = 27;
        const WrPushLock: u32 = 28;
        const WrMutex: u32 = 29;
        const WrFastMutex: u32 = 34;
        const WrGuardedMutex: u32 = 35;
        const WrAlertByThreadId: u32 = 37;
        match (state, wait_reason) {
            (Waiting, Suspended | WrSuspended | WrCpuRateControl) => Activity::Running,
            (
                Waiting,
                WrKeyedEvent | WrResource | WrPushLock | WrMutex | WrFastMutex | WrGuardedMutex
                | WrAlertByThreadId,
            ) => Activity::Unclear,
            (Waiting, _) => Activity::Waiting,
            _ => Activity::Running,
        }
    }
}

#[cfg(all(test, any(target_os = "linux", target_os = "android")))]
mod tests {
    use super::*;
    use std::sync::mpsc;

    #[test]
    fn the_state_follows_the_last_parenthesis() {
        assert_eq!(parse_stat(b"12 (a) R (b) S 1"), Activity::Waiting);
        assert_eq!(parse_stat(b"12 (a) S (b) R 1"), Activity::Running);
        assert_eq!(parse_stat(b"12 (a) D 1"), Activity::Waiting);
        assert_eq!(parse_stat(b"12 (a) T 1"), Activity::Running);
        assert_eq!(parse_stat(b"12 (a) Z 1"), Activity::Unclear);
        assert_eq!(parse_stat(b"12 (a)"), Activity::Unclear);
        assert_eq!(parse_stat(b""), Activity::Unclear);
    }

    #[test]
    fn tells_a_thread_that_waits_from_one_that_runs() {
        let own = ThreadProbe::of_current_thread();
        assert_eq!(own.activity_since(own.progress()), Activity::Running);

        let (probe_tx, probe_rx) = mpsc::channel();
        let (end_tx, end_rx) = mpsc::channel::<()>();
        let thread = std::thread::Builder::new().spawn(move || {
            probe_tx.send(ThreadProbe::of_current_thread()).unwrap();
            end_rx.recv().unwrap();
        });
        let probe = probe_rx.recv().unwrap();
        while probe.activity_since(probe.progress()) != Activity::Waiting {
            std::thread::yield_now();
        }
        end_tx.send(()).unwrap();
        thread.unwrap().join().unwrap();
        assert_ne!(probe.activity_since(probe.progress()), Activity::Waiting);
    }
}
