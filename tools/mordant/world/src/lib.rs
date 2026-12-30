//! The lints that judge the whole workspace at once. Each compilation records its types and
//! control flow ([`unit`]), a [`World`] joins the records of one target, and a lint reads them
//! all. Nothing here links the compiler.

#![cfg_attr(
    mordant,
    allow(
        wildcard_over_own_enum,
        reason = "an analysis picks the few shapes of code that it knows"
    )
)]

mod body;
mod bools;
pub mod calls;
mod codec;
mod constants;
mod copies;
mod exprs;
mod fields;
pub mod flow;
pub mod ir;
mod lints;
mod may_call;
mod messages;
mod outline;
mod owners;
mod patterns;
mod pending;
pub mod print;
mod pure;
pub mod reentry;
mod states;
mod tested;
mod text;
mod types;
pub mod unit;
mod uses;
mod world;

use std::cmp::Reverse;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::hash::{BuildHasherDefault, Hasher};

pub use lints::{Config, LINTS};
pub use patterns::Patterns;
pub use types::{FieldId, first_ty};
pub use world::{World, header, parallel};

pub struct Lint {
    pub name: &'static str,
    /// The family that `group:<name>` in `disabled` and `mordant_<name>` in attributes stand for.
    pub group: &'static str,
    pub summary: &'static str,
}

impl Lint {
    /// Whether `disabled`, as `mordant.toml` has it, names the lint or its family.
    pub fn is_in(&self, disabled: &[String]) -> bool {
        (disabled.iter()).any(|it| it == self.name || it.strip_prefix("group:") == Some(self.group))
    }
}

/// Byte offsets into a file, which mean the same in every world.
#[derive(Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct Location {
    pub file: String,
    pub lo: u32,
    pub hi: u32,
}

#[derive(Clone, Debug)]
pub struct Finding {
    pub lint: &'static str,
    pub at: Location,
    pub message: String,
    pub notes: Vec<(Location, String)>,
    pub help: String,
}

/// A finding, with what the strictest compilation of its code says about it.
pub struct Judged {
    pub finding: Finding,
    /// An index into the units that [`World::load`] was given.
    pub unit: usize,
    pub krate: String,
    pub section: String,
    pub level: ir::Level,
}

/// An analysis, which reports for one or more lints.
trait Pass {
    /// Called for each target. A defect in one target is a defect.
    fn check(&mut self, world: &World, found: &mut Vec<Finding>);

    /// Called after the last target, for what has to hold in all of them.
    fn finish(&mut self, _found: &mut Vec<Finding>) {}
}

/// The findings that no attribute allows, in the order of the lints and the files.
pub fn judge(
    worlds: impl Iterator<Item = World>,
    config: &Config,
    is_on: &dyn Fn(&Lint) -> bool,
) -> Vec<Judged> {
    let mut passes = lints::passes(config, is_on);
    let (mut found, mut seen, mut known) = (Vec::new(), Vec::new(), BTreeSet::new());
    for mut world in worlds {
        world.foreign = config.foreign();
        let mut more = Vec::new();
        (passes.iter_mut()).for_each(|pass| pass.check(&world, &mut more));
        // The numbers and names in a message can differ between targets.
        let key = |it: &Finding| (it.lint, it.at.clone(), it.help.clone());
        more.retain(|it| !known.contains(&key(it)));
        known.extend(more.iter().map(key));
        found.append(&mut more);
        world.forget_bodies();
        seen.push(world);
    }
    passes.iter_mut().for_each(|pass| pass.finish(&mut found));
    let mut judged = BTreeMap::new();
    let is_on = |it: &Finding| LINTS.iter().any(|lint| lint.name == it.lint && is_on(lint));
    for finding in found.into_iter().filter(is_on) {
        let levels = (seen.iter()).flat_map(|world| world.levels(finding.lint, &finding.at));
        if let Some((unit, header, level)) = levels.min_by_key(|it| Reverse(it.2))
            && level != ir::Level::Allow
        {
            let key = (finding.lint, finding.at.clone(), finding.message.clone());
            judged.entry(key).or_insert(Judged {
                unit,
                krate: header.krate.clone(),
                section: header.section.clone(),
                level,
                finding,
            });
        }
    }
    judged.into_values().collect()
}

pub type FastMap<K, V> = HashMap<K, V, BuildHasherDefault<FastHasher>>;
pub type FastSet<K> = HashSet<K, BuildHasherDefault<FastHasher>>;

/// For keys that are made of small integers. The order of a map is the same in every run.
#[derive(Default)]
pub struct FastHasher(u64);

impl Hasher for FastHasher {
    fn write(&mut self, bytes: &[u8]) {
        bytes.iter().for_each(|&it| self.write_u64(it.into()));
    }
    fn write_u32(&mut self, n: u32) {
        self.write_u64(n.into());
    }
    fn write_u64(&mut self, n: u64) {
        self.0 = (self.0.rotate_left(5) ^ n).wrapping_mul(0x517c_c1b7_2722_0a95);
    }
    fn write_u128(&mut self, n: u128) {
        self.write_u64(n as u64);
        self.write_u64((n >> 64) as u64);
    }
    fn write_usize(&mut self, n: usize) {
        self.write_u64(n as u64);
    }
    fn finish(&self) -> u64 {
        self.0.rotate_left(26)
    }
}
