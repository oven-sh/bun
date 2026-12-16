use bun_core::strings;
use bun_glob::matcher::{Shape, match_prepared};
use bun_glob::{BunGlobWalker, Dots, detect_glob_syntax, walk};
use bun_paths::Path;
use bun_sema::util::SharedSort;
use bun_sys::{E, FileKind};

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
    let source_dir = bun_core::top_level_dir();
    if !strings::contains_char(entry, b'*')
        || is_file(file_map, entry, &Path::resolve(&[source_dir, entry]))
    {
        return None;
    }
    resolve_glob(source_dir, entry).filter(|files| !files.is_empty())
}

fn resolve_glob(source_dir: &[u8], import_path_pattern: &[u8]) -> Option<Vec<Box<[u8]>>> {
    // Handle leading directories in the pattern (including "../")
    let (first_prefix, _) = strings::split_once_char(import_path_pattern, b'*')?;
    let last_sep = first_prefix.iter().rposition(|&c| bun_paths::is_sep(c));
    let (dir_prefix, rest) =
        import_path_pattern.split_at_checked(last_sep.map_or(0, |at| at + 1))?;
    let source_dir = Path::resolve(&[source_dir, dir_prefix]);

    // "[id]" and "(group)" are names.
    let mut pattern = Vec::new();
    for &c in bun_paths::to_portable(rest).iter() {
        match c {
            b'[' | b'{' | b'(' | b'?' => pattern.extend([b'[', c, b']']),
            b'!' => pattern.extend(b"{!}"),
            _ => pattern.push(c),
        }
    }
    let shape = Shape::of(&pattern);
    let can_match_on_slash = strings::split(&pattern, b"/").any(|part| part == b"**");

    // As in a shell, and unlike in esbuild, "*/a.ts" looks into directories and no wildcard matches a leading dot.
    let depth = strings::count_char(&pattern, b'/');
    let can_match_hidden = strings::split(&pattern, b"/").any(|part| part.starts_with(b"."));

    let mut results = Vec::new();
    let mut to_visit = vec![Vec::new()];
    while let Some(dir) = to_visit.pop() {
        let mut abs_path = Path::join(&[&source_dir, &dir]);
        let opened = match bun_sys::Dir::open(&abs_path).map_err(|err| err.get_errno()) {
            Ok(opened) => opened,
            // Just pretend this directory is empty if we can't access it
            Err(E::EACCES | E::EPERM | E::ENOENT | E::ENOTDIR) => continue,
            Err(_) => return None,
        };
        let mut entries = bun_sys::iterate_dir(opened.fd());
        while let Some(entry) = entries.next().ok()? {
            let key = entry.name.slice_u8();
            let kind = match entry.kind() {
                // Windows lists every reparse point as a link.
                FileKind::Unknown | FileKind::SymLink => {
                    kind_of(bun_sys::lstat(&abs_path.push_scoped(key)))
                }
                kind => kind,
            };
            match kind {
                // To avoid infinite loops, don't follow any symlinks
                FileKind::Directory => {
                    if (can_match_on_slash || strings::count_char(&dir, b'/') < depth)
                        && (can_match_hidden || !key.starts_with(b"."))
                    {
                        to_visit.push([&dir, key, b"/"].concat());
                    }
                }
                _ => {
                    let rel_path = [&dir, key].concat();
                    if match_prepared::<{ cfg!(windows) }>(&pattern, &shape, &rel_path, Dots::Hide)
                        .matches()
                        && (kind == FileKind::File
                            || kind_of(bun_sys::stat(&abs_path.push_scoped(key))) == FileKind::File)
                    {
                        results.push(rel_path);
                    }
                }
            }
        }
    }

    results.shared_sort_unstable();
    Some(
        (results.iter())
            .map(|it| [dir_prefix, &bun_paths::to_native(it)].concat().into())
            .collect(),
    )
}

fn kind_of(stat: bun_sys::Maybe<bun_sys::Stat>) -> FileKind {
    stat.map_or(FileKind::Unknown, |it| {
        bun_sys::kind_from_mode(it.st_mode as _)
    })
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

pub(crate) fn glob_matches(pattern: &[u8], working_directory: &[u8]) -> Option<Vec<Vec<u8>>> {
    let mut walker = BunGlobWalker::init_with_cwd(
        pattern,
        working_directory,
        walk::Options {
            follow_symlinks: true,
            only_files: true,
            ..Default::default()
        },
        None,
    );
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
    matches.shared_sort_unstable();
    Some(matches)
}
