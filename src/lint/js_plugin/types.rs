//! What a JavaScript rule can learn from `parserServices.getTypeAtLocation(node)` and `checker.getTypeAtLocation(node)`.
//!
//! A rule runs on a thread that has a realm, and the type checker belongs to the thread that checked the file. So the
//! answers are computed up front, in a file on which a rule runs that has asked for types before. To find the type of a
//! node takes far longer than anything else here, so that's done for the [kinds](NodeKind) of node that rules have wanted the
//! type of so far.
//! `typedServices` in `worker/main.js` makes objects that look like TypeScript's from them. Whatever else a rule reads
//! from these objects is refused by name, for the file: see [`Host::refuse`](super::Host::refuse).
//!
//! Each node has a row that says which type it has, and each of these types has its [`facts`]: what every rule that
//! uses types reads. The rest of what is known about a type is in the [`Table`], which a file gets once a rule has
//! [read](wanted) something that's in it.

use super::{ast, wire};
use crate::ast::File;
use crate::estree::TypeAtLocation;
use crate::types::{
    IdMap, IdSet, Indexed, Literal, Signature, SymbolFlags, TsNode, TsSymbol, Type, TypeFlags,
};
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

/// What rules have read of a type that only the [`Table`] has. A set of these is their sum.
pub(super) mod wanted {
    /// `type.types`, `type.intrinsicName`, `type.aliasSymbol`, `type.value`, `checker.isArrayType(type)`,
    /// `checker.isTupleType(type)` and `symbol.escapedName`.
    pub(crate) const STRUCTURE: u32 = 1;
    /// Which signatures `type.getCallSignatures()` and `type.getConstructSignatures()` are, and what each returns.
    pub(crate) const RETURNS: u32 = 2;
    pub(crate) const ALL: u32 = STRUCTURE | RETURNS;
    /// Not of the table: the types of all kinds of node, for the one file. The table says which signatures a type has
    /// only for the types that the rows lead to, so a rule can miss them until every node has its row.
    pub(crate) const ALL_KINDS: u32 = 4;
}

/// What rules can learn about the types in a file.
#[derive(Default)]
pub(super) struct Types {
    /// The answer to [`ask::TYPES`](super::wire::ask::TYPES).
    pub(super) words: Vec<u32>,
    /// The answer to [`ask::TYPE_NAMES`](super::wire::ask::TYPE_NAMES).
    pub(super) names: Vec<u8>,
    /// The answer to [`ask::TYPE_TABLE`](super::wire::ask::TYPE_TABLE).
    pub(super) table: Vec<u32>,
    /// The answer to [`ask::TYPE_VALUES`](super::wire::ask::TYPE_VALUES).
    pub(super) values: Vec<u8>,
}

/// The symbols of types, numbered from 1 in the order they're found. Two types have one number exactly when TypeScript
/// has one object for the `symbol` of both.
#[derive(Default)]
struct Symbols<'a> {
    numbers: FxHashMap<TsSymbol<'a>, u32>,
}

impl<'a> Symbols<'a> {
    /// The number of `symbol`, whose name `names` gets if it's new.
    fn number_of(&mut self, symbol: TsSymbol<'a>, names: &mut Vec<u8>) -> u32 {
        let next = self.numbers.len() as u32 + 1;
        *self.numbers.entry(symbol).or_insert_with(|| {
            names.extend_from_slice(symbol.name());
            names.push(0);
            next
        })
    }

    fn in_order(&self) -> Vec<TsSymbol<'a>> {
        let mut numbered: Vec<(u32, TsSymbol<'a>)> =
            self.numbers.iter().map(|it| (*it.1, *it.0)).collect();
        numbered.sort_unstable_by_key(|it| it.0);
        numbered.into_iter().map(|it| it.1).collect()
    }
}

/// `type.flags` [twice](in_both_numberings), the lengths of `type.getCallSignatures()` and
/// `type.getConstructSignatures()`, the [number](Symbols) of `type.symbol`, or 0 without one, and the type's
/// [index](Indexed) plus 1, which no other type of the program has: all of a file's types are in one table. An index
/// is below 2^31, so the sum doesn't wrap.
fn facts<'a>(ty: Type<'a>, symbols: &mut Symbols<'a>, names: &mut Vec<u8>) -> [u32; 6] {
    let [flags, flags_before_6] = in_both_numberings(ty.flags());
    [
        flags,
        flags_before_6,
        ty.get_call_signatures().len() as u32,
        ty.get_construct_signatures().len() as u32,
        (ty.symbol()).map_or(0, |it| symbols.number_of(it, names)),
        ty.index() + 1,
    ]
}

/// The most types of a union or of an intersection that a [`Table`] lists. It depends on nothing but the type, so
/// whether a rule gets `type.types` doesn't depend on what else is in the file, or on which nodes have rows.
///
/// Each list is a copy of one that the type checker has, and each type is in the table once, so the table takes no more
/// than a fraction of what the checker has allocated for the same types.
const MOST_TYPES: usize = 1 << 14;

/// `checker.isArrayType(type)`
const IS_ARRAY: u32 = 1;
/// `checker.isTupleType(type)`
const IS_TUPLE: u32 = 2;
/// The record says which signatures the type has.
const HAS_SIGNATURES: u32 = 4;
/// The record says which types `type.types` are: there are no more than [`MOST_TYPES`].
const HAS_TYPES: u32 = 8;

/// `symbol.escapedName` is `symbol.name`.
const SAME: u32 = 0;
/// It's `symbol.name` after a `_`.
const WITH_UNDERSCORE: u32 = 1;
/// It isn't known, for one of three reasons. `worker/main.js` has a text for each.
const OF_PRIVATE_NAME: u32 = 2;
const OF_WELL_KNOWN_SYMBOL: u32 = 3;
const WITHOUT_NAMED_DECLARATION: u32 = 4;

/// How `symbol.escapedName` is made from `symbol.name`, as one of the five above. TypeScript adds a `_` to a name from
/// the source that begins with `__`, and not to one that it gives itself, such as `__type`. Only a name from the source
/// is the name of a declaration, and the symbol of a type literal or of an object literal never has one. For a private
/// name and for a well-known symbol, TypeScript has a number in `__#1@#x` and `__@iterator@2` that isn't known here.
fn escaping(symbol: TsSymbol) -> u32 {
    let name = symbol.name();
    if name.starts_with(b"#") {
        return OF_PRIVATE_NAME;
    }
    if name.starts_with(b"__@") {
        return OF_WELL_KNOWN_SYMBOL;
    }
    if !name.starts_with(b"__")
        || symbol.has_flags(SymbolFlags::TYPE_LITERAL | SymbolFlags::OBJECT_LITERAL)
    {
        return SAME;
    }
    // `None` if it isn't known what a declaration is named.
    let is_written = |it: TsNode| match it.name().map(|it| it.text()) {
        Some(b"") => None,
        written => Some(written == Some(name)),
    };
    let mut written = symbol.declarations().map(is_written);
    match written.next().flatten() {
        Some(first) if written.all(|it| it == Some(first)) => match first {
            true => WITH_UNDERSCORE,
            false => SAME,
        },
        _ => WITHOUT_NAMED_DECLARATION,
    }
}

/// The types that rules can reach from those of the nodes, and what the rows don't say about any of them.
struct Table<'a> {
    types: Vec<Type<'a>>,
    known: IdSet<Type<'a>>,
    signatures: Vec<Signature<'a>>,
    signature_numbers: FxHashMap<Signature<'a>, u32>,
    /// See [`wire::push_list`].
    lists: Vec<u32>,
    /// The elements of a JSON array, with a comma after each.
    values: Vec<u8>,
    value_count: u32,
    intrinsic_names: FxHashMap<&'static str, u32>,
}

impl<'a> Table<'a> {
    /// Adds `ty` and the types that it's a union or an intersection of, and theirs, but for a type with more than
    /// [`MOST_TYPES`] of them.
    fn add(&mut self, ty: Type<'a>) {
        let mut at = self.types.len();
        self.add_one(ty);
        while let Some(&ty) = self.types.get(at) {
            at += 1;
            let members = ty.types();
            if members.len() <= MOST_TYPES {
                for member in members.iter() {
                    self.add_one(member);
                }
            }
        }
    }

    fn add_one(&mut self, ty: Type<'a>) {
        if self.known.insert(ty) {
            self.types.push(ty);
        }
    }

    /// The number of a string among the [`Table::values`], counted from 1.
    fn value_number(&mut self, text: &[u8]) -> u32 {
        json_stringify(text, &mut self.values);
        self.values.push(b',');
        self.value_count += 1;
        self.value_count
    }

    /// Where among the [`Table::lists`] `type.value` is: a 1 and the two halves of the bits of a number, a 2 and the
    /// number of a string among the values, or a 3, the number of the digits of a bigint and whether it's negative. 0
    /// without a value.
    fn value_of(&mut self, ty: Type<'a>) -> u32 {
        let described = match ty.value() {
            None => return 0,
            Some(Literal::Number(number)) => {
                let bits = number.to_bits();
                [1, bits as u32, (bits >> 32) as u32]
            }
            Some(Literal::String(text)) => [2, self.value_number(text), 0],
            Some(Literal::BigInt { negative, base10 }) => {
                [3, self.value_number(base10), u32::from(negative)]
            }
        };
        wire::push_list(&mut self.lists, &described)
    }

    /// Where among the [`Table::lists`] the numbers of `signatures` are, counted from 1.
    fn signatures_of(&mut self, signatures: impl Iterator<Item = Signature<'a>>) -> u32 {
        let numbers: Vec<u32> = signatures
            .map(|signature| {
                let next = self.signatures.len() as u32 + 1;
                let all = &mut self.signatures;
                *self.signature_numbers.entry(signature).or_insert_with(|| {
                    all.push(signature);
                    next
                })
            })
            .collect();
        wire::push_list(&mut self.lists, &numbers)
    }

    /// Thirteen words for `ty`: its index plus 1, the first five of its [`facts`], the number of `type.aliasSymbol`, or
    /// 0 without one, the sum of [`IS_ARRAY`], [`IS_TUPLE`], [`HAS_SIGNATURES`] and [`HAS_TYPES`], the number of
    /// `type.intrinsicName` among the values, or 0 without one, [where `type.value` is](Table::value_of), and where
    /// among the lists these are: the indices plus 1 of `type.types`, the numbers of `type.getCallSignatures()`, and
    /// those of `type.getConstructSignatures()`. The first is 0 without [`HAS_TYPES`], and the other two are without
    /// `has_signatures`.
    fn record(
        &mut self,
        ty: Type<'a>,
        has_signatures: bool,
        symbols: &mut Symbols<'a>,
        names: &mut Vec<u8>,
    ) -> [u32; 13] {
        let [flags, flags_before_6, calls, constructs, symbol, id] = facts(ty, symbols, names);
        let alias = ty.alias_symbol();
        let intrinsic =
            ty.intrinsic_name()
                .map_or(0, |name| match self.intrinsic_names.get(name) {
                    Some(&known) => known,
                    None => {
                        let number = self.value_number(name.as_bytes());
                        self.intrinsic_names.insert(name, number);
                        number
                    }
                });
        let members = ty.types();
        let has_types = members.len() <= MOST_TYPES;
        let members: Vec<u32> = match has_types {
            true => members.iter().map(|it| it.index() + 1).collect(),
            false => Vec::new(),
        };
        let traits = u32::from(ty.is_array_type()) * IS_ARRAY
            | u32::from(ty.is_tuple_type()) * IS_TUPLE
            | u32::from(has_signatures) * HAS_SIGNATURES
            | u32::from(has_types) * HAS_TYPES;
        let [call_list, construct_list] = match has_signatures {
            true => [
                self.signatures_of(ty.get_call_signatures().iter()),
                self.signatures_of(ty.get_construct_signatures().iter()),
            ],
            false => [0, 0],
        };
        [
            id,
            flags,
            flags_before_6,
            calls,
            constructs,
            symbol,
            alias.map_or(0, |it| symbols.number_of(it, names)),
            traits,
            intrinsic,
            self.value_of(ty),
            wire::push_list(&mut self.lists, &members),
            call_list,
            construct_list,
        ]
    }
}

impl Types {
    /// Appends how many nodes of `file` [have a type](crate::estree::VNode::type_at_location), then four words for each
    /// of them: the start and the end of its `range`, its [`NodeType`](crate::estree::NodeType), and the number of its
    /// type, counted from 1. They're sorted. Then come the [`facts`] of each of these types, in the order of their
    /// numbers. With `kinds`, which is sorted too, only for nodes of these kinds. The name of the symbol with the number
    /// `n` is the `n`th of [`Types::names`].
    ///
    /// With anything `wanted`, also [adds the table](Types::add_table) for these types.
    pub(super) fn add_nodes<'a>(
        &mut self,
        file: &'a File<'a>,
        kinds: Option<&[NodeKind]>,
        wanted: u32,
    ) {
        let offsets = Utf16OffsetTable::without_bom(file.text());
        let writer = ast::walk(file, &offsets, &[]);
        let tree = writer.view();
        let type_of = |at: u32| tree.types.get(at as usize).copied().unwrap_or_default();
        // TypeScript's `errorType`, which is one type, is the answer for a node that's no part of an expression too.
        let error = file.type_checker().get_error_type();
        let mut numbers: IdMap<Type<'a>, u32> = IdMap::new();
        let mut types: Vec<Type<'a>> = Vec::new();
        let mut rows: Vec<[u32; 4]> = (0..)
            .zip(tree.nodes)
            .zip(tree.parents)
            .filter(|&((at, _), &parent)| {
                kinds.is_none_or(|it| it.binary_search(&[type_of(at), type_of(parent)]).is_ok())
            })
            .filter_map(|((_, node), _)| {
                let ty = match node.type_at_location() {
                    TypeAtLocation::Type(ty) => ty,
                    TypeAtLocation::Error => error,
                    TypeAtLocation::Unknown => return None,
                };
                let next = types.len() as u32 + 1;
                let number = *numbers.get_or_insert_with(ty, || {
                    types.push(ty);
                    next
                });
                let (node_type, span) = node.type_and_span();
                Some([
                    offsets.to_utf16(span.start),
                    offsets.to_utf16(span.end),
                    node_type as u32,
                    number,
                ])
            })
            .collect();
        rows.shared_sort_unstable();
        self.words.push(rows.len() as u32);
        self.words.extend(rows.iter().flatten());
        let mut symbols = Symbols::default();
        for &ty in &types {
            (self.words).extend(facts(ty, &mut symbols, &mut self.names));
        }
        if wanted != 0 {
            self.add_table(types, symbols, wanted);
        }
    }

    /// Writes [`Types::table`] for the types of the nodes, `roots`: these types, and [those that they are unions or
    /// intersections of](Table::add). With [`wanted::RETURNS`], also which signatures each of these has, what the
    /// signatures return, and what those types are unions or intersections of. Which signatures a type has that only a
    /// signature returns isn't in it: that could go on and on.
    ///
    /// It starts with three counts: of the types, of the symbols, and of the signatures. Then come the
    /// [records](Table::record) of the types, sorted. Then one word for each symbol: the [`escaping`] of its name. Then
    /// one word for each signature: the index plus 1 of what it returns. Then the lists.
    ///
    /// [`Types::values`] becomes a JSON array of the strings that the records number.
    fn add_table<'a>(&mut self, roots: Vec<Type<'a>>, mut symbols: Symbols<'a>, wanted: u32) {
        let mut table = Table {
            types: Vec::new(),
            known: IdSet::new(),
            signatures: Vec::new(),
            signature_numbers: FxHashMap::default(),
            lists: vec![0],
            values: Vec::new(),
            value_count: 0,
            intrinsic_names: FxHashMap::default(),
        };
        for root in roots {
            table.add(root);
        }
        let with_signatures = match wanted & wanted::RETURNS != 0 {
            true => table.types.len(),
            false => 0,
        };
        for at in 0..with_signatures {
            let ty = table.types[at];
            let signatures =
                (ty.get_call_signatures().iter()).chain(ty.get_construct_signatures().iter());
            for signature in signatures {
                table.add(signature.get_return_type());
            }
        }
        let mut records: Vec<[u32; 13]> = Vec::with_capacity(table.types.len());
        for at in 0..table.types.len() {
            let ty = table.types[at];
            records.push(table.record(ty, at < with_signatures, &mut symbols, &mut self.names));
        }
        records.shared_sort_unstable();
        let symbols = symbols.in_order();
        self.table.extend([
            records.len() as u32,
            symbols.len() as u32,
            table.signatures.len() as u32,
        ]);
        self.table.extend(records.iter().flatten());
        self.table.extend(symbols.into_iter().map(escaping));
        let returned = |it: &Signature<'a>| it.get_return_type().index() + 1;
        self.table.extend(table.signatures.iter().map(returned));
        self.table.extend(&table.lists);
        table.values.pop();
        self.values = [b"[", &table.values[..], b"]"].concat();
    }
}
