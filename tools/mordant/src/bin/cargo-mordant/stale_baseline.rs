//! The entries of a baseline that allow more than the run found.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};

use crate::baseline_file::{self, Doc};
use crate::printer::{Located, Printer, Severity};
use crate::records::{Found, Unit};
use crate::report::RunUnit;

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Stale {
    Ignore,
    Deny,
    Lower,
}

/// What the run found, for each baseline file.
#[derive(Default)]
pub(crate) struct Counts(BTreeMap<PathBuf, Doc>);

impl Counts {
    pub(crate) fn of(&mut self, baseline: &Path, section: &str, entry: String) -> &mut u64 {
        let doc = self.0.entry(baseline.to_path_buf()).or_default();
        let section = doc.entry(section.to_string()).or_default();
        section.entry(entry).or_default()
    }

    /// A section that is compiled several times, as for several targets, needs the largest count.
    /// `Err` is a unit that left no record.
    pub(crate) fn add_compilations<'a>(
        &mut self,
        facts: &Path,
        units: impl Iterator<Item = &'a Unit>,
        baseline_of: impl Fn(&Unit) -> Option<PathBuf>,
    ) -> Result<(), &'a Path> {
        for unit in units.filter(|it| !it.test) {
            let Some(baseline) = baseline_of(unit) else {
                continue;
            };
            let found = Found::read(&unit.found(facts)).ok_or(&*unit.src)?;
            self.0.entry(baseline.clone()).or_default();
            for (entry, n) in found.counts {
                let most = self.of(&baseline, &found.section, entry);
                *most = n.max(*most);
            }
        }
        Ok(())
    }

    /// How many findings the baselines allow that are gone.
    pub(crate) fn report(&self, root: &Path, printer: &mut Printer<'_>, unit: &RunUnit) -> u64 {
        let mut gone = 0;
        for (path, found) in &self.0 {
            let text = std::fs::read_to_string(path).unwrap_or_default();
            for it in lowered(&baseline_file::read_doc(&text), found) {
                gone += it.from - it.to;
                let (lo, hi) = line_of(&text, &it);
                let help = match it.to {
                    0 => "remove this line".to_string(),
                    n => format!("lower it to {n}"),
                };
                let located = Located {
                    message: format!(
                        "mordant: `{}` went down from {} to {}",
                        it.entry, it.from, it.to
                    ),
                    file: &baseline_file::relative(root, path),
                    lo,
                    hi,
                    code: None,
                    help: &help,
                    notes: &[],
                    unit,
                };
                printer.finding(located, Severity::Error);
            }
        }
        gone
    }

    /// How many findings the baselines no longer allow.
    pub(crate) fn lower(&self) -> u64 {
        let mut gone = 0;
        for (path, found) in &self.0 {
            baseline_file::update(path, |doc| {
                for it in lowered(doc, found) {
                    gone += it.from - it.to;
                    let entries = doc.entry(it.section).or_default();
                    entries.insert(it.entry, it.to);
                    entries.retain(|_, n| *n > 0);
                }
                doc.retain(|_, entries| !entries.is_empty());
            });
        }
        gone
    }
}

struct Lowered {
    section: String,
    entry: String,
    from: u64,
    to: u64,
}

/// An entry allows its count in every section, so what counts is the sum over the sections.
fn lowered(recorded: &Doc, found: &Doc) -> Vec<Lowered> {
    let current = |entry: &str| {
        let file = entry.split_once(':').map_or("", |it| it.1);
        baseline_file::entry(baseline_file::lint_of(entry), file)
    };
    let mut spare: HashMap<String, u64> = HashMap::new();
    for (entry, n) in recorded.values().flatten() {
        *spare.entry(current(entry)).or_default() += n;
    }
    for (entry, n) in found.values().flatten() {
        if let Some(spare) = spare.get_mut(entry) {
            *spare = spare.saturating_sub(*n);
        }
    }
    let mut all = Vec::new();
    for (section, entries) in recorded {
        for (entry, &from) in entries {
            let current = current(entry);
            let here = found.get(section).and_then(|it| it.get(&current));
            let spare = spare.entry(current).or_default();
            let gone = from.saturating_sub(here.copied().unwrap_or(0)).min(*spare);
            *spare -= gone;
            if gone > 0 {
                all.push(Lowered {
                    section: section.clone(),
                    entry: entry.clone(),
                    from,
                    to: from - gone,
                });
            }
        }
    }
    all
}

/// As byte offsets. The start of the file if the entry is written in another way than mordant does.
fn line_of(text: &str, it: &Lowered) -> (u32, u32) {
    let headers = [format!("[{}]", it.section), format!("[\"{}\"]", it.section)];
    let key = format!("\"{}\"", it.entry);
    let (mut at, mut is_inside) = (0, false);
    for line in text.split_inclusive('\n') {
        if line.starts_with('[') {
            is_inside = headers.iter().any(|it| it == line.trim_end());
        } else if is_inside && line.starts_with(&key) {
            return (at, at + line.trim_end().len() as u32);
        }
        at += line.len() as u32;
    }
    (0, 0)
}
