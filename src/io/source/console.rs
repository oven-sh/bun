use core::cell::{Cell, OnceCell};
use core::ffi::c_int;
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::collections::VecDeque;
use std::os::windows::io::{AsHandle as _, AsRawHandle as _, OwnedHandle};
use std::rc::{Rc, Weak};
use std::sync::Arc;
use std::time::{Duration, Instant};

use bun_core::strings::{DecodedUtf8, decode_utf8_alloc_maybe_buffered};
use bun_iocp::blocking::{self, CancelToken, ConcurrencyGate};
use bun_iocp::{Completer, Port, Request};
use bun_ptr::OptionCellExt as _;
use bun_sys::windows::{self as w, HANDLE, Win32Error, console};
use bun_sys::windows_format::key_input::{self, InputRecord, Utf16Decoder};
use bun_sys::{self as sys, E, Fd, File, Tag};
use bun_threading::guarded::GuardedLock;
use bun_threading::{Condition, Guarded, Mutex};

use super::Payload;
use super::state::{HasSourceState, SourceState};
use crate::pipe_reader::ReadEvent;
use crate::pipe_writer::WriteEvent;

const CR: u16 = 0x0D;
const LF: u16 = 0x0A;

// ── input ────────────────────────────────────────────────────────────────

/// One per console: every handle to the console's input reads from the same input buffer.
struct Input {
    handle: OwnedHandle,
    /// Holds `watch_line_reads` back until the thread in `read_line` blocks.
    watcher_gate: ConcurrencyGate,
    shared: Guarded<Shared>,
    line_read_done: Condition,
    /// The input flags of the raw mode that was requested last, or 0 in normal mode.
    raw_flags: AtomicU32,
    /// Checking a handle is a round trip to the console. Stdin is never closed, so the result holds.
    is_stdin_checked: AtomicBool,
}

/// A process is attached to one console at a time, and all of its threads read from it.
static CURRENT_INPUT: Guarded<Option<Arc<Input>>> = Guarded::new(None);

impl Input {
    /// `handle` is an input handle of the console that the process is attached to.
    fn open(handle: HANDLE) -> Result<Arc<Input>, Win32Error> {
        let mut current = CURRENT_INPUT.lock();
        // The handles of a console that the process has left fail, and their reads stay pending.
        if let Some(input) = &*current
            && console::is_input(input.raw())
        {
            return Ok(Arc::clone(input));
        }
        let input = Input {
            handle: console::open_input().or_else(|_| w::duplicate_handle(handle))?,
            watcher_gate: ConcurrencyGate::new()?,
            shared: Guarded::default(),
            line_read_done: Condition::new(),
            raw_flags: AtomicU32::new(0),
            is_stdin_checked: AtomicBool::new(false),
        };
        Ok(Arc::clone(current.insert(Arc::new(input))))
    }

    fn is_raw(&self) -> bool {
        self.raw_flags.load(Ordering::SeqCst) != 0
    }

    fn raw(&self) -> HANDLE {
        self.handle.as_raw_handle()
    }

    fn is_signaled(&self) -> bool {
        w::kernel32::WaitForSingleObject(self.raw(), 0) == w::WAIT_OBJECT_0
    }

    /// Writing a record makes the console hand queued input to a pending read, and reading the last record resets the handle.
    fn write_noop_record(&self) -> Result<usize, Win32Error> {
        let record = InputRecord {
            event_type: key_input::MENU_EVENT,
            ..Default::default()
        };
        console::write_records(self.raw(), &[record])
    }

    /// Skips the leading keys without a character in VT input mode, where they become text.
    fn write_keys(&self, keys: &[InputRecord]) -> Result<usize, Win32Error> {
        let is_vt_input = console::mode(self.raw())
            .is_ok_and(|mode| mode & w::ENABLE_VIRTUAL_TERMINAL_INPUT != 0);
        let is_skipped = |key: &&InputRecord| is_vt_input && key.character == 0;
        console::write_records(
            self.raw(),
            &keys[keys.iter().take_while(is_skipped).count()..],
        )
    }

    /// Popups of older consoles take one key per write. Returns whether a read of any process has taken all input.
    fn deliver_queued_keys(&self) -> bool {
        const MAX_POPUP_KEYS_PER_WRITE: usize = 2;
        (0..MAX_POPUP_KEYS_PER_WRITE).any(|_| {
            self.write_noop_record().is_ok() && console::queued_record_count(self.raw()) == Ok(0)
        })
    }

    /// The popups of F7 and F9 take every key until Escape or Enter.
    fn is_popup_open(&self) -> bool {
        const LINE: u32 = w::ENABLE_LINE_INPUT;
        const VT: u32 = w::ENABLE_VIRTUAL_TERMINAL_INPUT;
        console::mode(self.raw()).is_ok_and(|mode| mode & (LINE | VT) == LINE)
            && console::open(bun_core::wstr!("CONOUT$"))
                .and_then(|output| console::has_popup(output.as_raw_handle()))
                == Ok(true)
    }
}

#[derive(Default)]
enum LineReadState {
    #[default]
    Idle,
    Starting,
    /// The console keeps a cancelled read going until its handle is closed, so only a read on a private handle has a token.
    Reading(Option<CancelToken>),
}

#[derive(Default)]
struct Shared {
    line_state: LineReadState,
    line_read_count: usize,
    has_watcher_thread: bool,
    /// Notified when the line read ends or raw mode is left. Keyed by the address of the reader's `Inner`.
    readers: Vec<(usize, Completer<()>)>,
    buffered_text: Vec<u8>,
    /// Read from the input buffer, and behind `buffered_text`.
    untranslated_records: VecDeque<InputRecord>,
    end_event: Option<ReadEvent>,
    decoder: Utf16Decoder,
    /// `WAKE_CHAR`s written to the input buffer and not read back yet.
    pending_wake_count: usize,
    /// Private input handle kept for the next line read.
    spare_line_handle: Option<OwnedHandle>,
}

/// Ends a line read without an echo or a history entry.
const WAKE_CHAR: u16 = 0x1E;
const VK_ESCAPE: u16 = 0x1B;
const VK_END: u16 = 0x23;
const VK_F4: u16 = 0x73;
const VK_NONAME: u16 = 0xFC;
const RECORD_BATCH_SIZE: usize = 256;

/// Has no scan code, unlike a real key press.
fn make_key_record(virtual_key: u16, character: u16) -> InputRecord {
    InputRecord {
        event_type: key_input::KEY_EVENT,
        is_key_down: 1,
        repeat_count: 1,
        virtual_key,
        character,
        ..Default::default()
    }
}

impl Shared {
    fn is_reading_line(&self) -> bool {
        matches!(self.line_state, LineReadState::Reading(_))
    }

    fn try_consume_wake_char(&mut self, character: u16) -> bool {
        let is_wake = character == WAKE_CHAR && self.pending_wake_count > 0;
        self.pending_wake_count -= usize::from(is_wake);
        is_wake
    }

    /// For when no line read is pending: another reader has the keys that are not queued.
    fn forget_taken_wake_keys(&mut self, input: &Input) {
        if self.pending_wake_count > 0 && console::queued_record_count(input.raw()) == Ok(0) {
            self.pending_wake_count = 0;
        }
    }

    fn record_error(&mut self, err: Win32Error) {
        self.end_event = Some(match err {
            Win32Error::BROKEN_PIPE => ReadEvent::Eof,
            err => ReadEvent::Err(sys::Error::from_win32(err, Tag::recv)),
        });
    }

    /// Takes everything that is queued unless `max_len` is reached, so that no part of a paste is left for the next program.
    fn read_keys(&mut self, input: &Input, max_len: usize) {
        let mut remaining = match console::queued_record_count(input.raw()) {
            Ok(count) => count as usize,
            Err(err) => return self.record_error(err),
        };
        // Changing the screen buffer empties the input buffer but leaves the handle signaled.
        if remaining == 0 && input.is_signaled() {
            let _ = input.write_noop_record();
        }
        let mut records = [InputRecord::default(); RECORD_BATCH_SIZE];
        let mut is_resized = false;
        while remaining > 0 && self.buffered_text.len() < max_len {
            let batch = &mut records[..remaining.min(RECORD_BATCH_SIZE)];
            let records = match console::read_records(input.raw(), batch) {
                // Another reader was faster.
                Ok([]) => break,
                Ok(records) => records,
                Err(err) => return self.record_error(err),
            };
            remaining -= records.len();
            for record in records {
                is_resized |= record.event_type == key_input::WINDOW_BUFFER_SIZE_EVENT;
                let is_synthetic_key = self.pending_wake_count > 0
                    && [VK_END, VK_F4]
                        .map(|key| make_key_record(key, 0))
                        .contains(record);
                if record.is_key_input()
                    && !is_synthetic_key
                    && !self.try_consume_wake_char(record.character)
                {
                    self.untranslated_records.push_back(*record);
                }
            }
            self.translate_records();
        }
        if is_resized {
            crate::console_signals::check_window_size();
        }
    }

    /// Repeated keys expand, so a series of them is spread over several reads.
    fn translate_records(&mut self) {
        const MAX_LEN_BEFORE_REPEAT: usize = 64 * 1024;
        while let Some(record) = self.untranslated_records.pop_front_if(|record| {
            record.repeat_count <= 1 || self.buffered_text.len() < MAX_LEN_BEFORE_REPEAT
        }) {
            key_input::translate(&record, &mut self.decoder, &mut self.buffered_text);
        }
        if self.untranslated_records.is_empty() {
            self.untranslated_records.shrink_to(RECORD_BATCH_SIZE);
        }
    }

    /// For wake keys that arrived after the read had ended. They stay if typed input is ahead of them.
    fn remove_wake_keys(&mut self, input: &Input, keys: [InputRecord; 3]) {
        let [mut queued, mut removed] = [[InputRecord::default(); 16]; 2];
        let queued = console::peek_records(input.raw(), &mut queued).unwrap_or_default();
        let Some(wake_index) = queued
            .iter()
            .take_while(|record| keys.contains(record) || !record.is_key_input())
            .position(|record| record.is_key_input() && record.character == WAKE_CHAR)
        else {
            return;
        };
        match console::read_records(input.raw(), &mut removed[..=wake_index]) {
            Ok(removed) if removed == &queued[..=wake_index] => self.pending_wake_count -= 1,
            // Another reader was faster.
            Ok(removed) => drop(console::write_records(input.raw(), removed)),
            Err(_) => {}
        }
        crate::console_signals::check_window_size();
    }

    fn add_line(&mut self, line: &[u16]) {
        for &code_unit in line {
            if !self.try_consume_wake_char(code_unit) {
                self.decoder.push(code_unit, &mut self.buffered_text);
            }
        }
    }
}

/// Before microsoft/terminal#18816, a key that arrives while the console sets up a read is not delivered until the next record.
fn watch_line_reads(input: &Input) {
    let mut last_signaled_read = None;
    loop {
        input.watcher_gate.wait();
        let shared = input.shared.lock();
        let current_read = (shared.is_reading_line() && !shared.readers.is_empty())
            .then_some(shared.line_read_count);
        drop(shared);
        if current_read.is_none()
            || (current_read == last_signaled_read && input.write_noop_record().is_err())
        {
            continue;
        }
        // The console handles requests in order, so it has seen the read once this round trip returns.
        if !console::is_input(input.raw()) {
            continue;
        }
        input.watcher_gate.post_on_signal(input.handle.as_handle());
        let is_signaled = input.is_signaled();
        last_signaled_read = current_read.filter(|_| is_signaled);
        if !is_signaled {
            // A line read discards `WINDOW_BUFFER_SIZE_EVENT` records.
            crate::console_signals::check_window_size();
        }
    }
}

/// Without line input a full buffer can be all there is, and without processed input a line ends with CR.
fn has_line_remainder(handle: HANDLE, text: &[u16]) -> bool {
    console::mode(handle).is_ok_and(|mode| {
        mode & w::ENABLE_LINE_INPUT != 0
            && (mode & w::ENABLE_PROCESSED_INPUT != 0 || text.last() != Some(&CR))
    })
}

fn read_line(input: &Arc<Input>) {
    /// Older consoles stop accepting keys once the buffer is full.
    const BUFFER_LEN: usize = 8192;
    let mut buffer = vec![0; BUFFER_LEN];
    let mut shared = input.shared.lock();
    if !shared.readers.is_empty() && !input.is_raw() {
        let spare_handle = shared.spare_line_handle.take();
        let is_spare = spare_handle.is_some();
        let private_handle = spare_handle.or_else(|| console::open_input().ok());
        let cancel_token = CancelToken::default();
        if !shared.has_watcher_thread {
            let input = Arc::clone(input);
            shared.has_watcher_thread =
                blocking::try_spawn_dedicated(move || watch_line_reads(&input));
        }
        input.watcher_gate.post();
        shared.line_read_count += 1;
        shared.line_state =
            LineReadState::Reading(private_handle.is_some().then(|| cancel_token.clone()));
        drop(shared);

        let handle = private_handle
            .as_ref()
            .unwrap_or(&input.handle)
            .as_raw_handle();
        shared = loop {
            let line = cancel_token.run(|| console::read_text(handle, &mut buffer, WAKE_CHAR));
            let line = line.unwrap_or(Ok(&[]));
            let mut shared = input.shared.lock();
            match line {
                Ok(line) => shared.add_line(line),
                // Cancelled, or the console failed to process a character.
                Err(Win32Error::OPERATION_ABORTED | Win32Error::INVALID_PARAMETER) => {}
                // The process has moved to another console.
                Err(Win32Error::INVALID_HANDLE) if is_spare => {}
                Err(err) => shared.record_error(err),
            }
            // The rest of a line longer than `buffer` has already left the input buffer.
            let is_partial_line = |line: &[u16]| {
                line.len() == BUFFER_LEN
                    && !matches!(line, [.., CR, LF] | [.., WAKE_CHAR])
                    && (shared.pending_wake_count > 0 || has_line_remainder(handle, line))
            };
            if !line.is_ok_and(is_partial_line) {
                shared.spare_line_handle =
                    private_handle.filter(|_| line.is_ok() && !cancel_token.is_cancelled());
                break shared;
            }
        };
        shared.forget_taken_wake_keys(input);
    }
    shared.line_state = LineReadState::Idle;
    input.line_read_done.notify_all();
    notify_readers(shared);
}

fn notify_readers(mut shared: GuardedLock<'_, Shared, Mutex>) {
    let readers = core::mem::take(&mut shared.readers);
    drop(shared);
    // Newest first: that reader gets the line.
    for (_, completer) in readers.into_iter().rev() {
        completer.complete(());
    }
}

/// Whatever the read returns is buffered for the next reader, even if the read outlasts the timeout.
fn stop_line_read(input: &Input) {
    let mut shared = input.shared.lock();
    // A blocked read leaves nothing queued. One that ends on typed-ahead input would leave the keys to the next program.
    if shared.is_reading_line()
        && console::queued_record_count(input.raw()).is_ok_and(|count| count > 0)
        && wait_for_line_read(input, &mut shared)
    {
        return;
    }
    let LineReadState::Reading(cancel_token) = &shared.line_state else {
        return;
    };
    let [spare, end, f4, escape] =
        [VK_NONAME, VK_END, VK_F4, VK_ESCAPE].map(|key| make_key_record(key, 0));
    let wake = make_key_record(0, WAKE_CHAR);
    // While output is paused, the first key only resumes it. `WAKE_CHAR` replaces the text after the cursor, so End goes first.
    let write_wake_keys = || input.write_keys(&[spare, end, wake]);
    let is_written = write_wake_keys().is_ok_and(|count| count > 0 || write_wake_keys().is_ok());
    let earlier_wake_count = shared.pending_wake_count;
    if is_written {
        shared.pending_wake_count += 1;
    } else if let Some(cancel_token) = cancel_token {
        // Cancelling also ends the console reads of other processes.
        cancel_token.cancel();
    }
    if wait_for_line_read(input, &mut shared) || !is_written {
        if shared.pending_wake_count > earlier_wake_count && !shared.is_reading_line() {
            shared.remove_wake_keys(input, [spare, end, wake]);
        }
        return;
    }
    if input.deliver_queued_keys() {
        // Without a popup, the read of another process has taken the keys.
        if !input.is_popup_open() {
            return;
        }
        // Escape clears the line if no popup is open, so F4 opens one. Older consoles close stacked popups one at a time.
        for _ in 0..2 {
            let _ = input.write_keys(&[spare, f4, escape]);
            input.deliver_queued_keys();
        }
        let _ = write_wake_keys();
    }
    wait_for_line_read(input, &mut shared);
}

/// Returns `false` on timeout.
fn wait_for_line_read(input: &Input, shared: &mut GuardedLock<'_, Shared, Mutex>) -> bool {
    const TIMEOUT: Duration = Duration::from_millis(50);
    let deadline = Instant::now() + TIMEOUT;
    let line_read_count = shared.line_read_count;
    while shared.is_reading_line() && shared.line_read_count == line_read_count {
        let Some(remaining) = deadline.checked_duration_since(Instant::now()) else {
            return false;
        };
        let _ = (input.line_read_done).timed_wait_guarded(shared, remaining.as_nanos() as u64);
    }
    true
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum Mode {
    Normal,
    Raw,
    /// The console generates the escape sequences itself.
    RawVt,
}

fn set_mode(fd: Fd, mode: Mode) -> sys::Result<()> {
    const COOKED: u32 = w::ENABLE_ECHO_INPUT | w::ENABLE_LINE_INPUT | w::ENABLE_PROCESSED_INPUT;
    const VT: u32 = w::ENABLE_VIRTUAL_TERMINAL_INPUT;

    let handle = fd.native();
    let map_error = |err| sys::Error::from_win32(err, Tag::uv_tty_set_mode);
    let is_stdin = fd == Fd::from_crt(0);
    let current = CURRENT_INPUT.lock().clone();
    let input = match current {
        Some(input) if is_stdin && input.is_stdin_checked.load(Ordering::Relaxed) => input,
        _ if console::is_input(handle) => Input::open(handle).map_err(map_error)?,
        _ => {
            let errno = console::mode(handle).map_or(E::EBADF, |_| E::EINVAL);
            return Err(sys::Error::from_code(errno, Tag::uv_tty_set_mode));
        }
    };
    input.is_stdin_checked.fetch_or(is_stdin, Ordering::Relaxed);
    let flags = match mode {
        Mode::Normal => COOKED,
        Mode::Raw => w::ENABLE_WINDOW_INPUT,
        Mode::RawVt => w::ENABLE_WINDOW_INPUT | VT,
    };
    // Set before the console leaves normal mode and cleared after it is back, so that no line read starts in raw mode.
    let previous_flags = match mode {
        Mode::Normal => input.raw_flags.load(Ordering::SeqCst),
        Mode::Raw | Mode::RawVt => input.raw_flags.swap(flags, Ordering::SeqCst),
    };
    if mode != Mode::Normal {
        stop_line_read(&input);
    } else if previous_flags == 0 {
        return Ok(());
    }
    // Unlike in Node.js, a repeated call recovers from another process having turned line input back on.
    let is_set = previous_flags == flags
        && console::mode(input.raw()).is_ok_and(|current| current & w::ENABLE_LINE_INPUT == 0);
    if !is_set {
        // The mode is restored through `handle` at exit, so it must have the access to change it.
        console::set_mode(handle, flags)
            .or_else(|_| console::set_mode(handle, flags & !VT))
            .inspect_err(|_| input.raw_flags.store(previous_flags, Ordering::SeqCst))
            .map_err(map_error)?;
    }
    if mode == Mode::Normal {
        input.raw_flags.store(0, Ordering::SeqCst);
        notify_readers(input.shared.lock());
    }
    Ok(())
}

/// `mode` is a `uv_tty_mode_t`. Returns 0 or a libuv error code.
#[unsafe(no_mangle)]
extern "C" fn Bun__ttySetMode(fd: c_int, mode: c_int, _state: *mut u8, _drain: c_int) -> c_int {
    let fd = Fd::from_crt(fd);
    let result = match mode {
        0 => set_mode(fd, Mode::Normal),
        1 => set_mode(fd, Mode::Raw),
        2 => Err(sys::Error::from_code(E::ENOTSUP, Tag::uv_tty_set_mode)),
        3 => set_mode(fd, Mode::RawVt),
        _ => Err(sys::Error::from_code(E::EINVAL, Tag::uv_tty_set_mode)),
    };
    result.map_or_else(|err| err.js_errno(), |()| 0)
}

#[unsafe(no_mangle)]
extern "C" fn uv_tty_reset_mode() -> c_int {
    let current = CURRENT_INPUT.lock().clone();
    if current.is_some_and(|input| input.raw_flags.swap(0, Ordering::SeqCst) != 0) {
        bun_core::output::windows_stdio::restore_stdin_mode();
    }
    0
}

// ── source ───────────────────────────────────────────────────────────────

pub(crate) struct Console(Rc<Inner>);

struct Inner {
    state: SourceState,
    file: File,
    input: OnceCell<Arc<Input>>,
    inflight_read: Cell<Option<Request>>,
    /// Completed through this reader's entry in `Shared::readers`.
    notification: Cell<Option<Request>>,
    inflight_write: Cell<Option<Request>>,
    /// Leading bytes of a UTF-8 sequence that is split across writes.
    incomplete_utf8: Cell<Vec<u8>>,
    last_written_unit: Cell<u16>,
}

impl Console {
    pub(super) fn new(port: &Rc<Port>, file: File) -> Console {
        Console(Rc::new(Inner {
            state: SourceState::new(port),
            file,
            input: OnceCell::new(),
            inflight_read: Cell::new(None),
            notification: Cell::new(None),
            inflight_write: Cell::new(None),
            incomplete_utf8: Cell::default(),
            last_written_unit: Cell::new(0),
        }))
    }

    pub(super) fn enable_escape_sequences(&self) {
        const VT: u32 = w::ENABLE_VIRTUAL_TERMINAL_PROCESSING;
        let handle = self.fd().native();
        if let Ok(mode) = console::mode(handle)
            && mode & VT == 0
            && !console::is_input(handle)
        {
            let _ = console::set_mode(handle, mode | VT);
        }
    }

    fn fd(&self) -> Fd {
        self.0.file.fd()
    }

    pub(super) fn state(&self) -> &SourceState {
        &self.0.state
    }

    pub(super) fn read(&self, max_len: usize) {
        let this = &self.0;
        this.state.set_read_limit(Some(max_len));
        if this.inflight_read.is_some() || this.notification.is_some() {
            return;
        }
        // A line read starts in the next loop iteration, by which time JS may have paused or changed the mode.
        let is_raw = (CURRENT_INPUT.lock().as_ref()).is_some_and(|input| input.is_raw());
        if is_raw && !this.state.has_buffered_event() {
            match this.poll_input(false) {
                Some(event) => this.state.buffer_event(event),
                None => return,
            }
        }
        let callback = this.make_read_callback(Inner::process_read);
        this.inflight_read
            .set(Some(Request::defer(&this.state.port, callback)));
    }

    pub(super) fn pause(&self) {
        self.0.state.set_read_limit(None);
        self.0.inflight_read.take();
        if self.0.notification.take().is_some()
            && let Some(input) = self.0.input.get()
        {
            let mut shared = input.shared.lock();
            shared
                .readers
                .retain(|(address, _)| *address != Rc::as_ptr(&self.0).addr());
            if shared.readers.is_empty() {
                drop(shared);
                stop_line_read(input);
            }
        }
    }

    pub(super) fn write_sync(&self, bytes: &[u8]) -> sys::Result<()> {
        let mut joined = self.0.incomplete_utf8.take();
        let bytes = if joined.is_empty() {
            bytes
        } else {
            joined.extend_from_slice(bytes);
            &joined
        };
        let (decoded, incomplete, incomplete_len) =
            bun_core::handle_oom(decode_utf8_alloc_maybe_buffered::<false, false>(bytes));
        self.0
            .incomplete_utf8
            .set(incomplete[..incomplete_len.into()].to_vec());
        let widen = |latin1: &[u8]| latin1.iter().map(|&byte| u16::from(byte)).collect();
        let text = match decoded {
            DecodedUtf8::Ascii => widen(bytes),
            DecodedUtf8::Latin1(latin1) => widen(&latin1),
            DecodedUtf8::Utf16(utf16) => utf16,
        };
        let text = self.0.insert_carriage_returns(text);
        console::write_text(self.fd().native(), &text).map_err(|err| match err {
            Win32Error::INVALID_HANDLE => sys::Error::from_code(E::EPIPE, Tag::write),
            err => sys::Error::from_win32(err, Tag::write),
        })
    }

    pub(super) fn write(&self, payload: Payload) -> sys::Result<()> {
        self.write_sync(payload.as_bytes())?;
        let this = Rc::downgrade(&self.0);
        let callback = move || {
            let Some(this) = this.upgrade() else { return };
            this.inflight_write.take();
            this.report_write(WriteEvent::Wrote(payload.into_spare_buffer()));
        };
        self.0
            .inflight_write
            .set(Some(Request::defer(&self.0.state.port, callback)));
        self.0.state.set_writing(true);
        Ok(())
    }
}

impl Drop for Console {
    fn drop(&mut self) {
        self.pause();
    }
}

impl HasSourceState for Inner {
    fn state(&self) -> &SourceState {
        &self.state
    }
}

impl Inner {
    /// Another process may have turned off the console's own LF to CRLF translation.
    fn insert_carriage_returns(&self, text: Vec<u16>) -> Vec<u16> {
        let mut out = Vec::with_capacity(text.len() + text.len() / 16);
        for code_unit in text {
            if self.last_written_unit.replace(code_unit) != CR && code_unit == LF {
                out.push(CR);
            }
            out.push(code_unit);
        }
        out
    }

    fn make_read_callback(
        self: &Rc<Self>,
        f: impl FnOnce(Rc<Self>) + 'static,
    ) -> impl FnOnce() + 'static {
        let this = Rc::downgrade(self);
        move || {
            if let Some(this) = Weak::upgrade(&this) {
                this.inflight_read.take();
                this.notification.take();
                f(this);
            }
        }
    }

    fn process_read(self: Rc<Self>) {
        if !self.state.has_buffered_event()
            && let Some(event) = self.poll_input(true)
        {
            self.state.buffer_event(event);
        }
        self.report_read();
    }

    /// On `None`, `process_read` runs when there may be input. Only the loop takes keys, so that a held key cannot starve it.
    fn poll_input(self: &Rc<Self>, is_dispatched: bool) -> Option<ReadEvent> {
        let make_error_event =
            |errno| Some(ReadEvent::Err(sys::Error::from_code(errno, Tag::recv)));
        let handle = self.file.fd().native();
        let input = match self.input.get() {
            Some(input) => input,
            None if !console::is_input(handle) => return make_error_event(E::ENOTCONN),
            None => match Input::open(handle) {
                Ok(input) => self.input.get_or_init(|| input),
                Err(err) => return Some(ReadEvent::Err(sys::Error::from_win32(err, Tag::recv))),
            },
        };
        let mut shared = input.shared.lock();
        let address = Rc::as_ptr(self).addr();
        shared.readers.retain(|reader| reader.0 != address);
        let should_read_keys = input.is_raw() && !shared.is_reading_line();
        let max_len = self.state.read_limit().unwrap_or(usize::MAX);
        shared.translate_records();
        if should_read_keys && is_dispatched && shared.untranslated_records.is_empty() {
            shared.read_keys(input, max_len);
        }
        if !shared.buffered_text.is_empty() {
            let len = shared.buffered_text.len().min(max_len);
            let remainder = shared.buffered_text.split_off(len);
            return Some(ReadEvent::Data(core::mem::replace(
                &mut shared.buffered_text,
                remainder,
            )));
        }
        if let Some(end_event) = shared.end_event.take() {
            return Some(end_event);
        }

        if !shared.is_reading_line() {
            shared.forget_taken_wake_keys(input);
        }
        let make_callback = || self.make_read_callback(Self::process_read);
        if should_read_keys {
            match Request::wait(&self.state.port, input.handle.as_handle(), make_callback()) {
                Ok(request) => self.inflight_read.set(Some(request)),
                Err(_) => return make_error_event(E::ENOMEM),
            }
        } else if let LineReadState::Idle = shared.line_state {
            let input = Arc::clone(input);
            blocking::spawn(move || read_line(&input));
            shared.line_state = LineReadState::Starting;
        }
        let callback = make_callback();
        let (request, completer) = Request::with_completer(&self.state.port, |()| callback());
        shared.readers.push((address, completer));
        self.notification.set(Some(request));
        None
    }
}
