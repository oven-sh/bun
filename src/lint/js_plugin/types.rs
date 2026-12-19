//! What a JavaScript rule can learn from `parserServices.getTypeAtLocation(node)`, `checker.getTypeAtLocation(node)` and
//! `checker.getContextualType(node)`.
//!
//! A rule runs on a thread that has a realm, and the type checker belongs to the thread that checked the file. So the
//! answers are computed up front, in a file on which a rule runs that has used types before. To find the type of a
//! node takes far longer than anything else here, so that's done for the [kinds](NodeKind) of node that rules have
//! [wanted](Wanted) a type of so far.
//! `typedServices` in `worker/main.js` makes objects that look like TypeScript's from them. Whatever else a rule reads
//! from these objects is refused by name, for the file: see [`Host::refuse`](super::Host::refuse) and
//! `Host::types_for`.

use super::{ast, wire};
use crate::ast::File;
use crate::code_path::estree::Tree;
use crate::estree::{ContextualType, NodeType, TypeAtLocation, VNode};
use crate::linter::write_json;
use crate::options::Json;
use crate::types::{Literal, Type, TypeFlags};
use bun_core::printer::json_stringify;
use bun_core::strings::Utf16OffsetTable;
use bun_sort::SharedSort;
use rustc_hash::FxHashMap;

/// `ts.TypeFlags` before TypeScript 6, by the bit of [`TypeFlags`], which has the values of TypeScript 6 and later.
const FLAGS_BEFORE_TYPESCRIPT_6: [(TypeFlags, u32); 29] = [
    (TypeFlags::ANY, 1 << 0),
    (TypeFlags::UNKNOWN, 1 << 1),
    (TypeFlags::STRING, 1 << 2),
    (TypeFlags::NUMBER, 1 << 3),
    (TypeFlags::BOOLEAN, 1 << 4),
    (TypeFlags::ENUM, 1 << 5),
    (TypeFlags::BIG_INT, 1 << 6),
    (TypeFlags::STRING_LITERAL, 1 << 7),
    (TypeFlags::NUMBER_LITERAL, 1 << 8),
    (TypeFlags::BOOLEAN_LITERAL, 1 << 9),
    (TypeFlags::ENUM_LITERAL, 1 << 10),
    (TypeFlags::BIG_INT_LITERAL, 1 << 11),
    (TypeFlags::ES_SYMBOL, 1 << 12),
    (TypeFlags::UNIQUE_ES_SYMBOL, 1 << 13),
    (TypeFlags::VOID, 1 << 14),
    (TypeFlags::UNDEFINED, 1 << 15),
    (TypeFlags::NULL, 1 << 16),
    (TypeFlags::NEVER, 1 << 17),
    (TypeFlags::TYPE_PARAMETER, 1 << 18),
    (TypeFlags::OBJECT, 1 << 19),
    (TypeFlags::UNION, 1 << 20),
    (TypeFlags::INTERSECTION, 1 << 21),
    (TypeFlags::INDEX, 1 << 22),
    (TypeFlags::INDEXED_ACCESS, 1 << 23),
    (TypeFlags::CONDITIONAL, 1 << 24),
    (TypeFlags::SUBSTITUTION, 1 << 25),
    (TypeFlags::NON_PRIMITIVE, 1 << 26),
    (TypeFlags::TEMPLATE_LITERAL, 1 << 27),
    (TypeFlags::STRING_MAPPING, 1 << 28),
];

/// `flags` as TypeScript 6 and later number them, and as the versions before do.
fn in_both_numberings(flags: TypeFlags) -> [u32; 2] {
    let known = FLAGS_BEFORE_TYPESCRIPT_6.iter();
    let set = known.filter(|it| flags.contains(it.0));
    set.fold([0, 0], |all, it| [all[0] | it.0.bits(), all[1] | it.1])
}

/// The [`NodeType`](crate::estree::NodeType) of a node and that of its parent, which for the `Program` is itself.
pub(super) type NodeKind = [u8; 2];

/// The kinds of node that rules have wanted a type of. Both lists are sorted.
#[derive(Default, Clone)]
pub(super) struct Wanted {
    /// `getTypeAtLocation(node)`
    pub(super) at_location: Vec<NodeKind>,
    /// `getContextualType(node)`
    pub(super) contextual: Vec<NodeKind>,
}

impl Wanted {
    pub(super) fn is_empty(&self) -> bool {
        self.at_location.is_empty() && self.contextual.is_empty()
    }

    /// Adds `kind`, for `getContextualType` if `is_contextual`.
    pub(super) fn add(&mut self, kind: NodeKind, is_contextual: bool) {
        let list = match is_contextual {
            true => &mut self.contextual,
            false => &mut self.at_location,
        };
        if let Err(at) = list.binary_search(&kind) {
            list.insert(at, kind);
        }
    }
}

/// What rules can learn about the types in a file.
#[derive(Default)]
pub(super) struct Types {
    /// The start of the answer to [`ask::TYPES`](super::wire::ask::TYPES): see `Host::types_for`.
    pub(super) header: Vec<u32>,
    /// The rest of that answer.
    pub(super) rows: Vec<u32>,
    /// The answer to [`ask::TYPE_NAMES`](super::wire::ask::TYPE_NAMES).
    pub(super) names: Vec<u8>,
    /// The answer to [`ask::CONTEXTUAL_TYPES`](super::wire::ask::CONTEXTUAL_TYPES).
    pub(super) contextual: Vec<u32>,
    /// The answer to [`ask::TYPE_VALUES`](super::wire::ask::TYPE_VALUES).
    pub(super) values: Vec<u8>,
}

/// The names of the symbols of types, each with its number, counted from 1.
#[derive(Default)]
struct Names<'a> {
    numbers: FxHashMap<&'a [u8], u32>,
}

impl<'a> Names<'a> {
    /// Which of `names` `ty.symbol.name` is, or 0 without a symbol.
    fn of(&mut self, ty: Option<Type<'a>>, names: &mut Vec<u8>) -> u32 {
        ty.and_then(Type::symbol).map_or(0, |symbol| {
            let next = self.numbers.len() as u32 + 1;
            *self.numbers.entry(symbol.name()).or_insert_with(|| {
                names.extend_from_slice(symbol.name());
                names.push(0);
                next
            })
        })
    }
}

/// `type.flags` [twice](in_both_numberings), the lengths of `type.getCallSignatures()` and
/// `type.getConstructSignatures()`, and `name`. `None` is the type of a node that TypeScript has no type for.
fn facts(ty: Option<Type>, name: u32) -> [u32; 5] {
    let [flags, flags_before_6] = in_both_numberings(ty.map_or(TypeFlags::ANY, Type::flags));
    [
        flags,
        flags_before_6,
        ty.map_or(0, |it| it.get_call_signatures().len() as u32),
        ty.map_or(0, |it| it.get_construct_signatures().len() as u32),
        name,
    ]
}

/// The nodes of `tree` whose kind is among `kinds`, which is sorted, each with the type of its parent. Without `kinds`,
/// all of them.
fn nodes_of<'t, 'a: 't>(
    tree: Tree<'t, 'a>,
    kinds: Option<&'t [NodeKind]>,
) -> impl Iterator<Item = (VNode<'a>, u8)> + 't {
    let type_of = move |at: u32| tree.types.get(at as usize).copied().unwrap_or_default();
    ((0..).zip(tree.nodes).zip(tree.parents))
        .map(move |((at, node), &parent)| (*node, [type_of(at), type_of(parent)]))
        .filter(move |(_, kind)| kinds.is_none_or(|it| it.binary_search(kind).is_ok()))
        .map(|(node, kind)| (node, kind[1]))
}

/// `type.isStringLiteral()`
const IS_STRING_LITERAL: u32 = 1;
/// `type.isUnion()`
const IS_UNION: u32 = 2;
/// `type.value` is a `PseudoBigInt`, which isn't sent.
const HAS_UNKNOWN_VALUE: u32 = 4;

/// In place of the number of a node's contextual type: whether the node has one isn't known, as for the key of a
/// property. A rule that asks is refused.
const NOT_KNOWN: u32 = u32::MAX;

/// The types that `getContextualType` answers with, and those that they are made of, each once.
#[derive(Default)]
struct Pool<'a> {
    numbers: FxHashMap<Type<'a>, u32>,
    /// Eight words for each: the five [`facts`], the flags above, which of the `values` `type.value` is, and where among
    /// `lists` `type.types` is. The last two are 0 if the type has none.
    records: Vec<[u32; 8]>,
    /// See [`wire::push_list`].
    lists: Vec<u32>,
    /// The elements of a JSON array, with a comma after each.
    values: Vec<u8>,
    value_count: u32,
}

impl<'a> Pool<'a> {
    /// The number of `ty`, counted from 1.
    fn number_of(&mut self, ty: Type<'a>, names: &mut Names<'a>, out: &mut Vec<u8>) -> u32 {
        if let Some(&known) = self.numbers.get(&ty) {
            return known;
        }
        let number = self.records.len() as u32 + 1;
        self.numbers.insert(ty, number);
        self.records.push([0; 8]);
        let flags = ty.flags();
        let mut traits = 0;
        if flags.contains(TypeFlags::STRING_LITERAL) {
            traits |= IS_STRING_LITERAL;
        }
        if flags.contains(TypeFlags::UNION) {
            traits |= IS_UNION;
        }
        let value = match ty.value() {
            Some(Literal::String(text)) => {
                json_stringify(text, &mut self.values);
                true
            }
            Some(Literal::Number(number)) => {
                write_json(&mut self.values, &Json::Number(number));
                true
            }
            Some(Literal::BigInt { .. }) => {
                traits |= HAS_UNKNOWN_VALUE;
                false
            }
            None => false,
        };
        let value = match value {
            true => {
                self.values.push(b',');
                self.value_count += 1;
                self.value_count
            }
            false => 0,
        };
        let members: Vec<u32> = (ty.types().iter())
            .map(|it| self.number_of(it, names, out))
            .collect();
        let members = wire::push_list(&mut self.lists, &members);
        let [flags, flags_before_6, calls, constructs, name] =
            facts(Some(ty), names.of(Some(ty), out));
        self.records[number as usize - 1] = [
            flags,
            flags_before_6,
            calls,
            constructs,
            name,
            traits,
            value,
            members,
        ];
        number
    }
}

impl Types {
    /// How many words of the [`Types::header`] come before the positions of rules.
    pub(super) const HEADER: usize = 4;

    /// True if it has the position of a rule.
    pub(super) fn names_rules(&self) -> bool {
        self.header.len() > Types::HEADER
    }

    /// True if every rule that isn't withdrawn gets types.
    pub(super) fn offers(&self) -> bool {
        self.header.get(2).is_some_and(|it| *it != 0)
    }

    /// Forgets what [`Types::add_nodes`] added.
    pub(super) fn clear_nodes(&mut self) {
        self.rows.clear();
        self.names.clear();
        self.contextual.clear();
        self.values.clear();
    }

    /// For each node of `file` that [has a type](crate::estree::VNode::type_at_location), appends eight words to
    /// [`Types::rows`]: the start and the end of its `range`, its [`NodeType`](crate::estree::NodeType), and the
    /// [`facts`] of the type. They're sorted. With `wanted`, only for nodes of the kinds in
    /// [`Wanted::at_location`].
    ///
    /// For each `Literal`, [`Types::contextual`] gets three words: the start and the end of its `range`, and the number
    /// of its [contextual type](crate::estree::VNode::contextual_type), 0 if it has none, or [`NOT_KNOWN`]. They're
    /// sorted, and follow two words: how many of these nodes there are, and how many types. After them come the
    /// [types](Pool::records), then their [lists](Pool::lists). With `wanted`, only for nodes of the kinds in
    /// [`Wanted::contextual`].
    pub(super) fn add_nodes<'a>(&mut self, file: &'a File<'a>, wanted: Option<&Wanted>) {
        if wanted.is_some_and(Wanted::is_empty) {
            return;
        }
        let offsets = Utf16OffsetTable::without_bom(file.text());
        let writer = ast::walk(file, &offsets, &[]);
        let tree = writer.view();
        let mut names = Names::default();
        let mut rows: Vec<[u32; 8]> = nodes_of(tree, wanted.map(|it| &it.at_location[..]))
            .filter_map(|(node, _)| {
                let ty = match node.type_at_location() {
                    TypeAtLocation::Type(ty) => Some(ty),
                    TypeAtLocation::Error => None,
                    TypeAtLocation::Unknown => return None,
                };
                let (node_type, span) = node.type_and_span();
                let [flags, flags_before_6, calls, constructs, name] =
                    facts(ty, names.of(ty, &mut self.names));
                Some([
                    offsets.to_utf16(span.start),
                    offsets.to_utf16(span.end),
                    node_type as u32,
                    flags,
                    flags_before_6,
                    calls,
                    constructs,
                    name,
                ])
            })
            .collect();
        rows.shared_sort_unstable();
        self.rows.extend(rows.iter().flatten());

        let mut pool = Pool {
            lists: vec![0],
            ..Pool::default()
        };
        let mut rows: Vec<[u32; 3]> = nodes_of(tree, wanted.map(|it| &it.contextual[..]))
            .filter_map(|(node, parent)| {
                let (node_type, span) = node.type_and_span();
                if node_type != NodeType::Literal {
                    return None;
                }
                let parent = NodeType::ALL.get(parent as usize).copied()?;
                let ty = match node.contextual_type(parent) {
                    ContextualType::Known(Some(ty)) => {
                        pool.number_of(ty, &mut names, &mut self.names)
                    }
                    ContextualType::Known(None) => 0,
                    ContextualType::Unknown => NOT_KNOWN,
                };
                Some([offsets.to_utf16(span.start), offsets.to_utf16(span.end), ty])
            })
            .collect();
        if rows.is_empty() {
            return;
        }
        rows.shared_sort_unstable();
        self.contextual
            .extend([rows.len() as u32, pool.records.len() as u32]);
        self.contextual.extend(rows.iter().flatten());
        self.contextual.extend(pool.records.iter().flatten());
        self.contextual.extend(&pool.lists);
        pool.values.pop();
        self.values = [b"[", &pool.values[..], b"]"].concat();
    }
}
