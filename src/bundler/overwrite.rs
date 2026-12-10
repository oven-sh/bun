//! Makes sure that an output file does not replace an input file by accident.

use bun_ast::{Loc, Log};
use bun_core::fmt::quote;
use bun_core::strings;
use bun_paths::Path;

use crate::aot::FileIdentity;
use crate::options::{BundleOptions, Destination};

pub(crate) struct Input<'a> {
    pub(crate) path: &'a [u8],
    pub(crate) is_entry_point: bool,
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
    let mut existing = bun_hash::FxHashMap::<Vec<u8>, Vec<FileIdentity>>::default();
    for output in outputs {
        if let Some(file) = identity(&Path::resolve(&[&output_dir, output])) {
            let name = bun_paths::basename(output).to_ascii_lowercase();
            existing.entry(name).or_default().push(file);
        }
    }
    if existing.is_empty() {
        return Ok(());
    }

    let is_in_package = |path: &[u8]| strings::contains(path, b"node_modules");
    let mut overwritten = Vec::new();
    let mut overwrites_entry_point = false;
    let mut overwrites_stylesheet = false;
    let mut writes_next_to_entry_point = false;
    for input in inputs {
        let parent = bun_paths::dirname_or_root(input.path);
        writes_next_to_entry_point |=
            input.is_entry_point && bun_paths::strip_prefix(parent, &output_dir) == Some(b"");

        // Saves a `stat` of every "index.js".
        if (!is_in_package(parent) || is_in_package(&output_dir))
            && let Some(outputs) =
                existing.get(&bun_paths::basename(input.path).to_ascii_lowercase())
            && let Some(file) = identity(input.path)
            && outputs.iter().any(|output| output.is_same_file(&file))
        {
            // One file can be several modules.
            if !overwritten.contains(&input.path) {
                overwritten.push(input.path);
            }
            overwrites_entry_point |= input.is_entry_point;
            // Other files can be left from the last build: a plugin can make up a path, and
            // "./a.js" means "a.ts" only until "a.js" exists.
            overwrites_stylesheet |= input.path.ends_with(b".css") && !input.is_loaded_by_plugin;
        }
    }

    // Builds that minify in place, or bundle what another tool wrote to the output directory, rely on this.
    let may_be_intended = match options.destination {
        Destination::Stdout => false,
        Destination::File(_) => true,
        Destination::OutputDir => {
            !writes_next_to_entry_point || overwrites_entry_point || !overwrites_stylesheet
        }
    };
    for path in &overwritten {
        let path = Path::relative(cwd, path).into_portable();
        let path = quote(&path);
        let hint = "(use \"--allow-overwrite\" or \"allowOverwrite: true\" to allow this)";
        if may_be_intended {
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
        }
    }
    if may_be_intended || overwritten.is_empty() {
        Ok(())
    } else {
        Err(crate::Error::BuildFailed)
    }
}
