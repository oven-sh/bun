//! Makes sure that an output file does not replace an input file by accident.

use bun_ast::{Loc, Log};
use bun_core::fmt::quote;
use bun_core::strings;
use bun_paths::Path;

use crate::aot::FileIdentity;
use crate::options::BundleOptions;

#[derive(Clone, Copy, PartialEq)]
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

fn hash_of_name(path: &[u8]) -> u64 {
    bun_wyhash::hash_ascii_lowercase(0, bun_paths::basename(path))
}

/// The outputs that have one file name. They cost no `stat` unless an input has that name too.
#[derive(Default)]
struct Outputs<'a> {
    unchecked: Vec<&'a [u8]>,
    existing: bun_hash::FxHashSet<FileIdentity>,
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
    let output_dir = Path::resolve(&[cwd, output_dir]);
    let mut by_name = bun_hash::FxHashMap::<u64, Outputs>::default();
    for output in outputs {
        let same_name = by_name.entry(hash_of_name(output)).or_default();
        same_name.unchecked.push(output);
    }

    let is_in_package = |path: &[u8]| strings::contains(path, b"node_modules");
    let mut overwritten = Vec::new();
    let mut result = Ok(());
    for input in inputs {
        if let Some(outputs) = by_name.get_mut(&hash_of_name(input.path))
            // Saves a `stat` of every "index.js".
            && (!is_in_package(bun_paths::dirname_or_root(input.path)) || is_in_package(&output_dir))
            && outputs.overwrite(&output_dir, input.path)
            // One file can be several modules.
            && !overwritten.contains(&input)
        {
            overwritten.push(input);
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

/// An executable is renamed into place, so it replaces a link to an input and not the input.
pub(crate) fn check_executable<'a>(
    log: &Log,
    options: &BundleOptions<'_>,
    executable: &'a [u8],
    inputs: &mut dyn Iterator<Item = Input<'a>>,
) -> crate::Result<()> {
    let dir = bun_paths::dirname(executable).unwrap_or(b".");
    let mut buf = bun_paths::path_buffer_pool::get();
    // The file system follows a link before a "..". A folder that is yet to be made is no link.
    let dir = &match bun_sys::realpath(&Path::from(dir), &mut buf) {
        Ok(dir) => Path::from(dir),
        Err(_) => Path::resolve(&[bun_paths::fs::FileSystem::instance().top_level_dir(), dir]),
    };
    let name = bun_paths::basename(executable);
    let inputs = &mut inputs.filter(|input| {
        bun_paths::basename(input.path).eq_ignore_ascii_case(name)
            && identity(bun_paths::dirname_or_root(input.path)) == identity(dir)
    });
    check(log, options, dir, &mut core::iter::once(name), inputs)
}
