//! Makes sure that an output file does not replace an input file by accident.

use bun_ast::{Loc, Log};
use bun_core::fmt::quote;
use bun_core::strings;
use bun_paths::Path;
use bun_resolver::dir_info::cached_real_path;

use crate::aot::FileIdentity;
use crate::options::BundleOptions;

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(crate) struct Input<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) is_loaded_by_plugin: bool,
}

fn identity(path: &[u8]) -> Option<FileIdentity> {
    let stat = bun_sys::stat(&Path::from(path)).ok()?;
    Some(FileIdentity::new(
        stat.st_dev as u64,
        stat.st_ino as u64,
        || Some(path.to_vec()),
    ))
}

pub(crate) fn is_same_file(a: &[u8], b: &[u8]) -> bool {
    identity(a).is_some_and(|a| Some(a) == identity(b))
}

pub(crate) fn has_contents(path: &Path, contents: &[u8]) -> bool {
    // Only a regular file is read: opening a FIFO would wait for a writer.
    bun_sys::stat(path)
        .is_ok_and(|it| bun_sys::S::ISREG(it.st_mode as _) && it.st_size as usize == contents.len())
        && bun_sys::File::read_from(bun_sys::Fd::cwd(), path).is_ok_and(|it| it == contents)
}

/// Where the OS will find `dir`, which may not exist yet. Except on Windows, ".." leaves the target of a link:
/// with "link" -> "deploy/current", "link/.." is "deploy".
pub(crate) fn resolve_output_dir(dir: &[u8]) -> Path {
    if cfg!(windows) || !strings::contains(dir, b"..") {
        return Path::resolve(&[bun_core::top_level_dir(), dir]);
    }
    let start: &[u8] = if bun_paths::is_absolute(dir) {
        b"/"
    } else {
        bun_core::top_level_dir()
    };
    let mut buffer = bun_paths::path_buffer_pool::get();
    bun_paths::components(dir).fold(Path::from(start), |parent, name| {
        let real = (name == b"..").then(|| bun_sys::realpath(&parent, &mut buffer).ok());
        Path::resolve(&[real.flatten().unwrap_or(&parent), name])
    })
}

fn hash_of_name(path: &[u8]) -> u64 {
    bun_wyhash::hash_ascii_lowercase(0, bun_paths::basename(path))
}

/// The outputs that have one file name. They cost no `stat` unless an input has that name too.
#[derive(Default)]
struct Outputs<'a> {
    unchecked: Vec<&'a [u8]>,
    existing: bun_hash::FxHashSet<FileIdentity>,
    is_any_in_package: bool,
}

impl Outputs<'_> {
    fn overwrite(&mut self, output_dir: &[u8], input: &[u8]) -> bool {
        while let Some(output) = self.unchecked.pop() {
            if let Some(file) = identity(&Path::resolve(&[output_dir, output])) {
                self.existing.insert(file);
            }
        }
        !self.existing.is_empty()
            && identity(input).is_some_and(|file| self.existing.contains(&file))
    }
}

/// `outputs` are relative to `output_dir`. Logs the reason if they must not be written.
pub(crate) fn check<'a>(
    log: &Log,
    options: &BundleOptions<'_>,
    output_dir: &[u8],
    outputs: &mut dyn Iterator<Item = &'a [u8]>,
    inputs: &mut dyn Iterator<Item = Input<'a>>,
) -> crate::Result<()> {
    if options.output.allow_overwrite {
        return Ok(());
    }

    let cwd = bun_paths::fs::FileSystem::instance().top_level_dir();
    // If "node_modules/p" links to "pkg", then "node_modules/p/sub/.." resolves to "pkg",
    // but an input in it can still be spelled "node_modules/p/i.js".
    let dir_with_links = Path::resolve(&[cwd, output_dir]);
    let output_dir = resolve_output_dir(output_dir);
    let is_in_package = |path: &[u8]| strings::contains(path, b"node_modules");
    let is_dir_in_package = is_in_package(&dir_with_links) || is_in_package(&output_dir);
    let mut by_name = bun_hash::FxHashMap::<u64, Outputs>::default();
    for output in outputs {
        let same_name = by_name.entry(hash_of_name(output)).or_default();
        same_name.unchecked.push(output);
        same_name.is_any_in_package |= is_dir_in_package || is_in_package(output);
    }

    // A link can lead from the output directory into a package, or from a package out to it.
    let real_output_dir = core::cell::LazyCell::new(|| {
        let mut buffer = bun_paths::path_buffer_pool::get();
        bun_sys::realpath(&output_dir, &mut buffer)
            .ok()
            .map(<[u8]>::to_vec)
    });
    let is_in_output_dir = |dir: &[u8]| {
        (real_output_dir.as_ref())
            .and_then(|it| bun_paths::strip_prefix(cached_real_path(dir), it))
            // `--outdir=.` contains all of "node_modules". `is_any_in_package` covers an output in there.
            .is_some_and(|rest| !is_in_package(rest))
    };

    let mut overwritten = bun_hash::FxHashSet::default();
    let mut result = Ok(());
    for input in inputs {
        if let Some(outputs) = by_name.get_mut(&hash_of_name(input.path))
            && let dir = bun_paths::dirname_or_root(input.path)
            // Saves a `stat` of every "index.js". An installed "file:." can also be a hard link to the last output.
            && (!is_in_package(dir) || outputs.is_any_in_package || is_in_output_dir(dir))
            && outputs.overwrite(&output_dir, input.path)
            // One file can be several modules.
            && overwritten.insert(input)
        {
            let path = Path::relative(cwd, input.path).into_portable();
            let path = quote(&path);
            let hint = "(use \"--allow-overwrite\" or \"allowOverwrite: true\" to allow this)";
            // A plugin can make up a path, and then the file is only what the last build wrote.
            if input.is_loaded_by_plugin {
                log.add_warning_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("Overwriting input file {path} {hint}"),
                );
            } else {
                log.add_error_fmt(
                    None,
                    Loc::EMPTY,
                    format_args!("Refusing to overwrite input file {path} {hint}"),
                );
                result = Err(crate::Error::BuildFailed);
            }
        }
    }
    result
}
