use core::ffi::{c_int, c_void};
use core::ptr;

use crate::exception_list;
use bun_core::{String, StringOrView};
use bun_ptr::CellExt as _;

use crate::virtual_machine::ExceptionList;
use crate::zig_stack_trace::{FRAME_COUNT, SourceLines};
use crate::{JSErrorCode, JSGlobalObject, JSRuntimeType, JSValue, ZigStackFrame, ZigStackTrace};

// SAFETY (safe fn): `JSValue` is a by-value scalar; `JSGlobalObject` is an
// opaque `UnsafeCell`-backed handle (`&` is ABI-identical to non-null `*mut`);
// `ZigException` is a `#[repr(C)]` out-param the C++ side fills in-place.
unsafe extern "C" {
    pub(crate) safe fn ZigException__collectSourceLines(
        js_value: JSValue,
        global: &JSGlobalObject,
        exception: &mut ZigException<'_>,
    );
}

/// Represents a JavaScript exception with additional information
#[repr(C)]
pub struct ZigException<'a> {
    pub r#type: JSErrorCode,
    pub runtime_type: JSRuntimeType,

    /// SystemError only
    pub errno: c_int,
    /// SystemError only
    pub syscall: String,
    /// SystemError only
    pub system_code: String,
    /// SystemError only
    pub path: String,

    pub name: StringOrView<'a>,
    pub message: StringOrView<'a>,
    pub stack: ZigStackTrace<'a>,

    pub exception: *mut c_void,

    pub remapped: bool,

    pub fd: i32,

    pub browser_url: StringOrView<'a>,
}

impl ZigException<'_> {
    pub(crate) fn collect_source_lines(&mut self, value: JSValue, global: &JSGlobalObject) {
        ZigException__collectSourceLines(value, global, self);
    }

    pub(crate) fn add_to_error_list(&mut self, error_list: &ExceptionList, root_path: &[u8]) {
        let name = self.name.to_utf8();
        let message = self.message.to_utf8();

        if name.slice().is_empty() && message.slice().is_empty() && self.stack.frames().is_empty() {
            return;
        }

        let exception = exception_list::JsException {
            name: Box::from(name.slice()),
            message: Box::from(message.slice()),
            runtime_type: self.runtime_type,
            code: self.r#type,
            stack: self.stack.snapshot(root_path),
        };
        error_list.with_taken(|list| list.push(exception));
    }
}

/// Backing storage for a `ZigException`'s stack.
pub struct Holder<'a> {
    source_lines: SourceLines<'a>,
    frames: [ZigStackFrame<'a>; FRAME_COUNT],
}

impl<'a> Holder<'a> {
    pub fn init() -> Self {
        Self {
            frames: core::array::from_fn(|_| ZigStackFrame::ZERO),
            source_lines: SourceLines::default(),
        }
    }

    pub fn zig_exception(&'a mut self) -> ZigException<'a> {
        ZigException {
            r#type: JSErrorCode(255),
            runtime_type: JSRuntimeType::NOTHING,
            name: StringOrView::EMPTY,
            message: StringOrView::EMPTY,
            exception: ptr::null_mut(),
            stack: ZigStackTrace::empty(&mut self.frames, &mut self.source_lines),
            errno: 0,
            syscall: String::EMPTY,
            system_code: String::EMPTY,
            path: String::EMPTY,
            remapped: false,
            fd: -1,
            browser_url: StringOrView::EMPTY,
        }
    }
}
