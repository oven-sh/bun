use bun_core::strings;
use bun_glob::{BunGlobWalker, detect_glob_syntax, walk};
use bun_paths::Path;
use bun_sema::util::SharedSort;

use crate::bundle_v2::api::JSBundler::PluginHook;
use crate::bundle_v2::{FileMap, JSBundlerPlugin};

/// The entry points of a bundle, with the files that a `*` matches in its place. One that matches none is left for a plugin or an error.
pub fn expand(entry_points: &[Box<[u8]>], file_map: Option<&FileMap>) -> Vec<Box<[u8]>> {
    (entry_points.iter())
        .flat_map(|entry| expand_one(entry, file_map).unwrap_or_else(|| vec![entry.clone()]))
        .collect()
}

/// The `onResolve` callbacks get such a pattern as it is written. The bundle expands it if they decline.
pub fn is_for_plugins(entry: &[u8], plugins: &JSBundlerPlugin) -> bool {
    strings::contains_char(entry, b'*')
        && plugins.has_any_matches(&bun_paths::fs::Path::init(entry), PluginHook::OnResolve)
}

pub(crate) fn expand_one(entry: &[u8], file_map: Option<&FileMap>) -> Option<Vec<Box<[u8]>>> {
    let absolute = |path: &[u8]| Path::resolve(&[bun_core::top_level_dir(), path]);
    let (before_star, _) = strings::split_once_char(entry, b'*')?;
    if is_file(file_map, entry, &absolute(entry)) {
        return None;
    }
    let last_sep = before_star.iter().rposition(|&c| bun_paths::is_sep(c));
    let (dir, rest) = entry.split_at_checked(last_sep.map_or(0, |at| at + 1))?;

    // "[id]" and "(group)" are names.
    let mut pattern = Vec::new();
    for &c in bun_paths::to_portable(rest).iter() {
        match c {
            b'[' | b'{' | b'(' | b'?' => pattern.extend([b'[', c, b']']),
            b'!' => pattern.extend(b"{!}"),
            _ => pattern.push(c),
        }
    }
    let files = glob_matches(&pattern, &absolute(dir)).filter(|files| !files.is_empty())?;
    Some(files.iter().map(|it| [dir, it].concat().into()).collect())
}

fn is_file(file_map: Option<&FileMap>, entry: &[u8], absolute_entry: &[u8]) -> bool {
    file_map.is_some_and(|file_map| file_map.contains(entry)) || bun_sys::exists(absolute_entry)
}

pub(crate) fn is_entry_pattern(
    file_map: Option<&FileMap>,
    entry: &[u8],
    absolute_entry: &[u8],
) -> bool {
    detect_glob_syntax(entry) && !is_file(file_map, entry, absolute_entry)
}

/// `**` does not go through a symbolic link to a directory. A link to a file matches.
pub(crate) fn glob_matches(pattern: &[u8], working_directory: &[u8]) -> Option<Vec<Vec<u8>>> {
    // `only_files` would leave out the links that are not followed.
    let options = walk::Options::default();
    let mut walker =
        BunGlobWalker::init_with_cwd(pattern, working_directory, options, None).ok()?;
    walker.follow_matched_symlinks();
    let mut iterator = walk::Iterator::new(&mut walker);
    if !matches!(iterator.init(), Ok(Ok(()))) {
        return None;
    }
    let mut matches = Vec::new();
    loop {
        match iterator.next() {
            Ok(Ok(Some(path))) => matches.push(path.into_vec()),
            Ok(Ok(None)) => break,
            Ok(Err(_)) | Err(_) => return None,
        }
    }
    matches.retain(|path| {
        bun_sys::stat(&Path::resolve(&[working_directory, path]))
            .is_ok_and(|stat| bun_sys::is_regular_file(stat.st_mode as bun_sys::Mode))
    });
    matches.shared_sort_unstable();
    Some(matches)
}
