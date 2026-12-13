//! The findings of `mordant_world`, from the facts that the units of the run recorded.

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use mordant_world::ir::Level;
use mordant_world::{Config, World};

use crate::printer::Severity;
use crate::records::{Note, Unit};
use crate::report::{Finding, Records, RunUnit};

/// `judged` names the members whose baseline entries the run decides, and `closed` the ones that
/// have no users outside the records.
pub(crate) fn judge<'a>(
    root: &Path,
    facts: &Path,
    units: &'a [RunUnit],
    judged: &HashSet<&str>,
    closed: &HashSet<&str>,
    config: &Config,
    disabled: &[String],
) -> Records<'a> {
    let (mut recorded, mut recorded_by) = (Vec::new(), Vec::new());
    let (mut missing, mut sections) = (Vec::new(), BTreeSet::new());
    for run_unit in units {
        let unit = &run_unit.unit;
        // A test target with `harness = false` is built without `--test`.
        let plain = Unit {
            src: unit.src.clone(),
            test: false,
            extra_filename: unit.extra_filename.clone(),
        };
        let bytes = std::fs::read(plain.facts(facts)).unwrap_or_default();
        let Some(header) = mordant_world::header(&bytes) else {
            missing.extend((!unit.test).then_some(unit.src.as_path()));
            continue;
        };
        if judged.contains(run_unit.package_id.as_str()) {
            sections.insert((run_unit.manifest_path.as_str(), header.section));
        }
        if !unit.test {
            recorded.push(bytes);
            recorded_by.push(run_unit);
        }
    }
    if !missing.is_empty() {
        return Records::Missing(missing);
    }
    let worlds = World::load(recorded, |it| {
        !closed.contains(recorded_by[it].package_id.as_str())
    });
    let worlds = worlds.map(|mut world| {
        world.root = root.to_path_buf();
        world
    });
    let found = mordant_world::judge(worlds, config, &|it| !it.is_in(disabled));
    let found = found.into_iter().map(|judged| {
        let finding = judged.finding;
        let note = |(at, message): (mordant_world::Location, String)| Note {
            help: false,
            message,
            at: Some((at.file, at.lo, at.hi)),
        };
        Finding {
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
            level_notes: vec![Note {
                help: false,
                message: format!("reported by `{}`", finding.lint),
                at: None,
            }],
            unit: recorded_by[judged.unit],
            section: judged.section,
        }
    });
    Records::Judged {
        found: found.collect(),
        sections,
    }
}
