//! A cache of proved obligations. An entry stores the whole query and is compared byte for byte, so
//! a hash collision of file names cannot pass for a proof.
use crate::obligations::{Goal, Obligations, Termination};
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Clone)]
pub struct Cache {
    folder: PathBuf,
    /// A hash of this program, and the version of the solver.
    tool_versions: (u64, Vec<u8>),
}

/// Collects all the bytes that a value feeds to a hasher.
struct ByteCollector(Vec<u8>);

impl Hasher for ByteCollector {
    fn write(&mut self, bytes: &[u8]) {
        self.0.extend(bytes);
    }

    fn finish(&self) -> u64 {
        hash_of(&self.0)
    }
}

fn hash_of(bytes: &[u8]) -> u64 {
    let mut hasher = DefaultHasher::new();
    hasher.write(bytes);
    hasher.finish()
}

pub(crate) struct CacheKey<'a>(&'a Cache, ByteCollector);

impl Cache {
    /// `None` if this program or the solver cannot be identified, or the folder cannot be created.
    pub fn new(folder: PathBuf, solver: &Path) -> Option<Cache> {
        let version = Command::new(solver).arg("--version").output().ok()?;
        let own = std::fs::read(std::env::current_exe().ok()?).ok()?;
        std::fs::create_dir_all(&folder).ok()?;
        let solver = hash_of(&std::fs::read(solver).ok()?);
        let tool_versions = (hash_of(&own) ^ solver.rotate_left(1), version.stdout);
        version.status.success().then_some(Cache {
            folder,
            tool_versions,
        })
    }

    /// Everything that a verdict depends on.
    pub(crate) fn key(&self, obligations: &Obligations, rlimit: u64) -> CacheKey<'_> {
        let Obligations {
            terms,
            facts,
            goals,
            candidates,
            terminations,
            inputs: _,
        } = obligations;
        let goals = goals.iter().map(|it| {
            let Goal {
                path,
                claim,
                facts,
                kind,
                at: _,
                clause: _,
                failure: _,
            } = it;
            (path, claim, facts, kind)
        });
        let terminations = terminations.iter().map(|it| {
            let Termination {
                candidates,
                never_returns,
                at: _,
            } = it;
            (candidates, never_returns)
        });
        let (goals, terminations): (Vec<_>, Vec<_>) = (goals.collect(), terminations.collect());
        let mut query = ByteCollector(vec![]);
        (&self.tool_versions, rlimit, terms, facts, candidates).hash(&mut query);
        (goals, terminations).hash(&mut query);
        CacheKey(self, query)
    }
}

impl CacheKey<'_> {
    fn path(&self) -> PathBuf {
        self.0.folder.join(format!("{:016x}", self.1.finish()))
    }

    pub(crate) fn was_proved(&self) -> bool {
        std::fs::read(self.path()).is_ok_and(|it| it == self.1.0)
    }

    /// A truncated or concurrent write is harmless, because only an exact match counts.
    pub(crate) fn store(&self) {
        _ = std::fs::write(self.path(), &self.1.0);
    }
}

#[cfg(test)]
mod tests;
