use super::Constant;
use crate::atom::Atom;
use crate::bind::SymbolId;
use crate::hir_from_data::DataValue;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum DefineRoot {
    Global(Atom),
    ImportMeta,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum RuntimeValueKind {
    Function,
    Object,
    Symbol,
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub enum DefineValue<'s> {
    Constant(Constant),
    GlobalPath(&'s [Atom]),
    /// `this` or `import.meta`, which nothing can be assigned to.
    Syntax(&'s [Atom]),
    Data(&'s DataValue<'s>),
    RuntimeValue(RuntimeValueKind),
    RuntimeConstant(Constant),
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct DefinePath<'s> {
    pub root: DefineRoot,
    pub members: &'s [Atom],
}

#[derive(Copy, Clone, PartialEq, Debug)]
pub struct Define<'s> {
    pub path: DefinePath<'s>,
    pub value: DefineValue<'s>,
}

/// The first name of a `GlobalPath` that starts at `import.meta`.
pub const NAME_OF_IMPORT_META: &[u8] = b"import.meta";

/// A path of `FoldOptions::defines` that is in the table of Bun's parser too.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct DefineOfParser<'s> {
    pub path: DefinePath<'s>,
    /// `a["b"]` and `a?.b` are replaced, not only `a.b`.
    pub matches_every_form: bool,
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub struct PathInPlace<'s> {
    pub path: DefinePath<'s>,
    pub first_name: Atom,
    pub is_one_name: bool,
    pub is_in_bundle: bool,
}

#[derive(Copy, Clone, Default, Debug)]
pub struct FoldOptions<'s> {
    pub defines: &'s [Define<'s>],
    pub of_parser: &'s [DefineOfParser<'s>],
    pub user_defined: &'s [DefinePath<'s>],
    pub dropped_calls: &'s [DefinePath<'s>],
    /// A member that `defines` does not have is undefined.
    pub objects_without_other_members: &'s [DefinePath<'s>],
    pub dropped_labels: &'s [Atom],
    pub features: &'s [Atom],
    pub features_are_unknown: bool,
    pub preserves_unused_imports: bool,
    pub minifies_syntax: bool,
    pub is_read_left_out_where_unused: Option<fn(&[&[u8]]) -> bool>,
    pub max_string_bytes: usize,
    pub max_pattern_bytes: usize,
}

#[derive(Copy, Clone, PartialEq, Eq, Default, Debug)]
pub enum StoredByMocks<'s> {
    #[default]
    Nothing,
    Variables(&'s [SymbolId]),
    EveryExport,
}

#[derive(Copy, Clone, Debug)]
pub(super) struct TrieNode<'s> {
    pub(super) edges: &'s [(Atom, u32)],
    pub(super) other_member: Option<u32>,
    pub(super) value: Option<DefineValue<'s>>,
    pub(super) of_parser: Option<DefineOfParser<'s>>,
    pub(super) is_user_defined: bool,
    pub(super) ends_dropped_path: bool,
}

#[derive(Copy, Clone, Default, Debug)]
pub struct FoldInputs<'s> {
    pub(super) nodes: &'s [TrieNode<'s>],
    pub(super) roots: &'s [(DefineRoot, u32)],
    pub(super) root_filter: u64,
    pub(super) names_in_place: &'s [PathInPlace<'s>],
    pub(super) names_in_place_for_bun_run: &'s [PathInPlace<'s>],
    pub(super) dropped_labels: &'s [Atom],
    pub(super) features: &'s [Atom],
    pub(super) features_are_unknown: bool,
    pub(super) preserves_unused_imports: bool,
    pub(super) minifies_syntax: bool,
    pub(super) runs_in_place: bool,
    pub(super) is_read_left_out_where_unused: Option<fn(&[&[u8]]) -> bool>,
    pub(super) max_string_bytes: usize,
    pub(super) max_pattern_bytes: usize,
    pub(super) stored_by_mocks: StoredByMocks<'s>,
    pub(super) finds_only_import_sites: bool,
}

const _: fn() = || {
    fn is_shared<T: Send + Sync>() {}
    is_shared::<FoldInputs<'static>>();
};

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct LinkForm {
    pub(super) is_in_optional_chain: bool,
    pub(super) is_index: bool,
}

impl LinkForm {
    pub(super) const DOT: LinkForm = LinkForm {
        is_in_optional_chain: false,
        is_index: false,
    };
}

#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub(super) struct PathState {
    pub(super) node: Option<u32>,
    pub(super) has_optional_link: bool,
    pub(super) ends_with_index: bool,
    pub(super) is_dropped: bool,
    pub(super) has_dynamic_root: bool,
    /// The parser would not replace it: its root is an import, or the parser wrote it.
    pub(super) is_left_by_parser: bool,
}
