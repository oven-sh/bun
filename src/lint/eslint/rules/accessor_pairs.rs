use bun_lint::prelude::*;
use bun_lint_oxlint::ast_util::get_inner_expression;
use rustc_hash::{FxBuildHasher, FxHashMap};
use smallvec::SmallVec;
use std::borrow::Cow;
use std::hash::BuildHasher;

/// Enforce getter and setter pairs in objects and classes.
pub struct AccessorPairs {
    get_without_set: bool,
    set_without_get: bool,
    enforce_for_class_members: bool,
    enforce_for_ts_types: bool,
}

const MISSING_GETTER_IN_PROPERTY_DESCRIPTOR: &Message = &Message::new(
    "missingGetterInPropertyDescriptor",
    "Getter is not present in property descriptor.",
);
const MISSING_SETTER_IN_PROPERTY_DESCRIPTOR: &Message = &Message::new(
    "missingSetterInPropertyDescriptor",
    "Setter is not present in property descriptor.",
);
const MISSING_GETTER_IN_OBJECT_LITERAL: &Message =
    &Message::new("missingGetterInObjectLiteral", "Getter is not present for {{ name }}.");
const MISSING_SETTER_IN_OBJECT_LITERAL: &Message =
    &Message::new("missingSetterInObjectLiteral", "Setter is not present for {{ name }}.");
const MISSING_GETTER_IN_CLASS: &Message =
    &Message::new("missingGetterInClass", "Getter is not present for class {{ name }}.");
const MISSING_SETTER_IN_CLASS: &Message =
    &Message::new("missingSetterInClass", "Setter is not present for class {{ name }}.");
const MISSING_GETTER_IN_TYPE: &Message =
    &Message::new("missingGetterInType", "Getter is not present for type {{ name }}.");
const MISSING_SETTER_IN_TYPE: &Message =
    &Message::new("missingSetterInType", "Setter is not present for type {{ name }}.");

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum AccessorKind {
    Setter,
    Getter,
}

/// A `get` or `set` accessor in an object literal, class, interface or type literal.
#[derive(Copy, Clone)]
pub struct Accessor<'a> {
    pub(super) key: Key<'a>,
    pub(super) func: Func<'a>,
    pub(super) kind: AccessorKind,
}

impl<'a> Accessor<'a> {
    pub(super) fn from_prop(prop: Prop<'a>) -> Option<Self> {
        let kind = match prop.kind() {
            PropKind::Getter => AccessorKind::Getter,
            PropKind::Setter => AccessorKind::Setter,
            _ => return None,
        };
        Some(Accessor {
            key: prop.key()?,
            func: prop.func()?,
            kind,
        })
    }

    pub(super) fn from_member(member: Member<'a>) -> Option<Self> {
        let kind = match member.kind() {
            MemberKind::Getter => AccessorKind::Getter,
            MemberKind::Setter => AccessorKind::Setter,
            _ => return None,
        };
        Some(Accessor {
            key: member.key()?,
            func: member.func()?,
            kind,
        })
    }
}

/// The accessors of each long list of members, by the hash of their names.
pub struct ByName<T>(FxHashMap<Members, FxHashMap<u64, SmallVec<[T; 2]>>>);

impl<T> Default for ByName<T> {
    fn default() -> Self {
        ByName(FxHashMap::default())
    }
}

/// The members whose accessors can pair up, by the span of their owner.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub(super) enum Members {
    OfObject(Span),
    OfType(Span),
    Instance(Span),
    Static(Span),
}

impl Members {
    pub(super) fn beside(member: Member<'_>, class: Class<'_>) -> Members {
        if member.is_static() { Members::Static(class.span()) } else { Members::Instance(class.span()) }
    }
}

impl<T: Copy> ByName<T> {
    /// Those of `accessors` that can have the key `of`, in order. Equal keys have the same `name`.
    /// `len` is how many members the owner has.
    pub(super) fn candidates<'a>(
        &mut self,
        (members, len): (Members, usize),
        of: Option<Key<'a>>,
        accessors: &mut dyn Iterator<Item = T>,
        key: impl Fn(&T) -> Key<'a>,
        name: impl Fn(Key<'a>) -> Option<Cow<'a, [u8]>>,
    ) -> SmallVec<[T; 8]> {
        if len <= utils::LINEAR_SEARCH_MAX {
            return accessors.collect();
        }
        let hash = |key: Key<'a>| match key.kind() {
            KeyKind::Private(name) => FxBuildHasher.hash_one(name),
            KeyKind::Computed(e) if let Some(name) = e.as_private_identifier() => FxBuildHasher.hash_one(name),
            _ => FxBuildHasher.hash_one(name(key)),
        };
        let by_name = self.0.entry(members).or_insert_with(|| {
            let mut by_name: FxHashMap<u64, SmallVec<[T; 2]>> = FxHashMap::default();
            accessors.for_each(|it| by_name.entry(hash(key(&it))).or_default().push(it));
            by_name
        });
        of.and_then(|it| by_name.get(&hash(it))).into_iter().flatten().copied().collect()
    }
}

/// The key of the property or the member that `func` is the accessor of.
pub(super) fn key_of(func: Func<'_>) -> Option<Key<'_>> {
    match func.owner() {
        Node::Expr(e) => match e.parent() {
            Node::Prop(prop) => prop.key(),
            _ => None,
        },
        Node::Member(member) => member.key(),
        _ => None,
    }
}

fn static_name(key: Key<'_>, tool: Tool) -> Option<Cow<'_, [u8]>> {
    match tool {
        Tool::Oxlint => oxlint_static_name(key).map(Cow::Borrowed),
        Tool::Eslint => ast_utils::get_static_key_name(key),
    }
}

/// True if both keys have the same static name or, if neither name is static, the same tokens.
fn are_equal_keys<'a>(file: &'a File<'a>, left: Key<'a>, right: Key<'a>) -> bool {
    if let (KeyKind::Private(left), KeyKind::Private(right)) = (left.kind(), right.kind()) {
        return left == right;
    }
    let tool = file.language().tool();
    let span = |key: Key<'a>| match key.kind() {
        KeyKind::Computed(e) if tool == Tool::Oxlint => get_inner_expression(e).span(),
        _ => key.inner_span(file),
    };
    match (static_name(left, tool), static_name(right, tool)) {
        (Some(left), Some(right)) => left == right,
        (None, None) => ast_utils::equal_tokens(file, span(left), span(right)),
        _ => false,
    }
}

/// `PropertyKey::static_name`
fn oxlint_static_name(key: Key<'_>) -> Option<&[u8]> {
    utils::oxlint::property_key_name(key).filter(|_| !key.is_private())
}

/// oxlint's extra conditions on a property descriptor, beyond [`ast_utils::is_property_descriptor`]: neither it nor its
/// containing object is parenthesized, and the method isn't accessed with brackets.
fn is_plain_descriptor(e: Expr<'_>) -> bool {
    let argument = match e.parent() {
        Node::Prop(prop) => prop.parent().as_expr(),
        _ => Some(e),
    };
    !e.is_parenthesized()
        && argument.is_some_and(|argument| {
            let call = argument.parent().as_expr().and_then(Expr::as_call);
            !argument.is_parenthesized() && call.is_some_and(|call| call.callee().tag() == ExprTag::Dot)
        })
}

impl AccessorPairs {
    /// `func` is one of `accessors`, which holds every accessor of the object literal, class or type that could pair
    /// with it.
    fn check<'a>(
        &self,
        func: Func<'a>,
        list: (Members, usize),
        accessors: &mut dyn Iterator<Item = Accessor<'a>>,
        missing_getter: &'static Message,
        missing_setter: &'static Message,
        cx: &mut Cx<'a, Self>,
    ) {
        let tool = cx.language().tool();
        let accessors = cx.state.candidates(list, key_of(func), accessors, |it| it.key, |it| static_name(it, tool));
        let Some((i, &accessor)) = accessors.iter().enumerate().find(|(_, it)| it.func == func) else {
            return;
        };
        let is_paired = |other: &Accessor<'a>| {
            other.kind != accessor.kind && are_equal_keys(cx.file(), other.key, accessor.key)
        };
        let is_same = |other: &Accessor<'a>| {
            other.kind == accessor.kind && are_equal_keys(cx.file(), other.key, accessor.key)
        };
        // If a static name has several getters or setters, oxlint only looks at the last one.
        let uses_last_only = tool == Tool::Oxlint && accessor.key.name().is_some();
        if accessors.iter().any(is_paired) || uses_last_only && accessors.iter().skip(i + 1).any(is_same) {
            return;
        }
        let message = match accessor.kind {
            AccessorKind::Getter => missing_setter,
            AccessorKind::Setter => missing_getter,
        };
        // oxlint reports at the key.
        let report_span = match tool {
            Tool::Oxlint => utils::oxlint::property_key_span(accessor.key, cx.file()),
            Tool::Eslint => ast_utils::get_function_head_loc(accessor.func),
        };
        cx.report(report_span, message)
            .data("name", ast_utils::get_function_name_with_kind(accessor.func));
    }

    fn check_type<'a>(&self, func: Func<'a>, owner: Span, members: List<'a, Member<'a>>, cx: &mut Cx<'a, Self>) {
        self.check(
            func,
            (Members::OfType(owner), members.len()),
            &mut members.iter().filter_map(Accessor::from_member),
            MISSING_GETTER_IN_TYPE,
            MISSING_SETTER_IN_TYPE,
            cx,
        );
    }

    /// True if an object literal in the file could be a property descriptor that gets reported.
    fn may_have_descriptors(&self, file: &File) -> bool {
        (self.set_without_get && file.mentions("set")
            || self.get_without_set && !file.language().is_oxlint() && file.mentions("get"))
            && (file.mentions("defineProperty") && file.mentions_any(&["Object", "Reflect"])
                || file.mentions("Object") && file.mentions_any(&["create", "defineProperties"]))
    }
}

impl Rule for AccessorPairs {
    const META: Meta = Meta::eslint("accessor-pairs", Kind::Suggestion);
    const ON: On = On::new().exprs(&[ExprTag::Object]).funcs();
    type State<'a> = ByName<Accessor<'a>>;

    fn new(options: &Options) -> Self {
        let options = options.object(0);
        AccessorPairs {
            get_without_set: options.bool_or("getWithoutSet", false),
            set_without_get: options.bool_or("setWithoutGet", true),
            enforce_for_class_members: options.bool_or("enforceForClassMembers", true),
            enforce_for_ts_types: options.bool_or("enforceForTSTypes", false),
        }
    }

    fn narrow<'a>(&self, file: &'a File<'a>) -> On {
        match self.may_have_descriptors(file) {
            true => On::new().funcs().exprs(&[ExprTag::Object]),
            false => On::new().funcs(),
        }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<Self::State<'a>> {
        if !self.get_without_set && !self.set_without_get {
            return None;
        }
        Some(ByName::default())
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(props) = e.as_object() else {
            return;
        };
        let (mut has_getter, mut has_setter, mut key_of_setter) = (false, false, None);
        let is_oxlint = cx.language().is_oxlint();
        for prop in props {
            // oxlint only compares the name, however the key is written and whatever kind of property it is.
            let name = match (prop.key().map(Key::kind), prop.kind()) {
                _ if is_oxlint => prop.key().and_then(oxlint_static_name),
                (Some(KeyKind::Ident(name)), PropKind::Init | PropKind::Shorthand | PropKind::Method) => Some(name.bytes()),
                _ => None,
            };
            has_getter |= name == Some(b"get");
            if name == Some(b"set") {
                (has_setter, key_of_setter) = (true, prop.key());
            }
        }
        let message = match (has_getter, has_setter) {
            (false, true) if self.set_without_get => MISSING_GETTER_IN_PROPERTY_DESCRIPTOR,
            // oxlint doesn't report a descriptor's missing setter.
            (true, false) if self.get_without_set && !is_oxlint => MISSING_SETTER_IN_PROPERTY_DESCRIPTOR,
            _ => return,
        };
        if ast_utils::is_property_descriptor(e) && (!is_oxlint || is_plain_descriptor(e)) {
            // oxlint reports at the `set`.
            let report_span = match key_of_setter.filter(|_| is_oxlint) {
                Some(key) => key.inner_span(cx.file()),
                None => e.span(),
            };
            cx.report(report_span, message);
        }
    }

    #[inline]
    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        let is_checked = match func.kind() {
            FnKind::Getter => self.get_without_set,
            FnKind::Setter => self.set_without_get,
            _ => false,
        };
        if is_checked {
            self.check_accessor(func, cx);
        }
    }
}

impl AccessorPairs {
    #[inline(never)]
    fn check_accessor<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        match func.owner() {
            Node::Expr(e) => {
                if let Node::Prop(prop) = e.parent()
                    && let Node::Expr(object) = prop.parent()
                    && let Some(props) = object.as_object()
                {
                    self.check(
                        func,
                        (Members::OfObject(object.span()), props.len()),
                        &mut props.iter().filter_map(Accessor::from_prop),
                        MISSING_GETTER_IN_OBJECT_LITERAL,
                        MISSING_SETTER_IN_OBJECT_LITERAL,
                        cx,
                    );
                }
            }
            Node::Member(member) => match member.parent() {
                Node::Class(class) if self.enforce_for_class_members => {
                    let is_static = member.is_static();
                    // An abstract accessor isn't a `MethodDefinition`, except in oxlint.
                    let is_oxlint = cx.language().is_oxlint();
                    let methods = class.members().iter().filter(move |member| {
                        member.is_static() == is_static && (is_oxlint || !member.flags().contains(Flags::ABSTRACT))
                    });
                    self.check(
                        func,
                        (Members::beside(member, class), class.members().len()),
                        &mut methods.filter_map(Accessor::from_member),
                        MISSING_GETTER_IN_CLASS,
                        MISSING_SETTER_IN_CLASS,
                        cx,
                    );
                }
                Node::Type(ty) if self.enforce_for_ts_types => {
                    if let TypeKind::Object(members) = ty.kind() {
                        self.check_type(func, ty.span(), members, cx);
                    }
                }
                Node::Stmt(statement) if self.enforce_for_ts_types => {
                    if let Some(interface) = statement.as_interface() {
                        self.check_type(func, statement.span(), interface.members(), cx);
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
}
