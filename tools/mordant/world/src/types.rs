//! Questions about types.

use crate::ir::*;
use crate::{FastSet, World};

impl World {
    pub fn as_adt(&self, ty: Ty) -> Option<(Def, &[Arg])> {
        match self.ty(ty) {
            TyKind::Adt(def, args) => Some((*def, args)),
            _ => None,
        }
    }

    /// The path of a struct, enum or union, and empty for any other type.
    pub fn adt_path(&self, ty: Ty) -> &str {
        self.as_adt(ty).map_or("", |it| self.path(it.0))
    }

    /// The first type argument of a struct, enum or union.
    pub fn first_arg(&self, ty: Ty) -> Option<Ty> {
        first_ty(self.as_adt(ty)?.1)
    }

    /// What `*` on a value of the type gives.
    pub fn pointee(&self, ty: Ty) -> Option<Ty> {
        match self.ty(ty) {
            TyKind::Ref(_, to) | TyKind::Ptr(_, to) => Some(*to),
            TyKind::Adt(..) => self.first_arg(ty),
            _ => None,
        }
    }

    pub fn peel_refs(&self, ty: Ty) -> Ty {
        match self.ty(ty) {
            TyKind::Ref(_, to) => self.peel_refs(*to),
            _ => ty,
        }
    }

    /// The type after one projection. A subslice keeps the type of what it is taken from.
    pub fn project(&self, ty: Ty, proj: Proj) -> Ty {
        match (proj, self.ty(ty)) {
            (Proj::Field(_, to) | Proj::Cast(to), _) => to,
            (Proj::Deref, _) => self.pointee(ty).unwrap_or(ty),
            (
                Proj::Index(_) | Proj::ConstIndex { .. },
                TyKind::Array(item, _) | TyKind::Slice(item),
            ) => *item,
            _ => ty,
        }
    }

    pub fn place_ty(&self, body: &Body, place: &Place) -> Ty {
        let start = body.locals[place.local as usize].ty;
        (place.proj.iter()).fold(start, |ty, &proj| self.project(ty, proj))
    }

    pub fn operand_ty(&self, body: &Body, operand: &Operand) -> Ty {
        match operand {
            Operand::Copy(place) | Operand::Move(place) => self.place_ty(body, place),
            Operand::Const(it) => it.ty,
        }
    }

    /// The declaration of the field that the place ends in.
    pub fn last_field(&self, body: &Body, place: &Place) -> Option<FieldId> {
        let (&Proj::Field(index, _), rest) = place.proj.split_last()? else {
            return None;
        };
        let variant = match rest.last() {
            Some(&Proj::Downcast(variant)) => variant,
            _ => 0,
        };
        let (adt, _) = self.as_adt(self.place_ty(body, &place.prefix(rest.len())))?;
        Some(FieldId {
            adt,
            variant,
            index,
        })
    }

    pub fn field(&self, id: FieldId) -> Option<&Field> {
        let variant = self.adt(id.adt)?.variants.get(id.variant as usize)?;
        variant.fields.get(id.index as usize)
    }

    /// Whether a value of a generic type has a value of a type argument in its own bytes.
    pub fn holds_argument(&self, def: Def) -> bool {
        let variants = self.adt(def).into_iter().flat_map(|it| &it.variants);
        let mut fields = variants.flat_map(|it| &it.fields);
        fields.any(|it| matches!(self.ty(it.ty), TyKind::Param(_)))
            || matches!(
                self.path(def),
                "core::mem::maybe_uninit::MaybeUninit"
                    | "core::mem::manually_drop::ManuallyDrop"
                    | "core::cell::Cell"
                    | "core::cell::UnsafeCell"
            )
    }

    pub fn is_raw_pointer(&self, ty: Ty) -> bool {
        matches!(self.ty(ty), TyKind::Ptr(..))
            || self.adt_path(ty) == "core::ptr::non_null::NonNull"
    }

    pub fn is_bytes(&self, ty: Ty) -> bool {
        match self.ty(ty) {
            TyKind::Int(..) => true,
            TyKind::Array(item, _) | TyKind::Slice(item) => self.is_bytes(*item),
            _ => false,
        }
    }

    /// The types that other code can build: exported, with a constructor that is handed on as in
    /// `map(Type)`, or in a union with bytes.
    pub fn built_out_of_sight(&self) -> FastSet<Def> {
        let handed_on: FastSet<&str> = (self.defs())
            .filter(|&it| self.def(it).kind == DefKind::Ctor)
            .filter(|&it| !self.may_call().callers(it).is_empty())
            .map(|it| self.path(it))
            .flat_map(|path| [path, path.rsplit_once("::").map_or(path, |it| it.0)])
            .collect();
        let fields = |it: &Adt| -> Vec<Ty> {
            let fields = it.variants.iter().flat_map(|it| &it.fields);
            fields.map(|it| it.ty).collect()
        };
        let punned = (self.adts())
            .filter(|it| self.def(it.def).kind == DefKind::Union)
            .map(fields)
            .filter(|tys| tys.iter().any(|&it| self.is_bytes(it)))
            .flatten()
            .flat_map(|it| [Some(it), self.first_arg(it)])
            .filter_map(|it| Some(self.as_adt(it?)?.0));
        let is_open = |&it: &Def| {
            self.def(it).flags.has(DefFlags::EXPORTED) || handed_on.contains(self.path(it))
        };
        let open = self.adts().map(|it| it.def).filter(is_open);
        open.chain(punned).collect()
    }

    /// The types of which the body makes a value, or a pointer to one, out of other bytes.
    pub fn made_from_bytes(&self, body: &Body) -> Vec<Def> {
        let mut made = Vec::new();
        for block in &body.blocks {
            for stmt in &block.stmts {
                if let StmtKind::Assign(_, Rvalue::Cast(Cast::Transmute | Cast::PtrToPtr, from, to)) =
                    &stmt.kind
                    && self.operand_ty(body, from) != *to
                {
                    made.push(*to);
                }
            }
            if let Term::Call { callee, dest, .. } = &block.term {
                let name = callee.named().map_or("", |it| self.name(it));
                if name.contains("zeroed") || matches!(name, "cast" | "transmute_copy") {
                    made.push(self.place_ty(body, dest));
                }
            }
        }
        let tys = made.into_iter().flat_map(|it| [Some(it), self.pointee(it)]);
        tys.filter_map(|it| Some(self.as_adt(it?)?.0)).collect()
    }

    /// `krate::Type::field`, the way [`Patterns`](crate::Patterns) name a field.
    pub fn field_path(&self, id: FieldId) -> String {
        let name = self.field(id).map_or("", |it| self.str(it.name));
        format!("{}::{name}", self.path(id.adt))
    }

    /// Whether the type, or a type that it names, passes the test.
    pub fn mentions(&self, ty: Ty, test: &impl Fn(Ty) -> bool) -> bool {
        let any = |tys: &[Ty]| tys.iter().any(|&it| self.mentions(it, test));
        test(ty)
            || match self.ty(ty) {
                TyKind::Ref(_, it)
                | TyKind::Ptr(_, it)
                | TyKind::Array(it, _)
                | TyKind::Slice(it) => self.mentions(*it, test),
                TyKind::Tuple(items) | TyKind::Closure(_, items, _) => any(items),
                TyKind::Adt(_, args) | TyKind::Alias(_, args) => args.iter().any(|arg| match arg {
                    Arg::Ty(it) => self.mentions(*it, test),
                    _ => false,
                }),
                _ => false,
            }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub struct FieldId {
    pub adt: Def,
    pub variant: u32,
    pub index: u32,
}

pub fn first_ty(args: &[Arg]) -> Option<Ty> {
    args.iter().find_map(|arg| match arg {
        Arg::Ty(ty) => Some(*ty),
        _ => None,
    })
}

pub fn type_args(args: &[Arg]) -> impl Iterator<Item = Ty> {
    args.iter().filter_map(|arg| match arg {
        Arg::Ty(it) => Some(*it),
        _ => None,
    })
}
