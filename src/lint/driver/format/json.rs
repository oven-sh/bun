//! ESLint's `json` and `json-with-metadata` formatters.

use super::Meta;
use crate::results::FileResult;
use bun_core::printer::json_stringify;
use bun_lint::context::Severity;
use bun_lint::linter::{LintMessage, Utf16Offsets};
use bun_threading::Guarded;
use std::io::Write;

fn write_messages(out: &mut Vec<u8>, messages: &[LintMessage], text: &[u8]) {
    let mut offsets = Utf16Offsets::new(text);
    out.push(b'[');
    for (i, message) in messages.iter().enumerate() {
        if i > 0 {
            out.push(b',');
        }
        message.write_json(out, &mut offsets);
    }
    out.push(b']');
}

fn write_result(out: &mut Vec<u8>, result: &FileResult) {
    out.extend_from_slice(b"{\"filePath\":");
    json_stringify(&result.path, out);
    let counts = result.counts;
    match &result.linted {
        None => {
            out.extend_from_slice(b",\"messages\":[");
            for (i, message) in result.messages.iter().enumerate() {
                if i > 0 {
                    out.push(b',');
                }
                let severity = if message.severity == Severity::Error {
                    2
                } else {
                    1
                };
                let _ = write!(
                    out,
                    "{{\"ruleId\":null,\"fatal\":false,\"severity\":{severity},\"message\":"
                );
                json_stringify(&message.message, out);
                out.push(b'}');
            }
            let _ = write!(
                out,
                "],\"suppressedMessages\":[],\"errorCount\":{},\"warningCount\":{},\"fatalErrorCount\":{},\"fixableErrorCount\":{},\"fixableWarningCount\":{}",
                counts.errors,
                counts.warnings,
                counts.fatal_errors,
                counts.fixable_errors,
                counts.fixable_warnings
            );
        }
        Some(linted) => {
            let text = result.text.as_deref().unwrap_or_default();
            out.extend_from_slice(b",\"messages\":");
            write_messages(out, &result.messages, text);
            out.extend_from_slice(b",\"suppressedMessages\":");
            write_messages(out, &result.suppressed, text);
            let _ = write!(
                out,
                ",\"errorCount\":{},\"fatalErrorCount\":{},\"warningCount\":{},\"fixableErrorCount\":{},\"fixableWarningCount\":{}",
                counts.errors,
                counts.fatal_errors,
                counts.warnings,
                counts.fixable_errors,
                counts.fixable_warnings
            );
            if result.is_fixed {
                out.extend_from_slice(b",\"output\":");
                json_stringify(result.text_to_write().unwrap_or_default(), out);
            } else if linted.has_source {
                out.extend_from_slice(b",\"source\":");
                json_stringify(text, out);
            }
        }
    }
    out.extend_from_slice(b",\"usedDeprecatedRules\":");
    match &result.deprecated {
        Some(deprecated) => out.extend_from_slice(deprecated),
        None => crate::deprecated::write_used(out, result.linted.as_ref().map(|it| &*it.config)),
    }
    out.push(b'}');
}

pub(super) fn write_results(out: &mut Vec<u8>, results: &[FileResult], meta: &Meta) {
    // The output includes the text of every file with a problem, so it's built on all threads, and not all at once.
    const FILES_AT_ONCE: usize = 512;
    out.push(b'[');
    let mut separator: &[u8] = b"";
    for results in results.chunks(FILES_AT_ONCE) {
        let mut pieces: Guarded<Vec<Vec<u8>>> =
            Guarded::new(results.iter().map(|_| Vec::new()).collect());
        meta.pool.for_each(results.len(), 8, &|index| {
            let mut piece = Vec::new();
            write_result(&mut piece, &results[index]);
            pieces.lock()[index] = piece;
        });
        for piece in pieces.get_mut().iter() {
            meta.make_room(out);
            out.extend_from_slice(std::mem::replace(&mut separator, b","));
            out.extend_from_slice(piece);
        }
    }
    out.push(b']');
}

/// `rulesMeta` holds what's known here about the `meta` of each reported rule, as the rule is with the config of the
/// first file that it's reported in.
pub(super) fn write_with_metadata(out: &mut Vec<u8>, results: &[FileResult], meta: &Meta) {
    out.extend_from_slice(b"{\"results\":");
    write_results(out, results, meta);
    out.extend_from_slice(b",\"metadata\":{");
    if let Some(color) = meta.color_option {
        let _ = write!(out, "\"color\":{color},");
    }
    if let Some((max, found)) = meta.max_warnings_exceeded {
        let _ = write!(
            out,
            "\"maxWarningsExceeded\":{{\"maxWarnings\":{max},\"foundWarnings\":{found}}},"
        );
    }
    out.extend_from_slice(b"\"cwd\":");
    json_stringify(&crate::paths::to_native(meta.cwd.to_vec()), out);
    out.extend_from_slice(b",\"rulesMeta\":{");
    let mut seen: Vec<Vec<u8>> = Vec::new();
    let linted = results
        .iter()
        .filter_map(|it| Some((it, it.linted.as_ref()?.config.language.flavor)));
    let messages = linted.flat_map(|(it, flavor)| {
        (it.messages.iter().chain(&it.suppressed)).map(move |message| (message, flavor))
    });
    for (message, flavor) in messages {
        use bun_lint::linter::RuleId;
        let Some(id @ (RuleId::Known(rule) | RuleId::Named(rule, _))) = &message.rule_id else {
            continue;
        };
        let id = id.to_vec();
        if seen.contains(&id) {
            continue;
        }
        if !seen.is_empty() {
            out.push(b',');
        }
        json_stringify(&id, out);
        out.extend_from_slice(b":{");
        let start = out.len();
        let declared = rule.declared(flavor);
        out.extend_from_slice(match declared.kind {
            bun_lint::rule::Kind::Problem => b",\"type\":\"problem\"",
            bun_lint::rule::Kind::Suggestion => b",\"type\":\"suggestion\"",
            bun_lint::rule::Kind::Layout => b",\"type\":\"layout\"",
            bun_lint::rule::Kind::None => b"",
        });
        match declared.fixable {
            bun_lint::rule::Fixable::No => {}
            bun_lint::rule::Fixable::Code => out.extend_from_slice(b",\"fixable\":\"code\""),
            bun_lint::rule::Fixable::Whitespace => {
                out.extend_from_slice(b",\"fixable\":\"whitespace\"")
            }
        }
        if declared.suggestions != bun_lint::rule::Suggestions::No {
            out.extend_from_slice(b",\"hasSuggestions\":true");
        }
        if rule.is_deprecated {
            out.extend_from_slice(b",\"deprecated\":true");
        }
        // Remove the comma before the first entry.
        if out.len() > start {
            out.remove(start);
        }
        out.push(b'}');
        seen.push(id);
    }
    out.extend_from_slice(b"}}}");
}
