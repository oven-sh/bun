//! What the CRT's table of descriptors, which all threads share, has no room for.

use core::sync::atomic::{AtomicU32, Ordering};
use std::os::windows::io::IntoRawHandle as _;
use std::sync::Arc;

use bun_core::{DecodeWindows, FdKind, Mutex, MutexGuard};
use bun_windows_sys::externs::FILE_POSITION_INFORMATION;

use super::{
    Device, FILE_TYPE_DISK, GetFileType, HANDLE, INVALID_HANDLE_VALUE, Win32Error, named_pipe, nt,
};
use crate::Fd;

/// C code opens and closes descriptors without updating this table, so nothing is cached about them.
const KIND_UNREGISTERED: u32 = 0;
const KIND_UNKNOWN: u32 = 1;
const KIND_DISK: u32 = 2;
const KIND_OTHER: u32 = 3;
const KIND_MASK: u32 = 3;
const MODE_UNCHECKED: u32 = 0;
const MODE_SYNCHRONOUS: u32 = 4;
const MODE_OTHER: u32 = 8;
const MODE_MASK: u32 = 12;
const FLAG_BITS: u32 = 4;

struct Descriptor {
    /// `generation << FLAG_BITS | mode | kind`. Open and close increment the generation under `position_lock`.
    state: AtomicU32,
    /// Positional I/O restores the file position under it.
    position_lock: Mutex<()>,
    device: Mutex<Option<Arc<Device>>>,
}

const CRT_FD_BITS: u32 = 13;

struct Table {
    /// One entry per possible CRT descriptor.
    descriptors: [Descriptor; 1 << CRT_FD_BITS],
    /// For duplicates that outlive their origin descriptor. The prime length spreads the generations of one descriptor.
    orphan_position_locks: [Mutex<()>; 61],
}

static TABLE: Table = Table {
    descriptors: [const {
        Descriptor {
            state: AtomicU32::new(KIND_UNREGISTERED),
            position_lock: Mutex::new(()),
            device: Mutex::new(None),
        }
    }; _],
    orphan_position_locks: [const { Mutex::new(()) }; _],
};

/// The value of [`Fd::origin`]: `is_device << 28 | generation << CRT_FD_BITS | crt_fd`.
#[derive(Clone, Copy)]
struct Origin(u32);

impl Origin {
    const DEVICE_BIT: u32 = 1 << 28;
    const GENERATION_MASK: u32 = (Self::DEVICE_BIT - 1) >> CRT_FD_BITS;

    /// Of a duplicate of `fd`.
    fn of(fd: Fd) -> Option<Origin> {
        if let Some(origin) = fd.origin() {
            return Some(Origin(origin));
        }
        let crt_fd = find_crt_fd(fd)?;
        let (generation, is_disk_file) = Descriptor::get(crt_fd)?.classify(fd);
        let device_bit = if is_disk_file { 0 } else { Self::DEVICE_BIT };
        Some(Origin(
            device_bit | generation << CRT_FD_BITS | crt_fd as u32,
        ))
    }

    fn is_device(self) -> bool {
        self.0 & Self::DEVICE_BIT != 0
    }

    fn generation(self) -> u32 {
        (self.0 >> CRT_FD_BITS) & Self::GENERATION_MASK
    }

    fn crt_fd(self) -> i32 {
        (self.0 % (1 << CRT_FD_BITS)) as i32
    }

    fn descriptor(self) -> &'static Descriptor {
        &TABLE.descriptors[self.crt_fd() as usize]
    }
}

fn check_handle(handle: HANDLE) -> Result<HANDLE, Win32Error> {
    match handle {
        INVALID_HANDLE_VALUE => Err(Win32Error::INVALID_HANDLE),
        handle => Ok(handle),
    }
}

fn query_is_disk_file(fd: Fd) -> bool {
    check_handle(fd.native()).is_ok_and(|handle| GetFileType(handle) == FILE_TYPE_DISK)
}

fn state_generation(state: u32) -> u32 {
    (state >> FLAG_BITS) & Origin::GENERATION_MASK
}

impl Descriptor {
    fn get(crt_fd: i32) -> Option<&'static Self> {
        TABLE.descriptors.get(crt_fd as usize)
    }

    fn generation(&self) -> u32 {
        state_generation(self.state.load(Ordering::Acquire))
    }

    fn bump_generation(&self, _: &MutexGuard<'static, ()>, flags: u32) {
        let generation = self.state.load(Ordering::Acquire) >> FLAG_BITS;
        let state = generation.wrapping_add(1) << FLAG_BITS | flags;
        self.state.store(state, Ordering::Release);
        if let Some(device) = self.device.lock().take() {
            device.close();
        }
    }

    /// Does nothing if the state has changed since it was `state`.
    fn cache(&self, state: u32, mask: u32, value: u32) {
        if state & KIND_MASK != KIND_UNREGISTERED {
            let new = state & !mask | value;
            _ = (self.state).compare_exchange(state, new, Ordering::AcqRel, Ordering::Acquire);
        }
    }

    /// Returns the generation, and whether `fd` is a disk file.
    fn classify(&self, fd: Fd) -> (u32, bool) {
        let state = self.state.load(Ordering::Acquire);
        let is_disk_file = match state & KIND_MASK {
            KIND_DISK => true,
            KIND_OTHER => false,
            _ => {
                let is_disk_file = query_is_disk_file(fd);
                let kind = if is_disk_file { KIND_DISK } else { KIND_OTHER };
                self.cache(state, KIND_MASK, kind);
                is_disk_file
            }
        };
        (state_generation(state), is_disk_file)
    }

    /// `None` if `generation` is no longer current.
    fn lock_generation(&'static self, generation: u32) -> Option<MutexGuard<'static, ()>> {
        if self.generation() != generation {
            return None;
        }
        let guard = self.position_lock.lock();
        (self.generation() == generation).then_some(guard)
    }

    /// Only disk files are locked: a request on a pipe can block indefinitely.
    fn lock_disk_file(&'static self, fd: Fd) -> Option<MutexGuard<'static, ()>> {
        while let (generation, true) = self.classify(fd) {
            if let Some(guard) = self.lock_generation(generation) {
                return Some(guard);
            }
        }
        None
    }
}

fn lock_position(
    fd: Fd,
    crt_fd: Option<i32>,
) -> Result<Option<MutexGuard<'static, ()>>, Win32Error> {
    let Some(origin) = fd.origin().map(Origin) else {
        return Ok(crt_fd.and_then(|crt_fd| Descriptor::get(crt_fd)?.lock_disk_file(fd)));
    };
    if origin.is_device() {
        return Ok(None);
    }
    if let Some(guard) = origin.descriptor().lock_generation(origin.generation()) {
        return Ok(Some(guard));
    }
    let locks = &TABLE.orphan_position_locks;
    match fd.kind() {
        FdKind::Crt => Err(Win32Error::INVALID_HANDLE),
        FdKind::System => Ok(Some(locks[origin.0 as usize % locks.len()].lock())),
    }
}

/// A `HANDLE` only matches the standard descriptors.
fn find_crt_fd(fd: Fd) -> Option<i32> {
    match fd.decode_windows() {
        DecodeWindows::Crt(crt_fd) => Some(crt_fd),
        DecodeWindows::Windows(handle) => {
            (0..=2).find(|&crt_fd| Fd::from_crt(crt_fd).native() == handle)
        }
    }
}

/// Call after the CRT allocates `crt_fd`.
pub(crate) fn register(crt_fd: i32, is_synchronous: bool) {
    if let Some(descriptor) = Descriptor::get(crt_fd) {
        let mode = if is_synchronous {
            MODE_SYNCHRONOUS
        } else {
            MODE_UNCHECKED
        };
        descriptor.bump_generation(&descriptor.position_lock.lock(), mode | KIND_UNKNOWN);
    }
}

/// Runs `close` under the lock unless `fd` is out of range or stale. Returns whether it was closed.
pub(crate) fn try_close(fd: Fd, close: impl FnOnce() -> bool) -> bool {
    let Some(descriptor) = Descriptor::get(fd.crt()) else {
        return false;
    };
    let guard = descriptor.position_lock.lock();
    if fd
        .origin()
        .is_some_and(|origin| Origin(origin).generation() != descriptor.generation())
    {
        return false;
    }
    let is_closed = close();
    descriptor.bump_generation(&guard, KIND_UNREGISTERED);
    is_closed
}

/// Whether `fd` is known to derive from a descriptor for a disk file.
pub fn has_disk_file_origin(fd: Fd) -> bool {
    fd.origin()
        .is_some_and(|origin| !Origin(origin).is_device())
}

/// Does not block. The result is cached for registered descriptors.
pub fn is_disk_file(fd: Fd) -> bool {
    Origin::of(fd).map_or_else(|| query_is_disk_file(fd), |origin| !origin.is_device())
}

/// `false` if that is not known. For a request that is about to start: the first call can wait for other requests.
pub(super) fn is_synchronous(fd: Fd, is_read: bool) -> bool {
    let crt_fd = match (fd.kind(), fd.origin()) {
        // Only the standard descriptors stay open for as long as their duplicates.
        (FdKind::System, Some(origin)) => Some(Origin(origin).crt_fd()).filter(|&it| it <= 2),
        _ => find_crt_fd(fd),
    };
    let Some(descriptor) = crt_fd.and_then(Descriptor::get) else {
        return false;
    };
    let state = descriptor.state.load(Ordering::Acquire);
    if state & MODE_MASK != MODE_UNCHECKED || state & KIND_MASK == KIND_UNREGISTERED {
        return state & MODE_MASK == MODE_SYNCHRONOUS;
    }
    let handle = fd.native();
    // The query would take the read's turn among those that wait for a busy handle.
    let can_query = !is_read || named_pipe::is_idle(handle);
    let is_synchronous = can_query && nt::is_synchronous(handle) == Ok(true);
    let mode = if is_synchronous {
        MODE_SYNCHRONOUS
    } else {
        MODE_OTHER
    };
    descriptor.cache(state, MODE_MASK, mode);
    is_synchronous
}

/// `None` unless `fd` is, or duplicates, a descriptor that is not for a disk file and was not closed since.
pub fn find_device(fd: Fd) -> Option<Arc<Device>> {
    let origin = Origin::of(fd).filter(|origin| origin.is_device())?;
    let mut device = origin.descriptor().device.lock();
    (origin.descriptor().generation() == origin.generation())
        .then(|| Arc::clone(device.get_or_insert_default()))
}

/// Changes when the descriptor is closed, even if its number is reused.
pub fn fd_identity(fd: Fd) -> u64 {
    let Some(crt_fd) = find_crt_fd(fd) else {
        return fd.0;
    };
    let state =
        Descriptor::get(crt_fd).map_or(0, |descriptor| descriptor.state.load(Ordering::Acquire));
    1 << 63 | u64::from(state >> FLAG_BITS) << 32 | u64::from(crt_fd as u32)
}

/// Whether JavaScript can observe the file position.
pub(crate) fn is_position_shared(fd: Fd) -> bool {
    has_disk_file_origin(fd) || find_crt_fd(fd).is_some()
}

/// The result fails with `EBADF` once the descriptor is closed. `None` if `fd` is not a disk file.
pub fn pin_fd_generation(fd: Fd) -> Option<Fd> {
    let crt_fd = find_crt_fd(fd)?;
    let (generation, true) = Descriptor::get(crt_fd)?.classify(fd) else {
        return None;
    };
    Some(fd.with_origin(generation << CRT_FD_BITS | crt_fd as u32))
}

/// The duplicate shares the file position or the [`Device`] of `fd`.
pub(crate) fn duplicate(fd: Fd) -> Result<Fd, Win32Error> {
    let origin = Origin::of(fd);
    let new_fd = Fd::from_system(super::duplicate_handle(fd.native())?.into_raw_handle());
    Ok(origin.map_or(new_fd, |origin| new_fd.with_origin(origin.0)))
}

/// For a request at the current position. The owner of a plain `HANDLE` serializes its own requests.
pub(crate) fn with_position_locked<T>(
    fd: Fd,
    request: impl FnOnce(HANDLE) -> Result<T, Win32Error>,
) -> Result<T, Win32Error> {
    let _guard = lock_position(fd, (fd.kind() == FdKind::Crt).then(|| fd.crt()))?;
    request(check_handle(fd.native())?)
}

/// For a request with an explicit offset.
pub(crate) fn with_position_preserved<T>(
    fd: Fd,
    request: impl FnOnce(HANDLE) -> Result<T, Win32Error>,
) -> Result<T, Win32Error> {
    let guard = lock_position(fd, find_crt_fd(fd))?;
    let handle = check_handle(fd.native())?;
    if guard.is_none() && !query_is_disk_file(fd) {
        return request(handle);
    }
    let position = nt::query_file_info::<FILE_POSITION_INFORMATION>(handle);
    let result = request(handle);
    _ = position.and_then(|position| nt::set_file_info(handle, position));
    result
}

/// For a request that does not depend on the file position.
pub(crate) fn with_handle<T>(
    fd: Fd,
    request: impl FnOnce(HANDLE) -> Result<T, Win32Error>,
) -> Result<T, Win32Error> {
    let _guard = lock_position(fd, None)?;
    request(check_handle(fd.native())?)
}

#[cfg(test)]
mod tests {
    use std::os::windows::io::{IntoRawHandle, OwnedHandle};

    use super::super::{PipeDirection, PipeMode, ReadOrigin, create_pipe_pair, open_osfhandle};
    use super::*;
    use crate::File;

    fn into_crt_file(handle: impl IntoRawHandle) -> File {
        File::from_fd(Fd::from_crt(open_osfhandle(handle.into_raw_handle())))
    }

    fn open_disk_file() -> File {
        let path = bun_core::self_exe_path().unwrap();
        let file = File::open(path, crate::O::RDONLY, 0).unwrap();
        let handle: OwnedHandle = super::super::duplicate_handle(file.fd().native()).unwrap();
        into_crt_file(handle)
    }

    fn lock_address(guard: &MutexGuard<'static, ()>) -> *const () {
        &raw const **guard
    }

    #[test]
    fn duplicate_uses_origin_lock_until_origin_is_closed() {
        let file = open_disk_file();
        let first = File::from_fd(duplicate(file.fd()).unwrap());
        let second = File::from_fd(duplicate(first.fd()).unwrap());
        let descriptor = Descriptor::get(file.fd().crt()).unwrap();
        let duplicate_locks = || {
            [&first, &second]
                .map(|dup| lock_address(&lock_position(dup.fd(), None).unwrap().unwrap()))
        };
        let origin_lock = lock_address(&descriptor.lock_disk_file(file.fd()).unwrap());
        assert_eq!(duplicate_locks(), [origin_lock; 2]);
        drop(file);
        assert!(
            duplicate_locks()[0] == duplicate_locks()[1] && duplicate_locks()[0] != origin_lock
        );
        assert!(is_disk_file(second.fd()) && is_position_shared(second.fd()));
    }

    #[test]
    fn pipe_is_not_locked() {
        let mode = PipeMode::Synchronous;
        let pipe = into_crt_file(
            create_pipe_pair(mode, mode, PipeDirection::Duplex)
                .unwrap()
                .ours,
        );
        let dup = File::from_fd(duplicate(pipe.fd()).unwrap());
        assert!(
            !is_disk_file(pipe.fd()) && !is_disk_file(dup.fd()) && !is_position_shared(dup.fd())
        );
        let descriptor = Descriptor::get(pipe.fd().crt()).unwrap();
        assert!(descriptor.lock_disk_file(pipe.fd()).is_none());
    }

    fn create_crt_pipe(mode: PipeMode) -> (File, OwnedHandle) {
        let pair = create_pipe_pair(mode, mode, PipeDirection::Duplex).unwrap();
        (into_crt_file(pair.ours), pair.theirs)
    }

    #[test]
    fn duplicate_shares_device_until_origin_is_closed() {
        let [(pipe, _peer), (other_pipe, _other_peer)] =
            [PipeMode::Synchronous; 2].map(create_crt_pipe);
        let first = File::from_fd(duplicate(pipe.fd()).unwrap());
        let second = File::from_fd(duplicate(first.fd()).unwrap());
        let find = |file: &File| find_device(file.fd()).unwrap();
        find(&pipe).add_stream_reader();
        find(&other_pipe).add_stream_reader();
        assert!(!find(&pipe).has_concurrent_reader());
        find(&second).add_stream_reader();
        assert!(find(&first).has_concurrent_reader());
        assert!(!find(&other_pipe).has_concurrent_reader());

        let origin = ReadOrigin::new(find(&pipe));
        assert!(!origin.is_closed());
        drop(pipe);
        assert!(origin.is_closed() && find_device(first.fd()).is_none());
        assert!(find_device(open_disk_file().fd()).is_none());
    }

    #[test]
    fn mode_is_known_for_descriptor_but_not_for_its_duplicate() {
        for (mode, expected) in [(PipeMode::Synchronous, true), (PipeMode::Overlapped, false)] {
            for is_read in [true, false] {
                let (pipe, _peer) = create_crt_pipe(mode);
                let dup = File::from_fd(duplicate(pipe.fd()).unwrap());
                assert_eq!(is_synchronous(pipe.fd(), is_read), expected);
                assert_eq!(is_synchronous(pipe.fd(), !is_read), expected);
                assert!(!is_synchronous(dup.fd(), is_read));
            }
        }
    }

    #[test]
    fn close_changes_identity_and_invalidates_pinned_fd() {
        let file = open_disk_file();
        let fd = file.fd();
        let open_identity = fd_identity(file.fd());
        let pinned = pin_fd_generation(fd).unwrap();
        assert_eq!((fd_identity(fd), pinned.crt()), (open_identity, fd.crt()));
        assert_eq!(with_position_locked(pinned, Ok), Ok(fd.native()));
        drop(file);
        assert_ne!(fd_identity(fd), open_identity);
        assert_eq!(
            with_position_locked(pinned, Ok),
            Err(Win32Error::INVALID_HANDLE)
        );
        assert!(!try_close(pinned, || unreachable!()));
    }

    #[test]
    fn out_of_range_fd_fails_with_invalid_handle() {
        super::super::configure_error_handling();
        for fd in [-1, 8192, i32::MAX].map(Fd::from_crt) {
            assert!(!is_disk_file(fd));
            assert_eq!(
                with_position_locked(fd, |_| Ok(())),
                Err(Win32Error::INVALID_HANDLE)
            );
            assert_eq!(
                with_position_preserved(fd, |_| Ok(())),
                Err(Win32Error::INVALID_HANDLE)
            );
        }
    }
}
