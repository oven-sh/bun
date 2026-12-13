//! The entries of a baseline that allow more than the run found.

use std::collections::{BTreeMap, HashMap};
use std::fmt::Display;
use std::path::{Path, PathBuf};

use crate::baseline_file::{self, Doc};
use crate::printer::{Located, Printer, Severity};
use crate::records::{Found, Unit, write_whole};
use crate::report::{Analysis, RunUnit};

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Stale {
    Ignore,
    Deny,
    Lower,
}

pub(crate) struct Counts {
    /// What the run found, for each baseline file.
    found: BTreeMap<PathBuf, Doc>,
    /// The lints whose entries stay as they are.
    off: Vec<&'static str>,
}

impl Counts {
    /// A baseline write keeps the entries of the workspace lints that are off, so these do too.
    pub(crate) fn new(analyses: &[Analysis<'_>]) -> Self {
        let is_on = |lint: &&str| analyses.iter().any(|it| it.lints.contains(lint));
        Counts {
            found: BTreeMap::new(),
            off: Vec::from_iter(baseline_file::workspace_lints().filter(|it| !is_on(it))),
        }
    }

    pub(crate) fn of(&mut self, baseline: &Path, section: &str, entry: String) -> &mut u64 {
        let doc = self.found.entry(baseline.to_path_buf()).or_default();
        let section = doc.entry(section.to_string()).or_default();
        section.entry(entry).or_default()
    }

    /// A section that is compiled several times, as for several targets, needs the largest count.
    pub(crate) fn add_compilations<'a>(
        &mut self,
        facts: &Path,
        units: impl Iterator<Item = &'a Unit>,
        baseline_of: impl Fn(&Unit) -> Option<PathBuf>,
    ) -> Result<(), String> {
        for unit in units.filter(|it| !it.test) {
            let Some(baseline) = baseline_of(unit) else {
                continue;
            };
            let found = Found::read(&unit.found(facts)).ok_or_else(|| {
                format!(
                    "`{}` left no count of its findings; remove `{}`, then run again",
                    unit.src.display(),
                    facts.parent().unwrap_or(facts).display(),
                )
            })?;
            self.found.entry(baseline.clone()).or_default();
            for (entry, n) in found.counts {
                let most = self.of(&baseline, &found.section, entry);
                *most = n.max(*most);
            }
        }
        Ok(())
    }

    /// How many findings the baselines allow that are gone.
    pub(crate) fn report(
        &self,
        root: &Path,
        printer: &mut Printer<'_>,
        unit: &RunUnit,
    ) -> Result<u64, String> {
        let mut gone = 0;
        for (path, found) in &self.found {
            let (text, doc) = read(path)?;
            for it in lowered(&doc, found, &self.off) {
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
        Ok(gone)
    }

    /// How many findings the baselines no longer allow.
    pub(crate) fn lower(&self) -> Result<u64, String> {
        let mut gone = 0;
        for (path, found) in &self.found {
            let (_, mut doc) = read(path)?;
            let all = lowered(&doc, found, &self.off);
            if all.is_empty() {
                continue;
            }
            for it in all {
                gone += it.from - it.to;
                doc.entry(it.section).or_default().insert(it.entry, it.to);
            }
            (doc.values_mut()).for_each(|entries| entries.retain(|_, n| *n > 0));
            doc.retain(|_, entries| !entries.is_empty());
            let not_written =
                |cause: &dyn Display| format!("could not write `{}`: {cause}", path.display());
            let text = toml::to_string_pretty(&doc).map_err(|it| not_written(&it))?;
            write_whole(path, text).map_err(|it| not_written(&it.cause))?;
        }
        Ok(gone)
    }
}

fn read(path: &Path) -> Result<(String, Doc), String> {
    let not_read = |cause: &dyn Display| format!("could not read `{}`: {cause}", path.display());
    let text = std::fs::read_to_string(path).map_err(|it| not_read(&it))?;
    let doc = toml::from_str(&text).map_err(|it| not_read(&it))?;
    Ok((text, doc))
}

struct Lowered {
    section: String,
    entry: String,
    from: u64,
    to: u64,
}

/// An entry allows its count in every section, so what counts is the sum over the sections.
fn lowered(recorded: &Doc, found: &Doc, off: &[&str]) -> Vec<Lowered> {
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
            if off.contains(&baseline_file::lint_of(entry)) {
                continue;
            }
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
