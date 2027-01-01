//! Implements prompt, alert, and confirm Web API

use crate::webcore::jsc::{JSValue, JsResult};
use bun_collections::VecExt as _;
use bun_core::EncodedSlice;
use bun_core::Output;
use bun_jsc::EncodedSliceJsc as _;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_jsc::js_threads;
use core::sync::atomic::{AtomicUsize, Ordering};

/// Only counted with threads.
static FINISHED_TURNS: AtomicUsize = AtomicUsize::new(0);

/// One thread at a time waits for a line. The JavaScript heap is not used meanwhile.
struct StdinTurn {
    // First, so that it is released before this thread can wait for a collection.
    _lock: bun_threading::MutexGuard<'static>,
    blocking: js_threads::Blocking,
    had_to_wait: bool,
}

impl StdinTurn {
    /// A collection can run until it is dropped.
    fn take(_: &JsHeap<'_>) -> Self {
        static STDIN: bun_threading::Mutex = bun_threading::Mutex::new();
        let turns_before = FINISHED_TURNS.load(Ordering::SeqCst);
        let blocking = js_threads::Blocking::enter();
        let _lock = STDIN.lock_guard();
        Self {
            _lock,
            blocking,
            had_to_wait: FINISHED_TURNS.load(Ordering::SeqCst) != turns_before,
        }
    }
}

impl Drop for StdinTurn {
    fn drop(&mut self) {
        if js_threads::enabled() {
            FINISHED_TURNS.fetch_add(1, Ordering::SeqCst);
        }
    }
}

/// With threads it is not shown before its turn, so that an answer goes to the question last shown.
#[derive(Default)]
struct Question {
    // A copy, because the arguments can be in the JavaScript heap.
    held_back: Vec<u8>,
}

impl Question {
    fn write(&mut self, text: &[u8]) {
        if js_threads::enabled() {
            self.held_back.extend_from_slice(text);
        } else {
            Output::writer().write_all(text);
        }
    }

    fn ask(self, heap: &JsHeap<'_>) -> StdinTurn {
        let turn = StdinTurn::take(heap);
        if turn.had_to_wait {
            // The thread that has just got its answer is likely to be printing.
            js_threads::write_to_standard_output(&turn.blocking, self.held_back);
        } else if !self.held_back.is_empty() {
            // As without threads, it does not wait for what `process.stdout` has queued.
            Output::writer().write_all(&self.held_back);
        }
        turn
    }
}

/// https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#dom-alert
pub(crate) fn alert(heap: &JsHeap<'_>, message: Option<&[u8]>) {
    let mut question = Question::default();

    // 2. If the method was invoked with no arguments, then let message be the empty string; otherwise, let message be the method's first argument.
    if let Some(message) = message {
        if !message.is_empty() {
            // 3. Set message to the result of normalizing newlines given message.
            // *  We skip step 3 because they are already done in most terminals by default.

            // 4. Set message to the result of optionally truncating message.
            // *  We just don't do this because it's not necessary.

            // 5. Show message to the user, treating U+000A LF as a line break.
            question.write(message);
        }
    }

    question.write(if message.is_some() {
        b" [Enter] " as &[u8]
    } else {
        b"Alert [Enter] "
    });

    // 6. Invoke WebDriver BiDi user prompt opened with this, "alert", and message.
    // *  Not pertinent to use their complex system in a server context.
    Output::flush();

    // 7. Optionally, pause while waiting for the user to acknowledge the message.
    let _turn = js_threads::enabled().then(|| question.ask(heap));
    let mut reader = Output::stdin_reader();
    loop {
        let Ok(byte) = reader.take_byte() else { break };
        if byte == b'\n' {
            break;
        }
    }

    // 8. Invoke WebDriver BiDi user prompt closed with this and true.
    // *  Again, not necessary in a server context.
}

pub(crate) fn confirm(heap: &JsHeap<'_>, message: Option<&[u8]>) -> bool {
    let mut question = Question::default();

    if let Some(message) = message {
        // 2. Set message to the result of normalizing newlines given message.
        // *  Not pertinent to a server runtime so we will just let the terminal handle this.

        // 3. Set message to the result of optionally truncating message.
        // *  Not necessary so we won't do it.
        question.write(message);
    }

    // 4. Show message to the user, treating U+000A LF as a line break,
    //    and ask the user to respond with a positive or negative
    //    response.
    question.write(if message.is_some() {
        b" [y/N] " as &[u8]
    } else {
        b"Confirm [y/N] "
    });

    // 5. Invoke WebDriver BiDi user prompt opened with this, "confirm", and message.
    // *  Not relevant in a server context.
    Output::flush();

    // 6. Pause until the user responds either positively or negatively.
    let _turn = js_threads::enabled().then(|| question.ask(heap));
    let mut reader = Output::stdin_reader();

    let Ok(first_byte) = reader.take_byte() else {
        return false;
    };

    // 7. Invoke WebDriver BiDi user prompt closed with this, and true if
    //    the user responded positively or false otherwise.
    // *  Not relevant in a server context.

    match first_byte {
        b'\n' => return false,
        b'\r' => {
            let Ok(next_byte) = reader.take_byte() else {
                // They may have said yes, but the stdin is invalid.
                return false;
            };
            if next_byte == b'\n' {
                return false;
            }
        }
        b'y' | b'Y' => {
            let Ok(next_byte) = reader.take_byte() else {
                // They may have said yes, but the stdin is invalid.

                return false;
            };

            if next_byte == b'\n' {
                // 8. If the user responded positively, return true;
                //    otherwise, the user responded negatively: return false.
                return true;
            } else if next_byte == b'\r' {
                // Check Windows style
                let Ok(second_byte) = reader.take_byte() else {
                    return false;
                };
                if second_byte == b'\n' {
                    return true;
                }
            }
        }
        _ => {}
    }

    while let Ok(b) = reader.take_byte() {
        if b == b'\n' || b == b'\r' {
            break;
        }
    }

    // 8. If the user responded positively, return true; otherwise, the user
    //    responded negatively: return false.
    false
}

/// Error set for the read-until-delimiter helpers below.
#[derive(thiserror::Error, Debug, strum::IntoStaticStr)]
pub enum ReadError {
    #[error("StreamTooLong")]
    StreamTooLong,
    #[error("Io")]
    Io,
}

/// Small trait exposing `read_byte() -> Result<u8, _>`; the only
/// concrete impl is the process-global `BufferedStdin`.
pub(crate) trait ReadByte {
    type Error;
    fn read_byte(&mut self) -> Result<u8, Self::Error>;
}

impl ReadByte for bun_core::output::BufferedStdin {
    type Error = bun_core::Error;
    #[inline]
    fn read_byte(&mut self) -> Result<u8, Self::Error> {
        bun_core::output::BufferedStdin::read_byte(self)
    }
}

/// Reads bytes until `delimiter` (exclusive), erroring with `StreamTooLong`
/// once `max_size` bytes have been appended.
pub(crate) fn read_until_delimiter_array_list_append_assume_capacity<R: ReadByte>(
    reader: &mut R,
    array_list: &mut Vec<u8>,
    delimiter: u8,
    max_size: usize,
) -> Result<(), ReadError> {
    loop {
        if array_list.len() == max_size {
            return Err(ReadError::StreamTooLong);
        }

        let byte: u8 = reader.read_byte().map_err(|_| ReadError::Io)?;

        if byte == delimiter {
            return Ok(());
        }

        array_list.push(byte);
    }
}

/// Reads bytes until `delimiter` (exclusive), appending to `array_list`
/// with no size limit.
fn read_until_delimiter_array_list_infinity<R: ReadByte>(
    reader: &mut R,
    array_list: &mut Vec<u8>,
    delimiter: u8,
) -> Result<(), ReadError> {
    loop {
        let byte: u8 = reader.read_byte().map_err(|_| ReadError::Io)?;

        if byte == delimiter {
            return Ok(());
        }

        array_list.push(byte);
    }
}

/// https://html.spec.whatwg.org/multipage/timers-and-user-prompts.html#dom-prompt
pub(crate) fn prompt<'a>(
    cx: &mut JsScope<'a>,
    message: Option<&[u8]>,
    default_value: Option<JsLocal<'a>>,
) -> JsResult<JSValue> {
    let global = cx.global();
    let mut question = Question::default();
    // 4. Set default to the result of optionally truncating default.
    // *  We don't really need to do this.
    let default = default_value.map(JsLocal::to_js);

    if let Some(message) = message {
        // 2. Set message to the result of normalizing newlines given message.
        // *  Not pertinent to a server runtime so we will just let the terminal handle this.

        // 3. Set message to the result of optionally truncating message.
        // *  Not necessary so we won't do it.
        question.write(message);
    }

    // 4. Set default to the result of optionally truncating default.

    // 5. Show message to the user, treating U+000A LF as a line break,
    //    and ask the user to either respond with a string value or
    //    abort. The response must be defaulted to the value given by
    //    default.
    question.write(if message.is_some() {
        b" " as &[u8]
    } else {
        b"Prompt "
    });

    if let Some(default) = default {
        let default_string = default.to_utf8(global)?;

        question.write(b"[");
        question.write(default_string.slice());
        question.write(b"] ");
    }

    // 6. Invoke WebDriver BiDi user prompt opened with this, "prompt" and message.
    // *  Not relevant in a server context.
    Output::flush();

    // 7. Pause while waiting for the user's response.
    let turn = question.ask(&cx.heap);

    // unset `ENABLE_VIRTUAL_TERMINAL_INPUT` on windows. This prevents backspace from
    // deleting the entire line
    #[cfg(windows)]
    let restore =
        bun_sys::windows::StdinModeGuard::set(bun_sys::windows::UpdateStdioModeFlagsOpts {
            unset: bun_sys::windows::ENABLE_VIRTUAL_TERMINAL_INPUT,
            ..Default::default()
        });

    // SAFETY: while JavaScript runs, only the holder of the turn uses the process-global buffer.
    let reader: &mut bun_core::output::BufferedStdin =
        unsafe { &mut *Output::buffered_stdin_reader() };
    let mut second_byte: Option<u8> = None;
    let Ok(first_byte) = reader.read_byte() else {
        // 8. Let result be null if the user aborts, or otherwise the string
        //    that the user responded with.
        return Ok(JSValue::NULL);
    };

    if first_byte == b'\n' {
        // 8. Let result be null if the user aborts, or otherwise the string
        //    that the user responded with.
        return Ok(default.unwrap_or(JSValue::NULL));
    } else if first_byte == b'\r' {
        let Ok(second) = reader.read_byte() else {
            return Ok(JSValue::NULL);
        };
        second_byte = Some(second);
        if second == b'\n' {
            return Ok(default.unwrap_or(JSValue::NULL));
        }
    }

    let mut input: Vec<u8> = Vec::with_capacity(2048);

    input.push(first_byte);
    if let Some(second) = second_byte {
        input.push(second);
    }

    // All of this code basically just first tries to load the input into a
    // buffer of size 2048. If that is too small, then increase the buffer
    // size to 4096. If that is too small, then just dynamically allocate
    // the rest.
    if let Err(e) = read_until_delimiter_array_list_append_assume_capacity(
        &mut *reader,
        &mut input,
        b'\n',
        2048,
    ) {
        if !matches!(e, ReadError::StreamTooLong) {
            // 8. Let result be null if the user aborts, or otherwise the string
            //    that the user responded with.
            return Ok(JSValue::NULL);
        }

        input.ensure_total_capacity(4096);

        if let Err(e2) = read_until_delimiter_array_list_append_assume_capacity(
            &mut *reader,
            &mut input,
            b'\n',
            4096,
        ) {
            if !matches!(e2, ReadError::StreamTooLong) {
                // 8. Let result be null if the user aborts, or otherwise the string
                //    that the user responded with.
                return Ok(JSValue::NULL);
            }

            if read_until_delimiter_array_list_infinity(&mut *reader, &mut input, b'\n').is_err() {
                // 8. Let result be null if the user aborts, or otherwise the string
                //    that the user responded with.
                return Ok(JSValue::NULL);
            }
        }
    }

    input.pop_if(|last| *last == b'\r');

    #[cfg(windows)]
    drop(restore);
    drop(turn);

    debug_assert!(!input.is_empty());

    // 8. Let result be null if the user aborts, or otherwise the string
    //    that the user responded with.
    let result = EncodedSlice::utf8(&input);

    // 9. Invoke WebDriver BiDi user prompt closed with this, false if
    //    result is null or true otherwise, and result.
    // *  Too complex for server context.

    // 9. Return result.
    Ok(result.to_js(cx.global()))
}
