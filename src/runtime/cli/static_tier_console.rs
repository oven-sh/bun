//! What `static_tier/natives/StaticConsole.cpp` needs of Bun's console. None of it uses the engine.

use core::ffi::c_void;

use bun_core::Output;
use bun_jsc::ZigStackTrace;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::zig_exception::Holder;

use crate::generated_bindgen::node_assert_binding::Colors;
use crate::node::node_assert;

unsafe extern "C" {
    fn ZigStackTrace__populateFromText(stack: *const c_void, trace: &mut ZigStackTrace<'_>);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticTier__hasColors(is_stderr: bool) -> bool {
    if is_stderr {
        Output::enable_ansi_colors_stderr()
    } else {
        Output::enable_ansi_colors_stdout()
    }
}

/// Gives `take` the lines that Bun prints for the frames in the text of a stack.
///
/// # Safety
/// `stack` points to a `WTF::StringView`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__printFrames(
    stack: *const c_void,
    has_colors: bool,
    result: *mut c_void,
    take: extern "C" fn(*mut c_void, *const u8, usize),
) {
    let mut holder = Holder::init();
    let mut exception = holder.zig_exception();
    // SAFETY: the caller's promise.
    unsafe { ZigStackTrace__populateFromText(stack, &mut exception.stack) };
    let directory = has_colors.then(bun_sys::getcwd_alloc).and_then(Result::ok);
    let directory = directory.as_ref().map_or(&b""[..], |path| path.as_bytes());
    let (frames, mut text) = (exception.stack.frames(), Vec::new());
    let _ = VirtualMachine::print_stack_frames(&mut text, frames, directory, has_colors);
    take(result, text.as_ptr(), text.len());
}

#[repr(C)]
struct Span<T> {
    start: *const T,
    length: usize,
}

impl<T> Span<T> {
    /// # Safety
    /// `start` points to `length` items, unless there are none.
    unsafe fn items(&self) -> &[T] {
        if self.length == 0 {
            return &[];
        }
        // SAFETY: the caller's promise.
        unsafe { core::slice::from_raw_parts(self.start, self.length) }
    }
}

/// Gives `take` the difference that a failed assertion shows, unless the texts are too long.
///
/// # Safety
/// The spans are valid.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__printDifference(
    texts: &[Span<u16>; 2],
    colors: &[Span<u8>; 4],
    by_lines: bool,
    check_comma_disparity: bool,
    result: *mut c_void,
    take: extern "C" fn(*mut c_void, *const u16, usize, bool),
) {
    // SAFETY: the caller's promise.
    let [actual, expected] = texts.each_ref().map(|span| unsafe { span.items() });
    // SAFETY: likewise.
    let [green, red, white, blue] = colors.each_ref().map(|span| unsafe { span.items() });
    let colors = Colors {
        green,
        red,
        white,
        blue,
    };
    let printed = if by_lines {
        node_assert::print_line_diff(actual, expected, check_comma_disparity, &colors)
    } else {
        node_assert::print_char_diff(actual, expected, &colors).map(|text| (text, false))
    };
    if let Ok((text, has_skipped)) = printed {
        take(result, text.as_ptr(), text.len(), has_skipped);
    }
}
