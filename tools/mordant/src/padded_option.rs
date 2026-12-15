use std::collections::{HashMap, HashSet};

use rustc_hir::def_id::DefId;
use rustc_hir::{Expr, ExprKind, Item, ItemKind, Node};
use rustc_lint::{LateContext, LateLintPass};
use rustc_middle::ty::layout::LayoutOf;
use rustc_middle::ty::{self, BottomUpFolder, Ty, TypeFoldable, TypeVisitableExt};
use rustc_span::sym;

use crate::baseline::emit;
use crate::hir_shapes::callee_of;

rustc_lint::declare_lint! {
    /// Flags a stored `Option<T>` when a smaller type says the same: a `P`
    /// from the crate of `T` with `impl From<Option<T>> for P` and a method
    /// that takes only `self` and returns the `Option<T>` again. The tag of
    /// an `Option<u32>` is one bit, but alignment pads it to four bytes.
    ///
    /// Reports the fields that make their struct or enum smaller as a `P`,
    /// and a table (anything that owns rows behind a pointer) if `P` makes
    /// its rows smaller. Silent on parameters, return values, borrowed
    /// tables, generic and `repr` types, and where padding would take the
    /// bytes back.
    pub PADDED_OPTION,
    Warn,
    "stored Option that a smaller type of the same crate can hold"
}

#[derive(Default)]
pub struct PaddedOption {
    /// The type in the `Option` -> the type that packs it.
    packed: HashMap<DefId, DefId>,
}

rustc_lint::impl_lint_pass!(PaddedOption => [PADDED_OPTION]);

fn size_of<'tcx>(cx: &LateContext<'tcx>, ty: Ty<'tcx>) -> Option<u64> {
    let layout = cx.layout_of(ty).ok().filter(|layout| layout.is_sized())?;
    Some(layout.size.bytes())
}

fn declared_type<'tcx>(cx: &LateContext<'tcx>, def: DefId) -> Ty<'tcx> {
    let ty = cx.tcx.type_of(def).instantiate_identity();
    cx.tcx.erase_and_anonymize_regions(ty.skip_normalization())
}

/// The `T` of an `Option<T>`, if it is a struct, enum or union without parameters.
fn option_of<'tcx>(cx: &LateContext<'tcx>, ty: Ty<'tcx>) -> Option<DefId> {
    if let ty::Adt(option, args) = *ty.kind()
        && cx.tcx.is_diagnostic_item(sym::Option, option.did())
        && let ty::Adt(inner, inner_args) = *args.type_at(0).kind()
        && inner_args.is_empty()
    {
        return Some(inner.did());
    }
    None
}

fn unpacks<'tcx>(cx: &LateContext<'tcx>, packed: DefId, option: Ty<'tcx>) -> bool {
    let tcx = cx.tcx;
    let impls = tcx.inherent_impls(packed).iter();
    impls
        .flat_map(|&imp| tcx.associated_items(imp).in_definition_order())
        .filter(|item| item.is_method())
        .any(|item| {
            let sig = tcx.fn_sig(item.def_id).instantiate_identity();
            let sig = sig.skip_normalization().skip_binder();
            sig.inputs().len() == 1 && sig.safety().is_safe() && sig.output() == option
        })
}

struct Saving {
    from: u64,
    to: u64,
}

impl Saving {
    fn new(from: Option<u64>, to: Option<u64>) -> Option<Saving> {
        let (from, to) = from.zip(to).filter(|(from, to)| to < from)?;
        Some(Saving { from, to })
    }
}

impl PaddedOption {
    /// The first `Option` in `ty` that can be packed, and the type that packs it.
    fn packable<'tcx>(&self, cx: &LateContext<'tcx>, ty: Ty<'tcx>) -> Option<(Ty<'tcx>, DefId)> {
        let mut types = ty.walk().filter_map(|arg| arg.as_type());
        types.find_map(|ty| Some((ty, *self.packed.get(&option_of(cx, ty)?)?)))
    }

    fn pack<'tcx>(&self, cx: &LateContext<'tcx>, ty: Ty<'tcx>) -> Ty<'tcx> {
        let tcx = cx.tcx;
        ty.fold_with(&mut BottomUpFolder {
            tcx,
            ty_op: |ty| match option_of(cx, ty).and_then(|inner| self.packed.get(&inner)) {
                Some(&packed) => Ty::new_adt(tcx, tcx.adt_def(packed), ty::GenericArgs::empty()),
                None => ty,
            },
            lt_op: |region| region,
            ct_op: |constant| constant,
        })
    }

    /// What a row that `ty` owns behind a pointer would save.
    fn table<'tcx>(&self, cx: &LateContext<'tcx>, ty: Ty<'tcx>) -> Option<Saving> {
        let rows = self.rows(cx, ty, &mut HashSet::new())?;
        ty.needs_drop(cx.tcx, cx.typing_env()).then_some(rows)
    }

    fn rows<'tcx>(
        &self,
        cx: &LateContext<'tcx>,
        ty: Ty<'tcx>,
        seen: &mut HashSet<Ty<'tcx>>,
    ) -> Option<Saving> {
        if self.packable(cx, ty).is_none() || !seen.insert(ty) {
            return None;
        }
        let tcx = cx.tcx;
        let row = |pointee: Ty<'tcx>, seen: &mut HashSet<Ty<'tcx>>| {
            let row = match *pointee.kind() {
                ty::Slice(row) => row,
                _ => pointee,
            };
            Saving::new(size_of(cx, row), size_of(cx, self.pack(cx, row)))
                .or_else(|| self.rows(cx, row, seen))
        };
        match *ty.kind() {
            ty::Adt(adt, args) if adt.is_phantom_data() => row(args.type_at(0), seen),
            ty::RawPtr(pointee, _) => row(pointee, seen),
            // One that borrows, such as an iterator, leaves the rows to their owner.
            ty::Adt(_, args) if args.regions().next().is_some() => None,
            ty::Adt(adt, args) => adt.all_fields().find_map(|field| {
                let field = tcx.try_normalize_erasing_regions(cx.typing_env(), field.ty(tcx, args));
                self.rows(cx, field.ok()?, seen)
            }),
            ty::Pat(inner, _) | ty::Array(inner, _) => self.rows(cx, inner, seen),
            ty::Tuple(fields) => fields.iter().find_map(|field| self.rows(cx, field, seen)),
            _ => None,
        }
    }

    /// The size of `ty` with `fields` packed. A tuple is laid out like a struct.
    fn size_with<'tcx>(
        &self,
        cx: &LateContext<'tcx>,
        ty: Ty<'tcx>,
        fields: &[DefId],
    ) -> Option<u64> {
        let tcx = cx.tcx;
        let ty::Adt(adt, args) = *ty.kind() else {
            return None;
        };
        let tag = adt.is_enum().then_some(tcx.types.u8);
        let mut largest = 0;
        let mut align = 1;
        for variant in adt.variants() {
            let types = variant.fields.iter().map(|field| {
                let ty = tcx.try_normalize_erasing_regions(cx.typing_env(), field.ty(tcx, args));
                let ty = ty.ok()?;
                Some(if fields.contains(&field.did) {
                    self.pack(cx, ty)
                } else {
                    ty
                })
            });
            let types: Option<Vec<Ty<'tcx>>> = types.collect();
            let tuple = Ty::new_tup_from_iter(tcx, types?.into_iter().chain(tag));
            let layout = cx
                .layout_of(tuple)
                .ok()
                .filter(|layout| layout.is_sized())?;
            largest = largest.max(layout.size.bytes());
            align = align.max(layout.align.bytes());
        }
        Some(largest.next_multiple_of(align))
    }

    /// What `adt` would save itself, and the fields that it takes.
    fn own<'tcx>(
        &self,
        cx: &LateContext<'tcx>,
        adt: ty::AdtDef<'tcx>,
    ) -> Option<(Saving, Vec<DefId>)> {
        let repr = adt.repr();
        let ty = declared_type(cx, adt.did());
        let mut needed: Vec<DefId> = (adt.all_fields().map(|field| field.did))
            .filter(|&field| self.packable(cx, declared_type(cx, field)).is_some())
            .collect();
        if needed.is_empty()
            || ty.has_param()
            || repr.inhibit_struct_field_reordering()
            || repr.packed()
            || repr.align.is_some()
            || adt.variants().len() > 256
        {
            return None;
        }
        let saving = Saving::new(size_of(cx, ty), self.size_with(cx, ty, &needed))?;
        for index in (0..needed.len()).rev() {
            let field = needed.remove(index);
            if self.size_with(cx, ty, &needed) != Some(saving.to) {
                needed.insert(index, field);
            }
        }
        Some((saving, needed))
    }

    fn report<'tcx>(
        &self,
        cx: &LateContext<'tcx>,
        span: rustc_span::Span,
        ty: Ty<'tcx>,
        subject: &str,
        Saving { from, to }: &Saving,
    ) {
        let Some((option, packed)) = self.packable(cx, ty) else {
            return;
        };
        let packed = cx.tcx.item_name(packed);
        emit(
            cx,
            PADDED_OPTION,
            span,
            format!("{subject} takes {from} bytes with `{option}` and {to} with `{packed}`"),
            format!("store a `{packed}`, and convert it where it is read"),
        );
    }
}

impl<'tcx> LateLintPass<'tcx> for PaddedOption {
    fn check_crate(&mut self, cx: &LateContext<'tcx>) {
        let tcx = cx.tcx;
        let Some(from_trait) = tcx.get_diagnostic_item(sym::From) else {
            return;
        };
        for imp in tcx.all_impls(from_trait) {
            let trait_ref = tcx.impl_trait_ref(imp).instantiate_identity();
            let args = trait_ref.skip_normalization().args;
            let (to, from) = (args.type_at(0), args.type_at(1));
            if let Some(inner) = option_of(cx, from)
                && let ty::Adt(packed, packed_args) = *to.kind()
                && packed_args.is_empty()
                && packed.did().krate == inner.krate
                && tcx.visibility(packed.did()) == tcx.visibility(inner)
                && Saving::new(size_of(cx, from), size_of(cx, to)).is_some()
                && unpacks(cx, packed.did(), from)
            {
                self.packed.insert(inner, packed.did());
            }
        }
    }

    fn check_item(&mut self, cx: &LateContext<'tcx>, item: &'tcx Item<'tcx>) {
        if self.packed.is_empty() || !matches!(item.kind, ItemKind::Struct(..) | ItemKind::Enum(..))
        {
            return;
        }
        let tcx = cx.tcx;
        let adt = tcx.adt_def(item.owner_id);
        let own = self.own(cx, adt);
        for field in adt.all_fields() {
            let ty = declared_type(cx, field.did);
            let span = tcx.def_span(field.did);
            if let Some((saving, needed)) = &own
                && needed.contains(&field.did)
            {
                let subject = format!("`{}`", tcx.item_name(adt.did()));
                self.report(cx, span, ty, &subject, saving);
            } else if let Some(rows) = self.table(cx, ty) {
                self.report(cx, span, ty, "each row", &rows);
            }
        }
    }

    /// A table is reported at the call that picks the type of its rows.
    fn check_expr(&mut self, cx: &LateContext<'tcx>, expr: &'tcx Expr<'tcx>) {
        let (receiver, args) = match expr.kind {
            _ if self.packed.is_empty() => return,
            ExprKind::Call(_, args) => (None, args),
            ExprKind::MethodCall(_, receiver, args, _) => (Some(receiver), args),
            _ => return,
        };
        let tcx = cx.tcx;
        let results = cx.typeck_results();
        let erased = |expr| tcx.erase_and_anonymize_regions(results.expr_ty(expr));
        let Node::LetStmt(local) = tcx.parent_hir_node(expr.hir_id) else {
            return;
        };
        let ty = erased(expr);
        let Some(rows) = self.table(cx, ty) else {
            return;
        };
        let is_declared = callee_of(cx, expr).is_none_or(|callee| {
            let sig = tcx.fn_sig(callee.def()).instantiate_identity();
            let output = sig.skip_normalization().skip_binder().output();
            self.packable(cx, output).is_some()
        });
        let is_handed_in = (receiver.into_iter().chain(args))
            .any(|input| self.table(cx, erased(input).peel_refs()).is_some());
        if !is_declared && !is_handed_in {
            self.report(cx, local.pat.span, ty, "each row", &rows);
        }
    }
}
