use bun_ast::{Data, Kind, Label, Msg};
use bun_core::fmt::VecWriter;
use bun_core::output::ansi::{CYAN, DIM, GREEN, YELLOW};
use bun_options_types::aot_options::ExplainSet;

const LINE_LABEL: &[u8] = b"aot: ";

/// What a line below the headline of an entry answers.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum NoteLabel {
    Note,
    Slow,
    Also,
    Fix,
    Docs,
}

impl NoteLabel {
    fn label(self) -> Label {
        let (word, color, text_color): (&[u8], _, _) = match self {
            NoteLabel::Note => return Kind::Note.label(),
            NoteLabel::Slow => (b"slow", YELLOW, ""),
            NoteLabel::Also => (b"also", YELLOW, ""),
            NoteLabel::Fix => (b" fix", GREEN, ""),
            NoteLabel::Docs => (b"docs", DIM, CYAN),
        };
        Label {
            word,
            color,
            text_color,
        }
    }
}

pub struct ReportMessage {
    pub kind: ExplainSet,
    pub message: Msg,
    /// A heading or a closing line goes without `warn:` or `note:`.
    pub is_plain: bool,
    /// One for each note of `message`.
    pub note_labels: Vec<NoteLabel>,
}

impl ReportMessage {
    /// A log of a build has one level and one kind of note, so a label becomes the start of the text.
    pub fn into_log_message(self) -> Msg {
        let prepend = |label: Label, data: &mut Data| {
            data.text = [label.word.trim_ascii_start(), b": ", &data.text]
                .concat()
                .into();
        };
        let mut message = self.message;
        if is_message_report(self.kind) && !self.is_plain {
            prepend(message.kind.label(), &mut message.data);
        }
        for (note, label) in message.notes.iter_mut().zip(self.note_labels) {
            if label != NoteLabel::Note {
                prepend(label.label(), note);
            }
        }
        message
    }
}

pub fn is_json_report(kind: ExplainSet) -> bool {
    kind.intersects(ExplainSet::JSON | ExplainSet::CHECKS_JSON)
}

pub fn is_message_report(kind: ExplainSet) -> bool {
    kind.intersects(ExplainSet::TEXT | ExplainSet::CHECKS)
}

pub(super) fn has_line_label(kind: ExplainSet) -> bool {
    kind.intersects(
        ExplainSet::RUNTIME_USE | ExplainSet::ALLOCATIONS | ExplainSet::SHARING | ExplainSet::FORMS,
    )
}

/// Which of the reports that are lines to write.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LineFormat {
    Text,
    Json,
}

pub fn write_lines<'m>(
    messages: impl IntoIterator<Item = &'m ReportMessage>,
    format: LineFormat,
    out: &mut Vec<u8>,
) {
    for ReportMessage { kind, message, .. } in messages {
        if is_message_report(*kind) || is_json_report(*kind) != (format == LineFormat::Json) {
            continue;
        }
        if has_line_label(*kind) {
            out.extend_from_slice(LINE_LABEL);
        }
        out.extend_from_slice(&message.data.text);
        out.push(b'\n');
    }
}

fn write_labeled(data: &Data, kind: Kind, label: Label, has_colors: bool, out: &mut Vec<u8>) {
    let to = &mut VecWriter(out);
    let _ = match has_colors {
        true => data.write_labeled::<true>(to, kind, label, false),
        false => data.write_labeled::<false>(to, kind, label, false),
    };
    out.push(b'\n');
}

/// An empty line follows whatever has a place in the code, and two follow an entry of several parts.
pub fn write_messages(messages: &[ReportMessage], has_colors: bool, out: &mut Vec<u8>) {
    let mut separator: &[u8] = b"";
    for report in messages.iter().filter(|it| is_message_report(it.kind)) {
        out.extend_from_slice(separator);
        let message = &report.message;
        if report.is_plain {
            out.extend_from_slice(&message.data.text);
            out.push(b'\n');
        } else {
            let (kind, label) = (message.kind, message.kind.label());
            write_labeled(&message.data, kind, label, has_colors, out);
        }
        let mut follows_place = message.data.location.is_some();
        for (note, label) in message.notes.iter().zip(&report.note_labels) {
            let has_place = note.location.is_some();
            if follows_place || has_place {
                out.push(b'\n');
            }
            write_labeled(note, Kind::Note, label.label(), has_colors, out);
            follows_place = has_place;
        }
        separator = match message.notes.is_empty() {
            true => b"\n",
            false => b"\n\n",
        };
    }
}
