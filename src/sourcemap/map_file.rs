//! The map of a `// @bun` file on disk: the file that its `sourceMappingURL` comment names, or `<file>.map`.

use std::sync::Arc;

use bun_core::ZStr;
use bun_core::strings;
use bun_paths::Path;
use bun_sys::{Fd, File, FileKind, O, SizeHint};

use crate::{ParseUrl, ParseUrlResultHint, ParsedSourceMap, SourceMapLoadHint};

/// Whether the `sourceMappingURL` line after `line_break` is a comment with no code after it. Such a line is text in
/// a template literal, in a block comment, and in a string that a backslash continues.
pub(crate) fn is_last_comment(text: &[u8], line_break: usize) -> bool {
    let (before, from_comment) = text.split_at(line_break);
    if strings::trim_right(before, b"\r").ends_with(b"\\") {
        return false;
    }
    if strings::contains_char(from_comment, b'`') || strings::contains(from_comment, b"*/") {
        return false;
    }
    strings::split(from_comment, b"\n").all(|line| {
        let line = strings::trim_left(line, b" \t\r");
        line.is_empty() || line.starts_with(b"//")
    })
}

/// The file that the URL of the comment names. `None` if that is `<source_filename>.map`, or no file.
fn linked_path(source_filename: &[u8], url: &[u8]) -> Option<Path> {
    // The name of a module that a plugin made has no directory to resolve against.
    if !bun_paths::is_absolute(source_filename) {
        return None;
    }
    // What `bun build` writes without `publicPath`.
    if url.strip_suffix(b".map") == Some(bun_paths::basename(source_filename)) {
        return None;
    }
    let dir = bun_paths::dirname_or_root(source_filename);
    let url = strings::split_any(url, b"?#").next()?;
    let path = crate::url::file_path_from_url(dir, url)?;
    let is_other_file =
        path.strip_suffix(b".map") != Some(source_filename) && !strings::contains_char(&path, 0);
    is_other_file.then_some(path)
}

/// `None` for anything but a regular file. The text of a module can name any path, and to open a named pipe or to
/// read a device can block.
fn read(path: &ZStr) -> Option<Vec<u8>> {
    let does_not_block = if cfg!(windows) {
        0
    } else {
        O::NONBLOCK | O::NOCTTY
    };
    let file = File::openat(Fd::cwd(), path, O::RDONLY | O::CLOEXEC | does_not_block, 0).ok()?;
    let mut contents = Vec::new();
    #[cfg(windows)]
    let size_hint = {
        if file.kind().ok()? != FileKind::File {
            return None;
        }
        SizeHint::UnknownSize
    };
    // One `fstat` gives the kind and the size.
    #[cfg(not(windows))]
    let size_hint = {
        let stat = file.stat().ok()?;
        if bun_sys::kind_from_mode(stat.st_mode as bun_sys::Mode) != FileKind::File {
            return None;
        }
        let size = usize::try_from(stat.st_size).ok()?;
        contents.try_reserve_exact(size.saturating_add(16)).ok()?;
        SizeHint::ProbablySmall
    };
    file.read_to_end_with_array_list(&mut contents, size_hint)
        .ok()?;
    Some(contents)
}

/// A map names its sources relative to itself, and a frame resolves the name against the directory of the generated
/// file. So the names of a map in another directory become absolute, once.
fn resolve_sources(map: &mut ParsedSourceMap, generated_file: &[u8], map_path: &[u8]) {
    if bun_paths::dirname_or_root(map_path) == bun_paths::dirname_or_root(generated_file) {
        return;
    }
    for name in &mut map.external_source_names {
        if strings::contains(name, b"://") {
            continue;
        }
        let path = crate::mapping::path_of_source(map_path, name);
        *name = crate::url::source_from_path(&path).into_boxed_slice();
    }
}

/// The map of `source_filename` and where it came from. `Ok(None)` if there is no map file. `Err` if no map file
/// that there is can be parsed.
///
/// `link` is the URL of the `sourceMappingURL` comment of the file. The file that it names is the map, and
/// `<source_filename>.map` is the map if that file is missing or is not a map. The order is the other way around for a
/// URL that ends with the name of the file and `.map`. `bun build` writes that after `publicPath`, which is a prefix
/// for where the files are served from and is not relative to the file.
pub(crate) fn load(
    source_filename: &[u8],
    link: Option<&[u8]>,
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> crate::Result<Option<(SourceMapLoadHint, ParseUrl)>> {
    let linked = match load_hint {
        SourceMapLoadHint::IsExternalMap => None,
        _ => link.and_then(|url| linked_path(source_filename, url)),
    };
    let sidecar = (load_hint != SourceMapLoadHint::IsLinkedMap).then(|| {
        let mut path = Path::from(source_filename);
        path.extend_from_slice(b".map");
        path
    });
    let is_sidecar_first = match (&linked, &sidecar) {
        (Some(linked), Some(sidecar)) => {
            bun_paths::basename(linked).ends_with(bun_paths::basename(sidecar))
        }
        _ => false,
    };
    let mut candidates = [
        linked.map(|path| (path, SourceMapLoadHint::IsLinkedMap)),
        sidecar.map(|path| (path, SourceMapLoadHint::IsExternalMap)),
    ];
    if is_sidecar_first {
        candidates.reverse();
    }

    let mut invalid = None;
    for (path, kind) in candidates.into_iter().flatten() {
        let Some(data) = read(&path) else {
            continue;
        };
        match crate::parse_json(&data, result) {
            Ok(mut parsed) => {
                if kind == SourceMapLoadHint::IsLinkedMap
                    && let Some(map) = parsed.map.as_mut().and_then(Arc::get_mut)
                {
                    resolve_sources(map, source_filename, &path);
                }
                return Ok(Some((kind, parsed)));
            }
            Err(err) => {
                invalid.get_or_insert(err);
            }
        }
    }
    invalid.map_or(Ok(None), Err)
}
