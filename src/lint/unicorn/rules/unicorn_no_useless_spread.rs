use bun_lint_oxlint::ast_util::{
    get_inner_expression, get_inner_expression_unless_chain, get_member_expr, is_method_call, is_new_expression,
    static_property_name,
};
use bun_lint_oxlint::codegen::Codegen;
use crate::unicorn::TYPED_ARRAYS;
use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint::utils::visible::is_visibly_array;
use bun_lint::types::IdSet;
use smallvec::{SmallVec, smallvec};

/// Disallow unnecessary spread.
pub struct NoUselessSpread;

const USELESS_SPREAD: &Message = &Message::new("", "Using a spread operator here creates a new {{noun}} unnecessarily.");
const ITERABLE_TO_ARRAY: &Message = &Message::new(
    "",
    "`{{ctor_name}}` accepts an iterable, so it's unnecessary to convert the iterable to an array.",
);

impl Rule for NoUselessSpread {
    const META: Meta = Meta::oxlint(Plugin::Unicorn, "no-useless-spread", Kind::Problem).fixable(Fixable::Code);
    const ON: On = On::new().exprs(&[ExprTag::Spread]).props();
    /// The array literals already known to have an element that isn't `...[..]`.
    type State<'a> = IdSet<Expr<'a>>;

    fn new(_: &Options) -> Self {
        NoUselessSpread
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<IdSet<Expr<'a>>> {
        Some(IdSet::new())
    }

    fn expr<'a>(&self, spread: Expr<'a>, cx: &mut Cx<'a, Self>) {
        if let (Some(argument), Node::Expr(list)) = (spread.operand(), spread.parent())
            && spread.jsx_container_span().is_none()
        {
            check(Spread { start: spread.span().start, argument, list }, cx);
        }
    }

    #[inline]
    fn prop<'a>(&self, prop: Prop<'a>, cx: &mut Cx<'a, Self>) {
        if prop.kind() == PropKind::Spread
            && !prop.is_jsx_attribute()
            && let (Some(argument), Node::Expr(list)) = (prop.value(), prop.parent())
        {
            check(Spread { start: prop.span().start, argument, list }, cx);
        }
    }
}

/// `...argument` in `list`, which is an array, an object, a call or a `new`.
#[derive(Copy, Clone)]
struct Spread<'a> {
    start: u32,
    argument: Expr<'a>,
    list: Expr<'a>,
}

impl<'a> Spread<'a> {
    /// The `...`.
    fn dots(self) -> Span {
        Span::new(self.start, self.start + 3)
    }

    fn span(self) -> Span {
        Span::new(self.start, self.argument.outer_span().end)
    }

    fn argument_text(self) -> &'a [u8] {
        self.argument.file().slice(self.argument.outer_span())
    }
}

/// Returns `fix` unless it drops a comment. The printer doesn't emit comments, and the text between the brackets and
/// the elements is removed too.
fn keeping_comments(fixer: Fixer, fix: Fix) -> Option<Fix> {
    fixer.keeps_comments(&fix).then_some(fix)
}

/// True if `...literal` in `list` is reported regardless of `list`'s other elements.
fn is_useless_spread_in_list(literal: ExprTag, list: ExprTag) -> bool {
    match literal {
        ExprTag::Object => list == ExprTag::Object,
        ExprTag::Array => matches!(list, ExprTag::Array | ExprTag::Call | ExprTag::New),
        _ => false,
    }
}

#[inline(never)]
fn check<'a>(spread: Spread<'a>, cx: &mut Cx<'a, NoUselessSpread>) {
    let Spread { argument, list, .. } = spread;
    if is_useless_spread_in_list(argument.tag(), list.tag()) {
        if !list.is_assignment_target() {
            check_useless_spread_in_list(spread, cx);
        }
        return;
    }
    // The rest only applies to `[...argument]` and `{...argument}`.
    let literal = match list.kind() {
        ExprKind::Array(elements) if elements.len() == 1 => LiteralKind::Array,
        ExprKind::Object(properties) if properties.len() == 1 => LiteralKind::Object,
        _ => return,
    };
    let outer_list = match list.parent() {
        Node::Expr(outer) if outer.tag() == ExprTag::Spread && outer.jsx_container_span().is_none() => outer.parent(),
        Node::Prop(outer) if outer.kind() == PropKind::Spread && !outer.is_jsx_attribute() => outer.parent(),
        _ => Node::File(cx.file()),
    };
    // Then it's reported as `...list` instead.
    if matches!(outer_list, Node::Expr(outer_list) if is_useless_spread_in_list(list.tag(), outer_list.tag())) {
        return;
    }
    if !(literal == LiteralKind::Array && check_useless_iterable_to_array(spread, cx)) {
        check_useless_clone(spread, literal, cx);
    }
}

fn check_useless_spread_in_list<'a>(spread: Spread<'a>, cx: &mut Cx<'a, NoUselessSpread>) {
    let Spread { argument, list, .. } = spread;
    let noun = if argument.tag() == ExprTag::Object { "object" } else { "array" };
    let help = match list.tag() {
        ExprTag::Object | ExprTag::Array => "Consider removing the spread operator.",
        _ => "Pass arguments directly instead of spreading an array.",
    };
    let report = cx.report(spread.dots(), USELESS_SPREAD).data("noun", noun).help(help);
    let is_mixed = cx.state.contains(list);
    match (argument.kind(), list.kind()) {
        (ExprKind::Object(inner), ExprKind::Object(outer)) => report.fix_where_safe(|| has_only_values(inner), |fixer| {
            let mut properties: SmallVec<[Prop; 8]> = SmallVec::new();
            for property in outer {
                match property.value() == Some(argument) {
                    true => properties.extend(inner),
                    false => properties.push(property),
                }
            }
            let mut codegen = Codegen::default();
            codegen.code.push(b'(');
            codegen.print_object_expression(&properties);
            codegen.code.push(b')');
            keeping_comments(fixer, fixer.replace(list, codegen.code))
        }),
        (ExprKind::Array(_), ExprKind::Array(outer)) if outer.len() == 1 => {
            report.fix_where_safe(|| !has_holes(argument), |fixer| keeping_comments(fixer, fixer.replace(list, argument.text())))
        }
        (ExprKind::Array(_), ExprKind::Array(outer)) => report.fix_where_safe(|| is_mixed || !outer.iter().filter_map(Expr::operand).any(has_holes), |fixer| {
            if is_mixed {
                return None;
            }
            let Some(elements) = elements_of_spread_arrays(outer) else {
                cx.state.insert(list);
                return None;
            };
            let mut codegen = Codegen::default();
            codegen.code.push(b'[');
            for (i, element) in elements.iter().enumerate() {
                let is_last = i + 1 == elements.len();
                match element.is_missing() {
                    true if is_last => codegen.code.push(b','),
                    true => {}
                    false => codegen.print_expression(*element),
                }
                if !is_last {
                    codegen.code.extend_from_slice(b", ");
                }
            }
            codegen.code.push(b']');
            keeping_comments(fixer, fixer.replace(list, codegen.code))
        }),
        (ExprKind::Array(elements), _) => report.fix_where_safe(|| !has_holes(argument) && !leaves_lone_comma(spread), |fixer| {
            let (file, brackets) = (fixer.file(), argument.span());
            // A hole's position is its comma.
            let elements = elements.first().zip(elements.last()).map(|(first, last)| {
                let start = match first.is_missing() {
                    true => skip_trivia(file.text(), brackets.start + 1),
                    false => first.outer_span().start,
                };
                let end = match last.is_missing() {
                    true => file.end_of_token_before(brackets.end.saturating_sub(1)),
                    false => last.outer_span().end,
                };
                Span::new(start, end)
            });
            keeping_comments(fixer, fixer.replace(spread.span(), elements.map_or(&b""[..], |it| file.slice(it))))
        }),
        _ => report,
    };
}

/// `...` copies a getter's value, and doesn't copy what `__proto__: a` sets.
fn has_only_values<'a>(properties: List<'a, Prop<'a>>) -> bool {
    !properties.iter().any(|it| {
        matches!(it.kind(), PropKind::Getter | PropKind::Setter)
            || it.kind() == PropKind::Init && it.key().is_some_and(|key| !key.is_computed() && key.is("__proto__"))
    })
}

/// `[a, , b]`. `...` turns each hole into `undefined`.
fn has_holes(array: Expr) -> bool {
    array.as_array().is_some_and(|it| it.iter().any(Expr::is_missing))
}

/// True if `spread` is `...[]` with a comma next to it.
fn leaves_lone_comma(spread: Spread) -> bool {
    let arguments = spread.list.as_call().or_else(|| spread.list.as_new()).map_or(0, |it| it.args().len());
    let text = spread.list.file().text();
    let next = skip_trivia(text, spread.span().end);
    spread.argument.as_array().is_some_and(|it| it.is_empty())
        && (arguments > 1 || text.get(next as usize) != Some(&b')'))
}

/// The arrays' elements, if every element of `list` is `...[..]`.
fn elements_of_spread_arrays<'a>(list: List<'a, Expr<'a>>) -> Option<Vec<Expr<'a>>> {
    let mut all = Vec::new();
    for spread in list {
        let ExprKind::Spread(array) = spread.kind() else {
            return None;
        };
        let ExprKind::Array(elements) = array.kind() else {
            return None;
        };
        if array.is_parenthesized() {
            return None;
        }
        all.extend(elements);
    }
    Some(all)
}

/// `spread` is the only element of an array.
fn check_useless_iterable_to_array<'a>(spread: Spread<'a>, cx: &Cx<'a, NoUselessSpread>) -> bool {
    let array = spread.list;
    let parent = match array.parent() {
        Node::Stmt(parent) => {
            let is_iterated = matches!(parent.kind(), StmtKind::ForOf { expr, .. } if expr == array);
            if is_iterated {
                cx.report(spread.dots(), USELESS_SPREAD)
                    .data("noun", "array")
                    .help("`for…of` can iterate over iterable, it's unnecessary to convert to an array.");
            }
            return is_iterated;
        }
        Node::Expr(parent) => parent,
        _ => return false,
    };
    match parent.kind() {
        ExprKind::Yield { star: true, .. } if !array.is_parenthesized() => {
            cx.report(spread.dots(), USELESS_SPREAD).data("noun", "array").help(
                "`yield*` can delegate to another iterable, so it's unnecessary to convert the iterable to an array.",
            );
            true
        }
        ExprKind::New(new) if new.args().first() == Some(array) => {
            let accepts_iterable = is_new_expression(new, &["Map", "WeakMap", "Set", "WeakSet"], Some(1), Some(1))
                || is_new_expression(new, &TYPED_ARRAYS, Some(1), None);
            if accepts_iterable && let Some(ctor_name) = new.callee().as_ident() {
                cx.report(spread.dots(), ITERABLE_TO_ARRAY)
                    .data("ctor_name", ctor_name)
                    .fix(|fixer| keeping_comments(fixer, fixer.replace(array.outer_span(), spread.argument_text())));
            }
            accepts_iterable
        }
        ExprKind::Call(call) if call.args().first() == Some(array) => {
            let accepts_iterable =
                is_method_call(call, Some(&["Promise"]), Some(&["all", "allSettled", "any", "race"]), Some(1), Some(1))
                    || is_array_from(call)
                    || is_method_call(call, Some(&["Object"]), Some(&["fromEntries"]), Some(1), Some(1));
            if accepts_iterable && let Some(method_name) = get_method_name(call) {
                cx.report(spread.dots(), ITERABLE_TO_ARRAY)
                    .data("ctor_name", method_name)
                    .fix(|fixer| keeping_comments(fixer, fixer.replace(array, spread.argument_text())));
            }
            accepts_iterable
        }
        _ => false,
    }
}

fn get_method_name(call: Call) -> Option<Vec<u8>> {
    let callee = get_member_expr(call.callee())?;
    let object = callee.object().filter(|it| !it.is_parenthesized()).and_then(Expr::as_ident);
    Some([object.map_or(&b"unknown"[..], Name::bytes), b".", static_property_name(callee)?.bytes()].concat())
}

/// The source text of what `target` calls or awaits, without `target`'s own parentheses. `None` if it's too long.
fn diagnostic_name(target: Expr<'_>) -> Option<&[u8]> {
    let (mut at, mut span) = (target, target.span());
    // Parentheses and a whole optional chain are nodes in oxlint.
    while !at.is_chain_root() && span == at.span() {
        at = match at.kind() {
            ExprKind::Call(call) => call.callee(),
            ExprKind::Await(argument) => argument,
            ExprKind::Binary { op: BinOp::Comma, .. } => {
                span = Span::new(span.start.saturating_sub(1), span.end + 1);
                break;
            }
            _ => break,
        };
        span = at.outer_span();
    }
    let snippet = target.file().slice(span);
    (snippet.len() <= 50 && !strings::contains_char(snippet, b'\n')).then_some(snippet)
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum LiteralKind {
    Array,
    Object,
}

/// `spread` is the only element of an array or an object.
fn check_useless_clone<'a>(spread: Spread<'a>, literal: LiteralKind, cx: &Cx<'a, NoUselessSpread>) {
    let target = get_inner_expression(spread.argument);
    let (wanted, noun) = match literal {
        LiteralKind::Array => (ValueHint::NewArray, "array"),
        LiteralKind::Object => (ValueHint::NewObject, "object"),
    };
    if matches!(target.tag(), ExprTag::Array | ExprTag::Object)
        || const_eval(spread.argument) != wanted
        || spread.list.is_assignment_target()
    {
        return;
    }
    let help = || {
        let name = diagnostic_name(target).map(|it| format!("`{}`", bstr::BStr::new(it)));
        let name = name.as_deref().unwrap_or("This expression");
        format!(
            "{name} returns a new {noun}. Spreading it into an {noun} expression to create a new {noun} is redundant."
        )
    };
    cx.report(spread.dots(), USELESS_SPREAD).data("noun", noun).help_with(help).fix_where_safe(|| is_certainly_new(target), |fixer| {
        // `[...new Array(1)]` has no holes.
        let has_holes = matches!(target.kind(), ExprKind::New(new)
            if new.args().len() == 1 && get_inner_expression(new.callee()).is_ident("Array"));
        let suffix: &[u8] = if has_holes { b".fill()" } else { b"" };
        keeping_comments(fixer, fixer.replace(spread.list, [spread.argument_text(), suffix].concat()))
    });
}

/// False if `target`'s value might not be a new plain array or object.
fn is_certainly_new(target: Expr) -> bool {
    let mut pending: SmallVec<[Expr; 4]> = smallvec![target];
    while let Some(e) = pending.pop() {
        let is_new = match get_inner_expression(e).kind() {
            ExprKind::Await(value) | ExprKind::Binary { op: BinOp::Comma, right: value, .. } => {
                pending.push(value);
                true
            }
            ExprKind::Cond { yes, no, .. } => {
                pending.extend([yes, no]);
                true
            }
            ExprKind::New(new) => match new.args().first() {
                // With any other argument, `new Array(a)` can have one element, which `fill()` replaces.
                Some(only) if new.args().len() == 1 && get_inner_expression(new.callee()).is_ident("Array") => {
                    // `[...(a ? new Array(2) : [])]` gets no `fill()`.
                    only.tag() == ExprTag::Number && e == target
                }
                Some(_) => !get_inner_expression(new.callee()).is_ident("Object"),
                None => true,
            },
            ExprKind::Call(call) => {
                let object = get_member_expr(call.callee()).and_then(Expr::object).map(get_inner_expression);
                let is_promise = object.is_some_and(|it| it.is_ident("Promise"));
                let is_from_entries = || is_method_call(call, Some(&["Object"]), Some(&["fromEntries"]), None, None);
                is_promise || is_from_entries() || is_array(get_inner_expression(e))
            }
            _ => true,
        };
        if !is_new {
            return false;
        }
    }
    true
}

/// True if `e` is certainly an array. A string also has `concat` and `slice`, and an iterator and a typed array have `map`.
fn is_array(e: Expr) -> bool {
    let mut at = e;
    loop {
        let Some(call) = get_inner_expression(at).as_call() else {
            return is_visibly_array(at);
        };
        let member = get_member_expr(call.callee());
        let Some((object, name)) = member.and_then(|it| it.object().zip(static_property_name(it))) else {
            return is_visibly_array(at);
        };
        match name.bytes() {
            b"flat" | b"splice" | b"split" | b"toSpliced" => return true,
            b"keys" | b"values" | b"entries" => return get_inner_expression(object).is_ident("Object"),
            b"concat" | b"filter" | b"flatMap" | b"map" | b"slice" | b"toReversed" | b"toSorted" | b"with" => at = object,
            _ => return is_visibly_array(at),
        }
    }
}

#[derive(Copy, Clone, PartialEq, Eq)]
enum ValueHint {
    NewObject,
    NewArray,
    /// `[...it]` doesn't copy it but converts it to an array.
    NewTypedArray,
    /// An iterable that isn't an array.
    NewIterable,
    /// A promise of a new array.
    Promise,
    Unknown,
}

/// What's known about `e`'s value. For `a ? b : c`, what's known about both `b` and `c`.
fn const_eval(e: Expr) -> ValueHint {
    let mut pending: SmallVec<[Expr; 4]> = smallvec![e];
    let mut known = None;
    while let Some(e) = pending.pop() {
        let hint = match const_eval_unless_conditional(e) {
            Ok(hint) => hint,
            Err(branches) => {
                pending.extend(branches);
                continue;
            }
        };
        match known {
            None => known = Some(hint),
            // Two promises give `Unknown`.
            Some(known) if known == hint && hint != ValueHint::Promise => {}
            Some(_) => return ValueHint::Unknown,
        }
    }
    known.unwrap_or(ValueHint::Unknown)
}

/// `Err` holds the `b` and `c` of an `a ? b : c`.
fn const_eval_unless_conditional(e: Expr<'_>) -> Result<ValueHint, [Expr<'_>; 2]> {
    let (mut at, mut is_awaited) = (e, false);
    loop {
        let Some(inner) = get_inner_expression_unless_chain(at) else {
            return Ok(ValueHint::Unknown);
        };
        let hint = match inner.kind() {
            ExprKind::Await(argument) => {
                (at, is_awaited) = (argument, true);
                continue;
            }
            ExprKind::Binary { op: BinOp::Comma, right, .. } => {
                at = right;
                continue;
            }
            ExprKind::Call(call) if is_array_reduce(call) => {
                let Some(initial_value) = call.args().get(1) else {
                    return Ok(ValueHint::Unknown);
                };
                let spread = initial_value.operand().filter(|_| initial_value.tag() == ExprTag::Spread);
                at = spread.unwrap_or(initial_value);
                continue;
            }
            ExprKind::Cond { yes, no, .. } => return Err([yes, no]),
            ExprKind::Array(_) => ValueHint::NewArray,
            ExprKind::Object(_) => ValueHint::NewObject,
            ExprKind::Call(call) => const_eval_call(call),
            ExprKind::New(new) => const_eval_new(new),
            _ => ValueHint::Unknown,
        };
        return Ok(if is_awaited && hint == ValueHint::Promise { ValueHint::NewArray } else { hint });
    }
}

fn const_eval_new(new: Call) -> ValueHint {
    if is_new_expression(new, &["Array"], None, None) {
        ValueHint::NewArray
    } else if is_new_expression(new, &TYPED_ARRAYS, Some(1), None) {
        ValueHint::NewTypedArray
    } else if is_new_expression(new, &["Map", "WeakMap", "Set", "WeakSet"], None, Some(1)) {
        ValueHint::NewIterable
    } else if is_new_expression(new, &["Object"], None, None) {
        ValueHint::NewObject
    } else {
        ValueHint::Unknown
    }
}

fn const_eval_call(call: Call) -> ValueHint {
    let is_typed_array_from = is_method_call(call, Some(&TYPED_ARRAYS), Some(&["from"]), Some(1), Some(1));
    if is_typed_array_from || is_typed_array_method(call) {
        ValueHint::NewTypedArray
    } else if returns_new_array(call) {
        ValueHint::NewArray
    } else if is_method_call(call, Some(&["Promise"]), Some(&["all", "allSettled"]), Some(1), Some(1)) {
        ValueHint::Promise
    } else if is_method_call(call, Some(&["Object"]), Some(&["fromEntries", "create"]), Some(1), Some(1)) {
        ValueHint::NewObject
    } else {
        ValueHint::Unknown
    }
}

/// `a.map(..)` and the like, which return a new array when called on an array.
fn is_functional_array_method(call: Call) -> bool {
    const FUNCTIONAL_ARRAY_METHODS: [&str; 12] = [
        "concat",
        "copyWithin",
        "filter",
        "flat",
        "flatMap",
        "map",
        "slice",
        "splice",
        "toReversed",
        "toSorted",
        "toSpliced",
        "with",
    ];
    is_method_call(call, None, Some(&FUNCTIONAL_ARRAY_METHODS), None, None)
}

/// Such a method called on a typed array, which returns a new typed array.
fn is_typed_array_method(mut call: Call) -> bool {
    loop {
        let object = get_member_expr(call.callee()).and_then(Expr::object);
        let Some(object) = object.filter(|_| is_functional_array_method(call)) else {
            return false;
        };
        // Loop instead of recursing, because a chain of such calls can be arbitrarily long.
        match get_inner_expression_unless_chain(object).and_then(Expr::as_call) {
            Some(inner) if is_functional_array_method(inner) => call = inner,
            _ => {
                return bun_core::StackCheck::init().is_safe_to_recurse() && const_eval(object) == ValueHint::NewTypedArray;
            }
        }
    }
}

fn returns_new_array(call: Call) -> bool {
    is_method_call(call, None, Some(&["split"]), None, None)
        || is_method_call(call, Some(&["Array"]), Some(&["from", "of"]), None, None)
        || is_functional_array_method(call)
        || is_method_call(call, Some(&["Object"]), Some(&["keys", "values", "entries"]), None, None)
}

/// `Array.from(x)`, `Int8Array.from(x)`
fn is_array_from(call: Call) -> bool {
    is_method_call(call, Some(&["Array"]), Some(&["from"]), Some(1), Some(1))
        || is_method_call(call, Some(&TYPED_ARRAYS), Some(&["from"]), Some(1), Some(1))
}

/// `a.reduce(f, initial_value)`
fn is_array_reduce(call: Call) -> bool {
    is_method_call(call, None, Some(&["reduce"]), Some(2), Some(2))
}
