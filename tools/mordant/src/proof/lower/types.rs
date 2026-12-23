use std::collections::HashSet;
use std::ops::ControlFlow;

use mordant_prove::budget::spend;
use mordant_prove::ir::{self, Kind, Number, Shape, TyId};
use rustc_abi::Size;
use rustc_middle::ty::print::{
    with_no_trimmed_paths, with_no_visible_paths, with_resolve_crate_name,
};
use rustc_middle::ty::{
    self, AdtDef, FieldDef, GenericArgs, Instance, Ty, TyCtxt, TypeSuperVisitable,
    TypeVisitableExt, TypeVisitor, TypingEnv,
};

use super::super::visit_type;
use super::{Lowering, env, origin, path};

impl<'tcx> Lowering<'tcx> {
    pub(super) fn type_ids(&mut self, all: impl Iterator<Item = Ty<'tcx>>) -> Vec<TyId> {
        all.map(|it| self.type_id(it)).collect()
    }

    pub(super) fn type_id(&mut self, of: Ty<'tcx>) -> TyId {
        let tcx = self.tcx;
        let of = tcx.erase_and_anonymize_regions(of);
        if let Some(&id) = self.type_ids.get(&of) {
            return id;
        }
        let key = match of.kind() {
            ty::Closure(..) | ty::FnDef(..) => of,
            _ => self.model_all(of),
        };
        let id = self.type_ids.get(&key).copied();
        let id = id.unwrap_or(self.types.len());
        self.type_ids.extend([(of, id), (key, id)]);
        if id < self.types.len() {
            return id;
        }
        if is_too_large(of) {
            self.types.push(Some(ir::Type {
                name: "a type that is too large".to_string(),
                size: None,
                is_copy: false,
                needs_drop: true,
                is_pinned: false,
                kind: Kind::Other,
            }));
            return id;
        }
        spend(50_000);
        self.types.push(None);
        let of = self.model_outermost(of);
        let is_sized = of.is_sized(tcx, env());
        // A model's layout differs from the original's.
        let mut named = key.walk().filter_map(|it| it.as_type()?.ty_adt_def());
        let has_size = is_sized && !named.any(|it| origin::is_model(tcx, it.did().krate));
        let layout = tcx.layout_of(env().as_query_input(of)).ok();
        self.types[id] = Some(ir::Type {
            name: with_resolve_crate_name!(with_no_visible_paths!(with_no_trimmed_paths!(
                key.to_string()
            ))),
            size: layout.filter(|_| has_size).map(|it| it.size.bytes()),
            is_copy: is_sized && tcx.type_is_copy_modulo_regions(env(), of),
            needs_drop: of.needs_drop(tcx, env()),
            is_pinned: !of.is_unpin(tcx, env()) || !of.is_unsafe_unpin(tcx, env()),
            kind: self.type_kind(of).unwrap_or(Kind::Other),
        });
        id
    }

    fn type_kind(&mut self, of: Ty<'tcx>) -> Option<Kind> {
        let tcx = self.tcx;
        Some(match *of.kind() {
            ty::Bool => Kind::Bool,
            ty::Char => Kind::Char,
            ty::Never => Kind::Never,
            ty::Str => Kind::Str,
            ty::Int(_) | ty::Uint(_) => Kind::Int {
                bits: of.primitive_size(tcx).bits() as u32,
                signed: of.is_signed(),
            },
            ty::Float(float) => Kind::Float {
                bits: float.bit_width() as u32,
            },
            ty::Pat(base, _) => Kind::Pattern(self.type_id(base)),
            ty::Slice(item) => Kind::Slice(self.type_id(item)),
            ty::Array(item, len) => Kind::Array(self.type_id(item), len.try_to_target_usize(tcx)?),
            ty::Ref(_, to, how) => Kind::Ref {
                mutable: how.is_mut(),
                to: self.type_id(to),
            },
            ty::RawPtr(to, how) => Kind::Ptr {
                mutable: how.is_mut(),
                to: self.type_id(to),
            },
            ty::Tuple(parts) => Kind::Tuple(self.type_ids(parts.iter())),
            ty::Adt(adt, args) => Kind::Adt(self.adt(of, adt, args)?),
            ty::Closure(def, args) => Kind::Closure {
                body: self.function_id(Instance::new_raw(def, args)),
                captures: self.type_ids(args.as_closure().upvar_tys().iter()),
            },
            ty::FnDef(def, args) => {
                let resolved = Instance::try_resolve(tcx, env(), def, args.no_bound_vars()?);
                Kind::FnDef(self.function_id(resolved.ok()??))
            }
            _ => return None,
        })
    }

    fn adt(&mut self, of: Ty<'tcx>, adt: AdtDef<'tcx>, args: GenericArgs<'tcx>) -> Option<ir::Adt> {
        let (tcx, def) = (self.tcx, adt.did());
        let mut variants = Vec::new();
        for (index, variant) in adt.variants().iter_enumerated() {
            let mut fields = Vec::new();
            for field in &variant.fields {
                let kind = tcx.try_normalize_erasing_regions(env(), field.ty(tcx, args));
                fields.push((field.name.to_string(), self.type_id(kind.ok()?)));
            }
            let tag = adt
                .is_enum()
                .then(|| adt.discriminant_for_variant(tcx, index));
            variants.push(ir::Variant {
                name: variant.name.to_string(),
                discriminant: tag.map_or(self.number(0, of), |it| self.number(it.val, it.ty)),
                fields,
            });
        }
        let shape = match adt.adt_kind() {
            ty::AdtKind::Struct => Shape::Struct,
            ty::AdtKind::Union => Shape::Union,
            ty::AdtKind::Enum => Shape::Enum,
        };
        Some(ir::Adt {
            path: path(tcx, def),
            args: self.type_ids(args.types()),
            shape,
            variants,
            invariants: origin::invariants(tcx, def)
                .map(|it| self.function_id(Instance::new_raw(it, args)))
                .collect(),
            has_cell: !of.is_freeze(tcx, env()),
            has_drop_impl: adt.has_dtor(tcx),
            hides_fields: adt.all_fields().any(|it| !it.vis.is_public())
                && !origin::registers_tool(tcx, def.krate)
                && !origin::is_model(tcx, def.krate),
            is_std: origin::is_model(tcx, def.krate) || origin::is_plain_std(tcx, def, args),
        })
    }

    /// A closure or function value can be called by unverified code, which checks no `requires`.
    pub(super) fn contains_callable(&self, of: Ty<'tcx>) -> bool {
        reaches(self.tcx, of, |it| match *it.kind() {
            ty::FnDef(def, _) | ty::Closure(def, _) => !origin::is_std(self.tcx, def),
            ty::Coroutine(..) | ty::CoroutineClosure(..) => true,
            _ => false,
        })
    }

    /// The value of the bits as an integer of the type.
    pub(super) fn number(&self, bits: u128, of: Ty<'tcx>) -> Number {
        if !of.is_signed() {
            return Number {
                negative: false,
                size: bits,
            };
        }
        let value = Size::sign_extend(of.primitive_size(self.tcx), bits);
        Number {
            negative: value < 0,
            size: value.unsigned_abs(),
        }
    }
}

/// `None` if it can't be normalized without the generic arguments.
fn field_type<'tcx>(tcx: TyCtxt<'tcx>, it: &FieldDef, args: GenericArgs<'tcx>) -> Option<Ty<'tcx>> {
    let of = it.ty(tcx, args);
    if of.skip_norm_wip().has_param() && of.skip_norm_wip().has_aliases() {
        return None;
    }
    tcx.try_normalize_erasing_regions(env(), of).ok()
}

/// Whether the type, or one reachable from it, passes the test or is unknown.
pub(super) fn reaches<'tcx>(
    tcx: TyCtxt<'tcx>,
    from: Ty<'tcx>,
    test: impl Fn(Ty<'tcx>) -> bool,
) -> bool {
    let (mut seen, mut left) = (HashSet::new(), vec![from]);
    while let Some(next) = left.pop() {
        for part in next.walk().filter_map(|it| it.as_type()) {
            visit_type();
            if test(part) || is_too_large(part) {
                return true;
            }
            if let ty::Adt(adt, args) = *part.kind()
                && seen.insert(part)
            {
                for field in adt.all_fields() {
                    match field_type(tcx, field, args) {
                        Some(field) => left.push(field),
                        None => return true,
                    }
                }
            }
        }
    }
    false
}

/// A value in a cell or behind a `&mut` can change where no invariant is checked.
pub(crate) fn may_contain_cell_or_mut_ref<'tcx>(tcx: TyCtxt<'tcx>, from: Ty<'tcx>) -> bool {
    reaches(tcx, from, |it| match *it.kind() {
        ty::Adt(adt, _) => adt.is_unsafe_cell(),
        ty::Ref(_, _, how) => how.is_mut(),
        ty::Param(_) | ty::Dynamic(..) => true,
        _ => false,
    })
}

/// A generic type can refer to itself with ever larger arguments.
pub(crate) fn is_too_large(of: Ty<'_>) -> bool {
    struct Left(usize);
    impl<'tcx> TypeVisitor<TyCtxt<'tcx>> for Left {
        type Result = ControlFlow<()>;

        fn visit_ty(&mut self, part: Ty<'tcx>) -> ControlFlow<()> {
            self.0 = self.0.saturating_sub(1);
            if self.0 == 0 {
                return ControlFlow::Break(());
            }
            part.super_visit_with(self)
        }
    }
    Left(256).visit_ty(of).is_break()
}

pub(crate) fn reaches_cell<'tcx>(tcx: TyCtxt<'tcx>, of: Ty<'tcx>) -> bool {
    reaches(tcx, of, |it| {
        it.ty_adt_def().is_some_and(|it| it.is_unsafe_cell())
    })
}

/// Whether a value owns or borrows a value with an invariant.
pub(crate) fn contains_invariant<'tcx>(
    tcx: TyCtxt<'tcx>,
    env: TypingEnv<'tcx>,
    of: Ty<'tcx>,
) -> bool {
    let (mut seen, mut left) = (HashSet::new(), vec![of]);
    while let Some(next) = left.pop() {
        visit_type();
        match *next.kind() {
            _ if !seen.insert(next) => {}
            _ if is_too_large(next) => return true,
            ty::Adt(adt, _) if origin::invariants(tcx, adt.did()).next().is_some() => return true,
            // `Box` and `Vec` say what they own with it.
            ty::Adt(adt, args) if adt.is_phantom_data() => left.extend(args.types()),
            ty::Adt(adt, args) => {
                left.extend(adt.all_fields().filter_map(|it| {
                    (tcx.try_normalize_erasing_regions(env, it.ty(tcx, args))).ok()
                }))
            }
            ty::Array(item, _) | ty::Slice(item) | ty::Ref(_, item, _) => left.push(item),
            ty::Tuple(parts) => left.extend(parts),
            _ => {}
        }
    }
    false
}
