use bun_lint::prelude::*;
use bun_lint::utils::oxlint::{FunctionParent, member_key_name};

/// Disallow empty functions.
pub struct NoEmptyFunction {
    allow: Allow,
}

const UNEXPECTED: &Message = &Message::new("unexpected", "Unexpected empty {{name}}.");
const SUGGEST_COMMENT: &Message =
    &Message::new("suggestComment", "Add comment inside empty {{name}}.");

const FUNCTIONS: u16 = 1 << 0;
const ARROW_FUNCTIONS: u16 = 1 << 1;
const GENERATOR_FUNCTIONS: u16 = 1 << 2;
const METHODS: u16 = 1 << 3;
const GENERATOR_METHODS: u16 = 1 << 4;
const GETTERS: u16 = 1 << 5;
const SETTERS: u16 = 1 << 6;
const CONSTRUCTORS: u16 = 1 << 7;
const ASYNC_FUNCTIONS: u16 = 1 << 8;
const ASYNC_METHODS: u16 = 1 << 9;
const PRIVATE_CONSTRUCTORS: u16 = 1 << 10;
const PROTECTED_CONSTRUCTORS: u16 = 1 << 11;
const DECORATED_FUNCTIONS: u16 = 1 << 12;
const OVERRIDE_METHODS: u16 = 1 << 13;
/// Not an option. typescript-eslint also looks at a constructor's decorators and `override`.
const CONSTRUCTORS_AS_METHODS: u16 = 1 << 14;

/// The option `allow`: the kinds of functions that may be empty.
#[derive(Copy, Clone)]
pub struct Allow(u16);

impl Allow {
    /// typescript-eslint spells two of them with a hyphen. The other alternative names are oxlint's, and no schema
    /// allows them.
    pub fn new(options: &Options) -> Allow {
        let allowed = options.object(0).strings("allow").into_iter();
        Allow(allowed.fold(0, |all, kind| {
            all | match kind {
                "functions" | "function" => FUNCTIONS,
                "arrowFunctions" | "arrow-functions" => ARROW_FUNCTIONS,
                "generatorFunctions" | "generator-functions" => GENERATOR_FUNCTIONS,
                "methods" | "method" => METHODS,
                "generatorMethods" | "generator-methods" => GENERATOR_METHODS,
                "getters" | "getter" => GETTERS,
                "setters" | "setter" => SETTERS,
                "constructors" | "constructor" => CONSTRUCTORS,
                "asyncFunctions" | "async-functions" => ASYNC_FUNCTIONS,
                "asyncMethods" | "async-methods" => ASYNC_METHODS,
                "privateConstructors" | "private-constructors" => PRIVATE_CONSTRUCTORS,
                "protectedConstructors" | "protected-constructors" => PROTECTED_CONSTRUCTORS,
                "decoratedFunctions" | "decorated-functions" => DECORATED_FUNCTIONS,
                "overrideMethods" | "override-methods" => OVERRIDE_METHODS,
                _ => 0,
            }
        }))
    }

    pub fn for_typescript_eslint(options: &Options) -> Allow {
        Allow(Allow::new(options).0 | CONSTRUCTORS_AS_METHODS)
    }

    #[inline]
    fn includes(self, kind: u16) -> bool {
        self.0 & kind != 0
    }
}

/// Returns `func`'s ESLint `parent` if that's a `MethodDefinition`, so `func` is its function or its computed key.
fn method_definition_of(func: Func<'_>) -> Option<Member<'_>> {
    let member = match func.owner() {
        Node::Member(member) => member,
        Node::Expr(e) => match e.parent() {
            Node::Member(member) if matches!(member.key().map(Key::kind), Some(KeyKind::Computed(key)) if key == e) => {
                member
            }
            _ => return None,
        },
        _ => return None,
    };
    let is_method_definition = member.func().is_some()
        && !member.is_signature()
        && !member.flags().contains(Flags::ABSTRACT);
    is_method_definition.then_some(member)
}

/// Same for a `Property`, where `func` can also be the value.
fn property_of(func: Func<'_>) -> Option<Prop<'_>> {
    match func.owner().parent() {
        Node::Prop(prop) => Some(prop),
        _ => None,
    }
}

enum Callable {
    Function,
    Method,
}

/// `None` for something that isn't a function in ESLint.
fn get_kind(func: Func) -> Option<u16> {
    let callable = match func.kind() {
        // An interface accessor with a body, which is an error.
        _ if matches!(func.owner(), Node::Member(member) if member.is_signature()) => return None,
        FnKind::Arrow => return Some(ARROW_FUNCTIONS),
        FnKind::Decl => Callable::Function,
        FnKind::Expr | FnKind::Method | FnKind::Getter | FnKind::Setter | FnKind::Constructor => {
            match (
                method_definition_of(func),
                property_of(func).map(Prop::kind),
            ) {
                (Some(member), _) if member.is_constructor() => return Some(CONSTRUCTORS),
                (Some(member), _) => match member.kind() {
                    MemberKind::Getter => return Some(GETTERS),
                    MemberKind::Setter => return Some(SETTERS),
                    _ => Callable::Method,
                },
                (None, Some(PropKind::Getter)) => return Some(GETTERS),
                (None, Some(PropKind::Setter)) => return Some(SETTERS),
                (None, Some(PropKind::Method)) => Callable::Method,
                (None, _) => Callable::Function,
            }
        }
        _ => return None,
    };
    Some(match (callable, func.is_generator(), func.is_async()) {
        (Callable::Method, true, _) => GENERATOR_METHODS,
        (Callable::Method, false, true) => ASYNC_METHODS,
        (Callable::Method, false, false) => METHODS,
        (Callable::Function, true, _) => GENERATOR_FUNCTIONS,
        (Callable::Function, false, true) => ASYNC_FUNCTIONS,
        (Callable::Function, false, false) => FUNCTIONS,
    })
}

fn is_allowed_empty_function(func: Func, kind: u16, allow: Allow) -> bool {
    if allow.includes(kind) {
        return true;
    }
    let Some(member) = method_definition_of(func).filter(|_| kind != ARROW_FUNCTIONS) else {
        return false;
    };
    let flags = member.flags();
    if kind == CONSTRUCTORS {
        if flags.contains(Flags::PRIVATE) && allow.includes(PRIVATE_CONSTRUCTORS)
            || flags.contains(Flags::PROTECTED) && allow.includes(PROTECTED_CONSTRUCTORS)
            || func.params().iter().any(Param::is_parameter_property)
        {
            return true;
        }
        if !allow.includes(CONSTRUCTORS_AS_METHODS) {
            return false;
        }
    }
    allow.includes(DECORATED_FUNCTIONS) && member.decorators().next().is_some()
        || allow.includes(OVERRIDE_METHODS) && flags.contains(Flags::OVERRIDE)
}

/// The part of oxlint's `get_function_name_and_kind` that decides whether the function may be empty. There `methods`
/// covers all methods, `asyncFunctions` also covers arrow functions, `overrideMethods` doesn't cover accessors, and
/// nothing covers `export default function () {}`.
fn is_allowed_by_oxlint(func: Func, allow: Allow) -> bool {
    let (is_async, is_generator) = (func.is_async(), func.is_generator());
    let is_allowed_function = is_async && allow.includes(ASYNC_FUNCTIONS)
        || is_generator && allow.includes(GENERATOR_FUNCTIONS)
        || !is_async && !is_generator && allow.includes(FUNCTIONS);
    let is_allowed_method = is_async && allow.includes(ASYNC_METHODS)
        || is_generator && allow.includes(GENERATOR_METHODS)
        || allow.includes(METHODS);
    let is_decorated = |member: Member| {
        allow.includes(DECORATED_FUNCTIONS) && member.decorators().next().is_some()
    };
    if func.is_arrow() {
        return allow.includes(ARROW_FUNCTIONS)
            || is_async && allow.includes(ASYNC_FUNCTIONS)
            || matches!(FunctionParent::of(func), FunctionParent::PropertyDefinition(member) if is_decorated(member));
    }
    if func.name().is_some() {
        return is_allowed_function;
    }
    match FunctionParent::of(func) {
        FunctionParent::MethodDefinition(member) => {
            let flags = member.flags();
            is_decorated(member)
                || match member.kind() {
                    _ if member.is_constructor() => {
                        allow.includes(CONSTRUCTORS)
                            || func.params().iter().any(Param::is_parameter_property)
                            || flags.contains(Flags::PRIVATE)
                                && allow.includes(PRIVATE_CONSTRUCTORS)
                            || flags.contains(Flags::PROTECTED)
                                && allow.includes(PROTECTED_CONSTRUCTORS)
                    }
                    MemberKind::Getter => allow.includes(GETTERS),
                    MemberKind::Setter => allow.includes(SETTERS),
                    _ => {
                        is_allowed_method
                            || flags.contains(Flags::OVERRIDE) && allow.includes(OVERRIDE_METHODS)
                    }
                }
        }
        FunctionParent::ObjectProperty(prop) => match prop.kind() {
            PropKind::Getter => allow.includes(GETTERS),
            PropKind::Setter => allow.includes(SETTERS),
            PropKind::Method => is_allowed_method,
            _ => is_allowed_function,
        },
        FunctionParent::PropertyDefinition(member) => is_allowed_function || is_decorated(member),
        FunctionParent::VariableDeclarator(_) | FunctionParent::Other => {
            is_allowed_function && func.kind() != FnKind::Decl
        }
    }
}

/// For the `() => {}` of `const f = () => () => {}`, oxlint prints the name `f`.
fn name_of_arrow_that_returns(func: Func<'_>) -> Option<&[u8]> {
    let Node::Expr(e) = func.owner() else {
        return None;
    };
    let mut at = e;
    while !at.is_parenthesized()
        && let Node::Func(outer) = at.parent()
        && outer.is_arrow()
        && let Node::Expr(outer) = outer.owner()
    {
        at = outer;
    }
    if at == e || at.is_parenthesized() {
        return None;
    }
    match at.parent() {
        Node::Member(member) if member.init() == Some(at) && !member.flags().contains(Flags::ACCESSOR) => {
            member_key_name(member)
        }
        Node::VarDecl(declarator) => declarator.pat().as_ident().map(Name::bytes),
        _ => None,
    }
}

/// Returns oxlint's name for the function, and the name it uses in its `help`.
fn name_for_oxlint(func: Func) -> (Vec<u8>, &'static [u8]) {
    const FUNCTION: &[u8] = b"function";
    let (kind, name) = match (func.name(), FunctionParent::of(func)) {
        (Some(name), _) if func.is_async() => (&b"async function"[..], Some(name.bytes())),
        (Some(name), _) if func.is_generator() => (&b"generator function"[..], Some(name.bytes())),
        (Some(name), _) => (FUNCTION, Some(name.bytes())),
        (None, FunctionParent::MethodDefinition(member)) => {
            let kind: &[u8] = match member.kind() {
                _ if member.is_constructor() => b"constructor",
                MemberKind::Getter => b"getter",
                MemberKind::Setter => b"setter",
                _ if member.is_static() => b"static method",
                _ => b"method",
            };
            (kind, member_key_name(member))
        }
        (None, FunctionParent::PropertyDefinition(member)) => (FUNCTION, member_key_name(member)),
        (None, FunctionParent::VariableDeclarator(declarator)) => {
            (FUNCTION, declarator.pat().as_ident().map(Name::bytes))
        }
        (None, FunctionParent::Other) => (FUNCTION, name_of_arrow_that_returns(func)),
        (None, FunctionParent::ObjectProperty(_)) => (FUNCTION, None),
    };
    match name {
        Some(name) => ([kind, b" `", name, b"`"].concat(), kind),
        None => (FUNCTION.to_vec(), kind),
    }
}

/// The whole rule for one function. typescript-eslint's rule of the same name uses it too.
#[inline]
pub fn check<'a, R: Rule>(func: Func<'a>, allow: Allow, cx: &Cx<'a, R>) {
    if func.body_statements().is_some_and(|body| body.is_empty()) {
        check_without_statements(func, allow, cx);
    }
}

#[inline(never)]
fn check_without_statements<'a, R: Rule>(func: Func<'a>, allow: Allow, cx: &Cx<'a, R>) {
    let (Some(kind), Some(body)) = (get_kind(func), func.body_span()) else {
        return;
    };
    let inside = body.shrink(1, 1);
    // There are no statements, so the body can only contain comments and whitespace, of which TypeScript recognizes
    // more kinds.
    let is_allowed = || match cx.language().tool() {
        Tool::Oxlint => is_allowed_by_oxlint(func, allow),
        Tool::Eslint => is_allowed_empty_function(func, kind, allow),
    };
    if cx.slice(inside).iter().any(u8::is_ascii_graphic) || is_allowed() {
        return;
    }
    let name = ast_utils::get_function_name_with_kind(func);
    let report = match cx.language().tool() {
        Tool::Oxlint => {
            let (name, fn_kind) = name_for_oxlint(func);
            let report = cx.report(body, UNEXPECTED).called_with(func);
            report.data("name", name).data("fn_kind", fn_kind)
        }
        Tool::Eslint => cx.report(body, UNEXPECTED).data("name", name.clone()),
    };
    report.suggest_with(SUGGEST_COMMENT, &[("name", &name[..])], |fixer| {
        fixer.replace(inside, " /* empty */ ")
    });
}

impl Rule for NoEmptyFunction {
    const META: Meta = Meta::eslint("no-empty-function", Kind::Suggestion).has_suggestions();
    const ON: On = On::new().funcs();
    no_state!();

    fn new(options: &Options) -> Self {
        NoEmptyFunction {
            allow: Allow::new(options),
        }
    }

    #[inline]
    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        check(func, self.allow, cx);
    }
}
