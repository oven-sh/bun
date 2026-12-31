//! Where an item comes from. A crate's name is not enough to identify std or this tool.

use std::collections::BTreeMap;
use std::sync::{Mutex, PoisonError};

use mordant_prove::ir::Keyword;
use rustc_attr_ir::{CfgEntry, LangItem, find_attr};
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{CrateNum, DefId, LOCAL_CRATE, LocalDefId};
use rustc_hir::intravisit::{Visitor, walk_block};
use rustc_hir::{Block, BlockCheckMode, UnsafeSource};
use rustc_middle::hir::nested_filter::OnlyBodies;
use rustc_middle::mir::{Terminator, TerminatorKind};
use rustc_middle::ty::{ClauseKind, GenericArgs, TyCtxt};
use rustc_session::config::ExternLocation;
use rustc_span::{ExpnId, Span};

use crate::proof::record;

const ATTRIBUTES: &str = "mordant";
const GHOST: &str = "mordant_ghost";
const MODEL: &str = "mordant_model";

/// Whether the crate is the file that was passed to rustc as `--extern name=..`.
fn is_extern_crate(tcx: TyCtxt<'_>, krate: CrateNum, name: &'static str) -> bool {
    static KNOWN: Mutex<BTreeMap<(CrateNum, &str), bool>> = Mutex::new(BTreeMap::new());
    let mut known = KNOWN.lock().unwrap_or_else(PoisonError::into_inner);
    *known.entry((krate, name)).or_insert_with(|| {
        let Some(ExternLocation::ExactPaths(given)) =
            (tcx.sess.opts.externs.get(name)).map(|it| &it.location)
        else {
            return false;
        };
        krate != LOCAL_CRATE
            && (tcx.used_crate_source(krate).paths())
                .filter_map(|it| it.canonicalize().ok())
                .any(|file| given.iter().any(|it| *it.canonicalized() == file))
    })
}

/// Whether the crate has the name of a support crate but isn't one.
pub(crate) fn is_impostor(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    ["mordant_attributes", GHOST, MODEL].contains(&tcx.crate_name(krate).as_str())
        && ![ATTRIBUTES, GHOST, MODEL]
            .iter()
            .any(|it| is_extern_crate(tcx, krate, it))
}

pub(crate) fn is_ghost(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    tcx.crate_name(krate).as_str() == GHOST && is_extern_crate(tcx, krate, GHOST)
}

pub(crate) fn is_model(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    tcx.crate_name(krate).as_str() == MODEL && is_extern_crate(tcx, krate, MODEL)
}

pub(crate) fn is_std(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let items = tcx.lang_items();
    [items.sized_trait(), items.owned_box(), items.start_fn()]
        .into_iter()
        .flatten()
        .any(|it| it.krate == def.krate)
}

/// Whether the item is from std and uses no allocator but `Global`, which the builtins assume.
pub(crate) fn is_plain_std<'tcx>(tcx: TyCtxt<'tcx>, def: DefId, args: GenericArgs<'tcx>) -> bool {
    if !is_std(tcx, def) || tcx.generics_of(def).count() != args.len() {
        return false;
    }
    let bounds = tcx.clauses_of(def).instantiate(tcx, args);
    bounds.into_iter().all(|(bound, _)| {
        let ClauseKind::Trait(bound) = bound.skip_norm_wip().kind().skip_binder() else {
            return true;
        };
        let allocator = bound.self_ty().peel_refs().ty_adt_def();
        tcx.item_name(bound.def_id()).as_str() != "Allocator"
            || allocator.is_some_and(|it| tcx.is_lang_item(it.did(), LangItem::GlobalAlloc))
    })
}

/// The prover finds items by path, which may start with the name that a crate was renamed to.
pub(crate) fn has_misleading_name(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    let printed = super::path(tcx, krate.as_def_id());
    if is_std(tcx, krate.as_def_id()) || is_ghost(tcx, krate) || is_model(tcx, krate) {
        return printed != tcx.crate_name(krate).as_str();
    }
    ["core", "alloc", "std", GHOST, MODEL].contains(&&*printed)
}

pub(crate) fn is_from_attribute(tcx: TyCtxt<'_>, span: Span) -> bool {
    is_attribute(tcx, span.ctxt().outer_expn())
}

pub(crate) fn is_attribute(tcx: TyCtxt<'_>, expansion: ExpnId) -> bool {
    let writer = expansion.expn_data().macro_def_id;
    writer.is_some_and(|it| is_extern_crate(tcx, it.krate, ATTRIBUTES))
}

/// The kind of clause that this marker function of the ghost crate takes.
pub(crate) fn keyword_of_marker(tcx: TyCtxt<'_>, marker: DefId) -> Option<Keyword> {
    let name = tcx.opt_item_name(marker)?;
    let keyword = match name.as_str().strip_prefix("__mordant_")? {
        "requires" => Keyword::Requires,
        "ensures" => Keyword::Ensures,
        "loop" => Keyword::Invariant,
        "decreases" => Keyword::Decreases,
        "ghost" => Keyword::By,
        "trusted" => Keyword::Trusted,
        "leaf" => Keyword::Leaf,
        _ => return None,
    };
    is_ghost(tcx, marker.krate).then_some(keyword)
}

/// The same, if the call comes from the expansion of an attribute.
pub(crate) fn keyword_of_call(tcx: TyCtxt<'_>, callee: DefId, call: Span) -> Option<Keyword> {
    keyword_of_marker(tcx, callee).filter(|_| is_from_attribute(tcx, call))
}

/// The kind of clause, if the terminator is a marker call.
pub(crate) fn keyword(tcx: TyCtxt<'_>, terminator: &Terminator<'_>) -> Option<Keyword> {
    let TerminatorKind::Call { func, .. } = &terminator.kind else {
        return None;
    };
    keyword_of_call(tcx, func.const_fn_def()?.0, func.constant()?.span)
}

pub(crate) fn is_invariant(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let name = tcx.opt_item_name(def);
    name.is_some_and(|it| it.as_str().starts_with("__mordant_invariant"))
        && (is_model(tcx, def.krate)
            || (tcx.def_ident_span(def)).is_some_and(|it| is_from_attribute(tcx, it)))
}

pub(crate) fn invariants(tcx: TyCtxt<'_>, adt: DefId) -> impl Iterator<Item = DefId> {
    let impls = tcx.inherent_impls(adt).iter();
    let items = impls.flat_map(move |&it| tcx.associated_item_def_ids(it).iter().copied());
    items.filter(move |&it| is_invariant(tcx, it))
}

pub(crate) fn registers_tool(tcx: TyCtxt<'_>, krate: CrateNum) -> bool {
    match krate {
        LOCAL_CRATE => (tcx.sess.opts.externs.get(ATTRIBUTES)).is_some_and(|it| it.add_prelude),
        _ => record::has_attributes(tcx, krate),
    }
}

/// Matches `#[cfg(all())] mod proof`, which the file loader makes from `#[cfg(proof)] mod proof`.
fn is_proof_module(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let is_on = |it: &CfgEntry| matches!(it, CfgEntry::All(none, _) if none.is_empty());
    tcx.def_kind(def) == DefKind::Mod
        && tcx
            .opt_item_name(def)
            .is_some_and(|it| it.as_str() == "proof")
        && find_attr!(tcx, def, CfgTrace(all) if all.iter().any(|it| is_on(&it.0)))
        && registers_tool(tcx, def.krate)
}

/// False for items that are only compiled under `prove`. It does not detect the closures of
/// clauses.
pub(crate) fn in_normal_build(tcx: TyCtxt<'_>, def: DefId) -> bool {
    let mut around = std::iter::successors(Some(def), |&it| tcx.opt_parent(it));
    !is_ghost(tcx, def.krate) && !around.any(|it| is_proof_module(tcx, it) || is_invariant(tcx, it))
}

pub(crate) fn is_from_std(tcx: TyCtxt<'_>, span: Span) -> bool {
    let writer = span.ctxt().outer_expn_data().macro_def_id;
    writer.is_some_and(|it| is_std(tcx, it))
}

pub(crate) fn is_derived(tcx: TyCtxt<'_>, def: DefId) -> bool {
    (tcx.impl_of_assoc(def))
        .is_some_and(|it| tcx.is_automatically_derived(it) && is_from_std(tcx, tcx.def_span(it)))
}

struct UnsafeBlocks<'tcx> {
    tcx: TyCtxt<'tcx>,
    found: bool,
}

impl<'tcx> Visitor<'tcx> for UnsafeBlocks<'tcx> {
    type NestedFilter = OnlyBodies;

    fn maybe_tcx(&mut self) -> TyCtxt<'tcx> {
        self.tcx
    }

    fn visit_block(&mut self, block: &'tcx Block<'tcx>) {
        self.found |= block.rules == BlockCheckMode::UnsafeBlock(UnsafeSource::UserProvided)
            && !is_from_std(self.tcx, block.span);
        walk_block(self, block);
    }
}

pub(crate) fn has_unsafe_block(tcx: TyCtxt<'_>, owner: LocalDefId) -> bool {
    let mut blocks = UnsafeBlocks { tcx, found: false };
    (tcx.hir_maybe_body_owned_by(owner)).inspect(|it| blocks.visit_body(it));
    blocks.found
}

/// `around` is the function whose blocks enclose the body.
pub(crate) fn may_be_unsafe(tcx: TyCtxt<'_>, around: DefId) -> bool {
    match around.as_local() {
        _ if matches!(tcx.def_kind(around), DefKind::Ctor(..)) => false,
        Some(local) => has_unsafe_block(tcx, local),
        None => record::may_have_unsafe_block(tcx, around),
    }
}

/// These are builtins or unsupported, because their bodies use raw pointers or format panic
/// messages.
pub(crate) fn has_no_lowered_body(tcx: TyCtxt<'_>, def: DefId, path: &str) -> bool {
    const STARTS: [&str; 8] = [
        "core::fmt",
        "core::panicking",
        "core::ptr::",
        "alloc::vec::Vec",
        "<alloc::vec::Vec",
        "alloc::boxed",
        "alloc::raw_vec",
        "alloc::alloc",
    ];
    is_std(tcx, def) && STARTS.iter().any(|it| path.starts_with(it))
}
