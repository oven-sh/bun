//! The findings of `mordant_world`, from the facts that the units of the run recorded.

use std::collections::{BTreeSet, HashMap, HashSet};
use std::path::Path;

use mordant_world::ir::Level;
use mordant_world::{Config, World};

use crate::printer::Severity;
use crate::records::Note;
use crate::report::{Finding, Records, RunUnit};

/// `closed` names the members whose users are all in the run.
pub(crate) fn judge<'a>(
    facts: &Path,
    units: &'a [RunUnit],
    judged: &HashSet<&str>,
    closed: &HashSet<&str>,
    config: &Config,
    disabled: &[String],
) -> Records<'a> {
    let (mut recorded, mut missing, mut open) = (Vec::new(), Vec::new(), HashSet::new());
    let (mut of_section, mut sections) = (HashMap::new(), BTreeSet::new());
    for run_unit in units.iter().filter(|it| !it.unit.test) {
        let Ok(bytes) = std::fs::read(run_unit.unit.facts(facts)) else {
            missing.push(run_unit.unit.src.as_path());
            continue;
        };
        let section = mordant_world::header(&bytes).section;
        if !closed.contains(run_unit.package_id.as_str()) {
            open.insert(section.clone());
        }
        if judged.contains(run_unit.package_id.as_str()) {
            sections.insert((run_unit.manifest_path.as_str(), section.clone()));
            of_section.entry(section).or_insert(run_unit);
        }
        recorded.push(bytes);
    }
    if !missing.is_empty() {
        return Records::Missing(missing);
    }
    let worlds = World::load(recorded, |it| open.contains(&it.section));
    let found = mordant_world::judge(worlds, config, &|it| !it.is_in(disabled));
    let found = found.into_iter().filter_map(|judged| {
        let finding = judged.finding;
        let note = |(at, message): (mordant_world::Location, String)| Note {
            help: false,
            message,
            at: Some((at.file, at.lo, at.hi)),
        };
        Some(Finding {
            lint: finding.lint,
            message: finding.message,
            file: finding.at.file,
            lo: finding.at.lo,
            hi: finding.at.hi,
            help: finding.help,
            severity: match judged.level {
                Level::Deny => Severity::Error,
                Level::Allow | Level::Warn => Severity::Warning,
            },
            notes: finding.notes.into_iter().map(note).collect(),
            level_notes: Vec::new(),
            unit: of_section.get(&judged.section)?,
            section: judged.section,
        })
    });
    Records::Judged {
        found: found.collect(),
        sections,
    }
}
