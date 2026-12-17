//! Records each compilation for the lints of `mordant_world`, which judge the whole workspace.
//! Under `cargo mordant` the facts go to a file. A crate compiled alone is judged alone.

mod body;
mod consts;
mod items;
mod syntax;

use std::path::PathBuf;
use std::sync::OnceLock;

use mordant_world::ir::{self, Header, Level};
use mordant_world::{Config, Judged, World};
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{LOCAL_CRATE, LocalDefId};
use rustc_hir::{CRATE_HIR_ID, ConstContext, HirId, ItemKind, Node};
use rustc_lint::builtin::WARNINGS;
use rustc_lint::{LateContext, LateLintPass, Lint, LintContext, LintId};
use rustc_middle::ty::ImplTraitInTraitData::{Impl, Trait};
use rustc_middle::ty::{self, TyCtxt};
use rustc_span::Span;

use crate::unused_pub::records::write_whole;
use crate::unused_pub::written;
use items::Recorder;

/// The world's lints as the compiler knows them, so that `allow` and `-D` can name them.
pub(crate) fn lints() -> &'static [&'static Lint] {
    static LINTS: OnceLock<Vec<&'static Lint>> = OnceLock::new();
    LINTS.get_or_init(|| {
        let declare = |lint: &mordant_world::Lint| -> &'static Lint {
            Box::leak(Box::new(Lint {
                name: lint.name.to_uppercase().leak(),
                default_level: rustc_lint::Level::Warn,
                desc: lint.summary,
                is_externally_loaded: true,
                ..
            }))
        };
        mordant_world::LINTS.iter().map(declare).collect()
    })
}

pub(crate) struct Facts {
    pub(crate) config: &'static Config,
    pub(crate) disabled: &'static [String],
}

// Declares no lint, so rustc runs it where they are allowed too: every compilation's code counts.
rustc_lint::impl_lint_pass!(Facts => []);

impl<'tcx> LateLintPass<'tcx> for Facts {
    fn check_crate_post(&mut self, cx: &LateContext<'tcx>) {
        let bytes = record(cx);
        match file_of_facts(cx) {
            Some(path) => written(cx, write_whole(&path, &bytes)),
            None => self.judge_alone(cx, bytes),
        }
    }
}

/// `None` for a crate that is judged alone.
pub(crate) fn file_of_facts(cx: &LateContext<'_>) -> Option<PathBuf> {
    let (dir, unit) = crate::unused_pub::this_unit(cx)?;
    let name = cx.tcx.crate_name(LOCAL_CRATE);
    (name.as_str() != crate::baseline::BUILD_SCRIPT_CRATE).then(|| unit.facts(&dir))
}

impl Facts {
    fn judge_alone(&self, cx: &LateContext<'_>, bytes: Vec<u8>) {
        let worlds = World::load(vec![bytes], |_| true);
        let is_on = |lint: &mordant_world::Lint| !lint.is_in(self.disabled);
        for Judged { finding, .. } in mordant_world::judge(worlds, self.config, &is_on) {
            let lint = lints().iter().find(|it| it.name_lower() == finding.lint);
            let (Some(lint), Some(span)) = (lint, span_of(cx.tcx, &finding.at)) else {
                continue;
            };
            let node = crate::baseline::level_node(cx, span);
            crate::baseline::emit_hir_then(cx, lint, node, span, finding.message, |diag| {
                for (at, note) in finding.notes {
                    match span_of(cx.tcx, &at) {
                        Some(span) => diag.span_note(span, note),
                        None => diag.note(note),
                    };
                }
                diag.help(finding.help);
            });
        }
    }
}

fn span_of(tcx: TyCtxt<'_>, at: &mordant_world::Location) -> Option<Span> {
    let files = tcx.sess.source_map().files();
    let file =
        (files.iter()).find(|file| !file.is_imported() && items::name_of(file) == at.file)?;
    Some(Span::with_root_ctxt(
        file.normalized_byte_pos(at.lo),
        file.normalized_byte_pos(at.hi),
    ))
}

fn record(cx: &LateContext<'_>) -> Vec<u8> {
    let tcx = cx.tcx;
    let mut recorder = Recorder::new(tcx);
    recorder.find_varying_arguments();
    for id in tcx.hir_crate_items(()).definitions() {
        match tcx.def_kind(id) {
            DefKind::Struct | DefKind::Enum | DefKind::Union => recorder.adt(id.to_def_id()),
            DefKind::Impl { of_trait: true } => recorder.trait_impl(id),
            DefKind::Fn | DefKind::AssocFn | DefKind::Static { .. }
                if tcx.hir_maybe_body_owned_by(id).is_none() =>
            {
                recorder.func(id, None);
            }
            _ => {}
        }
    }
    for id in tcx.hir_body_owners() {
        let body = recorder.body_of(id);
        if body.is_some() || tcx.def_kind(id) != DefKind::AnonConst {
            recorder.func(id, body);
        }
    }
    loop {
        if let Some(id) = recorder.foreign_enums.pop() {
            recorder.adt(id);
        } else if let Some(id) = recorder.with_generics.pop() {
            recorder.generics(id);
        } else {
            break;
        }
    }
    recorder.syntax_of_modules();
    let levels = recorder.levels(cx);
    recorder.unit.into_bytes(&Header {
        krate: tcx.crate_name(LOCAL_CRATE).to_string(),
        target: tcx.sess.opts.target_triple.tuple().to_string(),
        pointer_bits: tcx.sess.target.pointer_width as u8,
        section: crate::baseline::section_name(cx),
        is_test: tcx.sess.is_test_crate(),
        levels,
    })
}

fn level_at(cx: &LateContext<'_>, lint: &'static Lint, node: HirId) -> Level {
    let spec = cx.tcx.lint_level_spec_at_node(lint, node);
    // Whether the lint fires is not known until the run is built.
    if let Some(expectation) = spec.lint_id() {
        cx.fulfill_expectation(expectation);
    }
    match spec.level() {
        rustc_lint::Level::Allow | rustc_lint::Level::Expect => Level::Allow,
        rustc_lint::Level::Warn | rustc_lint::Level::ForceWarn => Level::Warn,
        rustc_lint::Level::Deny | rustc_lint::Level::Forbid => Level::Deny,
    }
}

impl<'tcx> Recorder<'tcx> {
    fn trait_impl(&mut self, id: LocalDefId) {
        let of = self.tcx.impl_trait_ref(id).instantiate_identity();
        let of = self
            .tcx
            .erase_and_anonymize_regions(of.skip_normalization());
        let tcx = self.tcx;
        let assoc_ty = |item: &ty::AssocItem| {
            let of_trait = item.is_type().then_some(item.def_id)?;
            let own = tcx.impl_item_implementor_ids(id).get(&of_trait).copied();
            let own = own.or(tcx.defaultness(of_trait).has_value().then_some(of_trait))?;
            // An `impl Trait` that a method returns names the parameters of the method.
            let owner = match tcx.opt_rpitit_info(own) {
                Some(Trait { fn_def_id, .. } | Impl { fn_def_id }) => fn_def_id,
                None => own,
            };
            let ty = tcx.type_of(own).instantiate_identity();
            Some(ir::AssocTy {
                item: self.def(of_trait),
                owner: self.def(owner),
                ty: self.declared_ty(own, ty.skip_normalization()),
            })
        };
        let items = tcx.associated_items(of.def_id).in_definition_order();
        let imp = ir::Impl {
            assoc_tys: items.filter_map(assoc_ty).collect(),
            def: self.def(id.to_def_id()),
            of_trait: self.def(of.def_id),
            trait_args: self.args(of.args),
            self_ty: self.declared_ty(id.to_def_id(), of.self_ty()),
            is_negative: self.tcx.impl_polarity(id) == ty::ImplPolarity::Negative,
        };
        self.unit.impls.push(imp);
    }

    fn body_of(&mut self, id: LocalDefId) -> Option<ir::Body> {
        let tcx = self.tcx;
        self.always_compiled = !tcx.is_coroutine(id.to_def_id())
            && !tcx.generics_of(id).requires_monomorphization(tcx);
        match tcx.hir_body_const_context(id) {
            Some(ConstContext::Const { .. } | ConstContext::Static(_)) => {
                let is_for_types = tcx.def_kind(id) == DefKind::AnonConst
                    && tcx.anon_const_kind(id) != ty::AnonConstKind::NonTypeSystemInline;
                (!is_for_types).then(|| match tcx.trivial_const(id) {
                    Some((value, ty)) => self.literal_body(id.to_def_id(), value, ty),
                    None => self.body(tcx.mir_for_ctfe(id), &tcx.promoted_mir(id).raw),
                })
            }
            Some(ConstContext::ConstFn) | None => {
                let body = crate::mir_flow::mir_for(tcx, id)?;
                Some(self.body(&body, &tcx.promoted_mir(id).raw))
            }
        }
    }

    fn func(&mut self, id: LocalDefId, body: Option<ir::Body>) {
        let (tcx, did) = (self.tcx, id.to_def_id());
        let kind = tcx.def_kind(id);
        let (inputs, output) = match (&body, kind) {
            (Some(body), _) => {
                let inputs = &body.locals[1..=body.arg_count as usize];
                (inputs.iter().map(|it| it.ty).collect(), body.locals[0].ty)
            }
            (None, DefKind::Fn | DefKind::AssocFn) => {
                let sig = tcx.fn_sig(id).instantiate_identity().skip_normalization();
                let sig = tcx.instantiate_bound_regions_with_erased(sig);
                let inputs = sig.inputs().iter().map(|&it| self.declared_ty(did, it));
                (inputs.collect(), self.declared_ty(did, sig.output()))
            }
            (None, _) => {
                let ty = tcx.type_of(id).instantiate_identity().skip_normalization();
                (Box::default(), self.declared_ty(did, ty))
            }
        };
        let symbol = match kind {
            DefKind::Fn | DefKind::AssocFn | DefKind::Static { .. } => {
                let attrs = tcx.codegen_fn_attrs(id);
                (attrs.contains_extern_indicator() || tcx.is_foreign_item(id))
                    .then(|| attrs.symbol_name.unwrap_or_else(|| tcx.item_name(did)))
            }
            _ => None,
        };
        let self_ty = tcx.impl_of_assoc(did).map(|imp| {
            let ty = tcx.type_of(imp).instantiate_identity().skip_normalization();
            self.declared_ty(imp, ty)
        });
        let func = ir::Func {
            def: self.def(did),
            span: self.span(tcx.hir_span_with_body(tcx.local_def_id_to_hir_id(id))),
            inputs,
            output,
            parent: (tcx.is_typeck_child(did)).then(|| self.def(tcx.parent(did))),
            self_ty,
            implements: (tcx.trait_impl_of_assoc(did))
                .and_then(|_| tcx.trait_item_of(did))
                .map(|item| self.def(item)),
            declared_by: tcx.trait_of_assoc(did).map(|it| self.def(it)),
            symbol: symbol.map(|it| self.sym(it.as_str())),
            body: body.map(|it| self.unit.add_body(&it)),
        };
        self.unit.funcs.push(func);
    }

    /// Records the levels that attributes set, and returns the crate's.
    fn levels(&mut self, cx: &LateContext<'tcx>) -> Box<[(String, Level)]> {
        let tcx = self.tcx;
        for owner in tcx.hir_crate_items(()).owners() {
            let mut nodes: Vec<(HirId, Span)> = Vec::new();
            for (local_id, specs) in tcx.shallow_lint_levels_on(owner).specs.iter() {
                let node = HirId {
                    owner,
                    local_id: *local_id,
                };
                let is_ours = |lint: &&'static Lint| specs.contains_key(&LintId::of(lint));
                if node != CRATE_HIR_ID && lints().iter().chain([&WARNINGS]).any(is_ours) {
                    nodes.push((node, tcx.hir_span_with_body(node)));
                }
            }
            let with_attribute = nodes.len();
            // A module in a file of its own is not within the span of what is around it.
            if let Node::Item(item) = tcx.hir_node_by_def_id(owner.def_id)
                && let ItemKind::Mod(_, module) = item.kind
            {
                nodes.push((item.hir_id(), module.spans.inner_span));
            }
            for (n, (node, span)) in nodes.into_iter().enumerate() {
                for lint in lints() {
                    let level = level_at(cx, lint, node);
                    if n < with_attribute || level != level_at(cx, lint, CRATE_HIR_ID) {
                        let at = ir::LevelAt {
                            span: self.span(span),
                            lint: self.sym(&lint.name_lower()),
                            level,
                        };
                        self.unit.levels.push(at);
                    }
                }
            }
        }
        (lints().iter())
            .map(|lint| (lint.name_lower(), level_at(cx, lint, CRATE_HIR_ID)))
            .filter(|(_, level)| *level != Level::Warn)
            .collect()
    }
}
