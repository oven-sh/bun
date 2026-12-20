//! Functions that need no handle.

use bun_core::{CodeUnits, Ordinal, WTFStringImplExt as _};
use bun_jsc::exception_list::{JsException, StackFrame, StackTrace};
use bun_jsc::{JSErrorCode, JSRuntimeType, ZigStackFrameCode, ZigStackFramePosition};

use super::calls::{Call, Lent, fields_in};
use super::{DONE, Outcome};

/// Where the value of a field starts in the lines of a head. -1 if it has none of that name,
/// and -2 if it has several, unless the first will do.
pub(super) fn field(call: &mut Call<'_>) -> Outcome {
    let (lines, key) = (call.latin1(), call.latin1());
    let mut found = fields_in(&lines).filter(|(name, _)| name.eq_ignore_ascii_case(&key));
    Some(
        match (found.next(), if call.flag() { None } else { found.next() }) {
            (None, _) => -1.0,
            (Some((_, value)), None) => (value.as_ptr().addr() - lines.as_ptr().addr()) as f64,
            (Some(_), Some(_)) => -2.0,
        },
    )
}

/// Unlike decodeURIComponent, this replaces what is malformed.
pub(super) fn decode_component(call: &mut Call<'_>) -> Outcome {
    let decoded = bun_core::handle_oom(bun_url::uri_component::decode(&call.utf8()));
    call.give(match decoded.to_encoded_slice().code_units() {
        CodeUnits::U8(text) => Lent::latin1(text),
        CodeUnits::U16(text) => Lent::utf16(text),
    });
    DONE
}

pub(super) fn cookie_date(call: &mut Call<'_>) -> Outcome {
    Some(bun_core::wtf::parse_legacy_date(&call.utf8()))
}

/// Gives the URL of a Unix socket.
pub(super) fn socket_url(call: &mut Call<'_>) -> Outcome {
    use bun_core::fmt::URLFormatter;
    let url = match &*call.utf8() {
        [0, name @ ..] if !name.is_empty() => URLFormatter::Abstract(name).to_string(),
        path => URLFormatter::Unix(path).to_string(),
    };
    call.give(Lent::latin1(url.as_bytes()));
    DONE
}

pub(super) fn welcome_page(call: &mut Call<'_>) -> Outcome {
    call.give_bytes(crate::server::request_context::WELCOME_PAGE_HTML_GZ);
    DONE
}

/// Gives a variable of the environment as the process has got it.
pub(super) fn variable(call: &mut Call<'_>) -> Outcome {
    let name = bun_core::ZBox::from_bytes(&*call.utf8());
    call.give(Lent::utf8(bun_core::getenv_z(name.as_zstr())?));
    DONE
}

/// The last argument has four lines for each frame: the function, the file, the line and the column.
pub(super) fn error_page(call: &mut Call<'_>) -> Outcome {
    let (title, cwd, name, message, frames) = (
        call.utf8(),
        call.utf8(),
        call.utf8(),
        call.utf8(),
        call.utf8(),
    );
    let mut pairs = fields_in(&frames);
    let ordinal =
        |digits| Ordinal::from_zero_based(bun_core::parse_decimal(digits).unwrap_or(1).max(1) - 1);
    let frames = core::iter::from_fn(|| {
        let ((function, file), (line, column)) = (pairs.next()?, pairs.next()?);
        Some(StackFrame {
            function_name: function.into(),
            file: file.into(),
            position: ZigStackFramePosition {
                line: ordinal(line),
                column: ordinal(column),
                ..ZigStackFramePosition::INVALID
            },
            code_type: ZigStackFrameCode::FUNCTION,
        })
    });
    let exceptions = &[JsException {
        name: name.into(),
        message: message.into(),
        runtime_type: JSRuntimeType(0),
        code: JSErrorCode(0),
        stack: StackTrace {
            source_lines: Vec::new(),
            frames: frames.collect(),
        },
    }];
    let page = crate::server::DevErrorPage {
        message: &title,
        cwd: &cwd,
        exceptions,
        msgs: &[],
    };
    call.give(Lent::utf8(&page.render()));
    DONE
}
