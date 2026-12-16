use core::mem::take;

use bun_ast::Kind;
use bun_core::fmt::{escape_control_chars, escape_control_chars_multiline};
use bun_core::strings;
use bun_options_types::aot_options::ExplainSet;
use bun_sema::messages::Category;
use bun_sema::util::SharedSort;
use bun_sema_driver::{self as driver, log_message};

use super::message::{NoteLabel, ReportMessage, is_json_report};
use super::source_texts::{ModuleLocator, SourceTexts};
use crate::diagnostics::new_driver_diagnostic;
use crate::engine::Position;

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum EntryLevel {
    Plain,
    Note,
    Warning,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct ReportNote {
    pub label: NoteLabel,
    pub text: Vec<u8>,
    pub position: Option<Position>,
}

#[derive(Clone, PartialEq, Eq, Debug)]
pub struct ReportEntry {
    pub kind: ExplainSet,
    pub level: EntryLevel,
    pub text: Vec<u8>,
    pub position: Option<Position>,
    pub notes: Vec<ReportNote>,
}

impl ReportEntry {
    pub fn line(kind: ExplainSet, text: Vec<u8>) -> ReportEntry {
        ReportEntry {
            level: EntryLevel::Plain,
            ..ReportEntry::at(kind, text, None)
        }
    }

    pub(crate) fn at(kind: ExplainSet, text: Vec<u8>, position: Option<Position>) -> ReportEntry {
        ReportEntry {
            kind,
            level: EntryLevel::Note,
            text,
            position,
            notes: Vec::new(),
        }
    }

    pub(super) fn add_note(&mut self, label: NoteLabel, text: Vec<u8>, position: Option<Position>) {
        self.notes.push(ReportNote {
            label,
            text,
            position,
        });
    }
}

/// JSON has the `\u202e` of the escaper, but not its `\x7f`.
fn printable_json(text: &[u8]) -> Vec<u8> {
    if strings::is_all_ascii(text) {
        return text.to_vec();
    }
    let parts = strings::split(text, b"\x7f").map(|it| escape_control_chars(it).to_string());
    parts.collect::<Vec<_>>().join("\x7f").into()
}

/// The name of a property or a function can be any string.
fn printable(text: &[u8], entry: &ReportEntry) -> Vec<u8> {
    match entry.level {
        _ if is_json_report(entry.kind) => printable_json(text),
        EntryLevel::Plain => escape_control_chars_multiline(text).to_string().into(),
        EntryLevel::Note | EntryLevel::Warning => escape_control_chars(text).to_string().into(),
    }
}

pub fn to_messages(texts: &SourceTexts, entries: &[ReportEntry]) -> Vec<ReportMessage> {
    let mut parts: Vec<(Vec<u8>, Option<Position>)> = Vec::new();
    for entry in entries {
        parts.push((printable(&entry.text, entry), entry.position));
        let notes = entry.notes.iter();
        parts.extend(notes.map(|note| (printable(&note.text, entry), note.position)));
    }
    let mut order: Vec<usize> = (0..parts.len()).collect();
    order.shared_sort_unstable_by_key(|&index| parts[index].1);

    let mut locator = ModuleLocator::new(texts);
    let mut located: Vec<Option<driver::Diagnostic>> = parts.iter().map(|_| None).collect();
    for index in order {
        let (text, position) = take(&mut parts[index]);
        let reported = new_driver_diagnostic(0, Category::Warning, text, &[]);
        located[index] = Some(match position {
            Some(position) => locator.locate(position, reported),
            None => reported,
        });
    }

    let mut located = located.into_iter().flatten();
    entries
        .iter()
        .map(|entry| {
            let mut reported = located.next().expect("every entry has a located text");
            reported.related = located.by_ref().take(entry.notes.len()).collect();
            let mut message = log_message(&reported).expect("a warning has a message");
            if entry.level != EntryLevel::Warning {
                message.kind = Kind::Note;
            }
            ReportMessage {
                kind: entry.kind,
                message,
                is_plain: entry.level == EntryLevel::Plain,
                note_labels: entry.notes.iter().map(|note| note.label).collect(),
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use bstr::BString;
    use bun_ast::Data;
    use bun_sema_standalone as _;

    use super::super::message::{has_line_label, is_message_report, write_lines, write_messages};
    use super::super::source_texts::ModuleSource;
    use super::*;
    use crate::ir::ids::{Id, ModuleId};
    use crate::report::message::LineFormat;

    const KINDS: [(ExplainSet, bool, bool, bool); 8] = [
        (ExplainSet::TEXT, false, true, false),
        (ExplainSet::JSON, true, false, false),
        (ExplainSet::CHECKS, false, true, false),
        (ExplainSet::CHECKS_JSON, true, false, false),
        (ExplainSet::RUNTIME_USE, false, false, true),
        (ExplainSet::ALLOCATIONS, false, false, true),
        (ExplainSet::FORMS, false, false, true),
        (ExplainSet::STATISTICS, false, false, false),
    ];

    fn texts() -> SourceTexts {
        SourceTexts::new(vec![Some(ModuleSource::new(
            b"/p/a.ts",
            b"first;\nsecond;\n",
        ))])
    }

    fn messages_of(entries: &[ReportEntry]) -> Vec<ReportMessage> {
        to_messages(&texts(), entries)
    }

    fn lines(entries: &[(ExplainSet, &str)], format: LineFormat) -> BString {
        let entries: Vec<ReportEntry> = entries
            .iter()
            .map(|&(kind, text)| ReportEntry::line(kind, text.as_bytes().to_vec()))
            .collect();
        let mut out = Vec::new();
        write_lines(&messages_of(&entries), format, &mut out);
        BString::from(out)
    }

    #[test]
    fn each_kind_prints_one_way() {
        for (kind, is_json, is_message, has_label) in KINDS {
            assert_eq!(is_json_report(kind), is_json, "{kind:?}");
            assert_eq!(is_message_report(kind), is_message, "{kind:?}");
            assert_eq!(has_line_label(kind), has_label, "{kind:?}");
        }
    }

    #[test]
    fn line_reports_have_label() {
        let entries = [
            (ExplainSet::ALLOCATIONS, "allocations: none"),
            (ExplainSet::STATISTICS, "TypesInterned 3"),
        ];
        assert_eq!(
            lines(&entries, LineFormat::Text),
            "aot: allocations: none\nTypesInterned 3\n"
        );
    }

    #[test]
    fn lines_are_filtered_by_format() {
        let entries = [
            (ExplainSet::TEXT, "heading"),
            (ExplainSet::JSON, r#"{"rank":1}"#),
            (ExplainSet::CHECKS_JSON, r#"{"aot":"type-check"}"#),
            (ExplainSet::FORMS, "1 function"),
        ];
        assert_eq!(lines(&entries, LineFormat::Text), "aot: 1 function\n");
        assert_eq!(
            lines(&entries, LineFormat::Json),
            "{\"rank\":1}\n{\"aot\":\"type-check\"}\n"
        );
        assert_eq!(lines(&[], LineFormat::Text), "");
    }

    fn at(offset: u32) -> Option<Position> {
        Some(Position {
            module: ModuleId::new(0),
            offset,
        })
    }

    fn warning() -> ReportEntry {
        let mut entry = ReportEntry {
            level: EntryLevel::Warning,
            ..ReportEntry::at(ExplainSet::TEXT, b"cause".to_vec(), at(7))
        };
        entry.add_note(NoteLabel::Note, b"entry".to_vec(), None);
        entry.add_note(NoteLabel::Slow, b"read".to_vec(), at(0));
        entry.add_note(NoteLabel::Also, b"line".to_vec(), None);
        entry.add_note(NoteLabel::Fix, b"change".to_vec(), None);
        entry.add_note(NoteLabel::Docs, b"link".to_vec(), None);
        entry
    }

    fn printed(entries: &[ReportEntry]) -> BString {
        let mut out = Vec::new();
        write_messages(&messages_of(entries), false, &mut out);
        BString::from(out)
    }

    #[test]
    fn entry_and_notes_carry_their_lines_of_compiled_text() {
        let messages = messages_of(&[warning()]);
        let message = &messages[0].message;
        let place = |data: &Data| {
            let location = data.location.as_ref()?;
            let text = BString::from(location.line_text.as_deref()?);
            Some((location.line, location.column, text))
        };
        assert_eq!(place(&message.data), Some((2, 1, "second;".into())));
        let notes: Vec<_> = message.notes.iter().map(place).collect();
        assert_eq!(
            notes,
            [None, Some((1, 1, "first;".into())), None, None, None]
        );
    }

    #[test]
    fn only_a_warning_is_of_that_kind() {
        let entries = [
            ReportEntry::line(ExplainSet::TEXT, b"a".to_vec()),
            ReportEntry::at(ExplainSet::TEXT, b"b".to_vec(), None),
            warning(),
        ];
        let messages = messages_of(&entries);
        let kinds: Vec<_> = (messages.iter())
            .map(|it| (it.message.kind.string(), it.is_plain))
            .collect();
        let (note, warn) = (Kind::Note.string(), Kind::Warn.string());
        assert_eq!(kinds, [(note, true), (note, false), (warn, false)]);
    }

    #[test]
    fn empty_lines_set_places_and_entries_apart() {
        let entries = [
            ReportEntry::line(ExplainSet::TEXT, b"heading".to_vec()),
            warning(),
            ReportEntry::at(ExplainSet::CHECKS, b"guard".to_vec(), at(0)),
            ReportEntry::line(ExplainSet::CHECKS, b"closing".to_vec()),
        ];
        let lines = [
            "heading",
            "",
            "2 | second;",
            "    ^",
            "warn: cause",
            "   at /p/a.ts:2:1",
            "",
            "note: entry",
            "",
            "1 | first;",
            "    ^",
            "slow: read",
            "   at /p/a.ts:1:1",
            "",
            "also: line",
            " fix: change",
            "docs: link",
            "",
            "",
            "1 | first;",
            "    ^",
            "note: guard",
            "   at /p/a.ts:1:1",
            "",
            "closing",
            "",
        ];
        assert_eq!(printed(&entries), lines.join("\n"));
    }

    #[test]
    fn entry_without_place_has_no_empty_line() {
        let mut entry = ReportEntry::at(ExplainSet::TEXT, b"cause".to_vec(), None);
        entry.add_note(NoteLabel::Fix, b"change".to_vec(), None);
        assert_eq!(printed(&[entry]), "note: cause\n fix: change\n");
    }

    #[test]
    fn text_controls_no_terminal() {
        let text = || Vec::from("a\n\x1b\u{9b}\u{202e}");
        let mut entry = ReportEntry::at(ExplainSet::TEXT, text(), None);
        entry.add_note(NoteLabel::Slow, text(), None);
        let lines = [
            r"note: a\n\x1b\u009b\u202e",
            r"slow: a\n\x1b\u009b\u202e",
            "",
            "",
            "a",
            r"\x1b\u009b\u202e",
            "",
        ];
        let closing = ReportEntry::line(ExplainSet::TEXT, text());
        assert_eq!(printed(&[entry, closing]), lines.join("\n"));
    }

    #[test]
    fn json_has_only_escapes_of_json() {
        let text = "{\"function\":\"ö\\n\x7f\u{9b}\u{202e}\"}";
        assert_eq!(
            lines(&[(ExplainSet::JSON, text)], LineFormat::Json),
            "{\"function\":\"ö\\n\x7f\\u009b\\u202e\"}\n"
        );
    }

    #[test]
    fn only_message_reports_are_printed_as_messages() {
        let entries = [
            ReportEntry::line(ExplainSet::TEXT, b"a".to_vec()),
            ReportEntry::line(ExplainSet::JSON, b"{}".to_vec()),
            ReportEntry::line(ExplainSet::ALLOCATIONS, b"b".to_vec()),
            ReportEntry::line(ExplainSet::CHECKS, b"c".to_vec()),
        ];
        assert_eq!(printed(&entries), "a\n\nc\n");
    }

    #[test]
    fn log_message_has_labels_in_its_texts() {
        let entries = [
            warning(),
            ReportEntry::at(ExplainSet::TEXT, b"cause".to_vec(), None),
            ReportEntry::line(ExplainSet::TEXT, b"heading".to_vec()),
            ReportEntry::at(ExplainSet::JSON, b"{}".to_vec(), None),
        ];
        let messages = messages_of(&entries).into_iter();
        let messages: Vec<_> = messages.map(ReportMessage::into_log_message).collect();
        let text_of = |data: &Data| BString::from(&data.text[..]);
        let headlines: Vec<_> = messages.iter().map(|it| text_of(&it.data)).collect();
        assert_eq!(headlines, ["warn: cause", "note: cause", "heading", "{}"]);
        assert_eq!(
            messages[0].notes.iter().map(text_of).collect::<Vec<_>>(),
            [
                "entry",
                "slow: read",
                "also: line",
                "fix: change",
                "docs: link"
            ]
        );
    }
}
