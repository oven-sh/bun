//! Questions about types.

use crate::World;
use crate::ir::*;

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

    /// Whether the type, or a type that it names, passes the test.
    pub fn mentions(&self, ty: Ty, test: &impl Fn(Ty) -> bool) -> bool {
        let any = |tys: &[Ty]| tys.iter().any(|&it| self.mentions(it, test));
        test(ty)
            || match self.ty(ty) {
                TyKind::Ref(_, it)
                | TyKind::Ptr(_, it)
                | TyKind::Array(it, _)
                | TyKind::Slice(it) => self.mentions(*it, test),
                TyKind::Tuple(items) | TyKind::Closure(_, items) => any(items),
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
