//! `unused_pub`'s findings, decided once cargo has built the whole run, the
//! way hawk decides its own: every item a unit of the run recorded, against
//! every use any unit of the run recorded.

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use crate::printer::Severity;
use crate::records::{self, Def, Unit};
use crate::report::{Finding, Records, RunUnit};

pub(crate) const LINT: &str = "unused_pub";

const HELP: &str = "remove it; if code under a `cfg`, target or feature not compiled here uses it, \
     gate the item the same way";

struct Item<'a> {
    def: Def,
    section: String,
    unit: &'a RunUnit,
}

/// `judged` names the members whose items the run can judge. Every unit's
/// uses count, whatever member it is of.
pub(crate) fn judge<'a>(facts: &Path, units: &'a [RunUnit], judged: &HashSet<&str>) -> Records<'a> {
    let mut refs = HashSet::new();
    let mut found = Vec::new();
    let mut sections = BTreeSet::new();
    let mut missing = Vec::new();
    for run_unit in units {
        let unit = &run_unit.unit;
        // A test target with `harness = false` is built without `--test`.
        let recorded = records::read_refs(&unit.refs(facts)).or_else(|| {
            let plain = Unit {
                src: unit.src.clone(),
                test: false,
                extra_filename: unit.extra_filename.clone(),
            };
            if unit.test {
                records::read_refs(&plain.refs(facts))
            } else {
                None
            }
        });
        match recorded {
            Some(unit_refs) => refs.extend(unit_refs),
            None => missing.push(unit.src.as_path()),
        }
        if judged.contains(run_unit.package_id.as_str())
            && let Some(defs) = records::read_defs(&unit.defs(facts))
        {
            sections.insert((run_unit.manifest_path.as_str(), defs.section.clone()));
            found.extend(defs.defs.into_iter().map(|def| Item {
                def,
                section: defs.section.clone(),
                unit: run_unit,
            }));
        }
    }
    if !missing.is_empty() {
        return Records::Missing(missing);
    }
    // A run over several targets records one item once per target, and not
    // always under one key: the definition path numbers the `impl` blocks of
    // a module, and a `cfg(windows)` block above an item gives it
    // `{impl#10}` on Windows and `{impl#9}` elsewhere. Its position, the
    // crate plus where its name is, is the same in every unit. So an item is
    // used when a use of any of its keys was recorded, and it is one finding.
    let used: HashSet<String> = found
        .iter()
        .filter(|f| refs.contains(&f.def.key) || refs.contains(&f.def.position_key()))
        .map(|f| f.def.position_key())
        .collect();
    found.retain(|f| !used.contains(&f.def.position_key()));
    // An item of a type or trait that is itself unused goes with it. Keys,
    // since `parent` is the key the item's own unit gave the type or trait.
    let keys: HashSet<String> = found.iter().map(|f| f.def.key.clone()).collect();
    found.retain(|f| !keys.contains(&f.def.parent));
    // By key last, so which unit's record is kept does not depend on the
    // order cargo finished the units in.
    found.sort_by(|a, b| {
        (&a.def.file, a.def.lo, &a.def.key).cmp(&(&b.def.file, b.def.lo, &b.def.key))
    });
    found.dedup_by(|a, b| a.def.position_key() == b.def.position_key());
    let finding = |Item { def, section, unit }| Finding {
        lint: LINT,
        message: format!(
            "{} `{}` is public, but nothing in the workspace uses it",
            def.descr, def.path
        ),
        file: def.file,
        lo: def.lo,
        hi: def.hi,
        help: HELP.to_string(),
        severity: Severity::of(&def.level),
        notes: Vec::new(),
        level_notes: def.notes,
        section,
        unit,
    };
    Records::Judged {
        found: found.into_iter().map(finding).collect(),
        sections,
    }
}
