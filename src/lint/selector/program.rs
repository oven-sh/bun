//! The compiled form of a selector: flat vectors, where an operation refers to its operands by
//! index. Every name in the selector is resolved here, so matching only compares numbers.

use crate::estree::{Field, FieldEntry, NodeType};
use crate::regex::Regex;
use crate::utils::text;

/// The index of an [`Op`] in [`Program::ops`].
pub(super) type Id = u32;

/// A range of consecutive elements in one of a [`Program`]'s vectors.
#[derive(Copy, Clone, Default)]
pub(super) struct Run {
    pub(super) start: u32,
    pub(super) len: u32,
}

impl Run {
    /// From `start` to the end of `all`.
    pub(super) fn to_end_of<T>(all: &[T], start: usize) -> Run {
        Run {
            start: start as u32,
            len: all.len().saturating_sub(start) as u32,
        }
    }

    #[inline]
    pub(super) fn of<T>(self, all: &[T]) -> &[T] {
        all.get(self.start as usize..(self.start + self.len) as usize)
            .unwrap_or_default()
    }

    #[inline]
    pub(super) fn of_mut<T>(self, all: &mut [T]) -> &mut [T] {
        all.get_mut(self.start as usize..(self.start + self.len) as usize)
            .unwrap_or_default()
    }
}

/// A set of node types.
#[derive(Copy, Clone, Default, PartialEq, Eq)]
pub(super) struct TypeSet([u64; 3]);

const _: () = assert!(NodeType::ALL.len() <= 3 * 64);

impl TypeSet {
    pub(super) fn of(types: &[NodeType]) -> TypeSet {
        TypeSet::where_(|it| types.contains(&it))
    }

    /// The types for which `predicate` returns true.
    pub(super) fn where_(predicate: impl Fn(NodeType) -> bool) -> TypeSet {
        let mut set = TypeSet::default();
        for &node_type in NodeType::ALL.iter().filter(|it| predicate(**it)) {
            set.0[node_type as usize / 64] |= 1 << (node_type as usize % 64);
        }
        set
    }

    #[inline]
    pub(super) fn contains(self, node_type: NodeType) -> bool {
        self.0[node_type as usize / 64] & (1 << (node_type as usize % 64)) != 0
    }

    pub(super) fn union(self, other: TypeSet) -> TypeSet {
        TypeSet(std::array::from_fn(|i| self.0[i] | other.0[i]))
    }

    pub(super) fn intersection(self, other: TypeSet) -> TypeSet {
        TypeSet(std::array::from_fn(|i| self.0[i] & other.0[i]))
    }

    pub(super) fn iter(self) -> impl Iterator<Item = NodeType> {
        NodeType::ALL
            .iter()
            .copied()
            .filter(move |it| self.contains(*it))
    }
}

/// How far below a node `:has()` looks.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Reach {
    Descendants,
    Children,
}

#[derive(Copy, Clone)]
pub(super) enum Op {
    /// `*`
    Wildcard,
    /// `Name`, `#Name`
    Identifier {
        /// The type with that name, ignoring case like `esquery` does. `None` if there is none.
        node_type: Option<NodeType>,
        /// True if the name is spelled exactly like the type's. ESLint looks selectors up by name.
        is_exact: bool,
    },
    /// `:statement`, `:expression`, ..
    Class {
        types: TypeSet,
        /// The `new` and the `target` of `new.target` aren't expressions.
        excludes_names_of_meta_properties: bool,
        /// True if it's spelled `:function`, the only class whose types ESLint knows.
        is_function_class: bool,
    },
    /// In [`Program::bytes`].
    UnknownClass(Run),
    /// The node that a `:has()` is being tested on.
    ExactNode,
    /// `.a.b`, in [`Program::keys`].
    Field(Run),
    /// `:matches()`, `:is()`, `a, b`. These four are in [`Program::lists`].
    Any(Run),
    /// `a[b].c`
    All(Run),
    /// `:not()`
    NotAny(Run),
    /// `:has()`
    Has {
        selectors: Run,
        /// True if each one starts with `>`.
        reach: Reach,
    },
    /// `left > right`
    Child(Id, Id),
    /// `left right`
    Descendant(Id, Id),
    /// `left ~ right`
    Sibling {
        left: Id,
        right: Id,
        left_is_subject: bool,
    },
    /// `left + right`
    Adjacent {
        left: Id,
        right: Id,
        right_is_subject: bool,
    },
    /// `[a.b]`, `[a.b=c]`
    Attribute {
        /// In [`Program::keys`].
        path: Run,
        /// In [`Program::tests`].
        test: u32,
        first: Bound,
    },
    /// `:nth-child()`. Negative for `:nth-last-child()`.
    NthChild(i32),
}

/// Information about the first key in an attribute's path, derived from a type name next to the
/// attribute: in `CallExpression[callee.name="a"]` the `callee` is a `CallExpression`'s.
#[derive(Copy, Clone)]
pub(super) enum Bound {
    /// It's a property that nodes have besides their fields.
    No,
    /// It's this field, whatever the node's type is.
    Field(Field),
    Entry(&'static FieldEntry),
    /// No node, or none of that type, has such a field.
    Missing,
}

/// A name in a path.
#[derive(Copy, Clone)]
pub(super) struct Key {
    /// The node field with this name.
    pub(super) field: Option<Field>,
    /// Anything else with this name.
    pub(super) property: Property,
}

/// A property of a node that isn't a field, or of a value that isn't a node.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Property {
    None,
    Type,
    Parent,
    Range,
    Loc,
    /// On a `loc`, and on an espree node.
    Start,
    End,
    Line,
    Column,
    Length,
    Index(u32),
    /// On a `TemplateElement`'s `value`.
    Cooked,
    Raw,
    /// On a `Literal`'s `regex`.
    Pattern,
    /// Same, and on a `RegExp`.
    Flags,
    Source,
    LastIndex,
    /// `global`, `ignoreCase`, ..: true if a `RegExp` has this flag.
    HasFlag(u8),
}

impl Property {
    /// True if nodes have it, besides their fields.
    #[inline]
    pub(super) fn is_node_property(self) -> bool {
        use Property::*;
        matches!(self, Type | Parent | Range | Loc | Start | End)
    }
}

impl Key {
    pub(super) fn named(name: &[u8]) -> Key {
        let property = match name {
            b"type" => Property::Type,
            b"parent" => Property::Parent,
            b"range" => Property::Range,
            b"loc" => Property::Loc,
            b"start" => Property::Start,
            b"end" => Property::End,
            b"line" => Property::Line,
            b"column" => Property::Column,
            b"length" => Property::Length,
            b"cooked" => Property::Cooked,
            b"raw" => Property::Raw,
            b"pattern" => Property::Pattern,
            b"flags" => Property::Flags,
            b"source" => Property::Source,
            b"lastIndex" => Property::LastIndex,
            b"hasIndices" => Property::HasFlag(b'd'),
            b"global" => Property::HasFlag(b'g'),
            b"ignoreCase" => Property::HasFlag(b'i'),
            b"multiline" => Property::HasFlag(b'm'),
            b"dotAll" => Property::HasFlag(b's'),
            b"unicode" => Property::HasFlag(b'u'),
            b"unicodeSets" => Property::HasFlag(b'v'),
            b"sticky" => Property::HasFlag(b'y'),
            _ => bun_core::fmt::js_array_index(name).map_or(Property::None, Property::Index),
        };
        Key {
            field: Field::from_name(name),
            property,
        }
    }
}

/// The result of `typeof`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum JsType {
    Undefined,
    Object,
    Boolean,
    Number,
    String,
    BigInt,
}

impl JsType {
    /// `None` if no value in an ESTree has that type.
    pub(super) fn named(name: &[u8]) -> Option<JsType> {
        Some(match name {
            b"undefined" => JsType::Undefined,
            b"object" => JsType::Object,
            b"boolean" => JsType::Boolean,
            b"number" => JsType::Number,
            b"string" => JsType::String,
            b"bigint" => JsType::BigInt,
            _ => return None,
        })
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Relation {
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

/// The test applied to the value at the end of an attribute's path.
pub(super) enum Test {
    /// `[a]`
    Exists,
    /// `[a=/b/]`, `[a!=/b/]`
    Regex { regex: Box<Regex>, is_negated: bool },
    /// `[a=type(b)]`, `[a!=type(b)]`
    Type {
        js_type: Option<JsType>,
        is_negated: bool,
    },
    /// `[a=b]`, `[a!=b]`
    Equals { literal: Literal, is_negated: bool },
    /// `[a<b]`, ..
    Compare {
        literal: Literal,
        relation: Relation,
    },
}

/// How the value of an attribute selector is written.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum LiteralType {
    String,
    Number,
}

/// `"a"`, `'a'`, `1`, `a`
pub(super) struct Literal {
    /// `String(value)`
    pub(super) text: Box<[u8]>,
    /// True if it's written as a number.
    pub(super) written_as: LiteralType,
    /// `Number(value)`
    pub(super) number: f64,
    /// The non-string value whose `String(value)` is `text`.
    pub(super) names: Names,
}

/// See [`Literal::names`].
#[derive(Copy, Clone, PartialEq, Eq)]
pub(super) enum Names {
    Nothing,
    Undefined,
    Null,
    Bool(bool),
    /// [`Literal::number`]
    Number,
    /// `[object Object]`
    Object,
}

impl Literal {
    pub(super) fn new(text: Box<[u8]>, written_as: LiteralType) -> Literal {
        let number = bun_core::fmt::js_string_to_number(&text);
        let names = match &*text {
            b"undefined" => Names::Undefined,
            b"null" => Names::Null,
            b"true" => Names::Bool(true),
            b"false" => Names::Bool(false),
            b"[object Object]" => Names::Object,
            text if text::number_to_string(number) == text => Names::Number,
            _ => Names::Nothing,
        };
        Literal {
            text,
            written_as,
            number,
            names,
        }
    }
}

#[derive(Default)]
pub(super) struct Program {
    pub(super) ops: Vec<Op>,
    pub(super) lists: Vec<Id>,
    pub(super) keys: Vec<Key>,
    pub(super) tests: Vec<Test>,
    pub(super) bytes: Vec<u8>,
}
