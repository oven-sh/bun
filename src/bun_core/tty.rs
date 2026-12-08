use core::ffi::c_int;

/// Terminal size as reported by the tty (`struct winsize` on POSIX).
#[repr(C)]
#[derive(Clone, Copy, Default, Debug)]
pub struct Winsize {
    pub row: u16,
    pub col: u16,
    pub xpixel: u16,
    pub ypixel: u16,
}
crate::impl_zeroable!(Winsize);

#[repr(C)]
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum Mode {
    Normal = 0,
    Raw = 1,
    Io = 2,
}

/// `tcsetattr` timing for [`State::set_mode`]. `Drain` (`TCSADRAIN`, libuv's
/// behavior) waits for pending output before applying, which is right for a
/// real tty. A PTY master must use `Now` (`TCSANOW`): draining waits on the
/// slave's write lock, and a child blocked in `write()` holds that lock
/// until the master's owner (the very thread calling `set_mode`) reads the
/// master, deadlocking both.
#[derive(Copy, Clone, Eq, PartialEq)]
pub enum SetAttrWhen {
    Drain,
    Now,
}

/// Per-handle raw-mode state (libuv's `uv_tty_t` fields): the mode this handle
/// last applied plus the termios it captured when leaving [`Mode::Normal`].
/// `#[repr(C)]` layout matches C++ `BunTTYState`.
#[repr(C)]
#[derive(Copy, Clone)]
pub struct State {
    mode: c_int,
    #[cfg(unix)]
    orig_termios: libc::termios,
}
crate::impl_zeroable!(State);

impl State {
    #[inline]
    pub fn new() -> Self {
        crate::ffi::zeroed()
    }

    #[inline]
    pub fn set_mode(&mut self, fd: c_int, mode: Mode, when: SetAttrWhen) -> c_int {
        Bun__ttySetMode(fd, mode, self, (when == SetAttrWhen::Drain) as c_int)
    }
}

/// RAII guard: sets `fd` to [`Mode::Raw`] on construction and restores
/// [`Mode::Normal`] on `Drop`.
pub struct RawModeGuard {
    fd: c_int,
    state: State,
}

impl RawModeGuard {
    #[inline]
    pub fn new(fd: c_int) -> Self {
        let mut state = State::new();
        let _ = state.set_mode(fd, Mode::Raw, SetAttrWhen::Drain);
        Self { fd, state }
    }
}

impl Drop for RawModeGuard {
    #[inline]
    fn drop(&mut self) {
        let _ = self
            .state
            .set_mode(self.fd, Mode::Normal, SetAttrWhen::Drain);
    }
}

/// Whether `fd` is a terminal that hands over each key as it is typed. Enter is a CR there, and
/// no LF follows it.
pub fn is_raw(fd: crate::Fd) -> bool {
    #[cfg(unix)]
    {
        let mut termios: libc::termios = crate::ffi::zeroed();
        // SAFETY: `termios` is valid for writes of one `termios`.
        let is_terminal = unsafe { libc::tcgetattr(fd.native(), &raw mut termios) } == 0;
        is_terminal && termios.c_lflag & libc::ICANON == 0
    }
    #[cfg(windows)]
    {
        use crate::windows_sys as w;
        let mut mode: w::DWORD = 0;
        w::kernel32::GetConsoleMode(fd.native(), &mut mode) != 0 && mode & w::ENABLE_LINE_INPUT == 0
    }
}

unsafe extern "C" {
    safe fn Bun__ttySetMode(fd: c_int, mode: Mode, state: &mut State, drain: c_int) -> c_int;
}
