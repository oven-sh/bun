//! https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/typescript.js

use bun_core::strings;

use crate::generated_bindgen::node_module_binding::StrippedTypeScript;

/// The line that `lo` is in, counted from 1, and the snippet that amaro shows for the span.
#[optimize(size)]
fn line_and_snippet(source: &[u8], lo: usize, hi: usize) -> (i32, Vec<u8>) {
    let lo = lo.min(source.len());
    let hi = hi.clamp(lo, source.len());
    let start_of_line =
        |at: usize| strings::last_index_of_char(&source[..at], b'\n').map_or(0, |i| i + 1);
    let end_of_line = |at: usize| {
        strings::index_of_char_usize(&source[at..], b'\n').map_or(source.len(), |i| at + i)
    };
    let (line_start, line_end) = (start_of_line(lo), end_of_line(lo));
    let line = 1 + strings::count_char(&source[..lo], b'\n') as i32;
    let push_line = |snippet: &mut Vec<u8>, prefix: &[u8], text: &[u8]| {
        snippet.extend_from_slice(prefix);
        for &byte in text {
            match byte {
                b'\t' => snippet.extend_from_slice(b"    "),
                _ => snippet.push(byte),
            }
        }
        snippet.push(b'\n');
    };

    let mut snippet = Vec::new();
    let is_one_line = hi <= line_end;
    let margin: &[u8] = if is_one_line { b"" } else { b"    " };
    if line_start > 0 {
        let before = &source[start_of_line(line_start - 1)..line_start - 1];
        push_line(&mut snippet, margin, before);
    }
    if is_one_line {
        push_line(&mut snippet, b"", &source[line_start..line_end]);
        let width = |text: &[u8]| {
            strings::element_length_utf8_into_utf16(text) + 3 * strings::count_char(text, b'\t')
        };
        snippet.resize(snippet.len() + width(&source[line_start..lo]), b' ');
        snippet.resize(snippet.len() + width(&source[lo..hi]).max(1), b'^');
        snippet.push(b'\n');
    } else {
        let last = start_of_line(hi);
        push_line(&mut snippet, b"  > ", &source[line_start..line_end]);
        if line_end + 1 < last {
            for text in strings::split(&source[line_end + 1..last - 1], b"\n") {
                push_line(&mut snippet, margin, text);
            }
        }
        push_line(&mut snippet, b"  > ", &source[last..end_of_line(hi)]);
    }
    let next = end_of_line(hi) + 1;
    if next < source.len() && next < end_of_line(next) {
        push_line(&mut snippet, margin, &source[next..end_of_line(next)]);
    }
    (line, snippet)
}

pub(crate) fn strip_type_script_types(code: &[u8]) -> StrippedTypeScript {
    let code = strings::without_utf8_bom(code);
    let arena = bun_alloc::Arena::new();
    let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory_allocator.enter();
    let source = bun_ast::Source::init_path_string(&b"input.ts"[..], code);
    let mut options = bun_js_parser::ParserOptions::init(Default::default(), bun_ast::Loader::Ts);
    options.features.no_macros = true;
    options.features.top_level_await = true;
    options.features.standard_decorators = true;
    options.suppress_warnings_about_weird_code = true;
    let define = bun_js_parser::Define::default();
    let mut log = bun_ast::Log::init();
    let stripped = bun_js_parser::Parser::init(options, &log, &source, &define, &arena)
        .and_then(|parser| parser.strip_typescript());

    let failure = |is_invalid: bool, message: &[u8], lo: usize, hi: usize| {
        let (start_line, snippet) = line_and_snippet(code, lo, hi);
        StrippedTypeScript {
            text: message.to_vec(),
            is_invalid,
            is_unsupported: !is_invalid,
            start_line,
            snippet,
        }
    };
    // amaro does not look at scopes.
    let error = log.msgs.get_mut().iter().find(|msg| {
        msg.kind == bun_ast::Kind::Err && !msg.data.text.ends_with(b" has already been declared")
    });
    if let Some(error) = error {
        let (lo, len) = (error.data.location.as_ref())
            .map_or((0, 0), |location| (location.offset, location.length));
        return failure(true, &error.data.text, lo, lo + len);
    }
    match stripped {
        Ok(Ok(text)) => StrippedTypeScript {
            text,
            is_invalid: false,
            is_unsupported: false,
            start_line: 0,
            snippet: Vec::new(),
        },
        Ok(Err(error)) => failure(
            false,
            error.kind.message().as_bytes(),
            error.lo as usize,
            error.hi as usize,
        ),
        Err(error) => failure(true, error.name().as_bytes(), 0, 0),
    }
}
