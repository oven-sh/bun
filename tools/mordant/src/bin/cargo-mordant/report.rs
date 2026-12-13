//! Prints the findings that are decided once cargo has built the whole run. No one compilation
//! saw the whole run, so this prints them, as rustc would have: rendered for a person, or as
//! cargo's JSON messages, held to the baseline when one is configured.
//!
//! Each member is held to the baseline file its own compilation finds, so a
//! member's findings count against the same file as its other lints.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use serde_json::Value as Json;

use crate::Output;
use crate::baseline_file;
use crate::over_baseline;
use crate::printer::{Located, Printer, Severity, join};
use crate::records::{Note, Unit};
use crate::stale_baseline;

/// A unit of the run, as cargo's artifact message named it.
pub(crate) struct RunUnit {
    pub(crate) unit: Unit,
    pub(crate) package_id: String,
    pub(crate) manifest_path: String,
    pub(crate) target: Json,
}

pub(crate) struct Finding<'a> {
    pub(crate) lint: &'static str,
    pub(crate) message: String,
    pub(crate) file: String,
    pub(crate) lo: u32,
    pub(crate) hi: u32,
    pub(crate) help: String,
    pub(crate) severity: Severity,
    pub(crate) notes: Vec<Note>,
    /// Where the severity comes from.
    pub(crate) level_notes: Vec<Note>,
    /// The baseline section of the compilation that defined the item.
    pub(crate) section: String,
    pub(crate) unit: &'a RunUnit,
}

/// One analysis of the run's records.
pub(crate) struct Analysis<'a> {
    /// As a message names it.
    pub(crate) name: &'a str,
    /// The lints whose baseline entries it decides.
    pub(crate) lints: &'a [&'a str],
    /// Whether code that several crates compile has its findings once, not once for each crate.
    pub(crate) merges_crates: bool,
    pub(crate) records: Records<'a>,
}

/// What the run's records say.
pub(crate) enum Records<'a> {
    /// These units left no record, and judging without one would miss what
    /// they do.
    Missing(Vec<&'a Path>),
    Judged {
        found: Vec<Finding<'a>>,
        /// The section of every unit that defines items, with findings or
        /// not, with the manifest path of its member: the ones whose
        /// baseline entries this run decides.
        sections: BTreeSet<(&'a str, String)>,
    },
}

/// What one baseline file holds this run to: the findings of the members
/// that use it, and the sections of those members.
struct Governed<'a> {
    /// The directory the baseline file is in, which its file names start from.
    dir: &'a Path,
    sections: BTreeSet<&'a str>,
    findings: Vec<&'a Finding<'a>>,
}

/// `baseline` is the file name the configuration gives, if it gives one.
/// Whether any finding was an error, and a line for `over-baseline.txt` for
/// each section whose findings are over its baseline count.
pub(crate) fn report(
    root: &Path,
    facts: &Path,
    units: &[RunUnit],
    analysis: Analysis<'_>,
    (output, styled): (&Output, bool),
    baseline: Option<&str>,
    counts: &mut stale_baseline::Counts,
) -> (bool, Vec<over_baseline::OverBaselineLine>) {
    let mut printer = Printer::new(root, output, styled, units.first());
    let (found, sections) = match analysis.records {
        Records::Missing(units) => {
            // Cargo can build one target more than once in a run.
            let mut named: Vec<String> = Vec::new();
            for src in units {
                let name = format!("`{}`", src.strip_prefix(root).unwrap_or(src).display());
                if !named.contains(&name) {
                    named.push(name);
                }
            }
            // An error: a run that judged nothing must not pass for a run
            // that found nothing, least of all where `over-baseline.txt`
            // staying empty is what CI tests.
            printer.plain(
                Severity::Error,
                format!(
                    "mordant: {} did not judge the workspace: {} left no record of \
                     what it uses; remove `{}`, which holds those records and the build `cargo \
                     mordant` reuses, then run again",
                    analysis.name,
                    join(&named),
                    facts.parent().unwrap_or(facts).display(),
                ),
            );
            return (true, Vec::new());
        }
        Records::Judged { found, sections } => (found, sections),
    };
    let record = baseline_file::write_mode();
    let locations: HashMap<&str, Option<(PathBuf, PathBuf)>> = units
        .iter()
        .map(|unit| {
            (
                unit.manifest_path.as_str(),
                baseline_of(unit, baseline, record),
            )
        })
        .collect();
    let mut governed: BTreeMap<&Path, Governed<'_>> = BTreeMap::new();
    for (manifest, section) in &sections {
        if let Some((dir, path)) = &locations[manifest] {
            governed
                .entry(path)
                .or_insert_with(|| Governed::new(dir))
                .sections
                .insert(section);
        }
    }
    for finding in &found {
        match &locations[finding.unit.manifest_path.as_str()] {
            Some((dir, path)) => governed
                .entry(path)
                .or_insert_with(|| Governed::new(dir))
                .findings
                .push(finding),
            // No baseline file governs it: an ordinary lint.
            None => show(&mut printer, finding, finding.severity, None),
        }
    }
    if record {
        for (path, group) in &governed {
            write(path, group, analysis.lints, analysis.merges_crates);
        }
        return (printer.tally(analysis.name), Vec::new());
    }
    let mut over: BTreeMap<String, usize> = BTreeMap::new();
    for (path, group) in &governed {
        hold(&mut printer, path, group, &mut over);
        for finding in &group.findings {
            let entry = baseline_file::entry(finding.lint, &group.file(finding));
            *counts.of(path, &finding.section, entry) += 1;
        }
    }
    let mut lines = Vec::new();
    for (section, n) in over {
        let line = over_baseline::OverBaselineLine::new(&section, n);
        printer.plain(Severity::Warning, line.summary());
        lines.push(line);
    }
    (printer.tally(analysis.name), lines)
}

impl<'a> Governed<'a> {
    fn new(dir: &'a Path) -> Self {
        Governed {
            dir,
            sections: BTreeSet::new(),
            findings: Vec::new(),
        }
    }

    /// A finding's file as the baseline file names it.
    fn file(&self, finding: &Finding<'_>) -> String {
        baseline_file::relative(self.dir, Path::new(&finding.file))
    }
}

/// The baseline file `unit`'s own compilation finds, as `(the directory it
/// is in, its path)`.
fn baseline_of(unit: &RunUnit, name: Option<&str>, record: bool) -> Option<(PathBuf, PathBuf)> {
    baseline_file::find(Path::new(&unit.manifest_path).parent()?, name?, record)
}

/// Holds the findings one baseline file governs to its counts. A file over
/// its count shows every finding, as `baseline::print_over` does: the count
/// does not say which of them is the new one. `over` counts the findings past
/// the count for each section.
fn hold(
    printer: &mut Printer<'_>,
    path: &Path,
    group: &Governed<'_>,
    over: &mut BTreeMap<String, usize>,
) {
    let recorded = baseline_file::recorded(path);
    let keys: Vec<(String, String)> = (group.findings.iter())
        .map(|f| (f.lint.to_string(), group.file(f)))
        .collect();
    let allowed = |key| recorded.get(key).copied().unwrap_or(0);
    let mut found: HashMap<&(String, String), usize> = HashMap::new();
    for key in &keys {
        *found.entry(key).or_default() += 1;
    }
    let mut seen: HashMap<&(String, String), usize> = HashMap::new();
    let mut shown = Vec::new();
    for (finding, key) in group.findings.iter().zip(&keys) {
        let limit = allowed(key);
        if found[key] <= limit {
            continue;
        }
        let n = seen.entry(key).or_default();
        *n += 1;
        // The ones past the count are the crate's to answer for in
        // `over-baseline.txt`; a file two targets of a package share has
        // findings under two sections.
        if *n > limit {
            *over.entry(finding.section.clone()).or_default() += 1;
        }
        if *n == 1 {
            shown.push(key);
        }
        let (lint, file) = key;
        let note = format!("`{lint}` over the mordant baseline ({limit} recorded for {file})");
        show(printer, finding, Severity::Warning, Some(note));
    }
    for key in shown {
        printer.plain(
            Severity::Warning,
            baseline_file::over_message(&key.0, &key.1, found[key], allowed(key)),
        );
    }
}

/// Prints one finding. `over` is the baseline's note, for a finding printed
/// because it goes over the recorded count, which no level can raise.
fn show(
    printer: &mut Printer<'_>,
    finding: &Finding<'_>,
    severity: Severity,
    over: Option<String>,
) {
    // Over the baseline, it is the baseline's warning, not the lint.
    let (code, last) = match over {
        Some(message) => (
            None,
            vec![Note {
                help: false,
                message,
                at: None,
            }],
        ),
        None => (Some(finding.lint), finding.level_notes.clone()),
    };
    let notes: Vec<Note> = finding.notes.iter().cloned().chain(last).collect();
    let located = Located {
        message: finding.message.clone(),
        file: &finding.file,
        lo: finding.lo,
        hi: finding.hi,
        code,
        help: &finding.help,
        notes: &notes,
        unit: finding.unit,
    };
    printer.finding(located, severity);
}

/// Rewrites the entries of `lints` in the sections this run judged, and
/// leaves every other entry as the compilations wrote it.
fn write(path: &Path, group: &Governed<'_>, lints: &[&str], merges_crates: bool) {
    baseline_file::update(path, |doc| {
        for section in &group.sections {
            if let Some(entries) = doc.get_mut(*section) {
                entries.retain(|key, _| !lints.contains(&baseline_file::lint_of(key)));
            }
        }
        let mut elsewhere: HashMap<String, u64> = HashMap::new();
        for (key, n) in doc.values().flatten().filter(|_| merges_crates) {
            *elsewhere.entry(key.clone()).or_default() += n;
        }
        let is_judged = |it: &&&Finding<'_>| group.sections.contains(it.section.as_str());
        for finding in group.findings.iter().filter(is_judged) {
            let key = baseline_file::entry(finding.lint, &group.file(finding));
            match elsewhere.get_mut(&key) {
                Some(n) if *n > 0 => *n -= 1,
                _ => {
                    let entries = doc.entry(finding.section.clone()).or_default();
                    *entries.entry(key).or_default() += 1;
                }
            }
        }
        doc.retain(|_, entries| !entries.is_empty());
    });
}
