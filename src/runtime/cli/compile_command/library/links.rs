//! Files are written through links, and a link in `--outdir` can lead to a file of the project.

use std::collections::{BTreeMap, BTreeSet};

use bun_alloc::Arena;
use bun_ast::{Expr, Log};
use bun_bundler::options::{OutputFile, OutputFileValue, PendingWrites};
use bun_options_types::context::ContextData;
use bun_paths::{Path, to_portable, without_leading_dot_slash};
use bun_sys::{S, Stat};

use super::package_files::{find_documents, pattern_for};
use super::{LibraryError, Project, real_path};

/// Only the linker knows what is imported, so the documents, which are written later, are looked at too.
pub(crate) fn make_room_for_bundles(writes: &PendingWrites<'_>, log: &mut Log) -> bool {
    let project = Project::find(bun_resolver::fs::FileSystem::get().top_level_dir());
    let documents = find_documents(&project.directory);
    let documents = PendingWrites {
        output_dir: writes.output_dir,
        outputs: documents.iter().map(Vec::as_slice).collect(),
        entry_points: Vec::new(),
        modules: writes.inputs.clone(),
        inputs: writes.inputs.clone(),
    };
    make_room_in_outdir(&documents, log) && make_room_in_outdir(writes, log)
}

fn make_room_in_outdir(writes: &PendingWrites<'_>, log: &mut Log) -> bool {
    let result = find_links(writes).and_then(|links| {
        links.into_iter().try_for_each(|link| {
            bun_sys::unlink(&Path::from(&link)).map_err(|error| LibraryError::LinkNotReplaced {
                link,
                code: error.name(),
            })
        })
    });
    result.inspect_err(|it| it.add_to(log)).is_ok()
}

/// For the files that the linker hasn't written. `sources`: of the declaration files.
pub(crate) fn make_room_for_package(
    ctx: &ContextData,
    sources: &[Vec<u8>],
    output_files: &[OutputFile],
    log: &mut Log,
) -> bool {
    let project = Project::find(ctx.args.absolute_working_dir.as_deref().unwrap_or_default());
    let pending = (output_files.iter()).filter(|it| !matches!(it.value, OutputFileValue::Saved(_)));
    let writes = PendingWrites {
        output_dir: &ctx.bundler_options.outdir,
        outputs: pending.map(|it| &*it.dest_path).collect(),
        entry_points: Vec::new(),
        modules: Vec::new(),
        inputs: (sources.iter().map(Vec::as_slice))
            .chain(project.package_json.iter().map(|it| &it.path[..]))
            .collect(),
    };
    make_room_in_outdir(&writes, log)
}

/// The names to remove before anything is written.
fn find_links(writes: &PendingWrites<'_>) -> Result<BTreeSet<Vec<u8>>, LibraryError> {
    let identity = |found: &Stat| (found.st_dev, found.st_ino);
    let is_link = |found: &Stat| S::ISLNK(found.st_mode as _);
    let inputs: BTreeMap<_, &[u8]> = (writes.inputs.iter())
        .filter_map(|&it| Some((identity(&bun_sys::stat(&Path::from(it)).ok()?), it)))
        .collect();
    let mut folders: BTreeSet<&[u8]> = BTreeSet::new();
    let mut links = BTreeSet::new();
    for output in writes
        .outputs
        .iter()
        .map(|it| without_leading_dot_slash(it))
    {
        if bun_paths::climbs_out(output) {
            let output = output.to_vec();
            return Err(LibraryError::OutputOutsideOutdir { output });
        }
        let above = bun_paths::ancestors::<u8>(output).skip(1);
        for folder in above.take_while(|it| folders.insert(it)) {
            let link = Path::from_parts(&[writes.output_dir, folder]);
            if bun_sys::lstat(&link).is_ok_and(|it| is_link(&it)) {
                let (output, link) = (output.to_vec(), link.to_vec());
                return Err(LibraryError::LinkedFolderInOutdir { output, link });
            }
        }
        let path = Path::from_parts(&[writes.output_dir, output]);
        let Ok(found) = bun_sys::lstat(&path) else {
            continue;
        };
        let input = inputs.get(&identity(&found));
        let is_input = input.is_some_and(|it| real_path(it) == real_path(&path));
        if is_input && input.is_some_and(|it| writes.entry_points.contains(it)) {
            let entry_point = path.to_vec();
            return Err(LibraryError::EntryPointInsideOutdir { entry_point });
        }
        if is_input
            && input.is_some_and(|it| writes.modules.contains(it))
            && !is_from_earlier_build(writes.output_dir, output)
        {
            let module = path.to_vec();
            return Err(LibraryError::ModuleInsideOutdir { module });
        }
        // Other hard links stay: `bun install` makes them for a `file:` dependency.
        if is_link(&found) || input.is_some() && !is_input && found.st_nlink > 1 {
            links.insert(path.to_vec());
        }
    }
    Ok(links)
}

fn is_from_earlier_build(outdir: &[u8], output: &[u8]) -> bool {
    let earlier = Project::find(outdir);
    let (arena, pattern) = (Arena::new(), pattern_for(&to_portable(output)));
    let package_json = earlier.parse_package_json(&arena).ok().flatten();
    let files = package_json.and_then(|it| it.get(b"files"));
    let mut files = files.as_ref().and_then(Expr::as_array);
    real_path(&earlier.directory) == real_path(outdir)
        && core::iter::from_fn(|| files.as_mut()?.next())
            .any(|it| it.as_utf8_string_literal() == Some(&pattern))
}
