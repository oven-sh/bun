//! Looks up the items of `mordant_model`, which are safe replacements for items of std that use raw
//! pointers. The documentation of each gives the original: `model: PATH`, or `model: PATH for
//! SELF`.

use std::collections::{HashMap, HashSet};
use std::rc::Rc;

use rustc_ast::attr::AttributeExt;
use rustc_hir::def::DefKind;
use rustc_hir::def_id::{DefId, DefIndex};
use rustc_middle::ty::{
    self, BottomUpFolder, GenericArgs, GenericParamDefKind, Instance, InstanceKind, ShimKind, Ty,
    TyCtxt, TypeFoldable,
};
use rustc_span::Symbol;

use super::{Lowering, Unsupported, origin, path};

pub(super) struct Model {
    item: DefId,
    /// The only `Self` type that the model applies to.
    only_for: Option<String>,
}

/// Keyed by the item that each model replaces.
pub(super) fn load(tcx: TyCtxt<'_>) -> HashMap<DefId, Rc<Model>> {
    let crates = || tcx.crates(()).iter().copied();
    let root = crates().find(|&it| origin::is_model(tcx, it));
    let items = root.map_or(&[][..], |it| tcx.module_children(it.as_def_id()));
    let items = items.iter().filter_map(|it| it.res.opt_def_id());
    let by_path: HashMap<_, _> = items.filter_map(|it| original(tcx, it)).collect();
    let names = by_path.keys().filter_map(|it| it.rsplit("::").next());
    let names: HashSet<_> = names.map(Symbol::intern).collect();

    let mut models = HashMap::new();
    for krate in crates().filter(|it| origin::is_std(tcx, it.as_def_id())) {
        for index in (0..tcx.num_extern_def_ids(krate)).map(DefIndex::from_usize) {
            let def = DefId { krate, index };
            let name = tcx.def_key(def).get_opt_name();
            if name.is_some_and(|it| names.contains(&it))
                && matches!(
                    tcx.def_kind(def),
                    DefKind::Fn | DefKind::AssocFn | DefKind::Struct | DefKind::Enum
                )
                && let Some(model) = by_path.get(&path(tcx, def))
            {
                models.insert(def, Rc::clone(model));
            }
        }
    }
    for (gone, model) in by_path.iter().filter(|it| Rc::strong_count(it.1) == 1) {
        let why = format!("this toolchain's standard library has no `{gone}` to model");
        tcx.dcx().span_err(tcx.def_span(model.item), why);
    }
    models
}

fn original(tcx: TyCtxt<'_>, item: DefId) -> Option<(String, Rc<Model>)> {
    #[allow(deprecated, reason = "documentation has no parsed form to find")]
    let attributes = tcx.get_all_attrs(item).iter();
    let mut lines = attributes.filter_map(|it| Some(it.doc_str_and_fragment_kind()?.0));
    let line = lines.find(|it| it.as_str().starts_with("model: "))?;
    let named = line.as_str().strip_prefix("model: ")?;
    let with_self = named.rsplit_once(" for ").filter(|it| !it.1.contains('>'));
    let only_for = with_self.map(|it| it.1.to_string());
    let path = with_self.map_or(named, |it| it.0).to_string();
    Some((path, Rc::new(Model { item, only_for })))
}

/// A model has the same type and const parameters as its original, in the same order.
fn same_args<'tcx>(tcx: TyCtxt<'tcx>, model: DefId, args: GenericArgs<'tcx>) -> GenericArgs<'tcx> {
    let mut rest = args.iter().filter(|it| it.as_region().is_none());
    GenericArgs::for_item(tcx, model, |param, _| match param.kind {
        GenericParamDefKind::Lifetime => tcx.lifetimes.re_erased.into(),
        _ => rest
            .next()
            .expect("the model has the original's parameters"),
    })
}

impl<'tcx> Lowering<'tcx> {
    /// Replaces the outermost type with its model. The type arguments stay, because impls are
    /// looked up by them.
    pub(super) fn model_outermost(&self, of: Ty<'tcx>) -> Ty<'tcx> {
        let tcx = self.tcx;
        match *of.kind() {
            ty::Adt(adt, args) if let Some(model) = self.models.get(&adt.did()) => Ty::new_adt(
                tcx,
                tcx.adt_def(model.item),
                same_args(tcx, model.item, args),
            ),
            _ => of,
        }
    }

    /// Replaces the type and all its type arguments with their models.
    pub(super) fn model_all(&self, of: Ty<'tcx>) -> Ty<'tcx> {
        of.fold_with(&mut BottomUpFolder {
            tcx: self.tcx,
            lt_op: |it| it,
            ct_op: |it| it,
            ty_op: |it| self.model_outermost(it),
        })
    }

    /// Fails for a type that has a model, because the model has different fields.
    pub(super) fn check_fields_visible(&self, of: Ty<'tcx>) -> Result<(), Unsupported> {
        match of.ty_adt_def().and_then(|it| self.models.get(&it.did())) {
            Some(_) => Err(Unsupported(
                "the fields of a standard library type that the prover replaces with a model",
            )),
            None => Ok(()),
        }
    }

    pub(super) fn model_of(&self, instance: Instance<'tcx>) -> Option<Instance<'tcx>> {
        let tcx = self.tcx;
        match instance.def {
            InstanceKind::Item(def) | InstanceKind::Intrinsic(def) => {
                let model = self.models.get(&def)?;
                let fits = model.only_for.is_none() || model.only_for == self.self_path(instance);
                let model = fits.then_some(model.item)?;
                Some(Instance::new_raw(
                    model,
                    same_args(tcx, model, instance.args),
                ))
            }
            InstanceKind::Shim(ShimKind::DropGlue(_, Some(of))) => {
                let model = self.model_outermost(of);
                (model != of).then(|| Instance::resolve_drop_glue(tcx, model))
            }
            _ => None,
        }
    }
}
