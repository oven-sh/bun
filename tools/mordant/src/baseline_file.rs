//! The baseline file and `over-baseline.txt` on disk: where they are, and
//! reading and writing them. The ratchet itself is `baseline`'s, per
//! compilation, and `cargo mordant`'s, for the findings it reports once the
//! run is built. Shared by the library and `cargo-mordant`, which includes
//! this file by path, so nothing here may depend on the compiler.
//!
//! The file is TOML: one table per section, each crate compilation's own,
//! holding `"<lint>:<file>" = <count>`. A baseline that is a directory has
//! such a file for each key, so that two branches only conflict over the same
//! key.

use std::collections::{BTreeMap, HashMap};
use std::fmt;
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};

use crate::records::write_whole;

pub type Doc = BTreeMap<String, BTreeMap<String, u64>>;

/// Set, the run rewrites the baseline instead of being held to it.
pub const WRITE_ENV: &str = "MORDANT_BASELINE_WRITE";

pub fn write_mode() -> bool {
    std::env::var_os(WRITE_ENV).is_some()
}

fn read_doc(text: &str) -> Doc {
    toml::from_str(text).unwrap_or_default()
}

/// The file of `baseline` that holds `entry`.
pub fn part_of(baseline: &Path, entry: &str) -> PathBuf {
    if !baseline.is_dir() {
        return baseline.to_path_buf();
    }
    let (lint, file) = entry.split_once(':').unwrap_or((entry, ""));
    let name = format!("{}.toml", file.replace(['/', '\\', ':'], "."));
    baseline.join(lint).join(name)
}

fn parts(baseline: &Path) -> std::io::Result<Vec<PathBuf>> {
    if !baseline.is_dir() {
        return Ok(vec![baseline.to_path_buf()]);
    }
    let mut parts = Vec::new();
    for lint in std::fs::read_dir(baseline)? {
        let lint = lint?.path();
        if lint.is_dir() {
            for part in std::fs::read_dir(lint)? {
                let part = part?.path();
                if part.extension().is_some_and(|it| it == "toml") {
                    parts.push(part);
                }
            }
        }
    }
    Ok(parts)
}

pub enum Error {
    Read(PathBuf, std::io::Error),
    Parse(PathBuf, toml::de::Error),
    Serialize(PathBuf, toml::ser::Error),
    Write(PathBuf, std::io::Error),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let (verb, path, cause): (_, _, &dyn fmt::Display) = match self {
            Error::Read(path, cause) => ("read", path, cause),
            Error::Parse(path, cause) => ("read", path, cause),
            Error::Serialize(path, cause) => ("write", path, cause),
            Error::Write(path, cause) => ("write", path, cause),
        };
        write!(f, "could not {verb} `{}`: {cause}", path.display())
    }
}

pub fn read_parts(baseline: &Path) -> Vec<Result<Doc, Error>> {
    let read = |part: PathBuf| match std::fs::read_to_string(&part) {
        Ok(text) => toml::from_str(&text).map_err(|it| Error::Parse(part, it)),
        Err(cause) => Err(Error::Read(part, cause)),
    };
    match parts(baseline) {
        Ok(parts) => parts.into_iter().map(read).collect(),
        Err(cause) => vec![Err(Error::Read(baseline.into(), cause))],
    }
}

pub fn joined(parts: impl IntoIterator<Item = Doc>) -> Doc {
    let mut doc = Doc::new();
    for (section, entries) in parts.into_iter().flatten() {
        doc.entry(section).or_default().extend(entries);
    }
    doc
}

/// A file that cannot be read allows nothing, and a write replaces it.
fn readable(baseline: &Path) -> Doc {
    joined(read_parts(baseline).into_iter().flatten())
}

/// Touches only the files whose text changes.
pub fn write(baseline: &Path, doc: &Doc) -> Result<(), Error> {
    let mut split: BTreeMap<PathBuf, Doc> = BTreeMap::new();
    if baseline.is_dir() {
        for (section, entries) in doc {
            for (entry, &n) in entries {
                let part = split.entry(part_of(baseline, entry)).or_default();
                (part.entry(section.clone()).or_default()).insert(entry.clone(), n);
            }
        }
    } else {
        split.insert(baseline.to_path_buf(), doc.clone());
    }
    for (part, doc) in &split {
        let text = toml::to_string_pretty(doc).map_err(|it| Error::Serialize(part.clone(), it))?;
        if std::fs::read_to_string(part).is_ok_and(|it| it == text) {
            continue;
        }
        write_whole(part, text).map_err(|it| Error::Write(it.path, it.cause))?;
    }
    for part in parts(baseline).map_err(|it| Error::Write(baseline.into(), it))? {
        if !split.contains_key(&part) {
            std::fs::remove_file(&part).map_err(|it| Error::Write(part.clone(), it))?;
            // Fails unless it is empty.
            let _ = part.parent().map(std::fs::remove_dir);
        }
    }
    Ok(())
}

/// The key a finding is counted under.
pub fn entry(lint: &str, file: &str) -> String {
    format!("{lint}:{file}")
}

/// The old and the new name.
pub const RENAMED: &[(&str, &str)] = &[("parallel_bools", "bool_cluster")];

pub fn current_name(lint: &str) -> &str {
    RENAMED
        .iter()
        .find(|it| it.0 == lint)
        .map_or(lint, |it| it.1)
}

/// The lint of an [`entry`].
pub fn lint_of(entry: &str) -> &str {
    current_name(entry.split(':').next().unwrap_or(entry))
}

/// The lints that `cargo mordant` reports once the run is built.
pub fn workspace_lints() -> impl Iterator<Item = &'static str> {
    let world = mordant_world::LINTS.iter().map(|it| it.name);
    world.chain(["unused_pub"])
}

/// `file` as a baseline names it: without `dir`, the directory the baseline
/// file is in, when the path starts with it.
pub fn relative(dir: &Path, file: &Path) -> String {
    file.strip_prefix(dir)
        .unwrap_or(file)
        .to_string_lossy()
        .into_owned()
}

/// The baseline named `file_name`, as `(the directory it is in, its path)`:
/// the first one found from `dir` upward. In write mode it may not exist
/// yet, and then belongs beside the `mordant.toml` that named it.
pub fn find(dir: &Path, file_name: &str, record: bool) -> Option<(PathBuf, PathBuf)> {
    let mut dir = dir.to_path_buf();
    loop {
        let cand = dir.join(file_name);
        if cand.exists() || (record && dir.join("mordant.toml").exists()) {
            return Some((dir, cand));
        }
        if !dir.pop() {
            return None;
        }
    }
}

/// `(lint, file) -> count`, summed over every section, since a key can
/// appear under more than one (a file shared by a lib and a bin target).
pub fn recorded(path: &Path) -> HashMap<(String, String), usize> {
    let doc = readable(path);
    let mut counts: HashMap<(String, String), usize> = HashMap::new();
    for section in doc.values() {
        for (key, n) in section {
            if let Some((lint, file)) = key.split_once(':') {
                *counts
                    .entry((current_name(lint).to_string(), file.to_string()))
                    .or_default() += *n as usize;
            }
        }
    }
    counts
}

/// Rewrites the baseline with `edit` applied to what it holds now. Parallel
/// compilations write concurrently, so the read-modify-write happens under
/// an exclusive lock.
pub fn update(path: &Path, edit: impl FnOnce(&mut Doc)) {
    let is_dir = path.is_dir();
    let Ok(mut f) = std::fs::OpenOptions::new()
        .create(true)
        // Not `truncate`: the file is read first, then rewritten in place
        // under the lock via `set_len(0)`.
        .truncate(false)
        .read(true)
        .write(true)
        // Committed, it also keeps a directory without findings in git.
        .open(if is_dir {
            path.join(".keep")
        } else {
            path.into()
        })
    else {
        return;
    };
    let _ = f.lock();
    if is_dir {
        let mut doc = readable(path);
        edit(&mut doc);
        let _ = write(path, &doc);
        return;
    }
    let mut existing = String::new();
    let _ = f.read_to_string(&mut existing);
    let mut doc = read_doc(&existing);
    edit(&mut doc);
    if let Ok(out) = toml::to_string_pretty(&doc) {
        let _ = f.set_len(0);
        let _ = f.rewind();
        let _ = f.write_all(out.as_bytes());
    }
    let _ = f.unlock();
}

/// What a run says once for a lint and a file that are over the baseline,
/// under the findings it shows for them.
pub fn over_message(lint: &str, file: &str, found: usize, allowed: usize) -> String {
    format!(
        "mordant: {found} `{lint}` findings in {file}, and the baseline allows {allowed}. The \
         baseline holds a count, not which findings, so all {found} are shown: any of them can \
         be the new one"
    )
}
