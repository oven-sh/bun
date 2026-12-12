//! Maps console events to the signals that Node.js emits for them.

use core::ffi::c_int;
use core::sync::atomic::{AtomicU32, Ordering};
use std::os::windows::io::{AsRawHandle as _, OwnedHandle};

use bun_sys::windows::{self as w, BOOL, DWORD, FALSE, TRUE, console};
use bun_threading::Guarded;

const SIGHUP: c_int = 1;
const SIGINT: c_int = 2;
const SIGBREAK: c_int = 21;
const SIGWINCH: c_int = 28;

unsafe extern "C" {
    safe fn Bun__onPosixSignal(signal: c_int);
}

struct Signals {
    /// One bit per signal that has a listener.
    watched: AtomicU32,
    window: Guarded<Window>,
}

struct Window {
    output: Option<OwnedHandle>,
    last_size: Option<(u16, u16)>,
    was_watched: bool,
}

/// Windows has no table of signal handlers, and passes no context to `on_control_event`.
static SIGNALS: Signals = Signals {
    watched: AtomicU32::new(0),
    window: Guarded::new(Window {
        output: None,
        last_size: None,
        was_watched: false,
    }),
};

fn is_watched(signal: c_int) -> bool {
    SIGNALS.watched.load(Ordering::SeqCst) & (1 << signal) != 0
}

fn try_raise_signal(signal: c_int) -> bool {
    let is_watched = is_watched(signal);
    if is_watched {
        Bun__onPosixSignal(signal);
    }
    is_watched
}

extern "system" fn on_control_event(event: DWORD) -> BOOL {
    let is_handled = match event {
        w::CTRL_C_EVENT => try_raise_signal(SIGINT),
        w::CTRL_BREAK_EVENT => try_raise_signal(SIGBREAK),
        // Windows terminates the process when this handler returns, or after a few seconds if it does not.
        w::CTRL_CLOSE_EVENT if try_raise_signal(SIGHUP) => loop {
            std::thread::park();
        },
        w::CTRL_CLOSE_EVENT => false,
        _ => return FALSE,
    };
    if !is_handled {
        bun_core::unfinished_file::remove_unfinished_files();
        bun_core::output::source::stdio::restore();
    }
    is_handled.into()
}

/// Handlers run last-registered first, so this one only sees events that no later handler has handled.
#[unsafe(no_mangle)]
extern "C" fn Bun__installConsoleControlHandler() {
    w::SetConsoleCtrlHandler(Some(on_control_event), TRUE);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__watchConsoleSignal(signal: c_int, is_watched: bool) {
    if !is_watched {
        SIGNALS.watched.fetch_and(!(1 << signal), Ordering::SeqCst);
        return;
    }
    SIGNALS.watched.fetch_or(1 << signal, Ordering::SeqCst);
    if signal == SIGWINCH {
        watch_window_size();
    }
}

impl Window {
    fn query_size(&mut self) -> Option<(u16, u16)> {
        let query = |output: &OwnedHandle| console::window_size(output.as_raw_handle());
        // The handles of a console that the process has left fail.
        self.output.as_ref().and_then(query).or_else(|| {
            self.output = console::open(bun_core::wstr!("CONOUT$")).ok();
            self.output.as_ref().and_then(query)
        })
    }
}

pub(crate) fn check_window_size() {
    let mut window = SIGNALS.window.lock();
    if let Some(size) = window.query_size()
        && (window.last_size.replace(size)).is_some_and(|previous| previous != size)
    {
        try_raise_signal(SIGWINCH);
    }
}

/// A pseudoconsole has no window and only reports a resize through its input records.
fn watch_window_size() {
    let mut window = SIGNALS.window.lock();
    if core::mem::replace(&mut window.was_watched, true) {
        return;
    }
    window.last_size = window.query_size();
    if window.last_size.is_some() {
        bun_iocp::blocking::try_spawn_dedicated(|| {
            console::run_resize_message_loop(check_window_size)
        });
    }
}
