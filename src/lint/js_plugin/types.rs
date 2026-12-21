//! What a JavaScript rule can learn from `parserServices.getTypeAtLocation(node)` and `checker.getTypeAtLocation(node)`.
//!
//! A rule runs on a thread that has a realm, and the type checker belongs to the thread that checked the file. So the
//! answers are computed up front, in a file on which a rule runs that has asked for types before. To find the type of a
//! node takes far longer than anything else here, so that's done for the [kinds](NodeKind) of node that rules have wanted the
//! type of so far.
//! `typedServices` in `worker/main.js` makes objects that look like TypeScript's from them. Whatever else a rule reads
//! from these objects is refused by name, for the file: see [`Host::refuse`](super::Host::refuse).
//!
//! Beyond the type of each node, a rule can walk from type to type: `type.types`, `type.getConstraint()` and the return
//! types of `type.getCallSignatures()` and `type.getConstructSignatures()`. Those types are in the [`Graph`], with what
//! a rule can read of them and of their symbols.

use super::ast;
use crate::ast::File;
use crate::estree::TypeAtLocation;
use crate::types::{TsSymbol, Type, TypeFlags};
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

/// What rules can learn about the types in a file.
#[derive(Default)]
pub(super) struct Types {
    /// The answer to [`ask::TYPES`](super::wire::ask::TYPES).
    pub(super) words: Vec<u32>,
    /// The answer to [`ask::TYPE_NAMES`](super::wire::ask::TYPE_NAMES).
    pub(super) names: Vec<u8>,
    /// The answer to [`ask::TYPE_GRAPH`](super::wire::ask::TYPE_GRAPH). See [`Graph::write`].
    pub(super) graph: Vec<u32>,
    /// The number of each name in [`Types::names`], counted from 1.
    pub(super) numbers: FxHashMap<Vec<u8>, u32>,
}

/// The most types of a file that [`Graph::write`] describes in full, besides the types of the nodes, which it always
/// does. A rule that walks further is refused.
const MOST_TYPES: usize = 1 << 14;

/// The names that TypeScript gives to symbols it creates, which it doesn't escape. See [`escaped_name`].
const INTERNAL_NAMES: [&[u8]; 10] = [
    b"__function",
    b"__object",
    b"__type",
    b"__computed",
    b"__missing",
    b"__constructor",
    b"__call",
    b"__new",
    b"__index",
    b"__class",
];

/// `symbol.escapedName`: TypeScript adds a `_` to a name that begins with `__`, unless it made the symbol itself, or it's
/// a well-known symbol (`__@iterator`) or a private name. A symbol that is declared with one of the [`INTERNAL_NAMES`]
/// isn't told apart from the one TypeScript makes, so its name stays as it is.
fn escaped_name(name: &[u8]) -> Option<Vec<u8>> {
    let is_escaped = name.starts_with(b"__")
        && !INTERNAL_NAMES.contains(&name)
        && !name.starts_with(b"__@")
        && !name.starts_with(b"__#");
    is_escaped.then(|| [b"_", name].concat())
}

/// The types that rules can reach from the types of the nodes, numbered from 1 in the order they're found, and the
/// symbols of those types.
#[derive(Default)]
struct Graph<'a> {
    types: Vec<Type<'a>>,
    type_numbers: FxHashMap<Type<'a>, u32>,
    symbols: Vec<TsSymbol<'a>>,
    symbol_numbers: FxHashMap<TsSymbol<'a>, u32>,
}

impl<'a> Graph<'a> {
    fn type_number(&mut self, ty: Type<'a>) -> u32 {
        let next = self.types.len() as u32 + 1;
        let types = &mut self.types;
        *self.type_numbers.entry(ty).or_insert_with(|| {
            types.push(ty);
            next
        })
    }

    fn symbol_number(&mut self, symbol: TsSymbol<'a>) -> u32 {
        let next = self.symbols.len() as u32 + 1;
        let symbols = &mut self.symbols;
        *self.symbol_numbers.entry(symbol).or_insert_with(|| {
            symbols.push(symbol);
            next
        })
    }

    /// Writes to `types.graph` the type count and the symbol count, then where each type begins, then two words for each
    /// symbol: the numbers of `symbol.name` and `symbol.escapedName` in `types.names`. Then for each type:
    /// `type.flags` [twice](in_both_numberings), `type.objectFlags`, the numbers of `type.symbol`, `type.aliasSymbol`
    /// and `type.getConstraint()`, or 0 without one, the number of `type.intrinsicName` in `types.names`, or 0 if the
    /// type isn't intrinsic, and 1 if the rest follows, or 0 past [`MOST_TYPES`] types and those of the nodes, which
    /// come first. The rest is four lists, each a length and then numbers: `type.types`, the return types of
    /// `type.getCallSignatures()` and of `type.getConstructSignatures()`, and the symbols of `type.getProperties()`.
    fn write(mut self, types: &mut Types) {
        let mut records: Vec<u32> = Vec::new();
        let mut starts: Vec<u32> = Vec::new();
        let most = MOST_TYPES + self.types.len();
        let mut at = 0;
        while let Some(&ty) = self.types.get(at) {
            at += 1;
            starts.push(records.len() as u32);
            let [flags, flags_before_6] = in_both_numberings(ty.flags());
            let symbol = ty.symbol().map_or(0, |it| self.symbol_number(it));
            let alias = ty.alias_symbol().map_or(0, |it| self.symbol_number(it));
            let is_full = at <= most;
            let constraint = match is_full {
                true => ty.get_constraint().map_or(0, |it| self.type_number(it)),
                false => 0,
            };
            let object_flags = ty.object_flags().bits();
            let intrinsic = ty
                .intrinsic_name()
                .map_or(0, |it| types.name_number(it.as_bytes()));
            records.extend([
                flags,
                flags_before_6,
                object_flags,
                symbol,
                alias,
                constraint,
                intrinsic,
                is_full as u32,
            ]);
            if !is_full {
                continue;
            }
            let members: Vec<Type<'a>> = ty.types().iter().collect();
            let calls: Vec<Type<'a>> = ty
                .get_call_signatures()
                .iter()
                .map(|it| it.get_return_type())
                .collect();
            let constructs: Vec<Type<'a>> = ty
                .get_construct_signatures()
                .iter()
                .map(|it| it.get_return_type())
                .collect();
            for list in [members, calls, constructs] {
                records.push(list.len() as u32);
                for member in list {
                    let number = self.type_number(member);
                    records.push(number);
                }
            }
            let properties: Vec<TsSymbol<'a>> = ty.get_properties().iter().collect();
            records.push(properties.len() as u32);
            for property in properties {
                let number = self.symbol_number(property);
                records.push(number);
            }
        }
        let count = self.types.len() as u32;
        let header = 2 + count + 2 * self.symbols.len() as u32;
        types.graph.extend([count, self.symbols.len() as u32]);
        types.graph.extend(starts.iter().map(|it| it + header));
        for symbol in &self.symbols {
            let name = symbol.name();
            let escaped = escaped_name(name);
            let number = types.name_number(name);
            let escaped_number = escaped.map_or(number, |it| types.name_number(&it));
            types.graph.extend([number, escaped_number]);
        }
        types.graph.extend(records);
    }
}

impl Types {
    /// The number of `name` in [`Types::names`], which gets it if it's new.
    fn name_number(&mut self, name: &[u8]) -> u32 {
        if let Some(&known) = self.numbers.get(name) {
            return known;
        }
        let next = self.numbers.len() as u32 + 1;
        self.names.extend_from_slice(name);
        self.names.push(0);
        self.numbers.insert(name.to_vec(), next);
        next
    }

    /// Appends nine words for each node of `file` that [has a type](crate::estree::VNode::type_at_location): the start
    /// and the end of its `range`, its [`NodeType`](crate::estree::NodeType), `type.flags` [twice](in_both_numberings),
    /// the lengths of `type.getCallSignatures()` and `type.getConstructSignatures()`, which of the names
    /// `type.symbol.name` is, counted from 1, or 0 without a symbol, and the number of the type in the [`Graph`], or 0
    /// for the error type. They're sorted. With `kinds`, which is sorted too, only for nodes of these kinds.
    pub(super) fn add_nodes<'a>(&mut self, file: &'a File<'a>, kinds: Option<&[NodeKind]>) {
        let offsets = Utf16OffsetTable::without_bom(file.text());
        let writer = ast::walk(file, &offsets, &[]);
        let tree = writer.view();
        let type_of = |at: u32| tree.types.get(at as usize).copied().unwrap_or_default();
        let mut graph = Graph::default();
        let mut rows: Vec<[u32; 9]> = (0..)
            .zip(tree.nodes)
            .zip(tree.parents)
            .filter(|&((at, _), &parent)| {
                kinds.is_none_or(|it| it.binary_search(&[type_of(at), type_of(parent)]).is_ok())
            })
            .filter_map(|((_, node), _)| {
                let ty = match node.type_at_location() {
                    TypeAtLocation::Type(ty) => Some(ty),
                    TypeAtLocation::Error => None,
                    TypeAtLocation::Unknown => return None,
                };
                let (node_type, span) = node.type_and_span();
                let name = ty
                    .and_then(Type::symbol)
                    .map_or(0, |symbol| self.name_number(symbol.name()));
                let number = ty.map_or(0, |it| graph.type_number(it));
                let [flags, flags_before_6] =
                    in_both_numberings(ty.map_or(TypeFlags::ANY, Type::flags));
                Some([
                    offsets.to_utf16(span.start),
                    offsets.to_utf16(span.end),
                    node_type as u32,
                    flags,
                    flags_before_6,
                    ty.map_or(0, |it| it.get_call_signatures().len() as u32),
                    ty.map_or(0, |it| it.get_construct_signatures().len() as u32),
                    name,
                    number,
                ])
            })
            .collect();
        rows.shared_sort_unstable();
        self.words.extend(rows.iter().flatten());
        graph.write(self);
    }
}
