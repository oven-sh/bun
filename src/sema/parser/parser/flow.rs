//! Flow types and declarations, parsed the way `flow-parser` parses them (`Dialect::flow`).
//!
//! The HIR has no Flow-specific nodes. Only a formatter ever gets such a file (`FileIn::is_flow`), and it prints from
//! TypeScript's nodes. What Flow shares with TypeScript is the node that TypeScript has for it: `keyof T`, `readonly T`,
//! `unique symbol`, template literal, constructor and `import("a")` types, `[T?]`, `abstract`, `override` and
//! accessibility, parameter properties, `a!`, `a!: T`, namespaces, `import a = b`, `export = a`, `export as namespace A`.
//! The rest reuses them like this:
//!
//! | Flow | HIR |
//! | --- | --- |
//! | `mixed`, `empty`, `*` | `Ref` with that name |
//! | `boolean`, `bool` | `Ref` with the name `boolean`, because Prettier prints `bool` as `boolean` |
//! | `?T` | `JSDoc { Nullable, Prefix }` |
//! | `T?.[K]` | `IndexedAccess`. The token after `T` is the `?.` |
//! | `\| T`, `& T` | `T` |
//! | `renders T`, `renders? T`, `renders* T` | `Unique(T)`, which starts with the operator |
//! | `A => B`, `(A, b: B, ...C) => D` | `Fn`. A parameter without a name has no `pat`, one with only a pattern no `ty` |
//! | `hook (A) => B`, `component(a: A, ...B) renders C` | `Fn`, which starts with the word. `ret` is the `renders C` |
//! | `{\| a: A \|}` | `Object`, which starts with `{\|` |
//! | `...T`, and `...` at the end of an object type | `Member { Property, no key, REST }`, the latter without `ty` |
//! | `[K]: V`, `[k: K]?: V` | `IndexSignature`, whose parameter has a `pat` or none |
//! | `[[slot]]: T`, `[[slot]](): T` | `Property` or `Method` with `COMPUTED_NAME`. `name_pos` is at the word, and at the `[` in `["a"](): T` |
//! | `new (): T` in an object type | `Method` with the name `new` |
//! | `[K in T as U]: V` in an object type | `Member { Property, no key }` whose `ty` is a `Mapped` with the span of the member. The `+readonly` before it is among the modifiers of the member |
//! | `+`, `-`, `in`, `out`, `readonly`, `writeonly`, `static`, `proto` | a `Modifier` at the token. `+` is `OUT`, `-` and `writeonly` are `IN`, `proto` has no flag |
//! | `interface extends A { }` as a type | `Intersection` of `A` and the `Object`, which starts with `interface`, before its first type |
//! | `[+a: A, b?: B, ...C, ...]` | `Tuple`. An element starts at its variance. The last `...` has no `ty` |
//! | `x is T`, `implies x is T` | `Predicate`, the latter with `asserts` |
//! | `: T %checks` | `Predicate { param: "%checks", ty: T }` as the return type |
//! | `: T %checks(e)` | `Typeof` without a name, with `e` as `expr` and `T` as `args` |
//! | `<T: Bound = Default>` | `TypeParam`. The token after the name is the `:` or `extends` |
//! | `(e: T)` | `As`, whose span is that of the parentheses |
//! | `opaque type A: B = C`, `opaque type A super B extends C = D` | `Interface` with the modifier `opaque`, the bounds as `extends` and the type as `other_heritage` |
//! | `declare class A mixins B` | `Class`, `AMBIENT`, with `B` in `other_implements` and the members of an object type. A property can lack its `ty`, like `#a`, and have an `init` |
//! | `declare class A extends b(C<D>)` | `extends` is a `Call` whose argument is an `Instantiation` |
//! | `declare function f(A): B` | `Fn` without a body, `AMBIENT`, with the parameters of a function type |
//! | `function f(a: A): B;`, `m(a: A): B;` in a class | `Fn` without a body, with the parameters of a function |
//! | `export = function f(): T;` | `ExportAssign` of a function expression, which can lack its body |
//! | `declare module.exports: T` | `TypeAlias` with the name `module.exports` |
//! | `declare export default T` | `TypeAlias` whose name is the `default` |
//! | `declare export { a }`, `declare export * from "a"` | the export, with `declare` among its modifiers |
//! | `declare export var a: T`, and so on | the declaration. Among its modifiers the `declare` has no flag |
//! | `component A(a: T, 'b' as c: U) renders V { }`, `hook useA() { }` | `Fn` with the word as its last modifier. A parameter starts at its outer name |
//! | `enum A of string { B = "b", ... }` | `Enum`. The token after the name is the `of`. The `...` is a member without a name |
//! | `import typeof A`, `import { typeof A }` | `type_only`. The word is at `clause_start`, at `ImportSpec::start` |
//! | `match (a) { b => { } }` as a statement | `Switch`, whose `expr` is the call `match (a)`. The `test` of a case is its pattern, its body the block |
//! | `match (a) { b => c }` as an expression | `New` that starts with its `callee`, the call `match (a)`. Its argument is an `Object`: a case is a property whose computed key is the pattern |
//! | `R { a: 1 }`, `R<T> { a: 1 }` | `New` that starts with its `callee`, with the `Object` as its argument |
//! | a pattern | an expression. `a \| b`: `BitOr`. `a as b`: `In`. `a if (b)`: `And`. `const a`: `Unary(Void)`, which starts with the keyword. `...`: a spread of `Missing`. `const a` in an object pattern: a property without a key. `A { b: c }`: as `R { a: 1 }` |
//! | `record A implements B { a: T = b, c() { } }` | `Class` with the word as its last modifier. A property ends before its `,` |
//!
//! There's no second parser here to compare against. The source of truth is what Prettier 3.10.3 prints with
//! `--parser flow` (flow-parser 0.343) and `--parser babel-flow`, both for its tests in `tests/format/flow` and for
//! real files run through the npm package. Babel's plugin knows less syntax. It gets the same grammar here, apart from
//! `flow_type_of_typescript` and `abstract⏎class`. Where JavaScript inserts a `;` after a word, it's a name.

use super::runtime_syntax::Prologue;
use super::stmt::{ModifiersOf, Start, modifier_flag};
use super::{Parser, PartOf, ctx, take_span};
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;

/// The kind of an object type's body, which determines the members it can have.
#[derive(Copy, Clone, PartialEq, Eq)]
enum Body {
    /// `{ }` as a type
    Type,
    /// An interface body
    Interface,
    /// A `declare class` body, where `static` and `proto` are modifiers.
    Class,
}

const FUNCTION_TYPE: (FnKind, Flags) = (FnKind::FunctionType, Flags::empty());

const ACCESSIBILITY: [T; 3] = [T::Public, T::Protected, T::Private];

const MEMBER_MODIFIERS: [T; 6] = [
    T::Declare,
    T::Public,
    T::Protected,
    T::Private,
    T::Abstract,
    T::Override,
];

const VARIANCE: Flags = Flags::IN.union(Flags::OUT).union(Flags::READONLY);

/// Builds a record property from its name alone. `name_token` is the name's first token.
fn record_property(
    name_token: T,
    (key, name_kind, name_pos): (PropKey, NameKind, u32),
    flags: Flags,
    start: u32,
) -> Member {
    let key = match name_token {
        T::BigInt => PropKey::None,
        _ => key,
    };
    Member {
        key,
        flags: flags | super::class::member_name_flags(name_token, name_kind, key),
        name_pos,
        ..empty_member(start)
    }
}

fn empty_member(start: u32) -> Member {
    Member {
        kind: MemberKind::Property,
        key: PropKey::None,
        flags: Flags::empty(),
        ty: TypeNodeId::NONE,
        init: ExprId::NONE,
        func: FnId::NONE,
        name_pos: start,
        start,
        loc: TextRange::default(),
        modifiers: Span::EMPTY,
    }
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    // ───────────────────────────── tokens ─────────────────────────────

    /// True if the token is the name `word`, which isn't a TypeScript keyword.
    #[inline]
    pub(super) fn is_word(&self, word: &[u8]) -> bool {
        self.token() == T::Identifier && !self.lx.has_escape && self.lx.text() == word
    }

    /// Shrinks the token to its first byte, which becomes the token `first`.
    #[inline]
    pub(super) fn split_token(&mut self, first: T) {
        self.lx.token = first;
        self.lx.end = self.lx.start + 1;
    }

    /// True if the token is directly followed by `byte`.
    #[inline]
    fn is_directly_followed_by(&self, byte: u8) -> bool {
        self.lx.src.get(self.lx.end as usize) == Some(&byte)
    }

    /// Pushes the token on the modifier stack and consumes it.
    pub(super) fn modifier_token(&mut self, flag: Flags) {
        let kind = ModifierKind::Keyword(flag);
        self.s.modifiers.push(Modifier {
            kind,
            pos: self.pos(),
        });
        self.next();
    }

    /// The same for a modifier that comments are attached to: a `Variance`.
    fn modifier_node(&mut self, flag: Flags) {
        let (pos, end) = (self.pos(), self.lx.end);
        self.modifier_token(flag);
        self.finish_name(pos, end);
    }

    /// Consumes any word. Returns its text, start and end.
    fn word(&mut self) -> (Atom, u32, u32) {
        let end = self.lx.end;
        let (name, pos) = self.identifier_name();
        (name, pos, end)
    }

    // ───────────────────────────── types ─────────────────────────────

    /// Parses a type.
    pub(crate) fn flow_type(&mut self) -> TypeNodeId {
        self.flow_type_in(0)
    }

    /// Parses a type with the context bits `context`, in addition to the ones every type gets.
    fn flow_type_in(&mut self, context: u32) -> TypeNodeId {
        if self.is_too_deep() {
            return TypeNodeId::NONE;
        }
        let cleared = ctx::YIELD
            | ctx::AWAIT
            | ctx::DISALLOW_CONDITIONAL_TYPES
            | ctx::NO_ANONYMOUS_FUNCTION_TYPE;
        let saved = self.enter_context(ctx::TYPE | context, cleared);
        let start = self.pos();
        let mut ty = self.flow_union_type();
        if self.eat(T::Extends) {
            // `A extends infer B extends C ? D : E` is `A extends (infer B extends C) ? D : E`.
            let outer = self.enter_context(
                ctx::DISALLOW_CONDITIONAL_TYPES,
                ctx::NO_ANONYMOUS_FUNCTION_TYPE,
            );
            let extends = self.flow_union_type();
            self.context = outer;
            self.expect(T::Question);
            let yes = self.flow_type();
            self.expect(T::Colon);
            let no = self.flow_type_in(context & ctx::NO_ANONYMOUS_FUNCTION_TYPE);
            let kind = TypeNodeKind::Cond {
                check: ty,
                extends,
                yes,
                no,
            };
            ty = self.finish_type(kind, start);
        }
        self.context = saved;
        ty
    }

    /// True if the token is the `|` of a union and not the `|` of `|}`.
    #[inline]
    fn is_at_union_operator(&self) -> bool {
        self.token() == T::Bar && !self.is_directly_followed_by(b'}')
    }

    fn flow_union_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        if self.is_at_union_operator() {
            self.next();
        }
        let first = self.flow_intersection_type();
        if !self.is_at_union_operator() {
            return first;
        }
        let base = self.s.ids.len();
        self.s.ids.push(first.0);
        while self.is_at_union_operator() {
            self.next();
            let member = self.flow_intersection_type();
            self.s.ids.push(member.0);
        }
        let members = self.take_ids(base);
        self.finish_type(TypeNodeKind::Union(members), start)
    }

    fn flow_intersection_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.eat(T::Ampersand);
        let first = self.flow_function_type_without_parentheses();
        if self.token() != T::Ampersand {
            return first;
        }
        let base = self.s.ids.len();
        self.s.ids.push(first.0);
        while self.eat(T::Ampersand) {
            let member = self.flow_function_type_without_parentheses();
            self.s.ids.push(member.0);
        }
        let members = self.take_ids(base);
        self.finish_type(TypeNodeKind::Intersection(members), start)
    }

    /// `A`, `A => B`
    fn flow_function_type_without_parentheses(&mut self) -> TypeNodeId {
        let start = self.start();
        let ty = self.flow_prefix_type();
        if self.token() != T::EqualsGreaterThan || self.has_context(ctx::NO_ANONYMOUS_FUNCTION_TYPE)
        {
            return ty;
        }
        let base = self.s.params.len();
        self.push_unnamed_parameter(start, ty, Flags::empty());
        let params = (ParamId::NONE, take_span!(self, params, base));
        self.flow_function_type_rest(FUNCTION_TYPE, start.pos, Span::EMPTY, params, start.pos)
    }

    /// Parses the rest of a function type that starts at `start`, from its type parameters on.
    fn flow_function_type(&mut self, kind: (FnKind, Flags), start: u32) -> TypeNodeId {
        let type_params = match self.token() {
            T::LessThan | T::LessThanLessThan => self.flow_type_parameters(),
            _ => Span::EMPTY,
        };
        let anchor = self.pos();
        let params = self.flow_function_type_parameters();
        self.flow_function_type_rest(kind, start, type_params, params, anchor)
    }

    /// `new (a: A) => B`, `abstract new (a: A) => B`
    fn flow_constructor_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        let flags = match self.eat(T::Abstract) {
            true => Flags::ABSTRACT,
            false => Flags::empty(),
        };
        self.next();
        self.flow_function_type((FnKind::ConstructorType, flags), start)
    }

    /// Pushes a function type parameter that consists only of the type `ty`.
    fn push_unnamed_parameter(&mut self, start: Start, ty: TypeNodeId, flags: Flags) {
        self.s.params.push(Param {
            pat: PatId::NONE,
            ty,
            default: ExprId::NONE,
            flags,
            pos: start.pos,
            loc: TextRange {
                pos: start.full,
                end: self.prev_end(),
            },
        });
    }

    /// Parses the rest of a function type that starts at `start`, from its `=>` on. `anchor` is the `(` of its
    /// parameters.
    fn flow_function_type_rest(
        &mut self,
        (kind, flags): (FnKind, Flags),
        start: u32,
        type_params: Span<TypeParamId>,
        (this_param, params): (ParamId, Span<ParamId>),
        anchor: u32,
    ) -> TypeNodeId {
        self.expect(T::EqualsGreaterThan);
        let ret = self.flow_return_type(self.context & ctx::NO_ANONYMOUS_FUNCTION_TYPE);
        let func = self.f.add_fn(Func {
            kind,
            flags,
            name: Atom::NONE,
            name_pos: start,
            type_params,
            params,
            this_param,
            ret,
            body: FnBody::None,
            anchor,
            start,
            text_start: start,
            strictness: Strictness::Sloppy,
        });
        self.finish_type(TypeNodeKind::Fn(func), start)
    }

    /// `T`, `x is T`, `implies x is T`, `asserts x`, `asserts x is T`
    fn flow_return_type(&mut self, context: u32) -> TypeNodeId {
        let start = self.pos();
        let is_name = |p: &Self| p.token() == T::This || p.is_identifier();
        let has_prefix = (self.token() == T::Asserts || self.is_word(b"implies"))
            && self.look_ahead(|p| {
                p.next();
                is_name(p)
            });
        let is_guard = has_prefix || is_name(self) && self.peek() == T::Is;
        if !is_guard {
            return self.flow_type_in(context);
        }
        if has_prefix {
            self.next();
        }
        let (param, ..) = self.word();
        let ty = match self.eat(T::Is) {
            true => self.flow_type_in(context),
            false => TypeNodeId::NONE,
        };
        let kind = TypeNodeKind::Predicate {
            param,
            ty,
            asserts: has_prefix,
        };
        self.finish_type(kind, start)
    }

    /// Parses what follows the `:` after the parameters of a function with a body, an arrow function or a
    /// `declare function`. For an arrow function, `context` disallows a function type without parentheses.
    fn flow_return_type_and_predicate(&mut self, context: u32) -> TypeNodeId {
        let start = self.pos();
        let ty = match self.token() {
            T::Percent => TypeNodeId::NONE,
            _ => self.flow_return_type(context),
        };
        if self.token() != T::Percent {
            return ty;
        }
        self.next();
        if !self.is_word(b"checks") {
            self.fail();
        }
        self.next();
        if self.token() != T::OpenParen {
            let kind = TypeNodeKind::Predicate {
                param: self.atom(b"%checks"),
                ty,
                asserts: false,
            };
            return self.finish_type(kind, start);
        }
        self.next();
        let saved = self.enter_context(0, ctx::TYPE | ctx::DISALLOW_IN);
        let expr = self.assignment_expression();
        self.context = saved;
        self.expect(T::CloseParen);
        let args = match ty.is_some() {
            true => self.f.list(&[ty]),
            false => IdList::EMPTY,
        };
        let kind = TypeNodeKind::Typeof {
            name: Span::EMPTY,
            args,
            has_type_arguments: false,
            expr,
        };
        self.finish_type(kind, start)
    }

    /// Parses the return type of a function with a body.
    pub(crate) fn flow_return_type_of_function(&mut self) -> TypeNodeId {
        self.flow_return_type_and_predicate(0)
    }

    /// Parses an arrow function's return type. In `(a): B => c` it's `B`.
    pub(crate) fn flow_return_type_of_arrow_function(&mut self) -> TypeNodeId {
        self.flow_return_type_and_predicate(ctx::NO_ANONYMOUS_FUNCTION_TYPE)
    }

    /// `?T`
    fn flow_prefix_type(&mut self) -> TypeNodeId {
        if self.is_too_deep() {
            return TypeNodeId::NONE;
        }
        if self.token() == T::QuestionQuestion {
            self.split_token(T::Question);
        }
        if self.token() != T::Question {
            return self.flow_postfix_type();
        }
        let start = self.pos();
        self.next();
        let ty = self.flow_prefix_type();
        let kind = TypeNodeKind::JSDoc {
            ty,
            kind: JSDocTypeKind::Nullable,
            fixity: Fixity::Prefix,
        };
        self.finish_type(kind, start)
    }

    /// `T[]`, `T[K]`, `T?.[K]`
    fn flow_postfix_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        let mut ty = self.flow_primary_type();
        while matches!(self.token(), T::OpenBracket | T::QuestionDot) && !self.newline_before() {
            let is_optional = self.eat(T::QuestionDot);
            self.expect(T::OpenBracket);
            if !is_optional && self.eat(T::CloseBracket) {
                ty = self.finish_type(TypeNodeKind::Array(ty), start);
                continue;
            }
            let index = self.flow_type();
            self.expect(T::CloseBracket);
            ty = self.finish_type(TypeNodeKind::IndexedAccess { obj: ty, index }, start);
        }
        ty
    }

    fn flow_primary_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        let keyword = match self.token() {
            T::Any => Keyword::Any,
            T::Unknown => Keyword::Unknown,
            T::Never => Keyword::Never,
            T::Undefined => Keyword::Undefined,
            T::NumberKeyword => Keyword::Number,
            T::StringKeyword => Keyword::String,
            T::Symbol => Keyword::Symbol,
            T::BigIntKeyword => Keyword::BigInt,
            T::Void => Keyword::Void,
            T::Null => Keyword::Null,
            T::This => Keyword::This,
            T::True => return self.token_type(TypeNodeKind::BoolLit(true)),
            T::False => return self.token_type(TypeNodeKind::BoolLit(false)),
            T::String => return self.token_type(TypeNodeKind::StringLit(self.lx.atom)),
            T::Number => {
                let number = self.f.number(self.lx.number);
                return self.token_type(TypeNodeKind::NumberLit(number));
            }
            T::BigInt => {
                let kind = TypeNodeKind::BigIntLit {
                    text: self.lx.atom,
                    negative: false,
                };
                return self.token_type(kind);
            }
            T::Minus => return self.negative_literal_type(),
            T::Asterisk => return self.flow_type_called(b"*"),
            T::Boolean => return self.flow_type_called(b"boolean"),
            T::Identifier if self.is_word(b"bool") => return self.flow_type_called(b"boolean"),
            T::LessThan | T::LessThanLessThan => {
                return self.flow_function_type(FUNCTION_TYPE, start);
            }
            T::OpenParen => return self.flow_function_type_or_group(),
            T::OpenBrace => {
                let members = self.flow_object_type_members(Body::Type);
                return self.finish_type(TypeNodeKind::Object(members), start);
            }
            T::OpenBracket => return self.flow_tuple_type(),
            _ if self.is_flow_parser()
                && let Some(ty) = self.flow_type_of_typescript() =>
            {
                return ty;
            }
            T::TypeOf => return self.type_query(),
            T::Interface => return self.flow_interface_type(),
            T::KeyOf => return self.flow_type_operator(TypeNodeKind::Keyof),
            T::Infer => return self.flow_infer_type(),
            T::Identifier if self.is_word(b"renders") => {
                return self.flow_renders_type(PartOf::Type);
            }
            T::Identifier if self.is_word(b"component") => return self.flow_component_type(),
            T::Identifier if self.is_word(b"hook") && self.is_before_signature() => {
                self.next();
                return self.flow_function_type(FUNCTION_TYPE, start);
            }
            _ => return self.flow_generic_type(),
        };
        self.token_type(TypeNodeKind::Keyword(keyword))
    }

    /// The types that start like a name or an expression, which is what Babel takes them for: `` a < `b` > (c) ``.
    fn flow_type_of_typescript(&mut self) -> Option<TypeNodeId> {
        let start = self.pos();
        Some(match self.token() {
            T::NoSubstitutionTemplate => {
                self.untagged_template_piece();
                self.token_type(TypeNodeKind::StringLit(self.lx.atom))
            }
            T::TemplateHead => self.template_type(),
            T::TypeOf | T::Import if self.is_at_import_type() => self.import_type(),
            T::Readonly => self.flow_type_operator(TypeNodeKind::Readonly),
            T::Unique if self.peek() == T::Symbol => {
                self.next();
                self.next();
                self.finish_type(TypeNodeKind::UniqueSymbol, start)
            }
            // It can be `type A = abstract; new B()` without the `;`.
            T::Abstract if self.peek() == T::New => {
                self.try_parse(|p| Some(p.flow_constructor_type()))?
            }
            T::New if self.is_before_signature() => self.flow_constructor_type(),
            _ => return None,
        })
    }

    /// `keyof T`, `readonly T`
    fn flow_type_operator(&mut self, operator: fn(TypeNodeId) -> TypeNodeKind) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let operand = self.flow_prefix_type();
        self.finish_type(operator(operand), start)
    }

    fn is_before_signature(&mut self) -> bool {
        matches!(self.peek(), T::OpenParen | T::LessThan)
    }

    /// `import("a")`, `typeof import("a")`. There are no attributes.
    fn is_at_import_type(&mut self) -> bool {
        self.look_ahead(|p| {
            p.eat(T::TypeOf);
            p.eat(T::Import) && p.eat(T::OpenParen) && p.eat(T::String) && p.eat(T::CloseParen)
        })
    }

    /// `renders T`, `renders? T`, `renders* T`. After the parameters of a component declaration, `T` can be a union.
    fn flow_renders_type(&mut self, part_of: PartOf) -> TypeNodeId {
        let start = self.pos();
        let has_mark = self.is_directly_followed_by(b'?') || self.is_directly_followed_by(b'*');
        self.next();
        if has_mark {
            if self.token() == T::QuestionQuestion {
                self.split_token(T::Question);
            }
            self.next();
        }
        let operand = match part_of {
            PartOf::Declaration => self.flow_type(),
            PartOf::Type => self.flow_prefix_type(),
        };
        self.finish_type(TypeNodeKind::Unique(operand), start)
    }

    /// `infer A`, `infer A extends B`
    fn flow_infer_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let (name, pos) = self.identifier();
        let constraint = match self.token() {
            T::Extends => self.try_parse(|p| {
                p.next();
                let constraint = p.flow_union_type();
                // In `infer A extends B ? C : D` it's the `extends` of the conditional type.
                let is_constraint =
                    p.has_context(ctx::DISALLOW_CONDITIONAL_TYPES) || p.token() != T::Question;
                is_constraint.then_some(constraint)
            }),
            _ => None,
        };
        let param = self.f.add_type_param(TypeParam {
            name,
            pos,
            start: pos,
            end: self.prev_end(),
            constraint: constraint.unwrap_or(TypeNodeId::NONE),
            default: TypeNodeId::NONE,
            flags: Flags::empty(),
            modifiers: Span::EMPTY,
        });
        self.finish_type(TypeNodeKind::Infer(param), start)
    }

    /// Consumes the token and returns a reference to the type `name`.
    fn flow_type_called(&mut self, name: &[u8]) -> TypeNodeId {
        let name = self.atom(name);
        let name = self.f.entity_name([(name, self.pos())].into_iter());
        let args = IdList::EMPTY;
        self.token_type(TypeNodeKind::Ref { name, args })
    }

    /// `A.B<C>`
    fn flow_generic_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        let base = self.s.names.len();
        loop {
            let name = self.identifier_name();
            self.s.names.push(name);
            if !self.eat(T::Dot) {
                break;
            }
        }
        let names = self.s.names.get(base..).unwrap_or_default();
        let name = self.f.entity_name(names.iter().copied());
        self.s.names.truncate(base);
        let args = match self.token() {
            T::LessThan | T::LessThanLessThan => self.flow_type_arguments(),
            _ => IdList::EMPTY,
        };
        self.finish_type(TypeNodeKind::Ref { name, args }, start)
    }

    /// `A, B<C>` after `extends`, `mixins` or `implements`.
    fn flow_heritage(&mut self) -> IdList<TypeNodeId> {
        let base = self.s.ids.len();
        loop {
            let ty = self.flow_generic_type();
            self.s.ids.push(ty.0);
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.take_ids(base)
    }

    /// `interface { }`, `interface extends A { }`
    fn flow_interface_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let base = self.s.ids.len();
        if self.eat(T::Extends) {
            loop {
                let ty = self.flow_generic_type();
                self.s.ids.push(ty.0);
                if !self.eat(T::Comma) {
                    break;
                }
            }
        }
        let open = self.pos();
        let members = self.flow_object_type_members(Body::Interface);
        let body = self.finish_type(TypeNodeKind::Object(members), open);
        self.s.ids.push(body.0);
        let parts = self.take_ids(base);
        self.finish_type(TypeNodeKind::Intersection(parts), start)
    }

    /// Parses type arguments, at the `<`.
    pub(crate) fn flow_type_arguments(&mut self) -> IdList<TypeNodeId> {
        if self.token() == T::LessThanLessThan {
            self.split_token(T::LessThan);
        }
        self.expect(T::LessThan);
        let base = self.s.ids.len();
        while self.is_in_list(T::GreaterThan) {
            let ty = self.flow_type();
            self.s.ids.push(ty.0);
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::GreaterThan);
        self.take_ids(base)
    }

    /// The same if there's a `<`, where the tree has no place for `<>`.
    pub(crate) fn flow_type_arguments_unless_empty(&mut self) -> IdList<TypeNodeId> {
        if !matches!(self.token(), T::LessThan | T::LessThanLessThan) {
            return IdList::EMPTY;
        }
        let args = self.flow_type_arguments();
        if args.is_empty() {
            self.fail();
        }
        args
    }

    /// At a `<`: parses the type arguments of a call or a record expression, if that's what this is. `is_in_new` is set
    /// for a `new` expression, which doesn't need an argument list.
    pub(crate) fn flow_type_arguments_in_expression(
        &mut self,
        is_in_new: bool,
    ) -> Option<IdList<TypeNodeId>> {
        // flow-parser treats `async<T>(` as the start of an arrow function, and this isn't one.
        if !self.options.dialect.is_babel()
            && let Some(&Expr {
                kind: ExprKind::Ident(name),
                end,
                ..
            }) = self.f.exprs.last()
            && end == self.prev_end()
            && self.lx.text_of(name) == b"async"
        {
            self.fail();
            return None;
        }
        if self.has_context(ctx::CALLEE_OF_BIND) {
            return None;
        }
        self.try_parse(|p| {
            let type_arguments = p.flow_type_arguments();
            let is_before_braces = p.token() == T::OpenBrace && !p.newline_before();
            let is_before_template = p.is_flow_parser()
                && matches!(p.token(), T::NoSubstitutionTemplate | T::TemplateHead);
            if is_before_template && type_arguments.is_empty() {
                p.fail();
            }
            (is_in_new || p.token() == T::OpenParen || is_before_braces || is_before_template)
                .then_some(type_arguments)
        })
    }

    /// Parses type parameters, at the `<`.
    pub(crate) fn flow_type_parameters(&mut self) -> Span<TypeParamId> {
        if self.token() == T::LessThanLessThan {
            self.split_token(T::LessThan);
        }
        self.expect(T::LessThan);
        let base = self.s.type_params.len();
        loop {
            self.flow_type_parameter();
            if !self.eat(T::Comma) || self.token() == T::GreaterThan {
                break;
            }
        }
        self.expect(T::GreaterThan);
        take_span!(self, type_params, base)
    }

    fn flow_type_parameter(&mut self) {
        let start = self.pos();
        let first_modifier = self.s.modifiers.len();
        let mut flags = Flags::empty();
        if self.token() == T::Const {
            flags |= Flags::CONST;
            self.modifier_token(Flags::CONST);
        }
        let sign = self.flow_variance_sign();
        flags |= sign;
        for word in [T::In, T::Out] {
            // It can also be the parameter's name.
            if self.token() == word
                && sign.is_empty()
                && self.peek().is_identifier_or_keyword()
                && self.peek() != T::Extends
            {
                flags |= modifier_flag(word);
                // `in out` is one node.
                match word == T::In && self.peek() == T::Out {
                    true => self.modifier_token(Flags::IN),
                    false => self.modifier_node(modifier_flag(word)),
                }
            }
        }
        let (name, pos) = self.identifier_name();
        let constraint = match self.token() {
            T::Colon | T::Extends => {
                self.next();
                self.flow_type()
            }
            _ => TypeNodeId::NONE,
        };
        let default = match self.eat(T::Equals) {
            true => self.flow_type(),
            false => TypeNodeId::NONE,
        };
        let end = self.prev_end();
        let modifiers = self.take_modifiers(first_modifier);
        self.s.type_params.push(TypeParam {
            name,
            pos,
            start,
            end,
            constraint,
            default,
            flags,
            modifiers,
        });
    }

    /// True if the token is a name followed by `:` or `?:`, which labels a function type parameter, a tuple element or
    /// an indexer.
    fn is_at_label(&mut self) -> bool {
        self.token().is_identifier_or_keyword()
            && self.token() != T::PrivateIdentifier
            && self.look_ahead(|p| {
                p.next();
                p.eat(T::Question);
                p.token() == T::Colon
            })
    }

    /// Parses a function type parameter: `T`, `name: T` or `name?: T`, each optionally after `...`.
    fn flow_function_type_parameter(&mut self) {
        let start = self.start();
        let mut flags = Flags::empty();
        if self.eat(T::DotDotDot) {
            flags |= Flags::REST;
        }
        if self.is_at_label() {
            let (name, pos, end) = self.word();
            let pat = self.add_pat(PatKind::Ident(name), pos, end);
            return self.flow_function_type_parameter_rest(start, pat, flags);
        }
        if self.is_at_pattern(flags) {
            let pat = self.identifier_or_pattern();
            return self.flow_function_type_parameter_rest(start, pat, flags);
        }
        let ty = self.flow_type();
        self.push_unnamed_parameter(start, ty, flags);
    }

    /// True at the pattern of the parameter `...[a]: T`. It has no default values, so the tokens up to the first one
    /// that a pattern can't have are enough.
    fn is_at_pattern(&mut self, flags: Flags) -> bool {
        matches!(self.token(), T::OpenBrace | T::OpenBracket)
            && flags.contains(Flags::REST)
            && self.look_ahead(|p| {
                let mut depth = 0u32;
                loop {
                    match p.token() {
                        T::OpenBrace | T::OpenBracket => depth += 1,
                        T::CloseBrace | T::CloseBracket => depth -= 1,
                        T::Comma | T::Colon | T::DotDotDot => {}
                        _ if p.is_literal_property_name() => {}
                        _ => return false,
                    }
                    p.next();
                    if depth == 0 {
                        return matches!(p.token(), T::Colon | T::Question);
                    }
                }
            })
    }

    /// Parses what follows the name or the pattern `pat` of a function type parameter.
    fn flow_function_type_parameter_rest(&mut self, start: Start, pat: PatId, mut flags: Flags) {
        if self.eat(T::Question) {
            flags |= Flags::OPTIONAL;
        }
        let ty = self.type_annotation();
        self.s.params.push(Param {
            pat,
            ty,
            default: ExprId::NONE,
            flags,
            pos: start.pos,
            loc: TextRange {
                pos: start.full,
                end: self.prev_end(),
            },
        });
    }

    /// Takes the parameters on the stack from `base` on. Returns the `this` parameter and the others.
    fn take_function_type_parameters(&mut self, base: usize) -> (ParamId, Span<ParamId>) {
        let list: Span<ParamId> = take_span!(self, params, base);
        let first = self
            .f
            .params
            .get(list.start as usize)
            .filter(|_| !list.is_empty());
        let name = first.and_then(|first| self.f.pats.get(first.pat.idx()));
        match name {
            Some(Pat {
                kind: PatKind::Ident(known::this),
                ..
            }) => (ParamId(list.start), Span::new(list.start + 1, list.len - 1)),
            _ => (ParamId::NONE, list),
        }
    }

    /// Parses a function type's parameters, at the `(`.
    fn flow_function_type_parameters(&mut self) -> (ParamId, Span<ParamId>) {
        self.expect(T::OpenParen);
        let base = self.s.params.len();
        self.flow_function_type_parameter_list();
        self.expect(T::CloseParen);
        self.take_function_type_parameters(base)
    }

    /// Pushes the parameters up to the `)`.
    fn flow_function_type_parameter_list(&mut self) {
        while self.is_in_list(T::CloseParen) {
            self.flow_function_type_parameter();
            if !self.eat(T::Comma) {
                break;
            }
        }
    }

    /// `(T)`, `(A, b: B) => C`
    fn flow_function_type_or_group(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let base = self.s.params.len();
        let allows_function = !self.has_context(ctx::NO_ANONYMOUS_FUNCTION_TYPE);
        if !matches!(self.token(), T::CloseParen | T::DotDotDot)
            && !self.is_at_label()
            && !self.is_at_pattern(Flags::empty())
        {
            let first = self.start();
            let ty = self.flow_type();
            let is_function = allows_function
                && match self.token() {
                    T::Comma => true,
                    T::CloseParen => self.peek() == T::EqualsGreaterThan,
                    _ => false,
                };
            if !is_function {
                self.expect(T::CloseParen);
                return ty;
            }
            self.push_unnamed_parameter(first, ty, Flags::empty());
            self.eat(T::Comma);
        }
        self.flow_function_type_parameter_list();
        self.expect(T::CloseParen);
        let params = self.take_function_type_parameters(base);
        self.flow_function_type_rest(FUNCTION_TYPE, start, Span::EMPTY, params, start)
    }

    /// `[A, B?, c: C, +d?: D, ...E, ...]`
    fn flow_tuple_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let base = self.s.tuple_elems.len();
        while self.is_in_list(T::CloseBracket) {
            self.flow_tuple_element();
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::CloseBracket);
        let elements = take_span!(self, tuple_elems, base);
        self.finish_type(TypeNodeKind::Tuple(elements), start)
    }

    fn flow_tuple_element(&mut self) {
        let start = self.pos();
        let has_dots = self.eat(T::DotDotDot);
        let (mut name, mut ty) = (Atom::NONE, TypeNodeId::NONE);
        let mut form = match has_dots {
            true => TupleElemForm::Rest,
            false => TupleElemForm::Required,
        };
        let is_variance = !has_dots
            && (matches!(self.token(), T::Plus | T::Minus) || self.is_at_variance_keyword())
            && self.look_ahead(|p| {
                p.next();
                p.is_at_label()
            });
        if is_variance {
            self.next_after_name();
        }
        if self.is_at_label() {
            (name, ..) = self.word();
            if self.eat(T::Question) {
                match has_dots {
                    true => self.fail(),
                    false => form = TupleElemForm::Optional,
                }
            }
            self.expect(T::Colon);
        }
        // A bare `...` means there can be more elements.
        if !(has_dots && name.is_none() && self.token() == T::CloseBracket) {
            ty = self.flow_type();
            if name.is_none() && !has_dots && self.eat(T::Question) {
                form = TupleElemForm::Optional;
            }
        }
        self.s.tuple_elems.push(TupleElem {
            ty,
            written: ty,
            member_type: TupleMemberType::Plain,
            name,
            form,
            start,
            end: self.prev_end(),
        });
    }

    /// True if the token is `readonly` or `writeonly` before a property name, a tuple element name or an indexer.
    fn is_at_variance_keyword(&mut self) -> bool {
        (self.token() == T::Readonly || self.is_word(b"writeonly")) && self.is_before_member_name()
    }

    /// True if the token, which is a word, is a modifier of a member and not its name.
    fn is_before_member_name(&mut self) -> bool {
        match self.peek() {
            T::String | T::Number | T::BigInt | T::OpenBracket => true,
            // `@@iterator`
            T::At => self.has_context(ctx::TYPE),
            next => next.is_identifier_or_keyword(),
        }
    }

    /// Pushes `+` or `-` on the modifier stack, if the token is one of them. Returns its flag.
    fn flow_variance_sign(&mut self) -> Flags {
        let flag = match self.token() {
            T::Plus => Flags::OUT,
            T::Minus => Flags::IN,
            _ => return Flags::empty(),
        };
        // The `+` of `+readonly [K in T]: V` isn't one.
        let is_before_readonly = self.look_ahead(|p| {
            p.next();
            p.token() == T::Readonly && p.is_at_variance_keyword()
        });
        match is_before_readonly {
            true => self.modifier_token(flag),
            false => self.modifier_node(flag),
        }
        flag
    }

    /// The same for `readonly` and `writeonly`.
    fn flow_variance_keyword(&mut self) -> Flags {
        if !self.is_at_variance_keyword() {
            return Flags::empty();
        }
        let flag = match self.token() {
            T::Readonly => Flags::READONLY,
            _ => Flags::IN,
        };
        self.modifier_node(flag);
        flag
    }

    /// The same for one of `words` before the name of a member.
    fn flow_member_modifier(&mut self, words: &[T]) -> Flags {
        if !words.contains(&self.token()) || !self.is_before_member_name() {
            return Flags::empty();
        }
        let flag = modifier_flag(self.token());
        self.modifier_token(flag);
        flag
    }

    /// True if there's a variance among `modifiers`.
    fn has_variance(&self, modifiers: Span<ModifierId>) -> bool {
        (self.f.modifier_list(modifiers).iter())
            .any(|it| matches!(it.kind, ModifierKind::Keyword(flag) if flag.intersects(VARIANCE)))
    }

    // ───────────────────────────── object types ─────────────────────────────

    /// Parses an object type's members, at the `{`.
    fn flow_object_type_members(&mut self, body: Body) -> Span<MemberId> {
        if self.is_too_deep() {
            return Span::EMPTY;
        }
        let is_exact = self.is_directly_followed_by(b'|');
        self.expect(T::OpenBrace);
        let base = self.s.members.len();
        match self.token() {
            // `{||}`
            T::BarBar if is_exact => self.split_token(T::Bar),
            _ => {}
        }
        if is_exact {
            self.expect(T::Bar);
        }
        let saved = self.enter_context(ctx::TYPE, 0);
        while self.is_in_list(T::CloseBrace) && self.token() != T::Bar {
            let member = self.flow_object_type_member(body);
            self.s.members.push(member);
            if !matches!(self.token(), T::Comma | T::Semicolon) {
                break;
            }
            self.next();
        }
        self.context = saved;
        if is_exact {
            self.expect(T::Bar);
        }
        self.expect(T::CloseBrace);
        take_span!(self, members, base)
    }

    /// Parses a method, accessor or call property from its type parameters to its return type.
    fn flow_method_signature(
        &mut self,
        kind: FnKind,
        flags: Flags,
        name: Atom,
        name_pos: u32,
        start: u32,
    ) -> FnId {
        let type_params = self.type_parameters();
        let anchor = self.pos();
        let (this_param, params) = self.flow_function_type_parameters();
        let ret = match self.eat(T::Colon) {
            true => self.flow_return_type(0),
            false => TypeNodeId::NONE,
        };
        self.f.add_fn(Func {
            kind,
            flags,
            name,
            name_pos,
            type_params,
            params,
            this_param,
            ret,
            body: FnBody::None,
            anchor,
            start,
            text_start: start,
            strictness: Strictness::Sloppy,
        })
    }

    /// Parses a property name in an object type. `@@iterator` is a valid name.
    fn flow_property_name(&mut self, member: &mut Member) {
        if self.token() == T::At && self.is_directly_followed_by(b'@') {
            let start = self.pos();
            self.next();
            self.next();
            if self.pos() != start + 2 {
                return self.fail();
            }
            self.lx.start = start;
            (member.key, member.name_pos) = (PropKey::Name(self.atom(self.lx.text())), start);
            self.identifier_name();
            return;
        }
        let name_token = self.token();
        if name_token == T::OpenBracket && !self.is_at_computed_name() {
            return self.fail();
        }
        let (key, name_kind, name_pos) = self.property_name();
        (member.key, member.name_pos) = (key, name_pos);
        member.flags |= super::ty::flags_of_type_member_name(name_token, name_kind, key);
    }

    /// At a `[`: true if it starts the name of a method, `[a.b](): T`, or of a property. `[a.b]: T` is an indexer, except
    /// for a well-known symbol.
    fn is_at_computed_name(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            let is_symbol = p.is_word(b"Symbol") && p.peek() == T::Dot && p.is_flow_parser();
            p.eat(T::Minus);
            while p.is_literal_property_name() {
                p.next();
                if !p.eat(T::Dot) {
                    break;
                }
            }
            p.eat(T::CloseBracket)
                && (is_symbol || {
                    p.eat(T::Question);
                    matches!(p.token(), T::OpenParen | T::LessThan)
                })
        })
    }

    fn flow_object_type_member(&mut self, body: Body) -> Member {
        let start = self.start();
        let mut member = empty_member(start.pos);
        let first_modifier = self.s.modifiers.len();
        self.flow_object_type_member_rest(body, start, &mut member);
        member.modifiers = self.take_modifiers(first_modifier);
        // A method, accessor or call property can't have a variance.
        if member.func.is_some()
            && member.kind != MemberKind::IndexSignature
            && self.has_variance(member.modifiers)
        {
            self.fail();
        }
        member.loc = TextRange {
            pos: start.full,
            end: self.prev_end(),
        };
        member
    }

    fn flow_object_type_member_rest(&mut self, body: Body, start: Start, member: &mut Member) {
        if self.eat(T::DotDotDot) {
            member.flags |= Flags::REST;
            // A bare `...` means there can be more properties. A `|` after it is the start of `|}`, or of a union.
            let is_bare = match self.token() {
                T::Comma | T::Semicolon | T::CloseBrace => true,
                T::Bar => self.peek() == T::CloseBrace,
                _ => false,
            };
            if !is_bare {
                member.ty = self.flow_type();
            }
            return;
        }
        if body == Body::Class {
            member.flags |= self.flow_member_modifier(&ACCESSIBILITY);
        }
        // `static` and `proto` are names before `:`, `?` and `=`. Before a method's parameters they're names too, except
        // for `static` in `declare class`.
        let is_static = self.token() == T::Static;
        if is_static || self.is_word(b"proto") {
            let is_modifier = match self.peek() {
                T::Colon | T::Question | T::Equals => false,
                T::OpenParen | T::LessThan => body == Body::Class && is_static,
                _ => true,
            };
            if is_modifier {
                member.flags |= modifier_flag(self.token());
                self.modifier_token(modifier_flag(self.token()));
            }
        }
        if body == Body::Class {
            // In any order.
            let is_override = !self.flow_member_modifier(&[T::Override]).is_empty();
            self.flow_member_modifier(&[T::Abstract]);
            if !is_override {
                self.flow_member_modifier(&[T::Override]);
            }
        }
        // `+readonly [K in T]: V` has both.
        self.flow_variance_sign();
        self.flow_variance_keyword();
        match self.token() {
            T::PrivateIdentifier if body == Body::Class => return self.flow_property_name(member),
            T::OpenBracket if !self.is_at_computed_name() => {
                return self.flow_bracketed_member(start, member);
            }
            T::OpenParen | T::LessThan => {
                member.kind = MemberKind::CallSignature;
                let kind = FnKind::CallSignature;
                member.func = self.flow_method_signature(
                    kind,
                    member.flags,
                    Atom::NONE,
                    start.pos,
                    start.pos,
                );
                return;
            }
            _ => {}
        }
        let mut fn_kind = FnKind::Method;
        if matches!(self.token(), T::Get | T::Set)
            && !matches!(
                self.peek(),
                T::Colon | T::Question | T::OpenParen | T::LessThan | T::Equals
            )
        {
            (member.kind, fn_kind) = match self.token() {
                T::Get => (MemberKind::Getter, FnKind::Getter),
                _ => (MemberKind::Setter, FnKind::Setter),
            };
            self.next();
        }
        self.flow_property_name(member);
        if member.kind == MemberKind::Property && self.eat(T::Question) {
            member.flags |= Flags::OPTIONAL;
        }
        if member.kind != MemberKind::Property || matches!(self.token(), T::OpenParen | T::LessThan)
        {
            if member.kind == MemberKind::Property {
                member.kind = MemberKind::Method;
            }
            let name = member.key.name().unwrap_or(Atom::NONE);
            let flags = member.flags - Flags::LITERAL_NAME;
            member.func =
                self.flow_method_signature(fn_kind, flags, name, member.name_pos, start.pos);
            return;
        }
        member.ty = self.type_annotation();
        if body == Body::Class {
            let cleared = ctx::TYPE | ctx::YIELD | ctx::AWAIT | ctx::DISALLOW_IN | ctx::TOP_LEVEL;
            let saved = self.enter_context(0, cleared);
            member.init = self.optional_initializer();
            self.context = saved;
        } else if member.ty.is_none() {
            self.fail();
        }
    }

    /// `[[slot]]: T`, `[K]: V`, `[k: K]?: V`, `[K in T]: V`, at the `[`.
    fn flow_bracketed_member(&mut self, start: Start, member: &mut Member) {
        let bracket = self.pos();
        self.next();
        if self.eat(T::OpenBracket) {
            let (name, name_pos) = self.identifier_name();
            self.expect(T::CloseBracket);
            self.expect(T::CloseBracket);
            (member.key, member.name_pos) = (PropKey::Name(name), name_pos);
            member.flags |= Flags::COMPUTED_NAME;
            if matches!(self.token(), T::OpenParen | T::LessThan) {
                member.kind = MemberKind::Method;
                member.func = self.flow_method_signature(
                    FnKind::Method,
                    member.flags,
                    name,
                    name_pos,
                    start.pos,
                );
                return;
            }
            if self.eat(T::Question) {
                member.flags |= Flags::OPTIONAL;
            }
            self.expect(T::Colon);
            member.ty = self.flow_type();
            return;
        }
        if self.token().is_identifier_or_keyword() && self.peek() == T::In {
            member.ty = self.flow_mapped_type_property(start.pos);
            return;
        }
        let base = self.s.params.len();
        match self.is_at_label() {
            true => self.flow_function_type_parameter(),
            false => {
                let start = self.start();
                let ty = self.flow_type();
                self.push_unnamed_parameter(start, ty, Flags::empty());
            }
        }
        let params = take_span!(self, params, base);
        self.expect(T::CloseBracket);
        if self.eat(T::Question) {
            member.flags |= Flags::OPTIONAL;
        }
        self.expect(T::Colon);
        let ty = self.flow_type();
        member.kind = MemberKind::IndexSignature;
        member.ty = ty;
        member.func = self.f.add_fn(Func {
            kind: FnKind::IndexSignature,
            flags: member.flags,
            name: Atom::NONE,
            name_pos: bracket,
            type_params: Span::EMPTY,
            params,
            this_param: ParamId::NONE,
            ret: ty,
            body: FnBody::None,
            anchor: bracket,
            start: start.pos,
            text_start: start.pos,
            strictness: Strictness::Sloppy,
        });
    }

    /// `[K in T]: V`, `[K in T as U]?: V`, at the `K`. `start` is the member's start.
    fn flow_mapped_type_property(&mut self, start: u32) -> TypeNodeId {
        let (name, pos) = self.identifier_name();
        self.expect(T::In);
        let constraint = self.flow_type();
        let param_end = self.prev_end();
        let name_ty = match self.eat(T::As) {
            true => self.flow_type(),
            false => TypeNodeId::NONE,
        };
        self.expect(T::CloseBracket);
        let mut question_token = MappedToken::None;
        match self.token() {
            T::Question => question_token = MappedToken::Bare,
            T::Plus => {
                self.next();
                question_token = MappedToken::Plus;
            }
            T::Minus => {
                self.next();
                question_token = MappedToken::Minus;
            }
            _ => {}
        }
        if question_token != MappedToken::None {
            self.expect(T::Question);
        }
        self.expect(T::Colon);
        let ty = self.flow_type();
        let param = self.f.add_type_param(TypeParam {
            name,
            pos,
            start: pos,
            end: param_end,
            constraint,
            default: TypeNodeId::NONE,
            flags: Flags::empty(),
            modifiers: Span::EMPTY,
        });
        let mapped = self.f.add_mapped(Mapped {
            param,
            name_ty,
            ty,
            readonly_token: MappedToken::None,
            question_token,
            members: Span::EMPTY,
        });
        self.finish_type(TypeNodeKind::Mapped(mapped), start)
    }

    // ───────────────────────────── classes and functions ─────────────────────────────

    /// Pushes the modifiers of a class member that TypeScript's grammar has left, and adds them to `flags`, which has
    /// those on the stack from `base` on. `class`: the flags of the class.
    pub(crate) fn flow_class_member_modifiers(
        &mut self,
        base: usize,
        mut flags: Flags,
        class: Flags,
    ) -> Flags {
        loop {
            // A `Variance`.
            if let Some(last) = self.s.modifiers.get(base..).and_then(|it| it.last())
                && last.kind == ModifierKind::Keyword(Flags::READONLY)
            {
                self.finish_name(last.pos, self.prev_end());
            }
            if matches!(self.token(), T::Plus | T::Minus) {
                flags |= self.flow_variance_sign();
                if self.token() == T::Static && self.peek() == T::OpenBrace {
                    self.fail();
                }
                return flags;
            }
            // At the end of a line the word is a field of JavaScript, which has no abstract classes.
            let can_be_modifier = self.look_ahead(|p| {
                let word = modifier_flag(p.token());
                p.next();
                let next = modifier_flag(p.token());
                !(next == Flags::STATIC && p.peek() == T::OpenBrace)
                    && (!p.newline_before()
                        || class.contains(Flags::ABSTRACT)
                            && p.is_flow_parser()
                            && word.can_follow_in_flow(flags)
                            && (next.is_empty()
                                || next.can_follow_in_flow(flags | word)
                                || !p.next_can_follow_modifier()))
            });
            if !can_be_modifier {
                return flags;
            }
            let flag = self.flow_member_modifier(&MEMBER_MODIFIERS);
            if flag.is_empty() {
                return flags | self.flow_variance_keyword();
            }
            flags |= flag | self.modifiers(ModifiersOf::ClassMember);
        }
    }

    /// `[k: K]?: V;` in a class that isn't a `declare class`, at the `[`.
    pub(crate) fn flow_indexer_of_class(&mut self, start: Start, base: usize, flags: Flags) {
        self.flow_reject_decorators(base);
        let mut member = Member {
            flags,
            modifiers: self.take_modifiers(base),
            ..empty_member(start.pos)
        };
        let saved = self.enter_context(ctx::TYPE, 0);
        self.flow_bracketed_member(start, &mut member);
        self.context = saved;
        self.semicolon();
        member.loc = TextRange {
            pos: start.full,
            end: self.prev_end(),
        };
        self.s.members.push(member);
    }

    /// `flow-parser` needs no `;` and no line break after more than a name: `a = await 0` is `a = await; 0`.
    pub(crate) fn flow_property_ends_here(&self, member: &Member) -> bool {
        (member.ty.is_some() || member.init.is_some() || member.flags.contains(Flags::OPTIONAL))
            && !matches!(self.token(), T::OpenBracket | T::OpenParen)
            && !self.has_context(ctx::AWAIT | ctx::YIELD)
    }

    /// `declared` are the flags of the modifiers of `member`.
    pub(crate) fn flow_check_class_member(&mut self, member: &Member, declared: Flags) {
        let of_the_other_kind = match member.func.is_some() {
            true => VARIANCE | Flags::AMBIENT | Flags::ACCESSOR,
            false => Flags::ASYNC,
        };
        if declared.intersects(of_the_other_kind | Flags::CONST | Flags::EXPORT)
            || member.flags.contains(Flags::DEFINITE)
                && declared.intersects(Flags::STATIC | Flags::ABSTRACT)
        {
            self.fail();
        }
        self.flow_check_definite_assignment(member.flags, member.ty, member.init);
    }

    /// `a!: T`
    pub(crate) fn flow_check_definite_assignment(
        &mut self,
        flags: Flags,
        ty: TypeNodeId,
        init: ExprId,
    ) {
        if flags.contains(Flags::DEFINITE)
            && (ty.is_none() || init.is_some() || flags.contains(Flags::AMBIENT))
        {
            self.fail();
        }
    }

    /// Pushes the modifiers of a parameter on the modifier stack: `private readonly a`, `@a b`.
    pub(crate) fn flow_parameter_modifiers(&mut self) -> Flags {
        if self.token() == T::At {
            while self.token() == T::At {
                self.decorator();
            }
            return Flags::empty();
        }
        let flags = self.flow_member_modifier(&ACCESSIBILITY) | self.flow_variance_keyword();
        if !flags.is_empty() && !self.is_binding_identifier() {
            self.fail();
        }
        flags
    }

    /// True if a function can end after its signature.
    pub(crate) fn flow_can_lack_body(&self, kind: FnKind, flags: Flags) -> bool {
        let is_ambient = self.has_context(ctx::AMBIENT);
        !flags.intersects(Flags::ASYNC | Flags::GENERATOR)
            && match kind {
                FnKind::Decl => is_ambient,
                _ => {
                    self.has_context(ctx::CLASS_MEMBER)
                        && (is_ambient || flags.contains(Flags::ABSTRACT))
                }
            }
    }

    /// `export = function f(): T;` in an ambient context, at `function`.
    pub(crate) fn flow_export_assignment_of_function(
        &mut self,
        start: Start,
        modifiers: Span<ModifierId>,
    ) -> StmtId {
        let keyword = self.pos();
        self.next();
        let flags = match self.eat(T::Asterisk) {
            true => Flags::GENERATOR,
            false => Flags::empty(),
        };
        let (name, name_pos) = self.identifier();
        let func = self.function_rest(FnKind::Decl, flags, name, name_pos, keyword);
        self.f[func].kind = FnKind::Expr;
        let expression = self.finish_expr(ExprKind::Fn(func), keyword);
        if has_body(&self.f[func]) {
            self.semicolon();
        }
        self.add_stmt(StmtKind::ExportAssign(expression), start, modifiers)
    }

    // ───────────────────────────── expressions ─────────────────────────────

    /// `(e: T)`, at the `:`. `open` is the position of the `(`.
    pub(crate) fn flow_type_cast(&mut self, open: u32, expr: ExprId) -> ExprId {
        self.next();
        let ty = self.flow_type();
        self.expect(T::CloseParen);
        self.finish_expr(ExprKind::As { expr, ty }, open)
    }

    /// At `abstract`. In `@abstract class A {}` it's a name.
    pub(crate) fn flow_is_at_abstract_class_expression(&mut self) -> bool {
        !self.has_context(ctx::DECORATOR)
            && self.look_ahead(|p| {
                p.next();
                p.token() == T::Class && !p.newline_before()
            })
    }

    /// `(<a />) < b`, at the operator. `flow-parser` takes it for the start of a second element.
    pub(crate) fn flow_reject_adjacent_jsx_element(&mut self, left: ExprId) {
        if let Some(ExprKind::Jsx(id)) = self.f.exprs.get(left.idx()).map(|it| it.kind)
            && (self.f.jsx.get(id.idx())).is_some_and(|it| it.tag.is_some())
        {
            self.fail();
        }
    }

    // ───────────────────────────── declarations ─────────────────────────────

    /// True if the token is a word that starts a Flow declaration but is a plain name in TypeScript: `opaque type`,
    /// `component A`, `hook useA`.
    pub(crate) fn flow_is_at_declaration_word(&mut self) -> bool {
        if self.token() != T::Identifier {
            return false;
        }
        match self.lx.text() {
            b"opaque" => self.peek() == T::Type,
            b"component" | b"hook" | b"record" => self.look_ahead(|p| {
                p.next();
                p.is_identifier() && !p.newline_before()
            }),
            _ => false,
        }
    }

    /// Called when `expression`, which starts at `start`, is followed by a token that can't end a statement. Parses a
    /// declaration if the expression is one of the words that start one.
    pub(crate) fn flow_declaration_after_expression(
        &mut self,
        start: Start,
        expression: ExprId,
    ) -> StmtId {
        if self.token() == T::OpenBrace
            && !self.newline_before()
            && self.flow_is_match_head(expression)
        {
            return self.flow_match_statement(start, expression);
        }
        let word = match self.f.exprs.last() {
            Some(&Expr {
                kind: ExprKind::Ident(_),
                pos,
                end,
                ..
            }) if pos == start.pos && expression.idx() + 1 == self.f.exprs.len() => {
                self.lx.src.get(pos as usize..end as usize)
            }
            _ => None,
        };
        let base = self.s.modifiers.len();
        let is_before_word = self.flow_is_at_declaration_word();
        let (flag, first) = match word.unwrap_or_default() {
            b"async" if is_before_word => (Flags::ASYNC, None),
            b"opaque" => (Flags::empty(), Some(b'o')),
            b"component" => (Flags::empty(), Some(b'c')),
            b"hook" => (Flags::empty(), Some(b'h')),
            b"record" => (Flags::empty(), Some(b'r')),
            _ => {
                self.fail();
                return StmtId::NONE;
            }
        };
        self.pop_expr();
        self.s.modifiers.push(Modifier {
            kind: ModifierKind::Keyword(flag),
            pos: start.pos,
        });
        match first {
            Some(_) => self.flow_declaration_after_modifiers(start, base, Flags::empty(), first),
            None => self.flow_declaration_at_word(start, base, Flags::ASYNC),
        }
    }

    /// Parses a declaration whose modifiers, which are on the stack from `base` on, are followed by a word that passes
    /// `flow_is_at_declaration_word`.
    pub(crate) fn flow_declaration_at_word(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
    ) -> StmtId {
        if !self.flow_is_at_declaration_word() {
            self.fail();
            return StmtId::NONE;
        }
        let first = self.lx.text().first().copied();
        self.modifier_token(Flags::empty());
        self.flow_declaration_after_modifiers(start, base, flags, first)
    }

    /// `first` is the first letter of the declaration word, which is the last modifier.
    fn flow_declaration_after_modifiers(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
        first: Option<u8>,
    ) -> StmtId {
        if flags.contains(Flags::ASYNC) && matches!(first, Some(b'o' | b'r')) {
            self.fail();
        }
        match first {
            Some(b'o') => self.flow_opaque_type(start, base, flags),
            Some(b'c') => self.flow_component(start, base, flags),
            Some(b'r') => self.flow_record(start, base, flags),
            _ if flags.contains(Flags::AMBIENT) => {
                self.flow_declare_function_rest(start, base, flags)
            }
            _ => {
                let (name, name_pos) = self.identifier();
                let fn_flags = flags & (Flags::EXPORT | Flags::DEFAULT | Flags::ASYNC);
                let func = self.function_rest(FnKind::Decl, fn_flags, name, name_pos, start.pos);
                let modifiers = self.take_modifiers(base);
                self.add_stmt(StmtKind::Fn(func), start, modifiers)
            }
        }
    }

    /// Fails if there's a decorator among the modifiers on the stack from `base` on. They precede something that can't
    /// have decorators.
    pub(crate) fn flow_reject_decorators(&mut self, base: usize) {
        let is_decorator = |it: &Modifier| matches!(it.kind, ModifierKind::Decorator(_));
        let own_modifiers = self.s.modifiers.get(base..).unwrap_or_default();
        if own_modifiers.iter().any(is_decorator) {
            self.fail();
        }
    }

    /// Called when the modifiers on the stack from `base` on, whose flags are `flags`, aren't all JavaScript modifiers.
    /// A `declare` before `export` belongs to the `export`, not to what's exported, so its flag is cleared.
    pub(crate) fn flow_declare_before_export(&mut self, base: usize, flags: Flags) {
        let javascript = Flags::EXPORT | Flags::DEFAULT | Flags::ASYNC;
        if !(javascript | Flags::AMBIENT | Flags::ABSTRACT | Flags::CONST).contains(flags)
            || flags.contains(Flags::ASYNC)
                && self.token() != T::Function
                && !self.flow_is_at_declaration_word()
        {
            self.fail();
        }
        if flags.contains(Flags::AMBIENT | Flags::EXPORT)
            && let Some(first) = self.s.modifiers.get_mut(base)
            && first.kind == ModifierKind::Keyword(Flags::AMBIENT)
        {
            first.kind = ModifierKind::Keyword(Flags::empty());
        }
    }

    /// Parses the name of a declared type, which can't be the name of a built-in type.
    fn flow_type_name(&mut self) -> (Atom, u32) {
        if matches!(
            self.lx.text(),
            b"any"
                | b"bigint"
                | b"bool"
                | b"boolean"
                | b"empty"
                | b"extends"
                | b"false"
                | b"interface"
                | b"mixed"
                | b"null"
                | b"number"
                | b"static"
                | b"string"
                | b"symbol"
                | b"true"
                | b"typeof"
                | b"void"
        ) {
            self.fail();
        }
        self.identifier()
    }

    /// `type A<T> = B`, at `type`.
    pub(crate) fn flow_type_alias(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.next();
        let (name, name_pos) = self.flow_type_name();
        let type_params = self.type_parameters();
        self.expect(T::Equals);
        let ty = self.flow_type();
        self.semicolon();
        self.add_alias(start, base, flags, (name, name_pos), type_params, ty)
    }

    fn add_alias(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
        (name, name_pos): (Atom, u32),
        type_params: Span<TypeParamId>,
        ty: TypeNodeId,
    ) -> StmtId {
        let alias = self.f.add_alias(Alias {
            name,
            name_pos,
            flags,
            type_params,
            ty,
            stmt: StmtId::NONE,
        });
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::TypeAlias(alias), start, modifiers);
        self.f[alias].stmt = statement;
        statement
    }

    fn add_interface(&mut self, start: Start, base: usize, interface: Interface) -> StmtId {
        let interface = self.f.add_interface(interface);
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::Interface(interface), start, modifiers);
        self.f[interface].stmt = statement;
        statement
    }

    /// `opaque type A<T>: B = C`, at `type`.
    fn flow_opaque_type(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.expect(T::Type);
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let bounds = self.s.ids.len();
        if self.eat(T::Super) {
            let saved = self.enter_context(ctx::TYPE, 0);
            let lower = self.flow_union_type();
            self.context = saved;
            self.s.ids.push(lower.0);
        }
        if self.eat(T::Extends) || self.s.ids.len() == bounds && self.eat(T::Colon) {
            let upper = self.flow_type();
            self.s.ids.push(upper.0);
        }
        let extends = self.take_ids(bounds);
        let mut other_heritage = IdList::EMPTY;
        if self.token() == T::Equals || !flags.contains(Flags::AMBIENT) {
            self.expect(T::Equals);
            let ty = self.flow_type();
            other_heritage = self.f.list(&[ty]);
        }
        self.semicolon();
        let interface = Interface {
            name,
            name_pos,
            flags,
            type_params,
            extends,
            other_heritage,
            members: Span::EMPTY,
            stmt: StmtId::NONE,
        };
        self.add_interface(start, base, interface)
    }

    /// `interface A<T> extends B { }`, at `interface`.
    pub(crate) fn flow_interface(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.next();
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let extends = match self.eat(T::Extends) {
            true => self.flow_heritage(),
            false => IdList::EMPTY,
        };
        let members = self.flow_object_type_members(Body::Interface);
        let interface = Interface {
            name,
            name_pos,
            flags,
            type_params,
            extends,
            other_heritage: IdList::EMPTY,
            members,
            stmt: StmtId::NONE,
        };
        self.add_interface(start, base, interface)
    }

    /// `declare class A<T> extends B<T> mixins C implements D { }`, at `class`.
    pub(crate) fn flow_declare_class(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.flow_reject_decorators(base);
        self.next();
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let (extends, extends_args) = match self.eat(T::Extends) {
            true => self.flow_base_of_declared_class(),
            false => (ExprId::NONE, IdList::EMPTY),
        };
        let mut other_implements = IdList::EMPTY;
        if self.is_word(b"mixins") {
            self.next();
            other_implements = self.flow_heritage();
        }
        let implements = match self.eat(T::Implements) {
            true => self.flow_heritage(),
            false => IdList::EMPTY,
        };
        let members = self.flow_object_type_members(Body::Class);
        let modifiers = self.take_modifiers(base);
        let class = self.f.add_class(Class {
            name,
            name_pos,
            flags: flags & (Flags::AMBIENT | Flags::ABSTRACT | Flags::EXPORT | Flags::DEFAULT),
            type_params,
            extends,
            extends_args,
            other_extends: IdList::EMPTY,
            implements,
            other_implements,
            members,
            start: start.pos,
            text_start: start.pos,
            modifiers,
        });
        self.add_stmt(StmtKind::Class(class), start, modifiers)
    }

    /// `A.B<C>`, `a.b<C>(D<E>)` after the `extends` of a `declare class`. Returns the type arguments separately, unless
    /// it's a call.
    fn flow_base_of_declared_class(&mut self) -> (ExprId, IdList<TypeNodeId>) {
        if self.is_too_deep() {
            return (ExprId::NONE, IdList::EMPTY);
        }
        let start = self.pos();
        let mut base = ExprId::NONE;
        loop {
            let (name, name_pos, end) = self.word();
            let kind = match base.is_none() {
                true => ExprKind::Ident(name),
                false => self.f.dot((base, Chain::No), (name, name_pos), end),
            };
            base = self.add_expr(kind, start, end);
            if !self.eat(T::Dot) {
                break;
            }
        }
        let is_before_type_args = self.token() == T::LessThan;
        let type_args = match is_before_type_args {
            true => self.flow_type_arguments(),
            false => IdList::EMPTY,
        };
        if is_before_type_args
            && type_args.is_empty()
            && matches!(self.token(), T::OpenParen | T::CloseParen)
        {
            self.fail();
        }
        if !self.eat(T::OpenParen) {
            return (base, type_args);
        }
        let argument_start = self.pos();
        let (mut argument, instantiation_args) = self.flow_base_of_declared_class();
        if (self.f.exprs.get(argument.idx())).is_some_and(|it| it.end < self.prev_end()) {
            let kind = ExprKind::Instantiation {
                expr: argument,
                type_args: self.f.store_list(instantiation_args),
            };
            argument = self.finish_expr(kind, argument_start);
        }
        let close_pos = self.pos();
        self.expect(T::CloseParen);
        let call = Call {
            callee: base,
            args: self.f.list(&[argument]),
            type_args: self.f.store_list(type_args),
            close_pos,
            chain: Chain::No,
            is_pure: false,
        };
        let call = self.f.add_call(call);
        (self.finish_expr(ExprKind::Call(call), start), IdList::EMPTY)
    }

    /// `declare function f<T>(A, b: B): C %checks(e);`, at `function`.
    pub(crate) fn flow_declare_function(
        &mut self,
        start: Start,
        base: usize,
        flags: Flags,
    ) -> StmtId {
        self.next();
        self.flow_declare_function_rest(start, base, flags)
    }

    /// Parses a `declare function` or `declare hook`, from its name on.
    fn flow_declare_function_rest(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let anchor = self.pos();
        let saved = self.enter_context(ctx::TYPE, 0);
        let (this_param, params) = self.flow_function_type_parameters();
        self.context = saved;
        self.expect(T::Colon);
        let ret = self.flow_return_type_and_predicate(0);
        self.semicolon();
        let func = self.f.add_fn(Func {
            kind: FnKind::Decl,
            flags: Flags::AMBIENT | flags & (Flags::EXPORT | Flags::DEFAULT),
            name,
            name_pos,
            type_params,
            params,
            this_param,
            ret,
            body: FnBody::None,
            anchor,
            start: start.pos,
            text_start: start.pos,
            strictness: Strictness::Sloppy,
        });
        let modifiers = self.take_modifiers(base);
        self.add_stmt(StmtKind::Fn(func), start, modifiers)
    }

    /// `declare module.exports: T;`, at `module`.
    pub(crate) fn flow_declare_module_exports(&mut self, start: Start, base: usize) -> StmtId {
        let name_pos = self.pos();
        self.next();
        self.expect(T::Dot);
        if !self.is_word(b"exports") {
            self.fail();
        }
        self.next();
        self.expect(T::Colon);
        let ty = self.flow_type();
        self.semicolon();
        let name = (self.atom(b"module.exports"), name_pos);
        self.add_alias(start, base, Flags::AMBIENT, name, Span::EMPTY, ty)
    }

    /// `declare export default T;`, at the `default`. `export` isn't among the modifiers yet.
    pub(crate) fn flow_declare_export_default_type(
        &mut self,
        start: Start,
        base: usize,
        export: u32,
    ) -> StmtId {
        self.s.modifiers.push(Modifier {
            kind: ModifierKind::Keyword(Flags::EXPORT),
            pos: export,
        });
        self.flow_declare_before_export(base, Flags::AMBIENT | Flags::EXPORT);
        let name = (known::default, self.pos());
        self.modifier_token(Flags::DEFAULT);
        let ty = self.flow_type();
        self.semicolon();
        let flags = Flags::AMBIENT | Flags::EXPORT | Flags::DEFAULT;
        self.add_alias(start, base, flags, name, Span::EMPTY, ty)
    }

    /// `enum A of string { B = "b", ... }`, at `enum`.
    pub(crate) fn flow_enum(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.next();
        let (name, name_pos) = self.identifier();
        if self.eat(T::Of) {
            self.identifier_name();
        }
        self.expect(T::OpenBrace);
        let members = self.s.enum_members.len();
        while self.is_in_list(T::CloseBrace) {
            let member = self.start();
            let (mut name, mut init) = (Atom::NONE, ExprId::NONE);
            let mut name_kind = NameKind::Identifier;
            if self.token() == T::String {
                (name, name_kind) = (self.lx.atom, NameKind::StringLiteral);
                self.next_after_string();
                init = self.optional_initializer();
            } else if !self.eat(T::DotDotDot) {
                (name, _) = self.identifier_name();
                init = self.optional_initializer();
            }
            self.s.enum_members.push(EnumMember {
                name,
                name_kind,
                computed_name: ExprId::NONE,
                init,
                pos: member.pos,
                loc: TextRange {
                    pos: member.full,
                    end: self.prev_end(),
                },
            });
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::CloseBrace);
        let members = take_span!(self, enum_members, members);
        let declaration = self.f.add_enum(Enum {
            name,
            name_pos,
            flags: flags & (Flags::AMBIENT | Flags::CONST | Flags::EXPORT),
            members,
            stmt: StmtId::NONE,
        });
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::Enum(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    // ───────────────────────────── components ─────────────────────────────

    /// `component A<T>(a: B, 'c' as d: E = 1, ...f: G) renders H { }`, at the name.
    fn flow_component(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        let is_declared = flags.contains(Flags::AMBIENT);
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let anchor = self.pos();
        let params = self.flow_component_parameters(is_declared);
        let ret = match self.is_word(b"renders") {
            true => self.flow_renders_type(PartOf::Declaration),
            false => TypeNodeId::NONE,
        };
        let context = match flags.contains(Flags::ASYNC) {
            true => ctx::AWAIT,
            false => 0,
        };
        let (body, open) = match self.token() {
            T::OpenBrace if !is_declared => self.function_block(context, Prologue::Directives),
            _ => {
                self.semicolon();
                (FnBody::None, 0)
            }
        };
        let retained_flags = Flags::AMBIENT | Flags::EXPORT | Flags::DEFAULT | Flags::ASYNC;
        let strictness = self.strictness_of_body(body);
        let func = self.f.add_fn(Func {
            kind: FnKind::Decl,
            flags: flags & retained_flags,
            name,
            name_pos,
            type_params,
            params,
            this_param: ParamId::NONE,
            ret,
            body,
            anchor,
            start: start.pos,
            text_start: start.pos,
            strictness,
        });
        if matches!(body, FnBody::Block(_)) {
            self.f.body_starts.push((func, open));
        }
        let modifiers = self.take_modifiers(base);
        self.add_stmt(StmtKind::Fn(func), start, modifiers)
    }

    /// Parses the parameters of a component declaration, at the `(`.
    fn flow_component_parameters(&mut self, is_declared: bool) -> Span<ParamId> {
        self.expect(T::OpenParen);
        let base = self.s.params.len();
        while self.is_in_list(T::CloseParen) {
            let start = self.start();
            let mut flags = Flags::empty();
            // Hermes has those of a component type here: `...A<B>`, `'a': B`, `in: B`.
            if is_declared
                && (matches!(self.token(), T::DotDotDot | T::String)
                    || self.token().is_reserved_word())
                && self.peek() != T::As
            {
                self.flow_component_type_parameter();
                match self.eat(T::Comma) {
                    true => continue,
                    false => break,
                }
            }
            if self.eat(T::DotDotDot) {
                flags |= Flags::REST;
            } else if self.token() == T::String || self.peek() == T::As {
                // The name that callers use for it.
                self.next();
                self.expect(T::As);
            }
            let pat = self.identifier_or_pattern();
            if self.eat(T::Question) {
                flags |= Flags::OPTIONAL;
            }
            let ty = self.type_annotation();
            let default = self.optional_initializer();
            self.s.params.push(Param {
                pat,
                ty,
                default,
                flags,
                pos: start.pos,
                loc: TextRange {
                    pos: start.full,
                    end: self.prev_end(),
                },
            });
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::CloseParen);
        take_span!(self, params, base)
    }

    /// Parses the parameters of a component type, at the `(`.
    fn flow_component_type_parameters(&mut self) -> Span<ParamId> {
        self.expect(T::OpenParen);
        let base = self.s.params.len();
        while self.is_in_list(T::CloseParen) {
            self.flow_component_type_parameter();
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::CloseParen);
        take_span!(self, params, base)
    }

    /// `a: A`, `'b'?: B`, `...C`, `...c: C`
    fn flow_component_type_parameter(&mut self) {
        if self.token() != T::String {
            return self.flow_function_type_parameter();
        }
        let start = self.start();
        self.next();
        let flags = match self.eat(T::Question) {
            true => Flags::OPTIONAL,
            false => Flags::empty(),
        };
        self.expect(T::Colon);
        let ty = self.flow_type();
        self.push_unnamed_parameter(start, ty, flags);
    }

    /// `component<T>(a: A, ...B) renders C`
    fn flow_component_type(&mut self) -> TypeNodeId {
        let start = self.pos();
        self.next();
        let type_params = self.type_parameters();
        let anchor = self.pos();
        let params = self.flow_component_type_parameters();
        let ret = match self.is_word(b"renders") {
            true => self.flow_renders_type(PartOf::Type),
            false => TypeNodeId::NONE,
        };
        let func = self.f.add_fn(Func {
            kind: FnKind::FunctionType,
            flags: Flags::empty(),
            name: Atom::NONE,
            name_pos: start,
            type_params,
            params,
            this_param: ParamId::NONE,
            ret,
            body: FnBody::None,
            anchor,
            start,
            text_start: start,
            strictness: Strictness::Sloppy,
        });
        self.finish_type(TypeNodeKind::Fn(func), start)
    }

    // ───────────────────────────── match ─────────────────────────────

    /// True if `e`, which was just parsed, is `match (a)` or `match (a, b)`.
    fn flow_is_match_head(&self, e: ExprId) -> bool {
        let Some(&Expr {
            kind: ExprKind::Call(call),
            ..
        }) = self.f.exprs.get(e.idx())
        else {
            return false;
        };
        let Some(call) = self.f.calls.get(call.idx()) else {
            return false;
        };
        let is_match = |it: &Expr| match it.kind {
            ExprKind::Ident(name) => it.end - it.pos == 5 && self.lx.text_of(name) == b"match",
            _ => false,
        };
        let is_spread = |i| {
            let argument: ExprId = self.f.id_at(call.args, i);
            matches!(
                self.f.exprs.get(argument.idx()).map(|it| it.kind),
                Some(ExprKind::Spread(_))
            )
        };
        call.chain == Chain::No
            && call.type_args.is_empty()
            && !call.args.is_empty()
            && !(0..call.args.len()).any(is_spread)
            && self.f.exprs.get(call.callee.idx()).is_some_and(is_match)
            && !self.is_parenthesized(e)
    }

    /// At a `{` after `expression`, which starts at `start`. Returns the match expression or record expression that the
    /// two form, or `None` if the `{` isn't part of the expression.
    pub(crate) fn flow_braces_after_expression(
        &mut self,
        start: u32,
        expression: ExprId,
    ) -> Option<ExprId> {
        if self.newline_before() || self.has_context(ctx::NO_RECORD) {
            return None;
        }
        if self.flow_is_match_head(expression) {
            // At the start of a statement it's a match statement.
            if start == self.flow_statement_start {
                return None;
            }
            return Some(self.flow_match_expression(start, expression));
        }
        if self.is_parenthesized(expression) {
            return None;
        }
        let is_constructor = |p: &Self, e: ExprId| match p.f.exprs.get(e.idx()).map(|it| it.kind) {
            Some(ExprKind::Ident(name)) => !p
                .lx
                .text_of(name)
                .first()
                .is_none_or(u8::is_ascii_lowercase),
            Some(
                ExprKind::Dot {
                    chain: Chain::No, ..
                }
                | ExprKind::Index {
                    chain: Chain::No, ..
                },
            ) => true,
            _ => false,
        };
        let (mut constructor, mut type_args) = (expression, IdList::EMPTY);
        if expression.idx() + 1 == self.f.exprs.len()
            && let Some(&Expr {
                kind:
                    ExprKind::Instantiation {
                        expr,
                        type_args: instantiation_args,
                    },
                ..
            }) = self.f.exprs.last()
        {
            if !is_constructor(self, expr) {
                return None;
            }
            self.pop_expr();
            (constructor, type_args) = (expr, self.f.list_at(instantiation_args));
        } else if !is_constructor(self, expression) {
            return None;
        }
        let properties = self.object_literal();
        Some(self.flow_expression_with_braces(start, constructor, type_args, properties))
    }

    /// `head { }`
    fn flow_expression_with_braces(
        &mut self,
        start: u32,
        head: ExprId,
        type_args: IdList<TypeNodeId>,
        braces: ExprId,
    ) -> ExprId {
        let base = self.s.ids.len();
        self.s.ids.push(braces.0);
        let args = self.take_ids(base);
        let type_args = self.f.store_list(type_args);
        let call = self.f.add_call(Call {
            callee: head,
            args,
            type_args,
            close_pos: u32::MAX,
            chain: Chain::No,
            is_pure: false,
        });
        self.finish_expr(ExprKind::New(call), start)
    }

    /// `match (a, b)` means `match ((a, b))`. Rewrites `head`, which was just parsed, so that its argument is a single
    /// expression.
    fn flow_match_head(&mut self, head: ExprId) -> ExprId {
        let Some(&Expr {
            kind: ExprKind::Call(call),
            pos,
            end,
        }) = self.f.exprs.last()
        else {
            return head;
        };
        let args = self
            .f
            .calls
            .get(call.idx())
            .map_or(IdList::EMPTY, |it| it.args);
        if args.len() < 2 || head.idx() + 1 != self.f.exprs.len() {
            return head;
        }
        self.pop_expr();
        let mut left: ExprId = self.f.id_at(args, 0);
        let start = self.f.exprs.get(left.idx()).map_or(pos, |it| it.pos);
        for i in 1..args.len() {
            let right: ExprId = self.f.id_at(args, i);
            let end = self.f.exprs.get(right.idx()).map_or(end, |it| it.end);
            let op = BinOp::Comma;
            left = self.add_expr(ExprKind::Binary { op, left, right }, start, end);
        }
        let base = self.s.ids.len();
        self.s.ids.push(left.0);
        let argument = self.take_ids(base);
        if let Some(call) = self.f.calls.get_mut(call.idx()) {
            call.args = argument;
        }
        self.add_expr(ExprKind::Call(call), pos, end)
    }

    /// `match (a) { b => c, d if (e) => f }`, at the `{`. `head` is the `match (a)`.
    fn flow_match_expression(&mut self, start: u32, head: ExprId) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let head = self.flow_match_head(head);
        let open = self.pos();
        self.next();
        let saved = self.enter_context(0, ctx::DISALLOW_IN | ctx::DECORATOR | ctx::NO_RECORD);
        let base = self.s.props.len();
        while self.is_in_list(T::CloseBrace) {
            let pos = self.pos();
            let pattern = self.flow_match_pattern_and_guard();
            self.expect(T::EqualsGreaterThan);
            let value = self.assignment_expression();
            self.s.props.push(Prop {
                kind: PropKind::Init,
                key: PropKey::Computed(pattern),
                name_kind: NameKind::Identifier,
                value,
                pos,
                start: pos,
                end: self.prev_end(),
                postfix_token: 0,
            });
            if !self.eat(T::Comma) {
                break;
            }
        }
        self.context = saved;
        self.expect(T::CloseBrace);
        let cases = take_span!(self, props, base);
        let cases = self.finish_expr(ExprKind::Object(cases), open);
        self.flow_expression_with_braces(start, head, IdList::EMPTY, cases)
    }

    /// `match (a) { b => { } c if (d) => { } }`, at the `{`. `head` is the `match (a)`.
    fn flow_match_statement(&mut self, start: Start, head: ExprId) -> StmtId {
        let head = self.flow_match_head(head);
        self.next();
        let base = self.s.cases.len();
        while self.is_in_list(T::CloseBrace) {
            let pos = self.pos();
            let test = self.flow_match_pattern_and_guard();
            self.expect(T::EqualsGreaterThan);
            if self.token() != T::OpenBrace {
                self.fail();
                break;
            }
            let ids = self.s.ids.len();
            let block = self.block();
            self.s.ids.push(block.0);
            let body = self.take_ids(ids);
            self.s.cases.push(Case {
                test,
                body,
                pos,
                end: self.prev_end(),
            });
            self.eat(T::Comma);
        }
        self.expect(T::CloseBrace);
        let cases = take_span!(self, cases, base);
        self.add_stmt(StmtKind::Switch { expr: head, cases }, start, Span::EMPTY)
    }

    /// `pattern`, `pattern if (guard)`
    fn flow_match_pattern_and_guard(&mut self) -> ExprId {
        let start = self.pos();
        let left = self.flow_match_pattern();
        if !self.eat(T::If) {
            return left;
        }
        self.expect(T::OpenParen);
        let right = self.expression_allowing_in();
        self.expect(T::CloseParen);
        let op = BinOp::And;
        self.finish_expr(ExprKind::Binary { op, left, right }, start)
    }

    /// `a`, `a | b`, `| a | b`, `a as b`, `a | b as const c`
    fn flow_match_pattern(&mut self) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        let start = self.pos();
        self.eat(T::Bar);
        let mut left = self.flow_match_subpattern();
        while self.eat(T::Bar) {
            let (op, right) = (BinOp::BitOr, self.flow_match_subpattern());
            left = self.finish_expr(ExprKind::Binary { op, left, right }, start);
        }
        if self.eat(T::As) {
            let right = match self.token() {
                T::Const | T::Var | T::Let => self.flow_match_binding(),
                _ => self.flow_match_name(),
            };
            let op = BinOp::In;
            left = self.finish_expr(ExprKind::Binary { op, left, right }, start);
        }
        left
    }

    /// Parses a name that a pattern binds or starts with.
    fn flow_match_name(&mut self) -> ExprId {
        let end = self.lx.end;
        let (name, pos) = self.identifier();
        self.add_expr(ExprKind::Ident(name), pos, end)
    }

    /// `const a`, at the keyword.
    fn flow_match_binding(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        let (op, operand) = (UnOp::Void, self.flow_match_name());
        self.finish_expr(ExprKind::Unary { op, operand }, start)
    }

    /// `...`, `...const a`, at the `...`. Returns what follows the dots.
    fn flow_match_rest(&mut self) -> ExprId {
        self.next();
        match self.token() {
            T::Const | T::Var | T::Let => self.flow_match_binding(),
            _ => {
                let end = self.prev_end();
                self.add_expr(ExprKind::Missing, end, end)
            }
        }
    }

    fn flow_match_subpattern(&mut self) -> ExprId {
        let start = self.pos();
        match self.token() {
            T::Null | T::True | T::False | T::Number | T::BigInt | T::String => {
                self.primary_expression()
            }
            T::Plus | T::Minus => {
                let op = match self.token() {
                    T::Plus => UnOp::Plus,
                    _ => UnOp::Minus,
                };
                self.next();
                if !matches!(self.token(), T::Number | T::BigInt) {
                    self.fail();
                    return ExprId::NONE;
                }
                let operand = self.primary_expression();
                self.finish_expr(ExprKind::Unary { op, operand }, start)
            }
            T::Const | T::Var | T::Let => self.flow_match_binding(),
            T::OpenParen => {
                self.next();
                let pattern = self.flow_match_pattern();
                self.expect(T::CloseParen);
                pattern
            }
            T::OpenBrace => self.flow_match_object_pattern(),
            T::OpenBracket => {
                self.next();
                let base = self.s.ids.len();
                while self.is_in_list(T::CloseBracket) {
                    if self.token() == T::DotDotDot {
                        let dots = self.pos();
                        let rest = self.flow_match_rest();
                        let rest = self.finish_expr(ExprKind::Spread(rest), dots);
                        self.s.ids.push(rest.0);
                        break;
                    }
                    let element = self.flow_match_pattern();
                    self.s.ids.push(element.0);
                    if !self.eat(T::Comma) {
                        break;
                    }
                }
                self.expect(T::CloseBracket);
                let elements = self.take_ids(base);
                self.finish_expr(ExprKind::Array(elements), start)
            }
            _ => {
                let mut pattern = self.flow_match_name();
                loop {
                    let (obj, chain) = (pattern, Chain::No);
                    if self.eat(T::Dot) {
                        let name = self.identifier_name();
                        pattern = self.finish_dot((obj, chain), name, start);
                    } else if self.eat(T::OpenBracket) {
                        if !matches!(self.token(), T::Number | T::BigInt | T::String) {
                            self.fail();
                            return ExprId::NONE;
                        }
                        let index = self.primary_expression();
                        self.expect(T::CloseBracket);
                        pattern = self.finish_expr(ExprKind::Index { obj, index, chain }, start);
                    } else {
                        break;
                    }
                }
                if self.token() != T::OpenBrace {
                    return pattern;
                }
                let properties = self.flow_match_object_pattern();
                self.flow_expression_with_braces(start, pattern, IdList::EMPTY, properties)
            }
        }
    }

    /// `{ a: b, const c, ...const d }`, at the `{`.
    fn flow_match_object_pattern(&mut self) -> ExprId {
        let open = self.pos();
        self.next();
        let base = self.s.props.len();
        while self.is_in_list(T::CloseBrace) {
            let pos = self.pos();
            let mut prop = Prop {
                kind: PropKind::Init,
                key: PropKey::None,
                name_kind: NameKind::Identifier,
                value: ExprId::NONE,
                pos,
                start: pos,
                end: 0,
                postfix_token: 0,
            };
            match self.token() {
                T::DotDotDot => {
                    prop.kind = PropKind::Spread;
                    prop.value = self.flow_match_rest();
                }
                T::Const | T::Var | T::Let => prop.value = self.flow_match_binding(),
                T::OpenBracket | T::PrivateIdentifier => self.fail(),
                _ => {
                    (prop.key, prop.name_kind, _) = self.property_name();
                    self.expect(T::Colon);
                    prop.value = self.flow_match_pattern();
                }
            }
            prop.end = self.prev_end();
            self.s.props.push(prop);
            if prop.kind == PropKind::Spread || !self.eat(T::Comma) {
                break;
            }
        }
        self.expect(T::CloseBrace);
        let properties = take_span!(self, props, base);
        self.finish_expr(ExprKind::Object(properties), open)
    }

    // ───────────────────────────── records ─────────────────────────────

    /// `record A<T> implements B { a: T = b, static c: U = d, e() { } }`, after `record`, which is the last modifier.
    fn flow_record(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        self.flow_reject_decorators(base);
        let (name, name_pos) = self.identifier();
        let type_params = self.type_parameters();
        let implements = match self.eat(T::Implements) {
            true => self.flow_heritage(),
            false => IdList::EMPTY,
        };
        self.expect(T::OpenBrace);
        self.class_depth += 1;
        let first = self.s.members.len();
        while self.is_in_list(T::CloseBrace) {
            self.flow_record_member();
        }
        self.class_depth -= 1;
        self.expect(T::CloseBrace);
        let members = take_span!(self, members, first);
        let modifiers = self.take_modifiers(base);
        let class = self.f.add_class(Class {
            name,
            name_pos,
            flags: flags & (Flags::EXPORT | Flags::DEFAULT),
            type_params,
            extends: ExprId::NONE,
            extends_args: IdList::EMPTY,
            other_extends: IdList::EMPTY,
            implements,
            other_implements: IdList::EMPTY,
            members,
            start: start.pos,
            text_start: start.pos,
            modifiers,
        });
        self.add_stmt(StmtKind::Class(class), start, modifiers)
    }

    /// True if the token, which is `static` or `async`, is a modifier and not a name.
    fn flow_is_at_modifier_in_record(&mut self) -> bool {
        !matches!(
            self.peek(),
            T::Colon | T::LessThan | T::OpenParen | T::CloseBrace | T::Eof
        )
    }

    fn flow_record_member(&mut self) {
        let start = self.start();
        let first_modifier = self.s.modifiers.len();
        let mut flags = Flags::empty();
        for (token, flag) in [(T::Static, Flags::STATIC), (T::Async, Flags::ASYNC)] {
            if self.token() == token && self.flow_is_at_modifier_in_record() {
                flags |= flag;
                self.modifier_token(flag);
            }
        }
        let is_generator = self.eat(T::Asterisk);
        if matches!(self.token(), T::OpenBracket | T::PrivateIdentifier) {
            return self.fail();
        }
        let name_token = self.token();
        let name = self.property_name();
        let mut member = record_property(name_token, name, flags, start.pos);
        let (key, flags, name_pos) = (member.key, member.flags, member.name_pos);
        let mut end = 0;
        if self.token() == T::Colon && !is_generator && !flags.contains(Flags::ASYNC) {
            member.ty = self.type_annotation();
            let cleared = ctx::YIELD | ctx::AWAIT | ctx::DISALLOW_IN | ctx::TOP_LEVEL;
            let saved = self.enter_context(0, cleared);
            member.init = self.optional_initializer();
            self.context = saved;
            end = self.prev_end();
            if self.token() != T::CloseBrace {
                self.expect(T::Comma);
            }
        } else if matches!(self.token(), T::OpenParen | T::LessThan) {
            member.kind = MemberKind::Method;
            let fn_flags = match is_generator {
                true => flags | Flags::GENERATOR,
                false => flags,
            };
            let name = key.name().unwrap_or(Atom::NONE);
            member.func = self.function_rest(FnKind::Method, fn_flags, name, name_pos, start.pos);
            end = self.prev_end();
        } else {
            self.fail();
        }
        member.loc = TextRange {
            pos: start.full,
            end,
        };
        member.modifiers = self.take_modifiers(first_modifier);
        self.s.members.push(member);
    }
}
