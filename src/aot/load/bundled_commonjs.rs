use std::ops::Range;

use bun_ast::E::ImportMeta;
use bun_core::strings;
use bun_sema::atom::Interner;
use bun_sema::hir::{
    Expr, ExprId, ExprKind, File, find_transpiled_mark, is_marked_as_commonjs, rare,
};

const HEAD: [&[u8]; 12] = [
    b"(",
    b"function",
    b"(",
    b"exports",
    b",",
    b"require",
    b",",
    b"module",
    b",",
    b"__filename",
    b",",
    b"__dirname",
];

/// The text of a read of `import.meta`. A chunk of `bun build --format=cjs --target=bun` reads the parameter of its
/// function, and `HostForProgram::parse_code` makes that read an `ExprKind::ImportMeta`.
pub(crate) fn written_import_meta(hir: &File<'_>, import_meta: ExprId) -> &'static [u8] {
    let Expr { pos, end, .. } = hir[import_meta];
    match hir.text.get(pos as usize..end as usize) == Some(ImportMeta::CJS_WRAPPER_ARG) {
        true => ImportMeta::CJS_WRAPPER_ARG,
        false => b"import.meta",
    }
}

/// `bun build --format=cjs --target=bun` prints `import.meta` as this parameter of the function and lets no
/// binding of the chunk have the name. For every tree that is made from the text of a file with `Body::names_import_meta`.
pub(crate) fn read_wrapper_parameter_as_import_meta(hir: &mut File<'_>, atoms: &Interner<'_>) {
    let parameter = atoms.intern(ImportMeta::CJS_WRAPPER_ARG);
    for expression in hir.exprs.iter_mut() {
        if matches!(expression.kind, ExprKind::Ident(name) if name == parameter) {
            expression.kind = ExprKind::ImportMeta;
            hir.rare_syntax |= rare::IMPORT_META;
        }
    }
}

pub(crate) fn is_bundled_commonjs(text: &[u8]) -> bool {
    find_transpiled_mark(text).is_some_and(|mark| is_marked_as_commonjs(&text[mark]))
}

fn skip_blanks_and_comments(text: &[u8], mut at: usize) -> usize {
    loop {
        let blanks = text[at..]
            .iter()
            .take_while(|byte| byte.is_ascii_whitespace());
        at += blanks.count();
        let rest = &text[at..];
        let comment = if rest.starts_with(b"//") {
            strings::index_of_char_usize(rest, b'\n')
        } else if let Some(inside) = rest.strip_prefix(b"/*") {
            strings::index_of(inside, b"*/").map(|length| length + 4)
        } else {
            return at;
        };
        at += comment.unwrap_or(rest.len());
    }
}

fn take(text: &[u8], at: usize, token: &[u8]) -> Option<usize> {
    let at = skip_blanks_and_comments(text, at);
    text[at..].starts_with(token).then_some(at + token.len())
}

pub(crate) struct Body {
    pub(crate) text: Vec<u8>,
    /// The function has the parameter that `bun build` adds for a chunk that reads `import.meta`.
    pub(crate) names_import_meta: bool,
}

fn find_body_start(text: &[u8], start: usize) -> Option<(usize, bool)> {
    let names_end = HEAD
        .iter()
        .try_fold(start, |at, token| take(text, at, token))?;
    let import_meta_end =
        take(text, names_end, b",").and_then(|at| take(text, at, ImportMeta::CJS_WRAPPER_ARG));
    let names_end = import_meta_end.unwrap_or(names_end);
    let list_end = take(text, names_end, b",").unwrap_or(names_end);
    let body_start = take(text, take(text, list_end, b")")?, b"{")?;
    Some((body_start, import_meta_end.is_some()))
}

fn trim_blanks_and_comments_at_end(mut text: &[u8]) -> &[u8] {
    loop {
        text = text.trim_ascii_end();
        let line_start = strings::last_index_of_char(text, b'\n').map_or(0, |at| at + 1);
        text = if text.ends_with(b"*/") {
            match strings::last_index_of(text, b"/*") {
                Some(comment_start) => &text[..comment_start],
                None => return text,
            }
        } else if text[line_start..].trim_ascii_start().starts_with(b"//") {
            &text[..line_start]
        } else {
            return text;
        };
    }
}

fn find_tail(text: &[u8]) -> Option<Range<usize>> {
    let function = trim_blanks_and_comments_at_end(text);
    let statement = function.strip_suffix(b";").unwrap_or(function);
    let parenthesized = trim_blanks_and_comments_at_end(statement).strip_suffix(b")")?;
    let body = trim_blanks_and_comments_at_end(parenthesized).strip_suffix(b"}")?;
    Some(body.len()..function.len())
}

pub(crate) fn blank_commonjs_wrapper(text: &[u8]) -> Option<Body> {
    let head_start = find_transpiled_mark(text)?.end;
    let (body_start, names_import_meta) = find_body_start(text, head_start)?;
    let tail = find_tail(&text[body_start..])?;
    let tail = body_start + tail.start..body_start + tail.end;
    Some(Body {
        text: blank_parts(text, [head_start..body_start, tail]),
        names_import_meta,
    })
}

/// `tail` is from the `}` of the function to the end of its statement, as the parser has read them.
pub(crate) fn blank_commonjs_wrapper_with_tail(text: &[u8], tail: Range<usize>) -> Option<Body> {
    let head_start = find_transpiled_mark(text)?.end;
    let (body_start, names_import_meta) = find_body_start(text, head_start)?;
    (body_start <= tail.start).then(|| Body {
        text: blank_parts(text, [head_start..body_start, tail]),
        names_import_meta,
    })
}

fn blank_parts(text: &[u8], parts: [Range<usize>; 2]) -> Vec<u8> {
    let mut blanked = text.to_vec();
    for part in parts {
        for byte in &mut blanked[part] {
            if !byte.is_ascii_whitespace() {
                *byte = b' ';
            }
        }
    }
    blanked
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD_TEXT: &str = "(function(exports, require, module, __filename, __dirname) {";

    const HEAD_TEXT_WITH_IMPORT_META: &str =
        "(function(exports, require, module, __filename, __dirname, $Bun_import_meta) {";

    fn blank(text: &str) -> Option<String> {
        blank_commonjs_wrapper(text.as_bytes()).map(|body| String::from_utf8(body.text).unwrap())
    }

    #[test]
    fn parameter_for_import_meta_is_blanked_with_the_others() {
        let mark = "// @bun @bun-cjs\n";
        for (head, names_import_meta) in [
            (HEAD_TEXT.to_string(), false),
            (HEAD_TEXT_WITH_IMPORT_META.to_string(), true),
            (HEAD_TEXT_WITH_IMPORT_META.replace(") {", ",\n) {"), true),
        ] {
            let text = format!("{mark}{head}f($Bun_import_meta);\n}})\n");
            let body = blank_commonjs_wrapper(text.as_bytes()).unwrap();
            let blanks: String = head
                .chars()
                .map(|it| if it == '\n' { it } else { ' ' })
                .collect();
            assert_eq!(
                String::from_utf8(body.text).unwrap(),
                format!("{mark}{blanks}f($Bun_import_meta);\n  \n")
            );
            assert_eq!(body.names_import_meta, names_import_meta, "{head}");
        }
    }

    #[test]
    fn body_stays_where_it_is() {
        let blanks = " ".repeat(HEAD_TEXT.len());
        for mark in [
            "// @bun @bun-cjs",
            "// @bun @bytecode @bun-cjs",
            "#!/usr/bin/env bun\n// @bun @bun-cjs",
        ] {
            assert!(is_bundled_commonjs(mark.as_bytes()), "{mark}");
            assert_eq!(
                blank(&format!("{mark}\n{HEAD_TEXT}exports.a = 1;\n}})\n")),
                Some(format!("{mark}\n{blanks}exports.a = 1;\n  \n"))
            );
        }
    }

    #[test]
    fn blanks_and_comments_stand_between_tokens_and_behind_the_function() {
        let blank_all = |text: &str| -> String {
            let blank_one = |character: char| match character.is_ascii_whitespace() {
                true => character,
                false => ' ',
            };
            text.chars().map(blank_one).collect()
        };
        let mark = "// @bun @bun-cjs\n";
        let head = "// a\n( function /* b */ (\n  exports,\n  require,\n  module,\n  __filename,\n  __dirname,\n) {";
        let body = "\n  f(); // c\n";
        let tail = "} /* d */\n) ;";
        let rest = "\n//# sourceMappingURL=a.map\n/* e */\n";
        let (blank_head, blank_tail) = (blank_all(head), blank_all(tail));
        assert_eq!(
            blank(&[mark, head, body, tail, rest].concat()),
            Some([mark, &blank_head[..], body, &blank_tail[..], rest].concat())
        );
    }

    #[test]
    fn anything_else_behind_the_mark_is_left() {
        for text in [
            "// @bun @bun-cjs".to_string(),
            "// @bun @bun-cjs\nexports.a = 1;\n".to_string(),
            "// @bun @bun-cjs\n(function (exports, require) {\n});\n".to_string(),
            "// @bun @bun-cjs\n(function (exports, require, module, __filename, __dirnames) {\n});\n"
                .to_string(),
            format!("// @bun @bun-cjs\n{HEAD_TEXT_WITH_IMPORT_META}}})\n")
                .replace("$Bun_import_meta", "$Bun_import_meta2"),
            format!("// @bun @bun-cjs\n{HEAD_TEXT_WITH_IMPORT_META}}})\n")
                .replace("$Bun_import_meta", "meta"),
            format!("// @bun @bun-cjs\n{HEAD_TEXT_WITH_IMPORT_META}}})\n").replace(") {", ", a) {"),
            format!("// @bun @bun-cjs\n{HEAD_TEXT}"),
            format!("// @bun @bun-cjs\n{HEAD_TEXT}}})()\n"),
            format!("// @bun @bun-cjs\n{HEAD_TEXT}}}) // a\n"),
            "// @bun @bun-cjs\n(/* a".to_string(),
        ] {
            assert_eq!(blank(&text), None, "{text}");
        }
        assert!(!is_bundled_commonjs(b"// @bun\nexport {};"));
    }
}
