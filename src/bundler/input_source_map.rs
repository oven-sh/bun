//! Follows the `sourceMappingURL` comment of an input file.

use std::borrow::Cow;

use bun_ast::{Log, Range, Source};
use bun_core::strings;
use bun_paths::Path;
use bun_resolver::DataURL;
use bun_resolver::data_url::{DecodeDataError, ParseDataURLError};
use bun_sourcemap::input_source_map::{Budget, InputSourceMap, SourceLocation};
use bun_sys::{Fd, File, FileKind, O};

/// In proportion to the file, because any number of files can link to one map.
fn budget_for(source: &Source, is_dependency: bool) -> Budget {
    let base = if is_dependency { 64 << 10 } else { 16 << 20 };
    Budget(base + source.contents.len().saturating_mul(32).min(512 << 20))
}

#[rustfmt::skip]
const SOURCE_EXTENSIONS: &[&[u8]] = &[
    b".js", b".jsx", b".mjs", b".cjs", b".ts", b".tsx", b".mts", b".cts", b".coffee", b".vue",
    b".svelte", b".astro", b".css", b".scss", b".sass", b".less", b".styl", b".pcss",
];

/// What a map names ends up in the output's map, which is often published. So it can only name files
/// of its own package, or of the project if it is not in a package, or else of its own directory.
struct Reader<'a> {
    root: &'a [u8],
    is_in_project: bool,
}

impl<'a> Reader<'a> {
    /// `None` for a directory above the project, which can hold any number of others.
    fn new(dir: &'a [u8], is_dependency: bool) -> Option<Self> {
        let cwd = bun_paths::fs::FileSystem::instance().top_level_dir();
        let is_package = |dir: &&[u8]| {
            let mut parent = bun_paths::dirname_or_root(dir);
            if bun_paths::basename(parent).starts_with(b"@") {
                parent = bun_paths::dirname_or_root(parent);
            }
            // A package in the install cache has no "node_modules" around it.
            bun_paths::basename(parent) == b"node_modules"
                || (is_dependency && !bun_paths::fs::Path::init(dir).is_dependency())
        };
        let contains_cwd = |dir: &&[u8]| bun_paths::strip_prefix(cwd, dir).is_some();
        let is_below_cwd = |path: &[u8]| bun_paths::strip_prefix(path, cwd).is_some();
        let is_cwd_whole_disk = bun_paths::ancestors(cwd).nth(1).is_none();
        let is_in_project = is_below_cwd(dir) && !is_cwd_whole_disk;
        let root = bun_paths::ancestors(dir)
            .find(|dir| is_package(dir) || contains_cwd(dir))
            .filter(|root| is_in_project || is_package(root));
        let linked_package = || {
            bun_paths::ancestors(dir)
                .take_while(|dir| !contains_cwd(dir))
                .find(|dir| bun_sys::exists(&Path::from_parts(&[dir, b"package.json"])))
        };
        let own_directory = || Some(dir).filter(|dir| !contains_cwd(dir));
        Some(Self {
            root: root.or_else(linked_package).or_else(own_directory)?,
            is_in_project,
        })
    }

    /// Published maps have sources like "../../src/index.ts", which is also a file of the project.
    fn name_inside_root(&self, path: &[u8]) -> Path {
        let mut name = Path::from(self.root);
        name.push_inside(&Path::relative(self.root, path));
        name
    }

    fn read(&self, path: &[u8], budget: &mut Budget) -> Option<Vec<u8>> {
        // Checked first because on Windows it is enough to open `\\host\share` to log in to it.
        bun_paths::strip_prefix(path, self.root).filter(|it| !strings::contains_char(it, 0))?;

        let does_not_block = if cfg!(windows) {
            0
        } else {
            O::NONBLOCK | O::NOCTTY
        };
        let file = File::open(
            &Path::from(path),
            O::RDONLY | O::CLOEXEC | does_not_block,
            0,
        )
        .ok()?;
        if file.kind().ok()? != FileKind::File || !self.really_contains(&file)? {
            return None;
        }

        let size = file.get_end_pos().ok()?;
        budget.spend(size).ok()?;
        let mut contents = vec![0; size];
        let len = file.read_all(&mut contents).ok()?;
        contents.truncate(len);
        Some(contents)
    }

    /// After following symbolic links.
    fn really_contains(&self, file: &File) -> Option<bool> {
        let mut buffer = bun_paths::path_buffer_pool::get();
        let real_path = file.get_path(&mut buffer).ok()?;
        if bun_paths::strip_prefix(real_path, self.root).is_some() {
            return Some(true);
        }
        let root = File::from_fd(bun_sys::open_dir_at(Fd::cwd(), self.root).ok()?);
        let mut buffer = bun_paths::path_buffer_pool::get();
        Some(bun_paths::strip_prefix(real_path, root.get_path(&mut buffer).ok()?).is_some())
    }
}

/// The file that `url` names, relative to `dir`. `None` if it has a host, or a scheme other than `file:`.
fn file_path_from_url(dir: &[u8], url: &[u8]) -> Option<Path> {
    let has_drive = |path: &[u8]| {
        cfg!(windows)
            && matches!(path, [drive, b':', b'/' | b'\\', ..] if drive.is_ascii_alphabetic())
    };
    let has_scheme = strings::index_of_any(url, b":/").and_then(|i| url.get(i)) == Some(&b':');
    let path = match url.strip_prefix(b"file://") {
        Some(rest) => {
            Some(strings::trim_prefix(rest, b"localhost")).filter(|it| it.starts_with(b"/"))?
        }
        // Tools that are older than the specification write absolute paths.
        None if has_scheme && !has_drive(url) => return None,
        None => url,
    };
    let path = bun_url::PercentEncoding::decode_lenient_alloc(path);
    let path = match &*path {
        path if !strings::is_valid_utf8(path) => return None,
        [] | [b'/' | b'\\', b'/' | b'\\', ..] => return None,
        [b'/', rest @ ..] if has_drive(rest) => rest,
        path => path,
    };
    Some(Path::resolve(&[
        dir,
        &bun_paths::portable::from_portable_rooted(path),
    ]))
}

#[derive(Debug, Clone, Copy, thiserror::Error)]
pub(crate) enum InvalidMap {
    #[error(transparent)]
    DataUrl(#[from] ParseDataURLError),
    #[error(transparent)]
    Decode(#[from] DecodeDataError),
    #[error(transparent)]
    SourceMap(#[from] bun_sourcemap::Error),
}

/// Loads the map that `comment` links to. A missing map is not an error.
#[optimize(size)]
pub(crate) fn load(source: &Source, comment: Range) -> Result<Option<InputSourceMap>, InvalidMap> {
    let url = source.text_for_range(comment);
    let is_dependency = source.path.is_dependency();
    let budget = &mut budget_for(source, is_dependency);
    let mut files = None;
    if source.path.is_file() && bun_paths::is_absolute(source.path.text) {
        let dir = bun_paths::dirname_or_root(source.path.text);
        let Some(reader) = Reader::new(dir, is_dependency) else {
            return Ok(None);
        };
        files = Some((reader, Cow::Borrowed(dir)));
    }

    let json = match DataURL::parse(url)? {
        Some(data_url) => Some(data_url.decode_data()?),
        None => files.as_mut().and_then(|(reader, dir)| {
            let path = file_path_from_url(dir, strings::split_any(url, b"?#").next()?)?;
            *dir = Cow::Owned(bun_paths::dirname_or_root(&path).to_vec());
            reader.read(&path, budget)
        }),
    };
    let Some(json) = json else {
        return Ok(None);
    };
    let Some(mut map) = InputSourceMap::parse(&json, budget)? else {
        return Ok(None);
    };

    if let Some((reader, dir)) = &files {
        for original in &mut map.sources {
            let path = match &original.location {
                SourceLocation::Url(url) if url.is_empty() => Some(Path::from(source.path.text)),
                SourceLocation::Url(url) => file_path_from_url(dir, url),
                SourceLocation::File(_) => None,
            };
            let Some(mut path) = path else {
                continue;
            };
            budget.spend(path.len())?;
            // A file that was minified in place names itself, and its original is gone.
            if original.quoted_contents.is_none()
                && SOURCE_EXTENSIONS.contains(&bun_paths::extension(&path))
                && let Some(contents) = reader.read(&path, budget)
                && contents != *source.contents
            {
                original.set_contents(strings::without_utf8_bom(&contents));
                let quoted_len = original.quoted_contents.as_deref().map_or(0, <[u8]>::len);
                let escapes = quoted_len.saturating_sub(contents.len());
                budget.spend(escapes)?;
            }
            if is_dependency {
                path = reader.name_inside_root(&path);
            }
            original.location = SourceLocation::File(path.to_vec().into());
        }
    }

    let is_own_code = !is_dependency
        && !source.path.is_data_url()
        && files.is_none_or(|(reader, _)| reader.is_in_project);
    if !is_own_code {
        // Whatever reads the output's map next looks for missing or empty contents on disk, without these limits.
        for original in &mut map.sources {
            match original.quoted_contents.as_deref() {
                None => return Ok(None),
                Some(b"\"\"") => original.set_contents(b"\n"),
                Some(_) => {}
            }
        }
    }
    Ok(Some(map))
}

pub(crate) fn warn_about_invalid_map(
    log: &Log,
    source: &Source,
    comment: Range,
    reason: InvalidMap,
) {
    if !source.path.is_dependency() {
        log.add_warning_fmt_no_excerpt(
            source,
            comment.loc,
            format_args!("Ignoring the invalid source map of this file ({reason})"),
        );
    }
}
