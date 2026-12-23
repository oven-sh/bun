//! A file next to the metadata of each crate, which `cargo-mordant` and dependents read.

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{self, Path, PathBuf};
use std::sync::{Mutex, PoisonError};
use std::{env, fs};

use rustc_hir::def_id::{CrateNum, DefId};
use rustc_middle::ty::TyCtxt;
use rustc_session::config::OutFileName;
use rustc_session::output::filename_for_metadata;

use super::cfg;
use super::lower::origin;
use super::rejection::{Rejection, refuse_crate};
use crate::protocol::{PROOF_UNPUBLISHED_ENV, record};

/// Whether the package can't be published, so that a run can check all callers.
pub(super) fn is_unpublished() -> bool {
    let unpublished = env::var_os(PROOF_UNPUBLISHED_ENV).unwrap_or_default();
    let own = env::var_os("CARGO_MANIFEST_DIR");
    own.is_some_and(|own| env::split_paths(&unpublished).any(|it| it == Path::new(&own)))
}

pub(super) fn write(tcx: TyCtxt<'_>, lines: &[String]) {
    let outputs = tcx.output_filenames(());
    if let OutFileName::Real(metadata) = filename_for_metadata(tcx.sess, outputs) {
        let path = metadata.with_extension(record::EXTENSION);
        if let Err(err) = fs::write(&path, lines.join("\n")) {
            refuse_crate(tcx, Rejection::RecordNotWritten { path: &path, err });
        }
    }
}

/// The lines for any crate that is compiled for the target.
pub(super) fn of_crate(tcx: TyCtxt<'_>) -> Vec<String> {
    let given = tcx.sess.opts.externs.iter().filter_map(|it| it.1.files());
    let dependencies =
        (given.flatten()).map(|it| format!("{}\t{}", record::DEPENDENCY, it.original().display()));
    let with_unsafe = (tcx.hir_body_owners())
        .filter(|&it| origin::has_unsafe_block(tcx, it))
        .map(|it| unsafe_block_in(tcx, it.to_def_id()));
    let reexports = (cfg::names_of_obligations(tcx).filter(|it| it.1)).map(|it| it.0.to_string());
    // They can be re-exported without being named, as part of a module.
    let inherited = obligations_of_dependencies(tcx);
    let reexports = (reexports.chain(inherited)).map(|it| format!("{}\t{it}", record::OBLIGATION));
    let lines = (dependencies.chain(of_sources(tcx)).chain(with_unsafe)).chain(reexports);
    lines.chain([record::TARGET.to_string()]).collect()
}

pub(super) fn of_sources(tcx: TyCtxt<'_>) -> Vec<String> {
    (tcx.sess.source_map().files().iter())
        .filter(|it| !it.is_imported())
        // Not canonical, so that the checksum changes with the target of a link.
        .filter_map(|it| path::absolute(it.name.clone().into_local_path()?).ok())
        .map(|it| (record::checksum(&it), it))
        .map(|(sum, it)| format!("{}\t{sum}\t{}", record::SOURCE, it.display()))
        .collect()
}

fn unsafe_block_in(tcx: TyCtxt<'_>, def: DefId) -> String {
    format!("unsafe\t{}", tcx.def_path_hash(def).0.to_hex())
}

pub(super) fn of_leaf(tcx: TyCtxt<'_>, def: DefId) -> String {
    format!("leaf\t{}", tcx.def_path_hash(def).0.to_hex())
}

pub(super) fn is_leaf(tcx: TyCtxt<'_>, def: DefId) -> bool {
    !def.is_local() && has_line(tcx, def.krate, &of_leaf(tcx, def))
}

fn read<T>(metadata: &Path, with: impl FnOnce(&BTreeSet<String>) -> T) -> T {
    static READ: Mutex<BTreeMap<PathBuf, BTreeSet<String>>> = Mutex::new(BTreeMap::new());
    let mut read = READ.lock().unwrap_or_else(PoisonError::into_inner);
    if !read.contains_key(metadata) {
        let text = fs::read_to_string(metadata.with_extension(record::EXTENSION));
        let lines = text.iter().flat_map(|it| it.lines()).map(String::from);
        read.insert(metadata.into(), lines.collect());
    }
    with(&read[metadata])
}

fn has_line(tcx: TyCtxt<'_>, krate: CrateNum, line: &str) -> bool {
    let mut files = tcx.used_crate_source(krate).paths();
    files.any(|it| read(it, |lines| lines.contains(line)))
}

pub(super) fn of_obligation(tcx: TyCtxt<'_>, def: DefId) -> String {
    format!("{}\t{}", record::OBLIGATION, tcx.item_name(def))
}

pub(super) fn obligations_of_dependencies(tcx: TyCtxt<'_>) -> HashSet<String> {
    let loaded = (tcx.crates(()).iter()).flat_map(|&it| tcx.used_crate_source(it).paths());
    // A crate is not loaded if a `cfg` removes each use of it.
    let given = tcx.sess.opts.externs.iter().filter_map(|it| it.1.files());
    let mut names = HashSet::new();
    for file in loaded.chain(given.flatten().map(|it| it.original())) {
        read(file, |lines| {
            let lines = lines.iter().filter_map(|it| it.split_once('\t'));
            let found = lines.filter(|it| it.0 == record::OBLIGATION);
            names.extend(found.map(|it| it.1.to_string()));
        });
    }
    names
}

pub(super) fn exists(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    has_line(tcx, krate, record::TARGET)
}

/// Whether the crate registers the tool.
pub(super) fn has_attributes(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    has_line(tcx, krate, record::ATTRIBUTES)
}

/// MIR does not record `unsafe` blocks.
pub(super) fn may_have_unsafe_block(tcx: TyCtxt<'_>, def: DefId) -> bool {
    !exists(tcx, def.krate) || has_line(tcx, def.krate, &unsafe_block_in(tcx, def))
}
