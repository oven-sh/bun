mod stored_by_calls;
mod walk;

use super::{BindingStability, Bound, SymbolId};
use crate::atom::Atom;
use crate::check::aot::{ClassRef, FunctionRef};
use crate::hir::{CallId, ExprId, File, FnId};
use crate::program::{FileId, Sym};
use smallvec::SmallVec;

pub use stored_by_calls::collect_exports_stored_by_calls;

#[derive(Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Debug)]
pub enum ReferentCertainty {
    Expected,
    Proven,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum NamespaceReferent<M> {
    Module(M),
    Declared(Sym),
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum UnknownReferent {
    NotAReference,
    FreeName,
    DynamicScope,
    NotCompiled,
    UnstableBinding(BindingStability),
    OpaqueInitializer,
    DecoratedClass,
    UnlinkedImport,
    MemberOfValue,
    MissingMember,
    Cycle,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum StaticReferent<B, M> {
    Class(ClassRef),
    Function(FunctionRef),
    Builtin(B),
    Namespace(NamespaceReferent<M>),
    Unknown(UnknownReferent),
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct ResolvedReferent<B, M> {
    pub referent: StaticReferent<B, M>,
    pub certainty: ReferentCertainty,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum LinkedBinding<B, M> {
    ExportOfCommonJs { file: FileId, name: Option<Atom> },
    Binding(Sym),
    Namespace(M),
    Builtin(B),
    Unknown,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum LoadedValue<M> {
    Namespace(M),
    DefaultExport(FileId),
    ModuleExports(FileId),
    /// The exports of a module whose body is a function of the file.
    InnerExports {
        file: FileId,
        body: FnId,
    },
}

#[derive(Copy, Clone)]
pub(super) struct MemberAssignment {
    pub(super) holder: SymbolId,
    pub(super) name: Atom,
    pub(super) target: ExprId,
    pub(super) value: ExprId,
}

#[derive(Default)]
pub struct MemberStores {
    pub(super) assignments: Vec<MemberAssignment>,
    pub(super) copies: Vec<(SymbolId, CallId)>,
    pub(super) values_in_long_literals: Option<Vec<(u64, Option<ExprId>)>>,
}

pub trait ReferentContext<'s> {
    type Builtin: Copy;
    type Module: Copy;

    fn hir(&self, file: FileId) -> &File<'s>;

    fn bound(&self, file: FileId) -> &Bound<'s>;

    fn builtin_of_expression(&self, file: FileId, expr: ExprId) -> Option<Self::Builtin>;

    fn builtin_member(&self, holder: Self::Builtin, name: Atom) -> Option<Self::Builtin>;

    fn linked_binding(
        &self,
        file: FileId,
        import: SymbolId,
    ) -> LinkedBinding<Self::Builtin, Self::Module>;

    fn module_export(
        &self,
        module: Self::Module,
        name: Atom,
    ) -> LinkedBinding<Self::Builtin, Self::Module>;

    fn loaded_value(&self, file: FileId, call: ExprId) -> Option<LoadedValue<Self::Module>>;

    fn may_replace_evaluators(&self) -> bool {
        false
    }

    /// What the body stores as its exports, or under `name` of them.
    fn inner_export(&self, _file: FileId, _body: FnId, _name: Option<Atom>) -> Option<ExprId> {
        None
    }

    /// The variable begins with the exports of a module whose body is a function of the file: that module's `this`.
    fn begins_with_inner_exports(&self, _file: FileId, _variable: SymbolId) -> bool {
        false
    }

    /// What a helper of module interop takes: `interopRequireDefault(require("./x"))`.
    fn interop_argument(&self, _file: FileId, _call: ExprId) -> Option<ExprId> {
        None
    }

    /// The binding of a name that the CommonJS file defines by a getter, or takes over from another file.
    fn forwarded_export(
        &self,
        _file: FileId,
        _name: Atom,
    ) -> Option<LinkedBinding<Self::Builtin, Self::Module>> {
        None
    }

    /// The files whose names the CommonJS file takes over: `__exportStar(require("./x"), exports)`.
    fn star_sources(&self, _file: FileId) -> SmallVec<[FileId; 4]> {
        SmallVec::new()
    }

    fn is_dead_store(&self, file: FileId, target: ExprId) -> bool;

    fn find_target_of_copied_properties(&self, _: Self::Builtin) -> Option<u32> {
        None
    }

    fn member_stores(&self, _: FileId) -> Option<&MemberStores> {
        None
    }
}

pub fn index_member_stores<'s, C: ReferentContext<'s>>(context: &C, file: FileId) -> MemberStores {
    walk::index_member_stores(context, file)
}

pub fn static_referent<'s, C: ReferentContext<'s>>(
    context: &C,
    file: FileId,
    expr: ExprId,
) -> ResolvedReferent<C::Builtin, C::Module> {
    walk::ReferentWalk::new(context).resolve_expression(file, expr)
}

pub fn export_referent<'s, C: ReferentContext<'s>>(
    context: &C,
    file: FileId,
    name: Atom,
    member: Option<Atom>,
) -> ResolvedReferent<C::Builtin, C::Module> {
    walk::ReferentWalk::new(context).resolve_export(file, name, member)
}

pub fn symbol_referent<'s, C: ReferentContext<'s>>(
    context: &C,
    symbol: Sym,
) -> ResolvedReferent<C::Builtin, C::Module> {
    walk::ReferentWalk::new(context).resolve_symbol(symbol)
}
