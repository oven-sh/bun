//! Ratchet mode. A baseline file records the accepted finding count per
//! (lint, file); a run says nothing about a file that stays within its
//! count, so mordant can gate CI on a brownfield codebase from day one.
//!
//! A file that goes over shows every finding of that lint, not only the
//! overflow. The count does not say which findings it stands for, so there is
//! no telling the new one from the old ones: hiding the first ones in the file
//! hid a new finding written above them and showed an old one in its place.
//!
//! Regeneration: `MORDANT_BASELINE_WRITE=1 cargo mordant` emits nothing
//! and rewrites each compiled crate's section instead. Sections are keyed by
//! crate so parallel rustc processes never clobber another crate's entries;
//! the file itself is serialized with an exclusive file lock. A build script's
//! section is `<package> (build script)`.
//!
//! Counts, not spans: line numbers drift with every edit, so a per-file count
//! is the only key that survives normal development. Moving a finding between
//! files consumes allowance in one file and overflows in the other, which is
//! the desired ratchet behavior.
//!
//! Severity: with a baseline configured, the baseline decides what fails the
//! run, not the lint level. A finding of a file that is over its count is
//! printed as a plain warning through the session's diagnostic context rather
//! than as a lint, so `-D warnings`, `[lints] warnings = "deny"` and `--cap-lints`
//! cannot turn it into an error that stops the crate and hides every finding
//! after it. `#[allow]` and `#[expect]` are still read, at the same node the
//! lint path reads them. Each crate that goes over prints one summary line.
//! Under `cargo mordant`, each compilation also writes its count to a `.over`
//! file in `target/mordant/over_baseline_counts`. After the build
//! `cargo mordant` reads those counts, and when any crate is over it prints
//! one closing error, lists the crates in `target/mordant/over-baseline.txt`
//! and exits with status 101. Without a baseline nothing here applies and
//! findings are ordinary lints at their ordinary levels.
//!
//! Every diagnostic a mordant lint produces goes through one of the three
//! entry points here (`emit`, `emit_with_note`, `emit_hir_then`), so each
//! finding is weighed against the baseline exactly once.

use std::collections::BTreeMap;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use clippy_utils::diagnostics::span_lint_hir_and_then;
use rustc_errors::{Diag, DiagInner};
use rustc_hir::{CRATE_HIR_ID, HirId, OwnerId};
use rustc_lint::{LateContext, LateLintPass, Lint, LintContext};
use rustc_span::{FileName, Span};

use crate::baseline_file;

/// (lint, file relative to the workspace root): the unit the baseline counts.
type Key = (String, String);

/// What this process does with each finding; fixed for the whole run at
/// `setup`, since the environment variable that selects it cannot change
/// while rustc is running.
enum Mode {
    /// Stay silent about a key that stays within its recorded count, and
    /// print every finding of one that goes over, as warnings.
    Ratchet {
        recorded: HashMap<Key, usize>,
        /// Every finding of the crate so far, built and not printed. Whether
        /// a key is over is known once the crate is done, and then all of its
        /// findings are printed or none: `BaselineWriter` decides.
        held: Mutex<Vec<(Key, DiagInner)>>,
    },
    /// Emit nothing; collect every finding and rewrite this crate's section of
    /// the file at `path` from `BaselineWriter::check_crate_post`.
    Record {
        path: PathBuf,
        recorded: Mutex<Vec<Key>>,
    },
}

pub struct Baseline {
    root: PathBuf,
    mode: Mode,
}

static STATE: OnceLock<Option<Baseline>> = OnceLock::new();

fn state() -> Option<&'static Baseline> {
    STATE.get().and_then(Option::as_ref)
}

/// Called once from `register_lints`.
pub fn setup(file_name: &Option<String>) {
    let _ = STATE.set(file_name.as_ref().and_then(|f| init(f)));
}

static DISABLED: OnceLock<&[String]> = OnceLock::new();

/// A pass runs as long as one of its lints is not disabled.
pub fn disable(lints: &'static [String]) {
    let _ = DISABLED.set(lints);
}

/// The baseline named `file_name`, as this compilation finds it: `(the
/// directory it is in, its path)`.
pub fn locate(file_name: &str) -> Option<(PathBuf, PathBuf)> {
    let manifest_dir = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR")?);
    baseline_file::find(&manifest_dir, file_name, baseline_file::write_mode())
}

fn init(file_name: &str) -> Option<Baseline> {
    let record = baseline_file::write_mode();
    let (root, path) = locate(file_name)?;
    let mode = if record {
        Mode::Record {
            path,
            recorded: Mutex::new(Vec::new()),
        }
    } else {
        Mode::Ratchet {
            recorded: baseline_file::recorded(&path),
            held: Mutex::new(Vec::new()),
        }
    };
    Some(Baseline { root, mode })
}

fn rel_file(cx: &LateContext<'_>, b: &Baseline, span: Span) -> Option<String> {
    let FileName::Real(real) = cx.tcx.sess.source_map().span_to_filename(span) else {
        return None;
    };
    Some(baseline_file::relative(&b.root, real.local_path()?))
}

/// What the baseline decided about one finding.
enum Verdict {
    /// No baseline governs it: an ordinary lint at its ordinary level.
    Lint,
    /// Allowed or expected at its node, or recorded in write mode: nothing
    /// is printed.
    Silent,
    /// Held to the baseline: built now, and printed when the crate is done
    /// if its key turns out to be over, as a warning no lint level can raise.
    Held(Held),
}

struct Held {
    key: Key,
    recorded: usize,
    held: &'static Mutex<Vec<(Key, DiagInner)>>,
}

impl Held {
    fn keep(
        self,
        cx: &LateContext<'_>,
        span: Span,
        msg: String,
        decorate: impl FnOnce(&mut Diag<'_>),
    ) {
        let mut diag = cx.tcx.dcx().struct_span_warn(span, msg);
        decorate(&mut diag);
        diag.note(format!(
            "`{}` over the mordant baseline ({} recorded for {})",
            self.key.0, self.recorded, self.key.1,
        ));
        // A `Diag` borrows the session and has to be emitted or cancelled;
        // what it holds is owned and can wait.
        let inner = DiagInner::clone(&diag);
        diag.cancel();
        self.held.lock().unwrap().push((self.key, inner));
    }
}

/// Weighs one finding against the baseline; each finding must pass through
/// here exactly once, since it counts. `hir_id` is the node the lint path
/// would read the level at, so the baseline honours exactly the `#[allow]` /
/// `#[expect]` the lint would have: a finding allowed there prints nothing
/// without a baseline, so it is neither recorded nor counted with one, and
/// an expectation there is fulfilled whatever the count says, as the lint did
/// fire under it.
fn weigh(cx: &LateContext<'_>, lint: &'static Lint, span: Span, hir_id: HirId) -> Verdict {
    if (DISABLED.get()).is_some_and(|it| it.contains(&lint.name_lower())) {
        return Verdict::Silent;
    }
    let Some(b) = state() else {
        return Verdict::Lint;
    };
    let Some(file) = rel_file(cx, b, span) else {
        return Verdict::Lint;
    };
    let spec = cx.tcx.lint_level_spec_at_node(lint, hir_id);
    if let Some(expectation) = spec.lint_id() {
        cx.fulfill_expectation(expectation);
    }
    if spec.is_allow() || spec.is_expect() || span.in_external_macro(cx.tcx.sess.source_map()) {
        return Verdict::Silent;
    }
    let key = (lint.name_lower(), file);
    match &b.mode {
        Mode::Record { recorded, .. } => {
            recorded.lock().unwrap().push(key);
            Verdict::Silent
        }
        Mode::Ratchet { recorded, held, .. } => Verdict::Held(Held {
            recorded: recorded.get(&key).copied().unwrap_or(0),
            key,
            held,
        }),
    }
}

/// `a`, `a and b`, `a, b and c`, with `conj` as the last separator.
pub fn join(items: &[String], conj: &str) -> String {
    match items {
        [] => String::new(),
        [one] => one.clone(),
        [head @ .., last] => format!("{} {conj} {last}", head.join(", ")),
    }
}

/// Every mordant lint reports through here so the ratchet sees all of them.
pub fn emit(
    cx: &LateContext<'_>,
    lint: &'static Lint,
    span: Span,
    msg: impl Into<String>,
    help: impl Into<String>,
) {
    let help: String = help.into();
    emit_hir_then(cx, lint, level_node(cx, span), span, msg, |diag| {
        diag.help(help);
    });
}

/// `emit` with a secondary span: the finding is at `span`, the evidence for
/// it (the check, the other acquisition) is at `note_span`.
pub fn emit_with_note(
    cx: &LateContext<'_>,
    lint: &'static Lint,
    span: Span,
    msg: impl Into<String>,
    note_span: Span,
    note: impl Into<String>,
    help: impl Into<String>,
) {
    let (note, help): (String, String) = (note.into(), help.into());
    emit_hir_then(cx, lint, level_node(cx, span), span, msg, |diag| {
        diag.span_note(note_span, note);
        diag.help(help);
    });
}

/// The node whose `#[allow]` and `#[expect]` apply to a finding at `span`.
/// A lint that reports after the whole crate is checked is at the crate
/// root, where only a crate-level attribute is seen. Then the node is the
/// smallest one whose source contains `span`, so an attribute on the item,
/// field or statement around the finding applies.
pub(crate) fn level_node(cx: &LateContext<'_>, span: Span) -> HirId {
    let last = cx.last_node_with_lint_attrs;
    if last != CRATE_HIR_ID {
        return last;
    }
    let tcx = cx.tcx;
    static OWNERS: OnceLock<Vec<(Span, OwnerId)>> = OnceLock::new();
    let owners = OWNERS.get_or_init(|| {
        tcx.hir_crate_items(())
            .owners()
            .map(|o| (tcx.hir_span_with_body(HirId::make_owner(o.def_id)), o))
            .collect()
    });
    let mut best: Option<(Span, OwnerId)> = None;
    for &(s, owner) in owners {
        if s.contains(span) && best.is_none_or(|(b, _)| b.contains(s)) {
            best = Some((s, owner));
        }
    }
    let Some((mut found_span, owner)) = best else {
        return CRATE_HIR_ID;
    };
    let mut found = HirId::make_owner(owner.def_id);
    for local_id in tcx.hir_owner_nodes(owner).nodes.indices() {
        let id = HirId { owner, local_id };
        let s = tcx.hir_span(id);
        if s.contains(span) && found_span.contains(s) {
            (found, found_span) = (id, s);
        }
    }
    found
}

/// `emit` for a finding whose lint level is read at `hir_id` rather than at
/// the enclosing item, so an `#[allow]` on that node alone (a match arm, say)
/// is honored; `decorate` attaches the suggestion or help.
pub fn emit_hir_then(
    cx: &LateContext<'_>,
    lint: &'static Lint,
    hir_id: HirId,
    span: Span,
    msg: impl Into<String>,
    decorate: impl FnOnce(&mut Diag<'_>),
) {
    let decorate: Box<dyn FnOnce(&mut Diag<'_>) + '_> = Box::new(decorate);
    match weigh(cx, lint, span, hir_id) {
        Verdict::Silent => {}
        Verdict::Lint => span_lint_hir_and_then(cx, lint, hir_id, span, msg.into(), decorate),
        Verdict::Held(held) => held.keep(cx, span, msg.into(), decorate),
    }
}

/// The crate name cargo gives every build script.
pub const BUILD_SCRIPT_CRATE: &str = "build_script_build";

/// The baseline section name for this compilation: the crate, with the bin
/// target appended, since one crate name can cover a lib and several bins.
/// A build script is named by its package, since every build script is the
/// same crate name.
pub fn section_name(cx: &LateContext<'_>) -> String {
    let name = cx
        .tcx
        .crate_name(rustc_hir::def_id::LOCAL_CRATE)
        .to_string();
    if name == BUILD_SCRIPT_CRATE {
        let package = std::env::var("CARGO_PKG_NAME").unwrap_or(name);
        return format!("{package} (build script)");
    }
    match std::env::var_os("CARGO_BIN_NAME") {
        Some(bin) => format!("{name} (bin {})", bin.to_string_lossy()),
        None => name,
    }
}

// Registered last, and in a test build too: flushes write-mode recordings
// for this crate into the baseline file, replacing only this crate's
// section, or in ratchet mode prints the crate's over-baseline summary. When
// the compilation runs under `cargo mordant`, which sets
// `MORDANT_UNUSED_PUB_FACTS`, it also writes the unit's `.over` file, in
// every mode. It declares no lint of its own; rustc always runs a lintless
// pass, so nothing can `allow` it away.
rustc_lint::declare_lint_pass!(BaselineWriter => []);

impl<'tcx> LateLintPass<'tcx> for BaselineWriter {
    fn check_crate_post(&mut self, cx: &LateContext<'tcx>) {
        let mut counts = BTreeMap::new();
        let over = match state() {
            Some(Baseline {
                mode: Mode::Ratchet { recorded, held },
                ..
            }) => {
                let held = std::mem::take(&mut *held.lock().unwrap());
                for ((lint, file), _) in &held {
                    *counts.entry(baseline_file::entry(lint, file)).or_default() += 1;
                }
                print_over(cx, recorded, held)
            }
            // A test build runs no lint that records, so it leaves the
            // section to the crate's own build.
            Some(Baseline {
                mode: Mode::Record { path, recorded },
                ..
            }) if !cx.tcx.sess.is_test_crate() => {
                write_section(cx, path, recorded);
                0
            }
            _ => 0,
        };
        summarize(cx, over, counts);
    }
}

/// Prints every finding of each key that has more of them than the baseline
/// records, a file's findings from its top down, then one line per such key
/// with the two counts. How many findings are over, all keys together.
fn print_over(
    cx: &LateContext<'_>,
    recorded: &HashMap<Key, usize>,
    mut held: Vec<(Key, DiagInner)>,
) -> usize {
    // By position: a lint that reports when the crate is done finds things
    // in an order of its own.
    held.sort_by_key(|(_, diag)| diag.span.primary_span().map(|s| s.lo()));
    let mut found: Vec<(Key, usize)> = Vec::new();
    for (key, _) in &held {
        match found.iter_mut().find(|(k, _)| k == key) {
            Some((_, n)) => *n += 1,
            None => found.push((key.clone(), 1)),
        }
    }
    let allowed = |key: &Key| recorded.get(key).copied().unwrap_or(0);
    found.retain(|(key, n)| *n > allowed(key));
    for (key, diag) in held {
        if found.iter().any(|(k, _)| *k == key) {
            cx.tcx.dcx().emit_diagnostic(diag);
        }
    }
    for (key, n) in &found {
        cx.tcx.dcx().warn(baseline_file::over_message(
            &key.0,
            &key.1,
            *n,
            allowed(key),
        ));
    }
    found.iter().map(|(key, n)| n - allowed(key)).sum()
}

/// One line for the reader when `over` is not 0, and under `cargo mordant`
/// this unit's `.over` file, which `cargo mordant` reads whether cargo
/// compiled the unit again or not. It is empty when `over` is 0. The `.found` file has all `counts`.
fn summarize(cx: &LateContext<'_>, over: usize, counts: BTreeMap<String, u64>) {
    let name = section_name(cx);
    if let Some((dir, unit)) = crate::unused_pub::this_unit(cx) {
        let count = (over > 0).then_some((name.as_str(), over));
        let result = crate::unused_pub::records::write_over(&unit.over(&dir), count);
        crate::unused_pub::written(cx, result);
        let section = name.clone();
        let found = crate::unused_pub::records::Found { section, counts };
        crate::unused_pub::written(cx, found.write(&unit.found(&dir)));
    }
    if over == 0 {
        return;
    }
    cx.tcx.dcx().warn(format!(
        "mordant: {over} finding(s) over the baseline in {name}"
    ));
}

fn write_section(cx: &LateContext<'_>, path: &Path, recorded: &Mutex<Vec<Key>>) {
    let recorded: Vec<Key> = std::mem::take(&mut *recorded.lock().unwrap());
    let mut section: BTreeMap<String, u64> = BTreeMap::new();
    for (lint, file) in recorded {
        *section
            .entry(baseline_file::entry(&lint, &file))
            .or_default() += 1;
    }
    let name = section_name(cx);
    let is_alone = crate::facts::file_of_facts(cx).is_none();
    let is_ours = |lint: &str| is_alone && mordant_world::LINTS.iter().any(|it| it.name == lint);
    baseline_file::update(path, |doc| {
        // The entries that are `cargo mordant`'s to write, once the run is built.
        let theirs: BTreeMap<String, u64> = doc
            .get(&name)
            .into_iter()
            .flatten()
            .filter(|(key, _)| {
                let lint = baseline_file::lint_of(key);
                baseline_file::workspace_lints().any(|it| it == lint) && !is_ours(lint)
            })
            .map(|(key, n)| (key.clone(), *n))
            .collect();
        section.extend(theirs);
        if section.is_empty() {
            doc.remove(&name);
        } else {
            doc.insert(name, section);
        }
    });
}
