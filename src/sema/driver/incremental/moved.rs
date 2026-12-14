//! A state that was saved in a checkout at another path.
//!
//! An import can name the checkout's directory or find a package above it, so the whole program is resolved again.

use super::state::{File, State};
use super::{index_by_path, map_in_parallel};
use crate::host::is_bundled;
use bun_core::strings;
use bun_sema::program::{FileId, Files};
use bun_sema::resolve::Host;
use std::borrow::Cow;

fn is_in_package(path: &[u8]) -> bool {
    strings::contains(path, b"/node_modules/")
}

/// `/a/repo/app` and `/b/app` become `/a/repo` and `/b`.
fn without_common_end<'p>(mut from: &'p [u8], mut to: &'p [u8]) -> (&'p [u8], &'p [u8]) {
    while let Some(separator) = strings::last_index_of_char(from, b'/')
        && let Some(rest) = to.strip_suffix(&from[separator..])
    {
        (from, to) = (&from[..separator], rest);
    }
    (from, to)
}

/// The files of `state` as if it had been saved where the program is now. A file that's no longer in the program has no path.
/// `None`: nothing can be reused.
pub(super) fn moved_files<'a>(
    host: &dyn Host,
    loaded: &Files<'_>,
    state: &'a State,
    config_path: &[u8],
) -> Option<Vec<File<'a>>> {
    let (old, saved_for) = (&state.files[..], state.config_path);
    if is_in_package(saved_for) != is_in_package(config_path) {
        return None;
    }
    let (from, to) = without_common_end(saved_for, config_path);
    let by_path = index_by_path(old);
    let former_path = |path: &[u8]| {
        let rest = path
            .strip_prefix(to)
            .filter(|it| !path.is_empty() && matches!(it, [] | [b'/', ..]))?;
        let former = [from, rest].concat();
        let has_stayed = !by_path.contains_key(&former[..]) && by_path.contains_key(path);
        (!has_stayed).then_some(former)
    };
    if loaded.hash_of_disputed_synthetic_defaults(&former_path) != state.disputed {
        return None;
    }
    let matches = map_in_parallel(host, loaded.modules.len(), &|at| {
        let id = FileId(at as u32);
        let path = loaded.module(id).file_name();
        let index = *match former_path(path) {
            Some(former) => by_path.get(&former[..])?,
            // Any other file that has stayed may be named by a relative path in a saved declaration file.
            None => by_path
                .get(path)
                .filter(|_| loaded.module(id).is_lib || is_bundled(path) || is_in_package(path))?,
        } as usize;
        let (mut facts, now) = (old[index].facts, loaded.resolution(id));
        let then = loaded.resolution_with_paths(id, &former_path);
        if facts.format == then.format {
            facts.format = now.format;
        }
        // Other `links` make the file itself affected. Messages contain absolute paths.
        facts.links = match facts.links == then.links && !old[index].has_diagnostics() {
            true => now.links,
            false => !now.links,
        };
        Some((index, path, facts))
    });
    let without_path = |it: &'a File| File {
        path: Cow::default(),
        ..it.borrowed()
    };
    let mut files: Vec<File> = old.iter().map(without_path).collect();
    for (index, path, facts) in matches.into_iter().flatten() {
        let file = &mut files[index];
        // The program has the copies of both checkouts, which declare different types.
        if !file.path.is_empty() {
            return None;
        }
        (file.path, file.facts) = (path.to_vec().into(), facts);
    }
    Some(files)
}
