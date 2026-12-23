//! The map of a `// @bun` file on disk: the file that its `sourceMappingURL` comment names, or `<file>.map`.

use std::sync::Arc;

use bun_core::strings;
use bun_core::{Utf8Bytes, ZStr};
use bun_paths::Path;
use bun_sys::{File, SizeHint};

use crate::{ParseUrl, ParseUrlResultHint, ParsedSourceMap, SourceMapLoadHint, debug_id};

/// A `sourceMappingURL` comment that can name a map file: [`is_last_comment`], and its URL is not a `data:` URL.
pub(crate) struct Link<'a> {
    /// The file that has the comment. Its text is 8-bit: the loader does not decode a `// @bun` file.
    pub text: &'a [u8],
    /// The index in `text` of the line break before the comment.
    pub line_break: usize,
    pub url: Utf8Bytes<'a>,
}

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

/// `None` for anything but a regular file, which the text of a module can name too.
fn read(path: &ZStr) -> Option<Vec<u8>> {
    let (file, size) = File::open_regular(path).ok()??;
    let mut contents = Vec::new();
    contents.try_reserve_exact(size.saturating_add(16)).ok()?;
    file.read_to_end_with_array_list(&mut contents, SizeHint::ProbablySmall)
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
/// that there is can be used.
///
/// The file that `link` names is the map, and `<source_filename>.map` is the map if that file is missing or is not
/// a map. Two things change the order:
/// - The named file is called `<file>.map` and is in another directory. `bun build` writes that after `publicPath`,
///   which is a prefix for where the files are served from and is not relative to the file. `<source_filename>.map`
///   goes first.
/// - The debug id. A file that was renamed with its map still names the old map, which can be of another build
///   now. A map with the id of the file is the map. A map with another id is not: the named file never, and
///   `<source_filename>.map` only if there is no other map.
pub(crate) fn load(
    source_filename: &[u8],
    link: Option<&Link<'_>>,
    load_hint: SourceMapLoadHint,
    result: ParseUrlResultHint,
) -> crate::Result<Option<(SourceMapLoadHint, ParseUrl)>> {
    let linked = match load_hint {
        SourceMapLoadHint::IsExternalMap => None,
        _ => link.and_then(|link| Some((link, linked_path(source_filename, &link.url)?))),
    };
    let sidecar = (load_hint != SourceMapLoadHint::IsLinkedMap).then(|| {
        let mut path = Path::from(source_filename);
        path.extend_from_slice(b".map");
        path
    });
    // Without a named file there is nothing to choose, and `<source_filename>.map` is the map as it is.
    let file_id = linked
        .as_ref()
        .and_then(|(link, _)| debug_id::above_comment(link.text, link.line_break));
    let is_sidecar_first = match (&linked, &sidecar) {
        (Some((_, linked)), Some(sidecar)) => {
            bun_paths::basename(linked) == bun_paths::basename(sidecar)
        }
        _ => false,
    };
    let mut candidates = [
        linked.map(|(_, path)| (path, SourceMapLoadHint::IsLinkedMap)),
        sidecar.map(|path| (path, SourceMapLoadHint::IsExternalMap)),
    ];
    if is_sidecar_first {
        candidates.reverse();
    }

    let mut unusable = None;
    let mut without_id = None;
    let mut sidecar_of_other_file = None;
    for (path, kind) in candidates.into_iter().flatten() {
        let Some(data) = read(&path) else {
            continue;
        };
        match crate::parse_json_of(&data, result, file_id) {
            Ok((mut parsed, has_id_of_file)) => {
                if kind == SourceMapLoadHint::IsLinkedMap
                    && let Some(map) = parsed.map.as_mut().and_then(Arc::get_mut)
                {
                    resolve_sources(map, source_filename, &path);
                }
                if has_id_of_file || file_id.is_none() {
                    return Ok(Some((kind, parsed)));
                }
                // The next file can have the id of this file.
                without_id.get_or_insert((kind, parsed));
            }
            Err(crate::Error::DebugIdMismatch) if kind == SourceMapLoadHint::IsExternalMap => {
                sidecar_of_other_file = Some(data);
            }
            Err(err) => {
                unusable.get_or_insert(err);
            }
        }
    }
    if without_id.is_some() {
        return Ok(without_id);
    }
    if let Some(data) = sidecar_of_other_file {
        let parsed = crate::parse_json(&data, result)?;
        return Ok(Some((SourceMapLoadHint::IsExternalMap, parsed)));
    }
    unusable.map_or(Ok(None), Err)
}
