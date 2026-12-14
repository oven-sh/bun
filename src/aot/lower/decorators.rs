mod legacy;
mod metadata;
mod plan;
mod standard;

use bun_sema::hir::{ClassSide, MemberId};

use crate::ir::ValueId;

pub(in crate::lower) use self::legacy::{
    NamesItself, find_where_class_names_itself, has_legacy_decorators, move_decorated_fields,
};
pub(in crate::lower) use self::plan::{InitializerLists, plan_decorations};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::lower) enum DecoratedKind {
    Method,
    Getter,
    Setter,
    Accessor,
    Field,
}

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub(in crate::lower) enum DecorationGroup {
    StaticMethod,
    InstanceMethod,
    StaticField,
    InstanceField,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::lower) struct ValueInitializers {
    pub(in crate::lower) value: u32,
    pub(in crate::lower) extra: u32,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(in crate::lower) struct Decoration {
    pub(in crate::lower) member: MemberId,
    pub(in crate::lower) kind: DecoratedKind,
    pub(in crate::lower) side: ClassSide,
    pub(in crate::lower) is_private: bool,
    pub(in crate::lower) initializers: Option<ValueInitializers>,
}

impl Decoration {
    pub(in crate::lower) fn group(self) -> DecorationGroup {
        use DecoratedKind::{Accessor, Field, Getter, Method, Setter};
        match (self.kind, self.side) {
            (Method | Getter | Setter | Accessor, ClassSide::Static) => {
                DecorationGroup::StaticMethod
            }
            (Method | Getter | Setter | Accessor, ClassSide::Instance) => {
                DecorationGroup::InstanceMethod
            }
            (Field, ClassSide::Static) => DecorationGroup::StaticField,
            (Field, ClassSide::Instance) => DecorationGroup::InstanceField,
        }
    }
}

#[derive(Copy, Clone, Default, Debug)]
pub(in crate::lower) struct StandardDecorationResult {
    pub(in crate::lower) decorated_class: Option<ValueId>,
    pub(in crate::lower) class_initializers: Option<ValueId>,
}
