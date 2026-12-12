//! How `mordant.toml` names items.

use crate::ir::Def;
use crate::{FastSet, World};

/// Each entry is the end of a path, in whole segments: `Pool::release` names
/// `app::pool::Pool::release`. A `*` at the end stands for the rest of the last segment. A method
/// of a trait impl goes by its type and by its trait.
#[derive(Clone, Default, Debug, PartialEq, serde::Deserialize)]
#[serde(transparent)]
pub struct Patterns(Vec<String>);

impl Patterns {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn matches(&self, path: &str) -> bool {
        let of_impl = path.strip_prefix('<').and_then(|it| {
            let (ty, rest) = it.split_once(" as ")?;
            let (of_trait, item) = rest.split_once('>')?;
            Some([format!("{ty}{item}"), format!("{of_trait}{item}")])
        });
        self.0.iter().any(|pattern| match &of_impl {
            Some(paths) => paths.iter().any(|it| ends_in(it, pattern)),
            None => ends_in(path, pattern),
        })
    }

    pub fn find(&self, world: &World) -> FastSet<Def> {
        let matches = |def: &Def| self.matches(world.path(*def));
        world.defs().filter(matches).collect()
    }
}

fn ends_in(path: &str, pattern: &str) -> bool {
    let mut segments = path.rsplit("::");
    pattern.rsplit("::").enumerate().all(|(n, wanted)| {
        segments
            .next()
            .is_some_and(|it| match wanted.strip_suffix('*') {
                Some(start) if n == 0 => it.starts_with(start),
                _ => it == wanted,
            })
    })
}

#[test]
fn a_pattern_is_the_end_of_a_path() {
    let patterns = Patterns(vec![
        "Pool::release".into(),
        "run_*".into(),
        "Job::go".into(),
    ]);
    assert!(patterns.matches("app::pool::Pool::release"));
    assert!(!patterns.matches("app::pool::BigPool::release"));
    assert!(patterns.matches("app::run_all"));
    assert!(!patterns.matches("app::run_all::{closure}"));
    assert!(patterns.matches("<app::Print as app::Job>::go"));
    assert!(patterns.matches("<app::Pool as app::Resource>::release"));
}
