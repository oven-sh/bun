use std::borrow::Cow;

use bun_ast::{Data, Kind, Log, Msg};
use bun_sema::check::aot::{Effect, FileOrigin, effect_of};
use bun_sema::program::Files;
use bun_sema::util::SharedSort;
use bun_sema_driver::{self as driver, log_message};
use rustc_hash::{FxHashMap, FxHashSet};

use super::{
    COMPILER_DIAGNOSTIC_CLASS, Diagnostic, DiagnosticBuffer, Diagnostics, Entry, InternalError,
    LoadMessages, ProgramView, Refusal, Severity, Span, SpanLocator, new_driver_diagnostic,
};
use crate::diagnostic_codes::Code;
use crate::statistics::Stage;

const MAX_PRINTED_SOURCE_BYTES: usize = 80;
pub(super) const BUG_REPORT_REQUEST: &[u8] =
    b"This is a bug in Bun. Please report it at https://github.com/oven-sh/bun/issues";

impl Entry {
    pub(super) fn new(code: u32, message: Msg) -> Entry {
        let (file, line, column) = match &message.data.location {
            Some(location) => (
                location.file.to_vec(),
                i64::from(location.line),
                i64::from(location.column),
            ),
            None => (Vec::new(), 0, 0),
        };
        let is_closing_note = message.kind == Kind::Note && message.data.location.is_none();
        let text = message.data.text.to_vec();
        Entry {
            key: (is_closing_note, file, line, column, code, text),
            message,
            module_not_found: None,
        }
    }
}

impl Diagnostics {
    pub(crate) fn new() -> Diagnostics {
        Diagnostics {
            entries: Vec::new(),
            internal_errors: Vec::new(),
            error_count: 0,
            missing_at_load: FxHashSet::default(),
            int32_flows: FxHashMap::default(),
            ignore_comments: Vec::new(),
            withheld: Vec::new(),
            has_run_to_end: false,
            should_list_silenced: false,
        }
    }

    pub(crate) fn has_errors(&self) -> bool {
        self.error_count > 0 || self.has_internal_errors()
    }

    pub(crate) fn has_internal_errors(&self) -> bool {
        !self.internal_errors.is_empty()
    }

    pub(super) fn add_message(&mut self, code: u32, message: Msg) {
        if message.kind == Kind::Err {
            self.error_count += 1;
        }
        self.entries.push(Entry::new(code, message));
    }

    pub(crate) fn add(&mut self, view: Option<ProgramView<'_, '_>>, diagnostic: Diagnostic) {
        let mut locator = view.map(SpanLocator::new);
        self.add_with_locator(locator.as_mut(), diagnostic);
    }

    /// Renders a warning as `add` would, for a caller that may emit it later.
    pub(crate) fn render(view: ProgramView<'_, '_>, warning: Diagnostic) -> Option<Msg> {
        let mut kept = Diagnostics::new();
        kept.add(Some(view), warning);
        kept.entries.pop().map(|entry| entry.message)
    }

    #[allow(clippy::needless_pass_by_value)]
    pub(super) fn add_with_locator(
        &mut self,
        mut locator: Option<&mut SpanLocator<'_, '_>>,
        diagnostic: Diagnostic,
    ) {
        let code = diagnostic.code;
        // The program has no place for a warning about a string that it evaluates.
        if let (Some(locator), Some(span)) = (locator.as_deref(), diagnostic.span)
            && diagnostic.severity != Severity::Error
            && let hir = locator.view().files().hir(span.file)
            && (hir.is_in_known_evaluation(span.start) || hir.is_in_copied_factory(span.start))
        {
            return;
        }
        let origin = match (locator.as_deref(), diagnostic.span) {
            (Some(locator), Some(span)) => locator.view().origin(span.file),
            (None, Some(_)) | (Some(_) | None, None) => FileOrigin::NoFile,
        };
        let effect = effect_of(
            origin,
            COMPILER_DIAGNOSTIC_CLASS,
            diagnostic.severity.category(),
        );
        match effect {
            Effect::StopsBuild | Effect::Warns | Effect::WithdrawsTrust => {
                let message = to_message(locator, &diagnostic);
                self.add_message(code.number(), message);
            }
            Effect::Dropped => {}
            Effect::InternalError => {
                let located = to_driver_diagnostic(locator.as_deref_mut(), &diagnostic);
                let (mut shown_path, mut source) = (None, Vec::new());
                if let (Some(locator), Some(span)) = (locator, diagnostic.span) {
                    let view = locator.view();
                    shown_path = Some(view.sources.module_paths(span.file).display_path.to_vec());
                    source = printed_source_text(view.files(), span).to_vec();
                }
                self.add_internal_error(InternalError::Diagnostic {
                    stage: Stage::Lower,
                    diagnostic: Box::new(located),
                    shown_path,
                    source,
                });
            }
        }
    }

    pub(crate) fn add_buffer(&mut self, view: ProgramView<'_, '_>, buffer: DiagnosticBuffer) {
        let mut locator = SpanLocator::new(view);
        for diagnostic in buffer.diagnostics {
            self.add_with_locator(Some(&mut locator), diagnostic);
        }
        for flow in buffer.int32_flows {
            let path = view.sources.diagnostic_path(flow.file).to_vec();
            self.int32_flows
                .entry((path, flow.position))
                .or_insert(flow);
        }
    }

    pub(crate) fn add_internal_error(&mut self, error: InternalError) {
        self.internal_errors.push(error);
    }

    pub(crate) fn add_load_messages(&mut self, messages: &LoadMessages) {
        let lists = std::mem::take(&mut *messages.lists.lock());
        for message in lists.log.msgs.take() {
            self.add_message(0, message);
        }
        self.internal_errors.extend(lists.internal_errors);
    }

    fn drop_invalid_patterns_beside_other_errors(&mut self) {
        let invalid_pattern = Code::InvalidRegExp.number();
        let is_invalid_pattern = |entry: &Entry| entry.key.4 == invalid_pattern;
        if !self.entries.iter().any(is_invalid_pattern) {
            return;
        }
        let others = (self.entries.iter())
            .filter(|entry| entry.message.kind == Kind::Err && !is_invalid_pattern(entry));
        let lines: FxHashSet<(Vec<u8>, i64)> = others
            .map(|entry| (entry.key.1.clone(), entry.key.2))
            .collect();
        self.entries.retain(|entry| {
            let (_, file, line, ..) = &entry.key;
            !is_invalid_pattern(entry) || !lines.contains(&(file.clone(), *line))
        });
    }

    fn drop_second_error_of_import(&mut self) {
        let missing = std::mem::take(&mut self.missing_at_load);
        self.entries.retain(|entry| {
            let module = entry.module_not_found.clone();
            entry.message.kind != Kind::Warn
                || !module.is_some_and(|it| missing.contains(&(entry.key.1.clone(), it)))
        });
    }

    pub(crate) fn write_to(mut self, log: &mut Log) {
        self.drop_invalid_patterns_beside_other_errors();
        self.drop_second_error_of_import();
        self.apply_ignore_comments();
        self.entries.shared_sort_by(|a, b| a.key.cmp(&b.key));
        self.entries
            .dedup_by(|next, previous| next.key == previous.key);
        for entry in self.entries {
            write_message(log, entry.message);
        }
        write_internal_errors(log, &self.internal_errors);
    }
}

fn is_found_at_load(diagnostic: &Diagnostic) -> bool {
    diagnostic.severity == Severity::Error
        && matches!(
            diagnostic.code,
            Code::ExportNotFound
                | Code::AmbiguousExport
                | Code::InvalidRegExp
                | Code::InvalidRegExpFlags
                | Code::ImportStatementInCommonJs
                | Code::MacroInExportStar
                | Code::MacroInExportFrom
                | Code::UnknownBundleExport
                | Code::FeatureArgumentCount
                | Code::FeatureArgumentNotString
                | Code::FeatureFlagNotAscii
                | Code::FeatureOutsideCondition
                | Code::FeatureImportedTwice
                | Code::NestedTooDeeply
        )
}

impl DiagnosticBuffer {
    pub(crate) fn take_errors_found_at_load(
        &mut self,
        view: ProgramView<'_, '_>,
    ) -> Option<Refusal> {
        let found = self.diagnostics.iter().filter(|it| is_found_at_load(it));
        let first = found.min_by_key(|diagnostic| diagnostic.span)?;
        let located = to_driver_diagnostic(Some(&mut SpanLocator::new(view)), first);
        let refusal = Refusal::Compiler {
            code: first.code,
            arguments: first.arguments.clone(),
            at: first.span.map(|_| (located.line, located.column)),
        };
        self.diagnostics.retain(|it| !is_found_at_load(it));
        Some(refusal)
    }
}

pub fn log_diagnostic(log: &Log, code: Code, arguments: &[&[u8]]) {
    let diagnostic = Diagnostic::new(code, None, arguments);
    write_message(log, to_message(None, &diagnostic));
}

pub(super) fn write_message(log: &Log, message: Msg) {
    match message.kind {
        Kind::Err => log.errors.update(|n| n + 1),
        Kind::Warn => log.warnings.update(|n| n + 1),
        Kind::Note | Kind::Debug | Kind::Verbose => {}
    }
    log.add_msg(message);
}

fn write_internal_errors(log: &mut Log, errors: &[InternalError]) {
    let mut shown: Vec<_> = errors.iter().map(|it| (it.stage(), it.message())).collect();
    shown.shared_sort();
    shown.dedup();
    let count = shown.len();
    for (index, (stage, message)) in shown.iter().enumerate() {
        let text = [
            b"internal compiler error (".as_slice(),
            stage.name().as_bytes(),
            b"): ",
            message.as_slice(),
        ]
        .concat();
        let notes: Box<[Data]> = if index + 1 == count {
            Box::new([data_without_location(Cow::Borrowed(BUG_REPORT_REQUEST))])
        } else {
            Box::new([])
        };
        write_message(
            log,
            Msg {
                kind: Kind::Err,
                data: data_without_location(Cow::Owned(text)),
                notes,
                ..Default::default()
            },
        );
    }
}

fn data_without_location(text: Cow<'static, [u8]>) -> Data {
    Data {
        text,
        location: None,
    }
}

pub(super) fn append_location(message: &mut Vec<u8>, path: &[u8], line: u32, column: u32) {
    message.extend_from_slice(b" at ");
    message.extend_from_slice(path);
    message.extend_from_slice(format!(":{line}:{column}").as_bytes());
}

fn printed_source_text<'a>(files: &'a Files<'_>, span: Span) -> &'a [u8] {
    let text = &files.hir(span.file).text[..];
    let end = (span.end as usize).min(span.start as usize + MAX_PRINTED_SOURCE_BYTES);
    text.get(span.start as usize..end).unwrap_or_default()
}

pub(super) fn to_driver_diagnostic(
    locator: Option<&mut SpanLocator<'_, '_>>,
    diagnostic: &Diagnostic,
) -> driver::Diagnostic {
    let code = diagnostic.code;
    let number = code.number();
    let category = diagnostic.severity.category();
    let text = code.message(&diagnostic.arguments);
    let reported = new_driver_diagnostic(number, category, text, &diagnostic.arguments);
    match (locator, diagnostic.span) {
        (Some(locator), Some(span)) => locator.locate(span, reported),
        (None, Some(_)) => {
            debug_assert!(false, "a diagnostic with a span needs a ProgramView");
            reported
        }
        (Some(_) | None, None) => reported,
    }
}

pub(super) fn to_log_message(reported: &driver::Diagnostic, severity: Severity) -> Msg {
    let mut message = log_message(reported).expect("neither a suggestion nor a message");
    if severity == Severity::Note {
        message.kind = Kind::Note;
    }
    message
}

fn to_message(mut locator: Option<&mut SpanLocator<'_, '_>>, diagnostic: &Diagnostic) -> Msg {
    let mut reported = to_driver_diagnostic(locator.as_deref_mut(), diagnostic);
    let related = diagnostic.related.iter();
    reported.related = related
        .map(|related| to_driver_diagnostic(locator.as_deref_mut(), related))
        .collect();
    to_log_message(&reported, diagnostic.severity)
}
