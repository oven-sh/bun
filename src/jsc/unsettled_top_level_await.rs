//! The warning for an entry point that nothing can finish anymore, in Node's words.

use core::ffi::c_void;
use std::io::Write as _;

use crate::virtual_machine::{MAIN_FILE_NAME, VirtualMachine};
use crate::{JSGlobalObject, js_promise};

unsafe extern "C" {
    /// `--no-warnings`.
    safe static Bun__Node__ProcessNoWarnings: core::sync::atomic::AtomicBool;

    fn Bun__forEachSuspendedTopLevelAwait(
        global: &JSGlobalObject,
        context: *mut c_void,
        callback: extern "C" fn(*mut c_void, &bun_core::String, i32, i32),
    );
}

/// No more of a line is shown.
const MAX_LINE_LENGTH: usize = 1024;

struct Suspended {
    url: bun_core::String,
    /// One-based, or 0.
    line: i32,
    column: i32,
}

extern "C" fn collect(context: *mut c_void, url: &bun_core::String, line: i32, column: i32) {
    // SAFETY: the `Vec` that the one caller passes.
    let suspended = unsafe { &mut *context.cast::<Vec<Suspended>>() };
    suspended.push(Suspended {
        url: url.clone(),
        line,
        column,
    });
}

impl Suspended {
    fn write(&self, vm: &VirtualMachine, out: &mut Vec<u8>) {
        out.extend_from_slice(b"Warning: Detected unsettled top-level await at ");
        self.write_name(out);
        self.write_source_line(vm, out);
        out.extend_from_slice(b"\n\n");
    }

    fn write_name(&self, out: &mut Vec<u8>) {
        let path = self.url.to_utf8();
        let name = bun_paths::basename(path.slice());
        if name == b"[eval]" || name == b"[stdin]" {
            out.extend_from_slice(name);
        } else if bun_paths::is_absolute(path.slice()) {
            let _ = write!(out, "{}", bun_url::file_url_from_string(&self.url));
        } else {
            out.extend_from_slice(path.slice());
        }
    }

    fn write_source_line(&self, vm: &VirtualMachine, out: &mut Vec<u8>) {
        let path = self.url.to_utf8();
        let path = path.slice();
        if self.line <= 0
            || crate::compiled_program::is_compiled_module(path)
            || crate::compiled_program::is_build_relative_path(path)
        {
            return;
        }
        let read;
        let text: &[u8] = match vm.module_loader.eval_source.get() {
            Some(source) if vm.main() == Some(path) => &source.contents,
            _ => {
                read = bun_sys::File::read_from(bun_sys::Fd::cwd(), path).unwrap_or_default();
                &read
            }
        };
        let Some(line) = bun_core::strings::split(text, b"\n").nth((self.line - 1) as usize) else {
            return;
        };
        let line = line.strip_suffix(b"\r").unwrap_or(line);
        // A source map can lead to the start of the statement, and a file can have changed since.
        let from = byte_offset_of_utf16(line, (self.column.max(1) - 1) as usize);
        let Some(caret) = bun_core::strings::index_of(&line[from..], b"await").map(|it| from + it)
        else {
            return;
        };
        let _ = writeln!(out, ":{}", self.line);
        let mut shown = line.len().min(MAX_LINE_LENGTH);
        // Not inside of a character.
        while shown > 0 && line.get(shown).is_some_and(|byte| byte & 0xC0 == 0x80) {
            shown -= 1;
        }
        out.extend_from_slice(&line[..shown]);
        if caret >= shown {
            return;
        }
        out.push(b'\n');
        let mut offset = 0;
        while offset < caret {
            // A tab stays, so that the caret lands under its column.
            out.push(if line[offset] == b'\t' { b'\t' } else { b' ' });
            offset += usize::from(bun_core::strings::wtf8_byte_sequence_length(line[offset]));
        }
        out.push(b'^');
    }
}

fn byte_offset_of_utf16(line: &[u8], units: usize) -> usize {
    let (mut seen, mut offset) = (0, 0);
    while offset < line.len() && seen < units {
        let width = usize::from(bun_core::strings::wtf8_byte_sequence_length(line[offset]));
        seen += if width == 4 { 2 } else { 1 };
        offset += width;
    }
    offset.min(line.len())
}

impl VirtualMachine {
    /// For when the loop has drained and 'beforeExit' has run: an entry point that is still pending ends the process with
    /// the warning and exit code 13, unless script chose another.
    pub fn report_unsettled_entry_point(&self) {
        let is_pending = (self.pending_internal_promise())
            .is_some_and(|it| it.status() == js_promise::Status::Pending);
        if !is_pending
            || self.exit_handler.exit_code.get() != 0
            || self.unhandled_error_counter.get() != 0
        {
            return;
        }
        self.exit_handler.exit_code.set(13);
        // That one knows Node's names for `--eval`, and the sources that module hooks supply.
        if bun_core::node_module_flags::pretends_to_be_node() || self.has_abandoned_import.get() {
            return crate::cpp::Bun__warnAboutUnsettledTopLevelAwaits(self.global());
        }
        if Bun__Node__ProcessNoWarnings.load(core::sync::atomic::Ordering::Relaxed) {
            return;
        }
        let mut suspended: Vec<Suspended> = Vec::new();
        // SAFETY: `collect` is called on this thread, during the call, with the `Vec`.
        unsafe {
            Bun__forEachSuspendedTopLevelAwait(self.global(), (&raw mut suspended).cast(), collect);
        }
        suspended.retain(|it| !it.url.eq_ascii(MAIN_FILE_NAME));
        let mut report = Vec::new();
        for it in &suspended {
            it.write(self, &mut report);
        }
        if suspended.is_empty() {
            // It waits for something else, like a plugin's `onLoad`.
            let main = Suspended {
                url: bun_core::String::clone_utf8(self.main().unwrap_or_default()),
                line: 0,
                column: 0,
            };
            report.extend_from_slice(b"Warning: The load of ");
            main.write_name(&mut report);
            report.extend_from_slice(b" never finished, and nothing is left to wait for\n\n");
        }
        bun_core::Output::flush();
        let _ = bun_core::Output::error_writer().write_all(&report);
        bun_core::Output::flush();
    }
}
