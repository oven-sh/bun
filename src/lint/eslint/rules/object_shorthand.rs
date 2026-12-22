use bun_core::strings;
use bun_lint::prelude::*;
use bun_lint::tokens::next_token;
use bun_lint::utils::string_utils;

/// Require or disallow method and property shorthand syntax for object literals.
pub struct ObjectShorthand {
    /// `None` for an unknown value, which an oxlint config can have.
    apply: Option<Apply>,
    ignores_constructors: bool,
    methods_ignore_pattern: Option<Regex>,
    avoids_quotes: bool,
    avoids_explicit_return_arrows: bool,
}

/// The first option.
#[derive(Copy, Clone, PartialEq)]
enum Apply {
    Always,
    Methods,
    Properties,
    Never,
    Consistent,
    ConsistentAsNeeded,
}

const EXPECTED_ALL_PROPERTIES_SHORTHANDED: &Message = &Message::new(
    "expectedAllPropertiesShorthanded",
    "Expected shorthand for all properties.",
);
const EXPECTED_LITERAL_METHOD_LONGFORM: &Message = &Message::new(
    "expectedLiteralMethodLongform",
    "Expected longform method syntax for string literal keys.",
);
const EXPECTED_PROPERTY_SHORTHAND: &Message =
    &Message::new("expectedPropertyShorthand", "Expected property shorthand.");
const EXPECTED_PROPERTY_LONGFORM: &Message = &Message::new(
    "expectedPropertyLongform",
    "Expected longform property syntax.",
);
const EXPECTED_METHOD_SHORTHAND: &Message =
    &Message::new("expectedMethodShorthand", "Expected method shorthand.");
const EXPECTED_METHOD_LONGFORM: &Message =
    &Message::new("expectedMethodLongform", "Expected longform method syntax.");
const UNEXPECTED_MIX: &Message = &Message::new(
    "unexpectedMix",
    "Unexpected mix of shorthand and non-shorthand properties.",
);

/// The problem found with a property.
enum Finding<'a> {
    /// `{ x() {} }` should be written as `{ x: function() {} }`
    MethodLongform(&'static Message, Func<'a>),
    /// `{ x }` should be written as `{ x: x }`
    PropertyLongform(Name<'a>),
    /// `{ x: function() {} }` should be written as `{ x() {} }`
    MethodShorthand(Func<'a>),
    /// `{ x: x }` should be written as `{ x }`
    PropertyShorthand(Name<'a>),
}

/// ESLint's `isConstructor`: true if the first character of `name` after any `_`, `$` and digits is a capital letter.
fn is_constructor(name: &[u8]) -> bool {
    let mut rest =
        strings::wtf8_codepoints(name).skip_while(|it| matches!(it.1, 0x5F | 0x24 | 0x30..=0x39));
    let Some((start, first)) = rest.next() else {
        return false;
    };
    let end = rest.next().map_or(name.len(), |it| it.0);
    string_utils::is_letter(first) && name.get(start..end).is_some_and(text::is_upper_case)
}

/// ESLint's `canHaveShorthand`
fn can_have_shorthand(prop: Prop) -> bool {
    !matches!(
        prop.kind(),
        PropKind::Getter | PropKind::Setter | PropKind::Spread
    )
}

/// ESLint's `isStringLiteral(property.key)`
fn is_string_literal_key<'a>(key: Key<'a>, file: &File<'a>) -> bool {
    match key.kind() {
        KeyKind::String(_) => true,
        // A template without substitutions is a `ComputedString` too.
        KeyKind::ComputedString(_) => {
            file.text().get(key.inner_span(file).start as usize) != Some(&b'`')
        }
        KeyKind::Computed(e) => matches!(e.kind(), ExprKind::String(_)),
        _ => false,
    }
}

/// ESLint's `isProtoKey`
fn is_proto_key(key: Key) -> bool {
    !key.is_computed() && key.is("__proto__")
}

/// ESLint's `isRedundant`
fn is_redundant(prop: Prop) -> bool {
    let (Some(key), Some(value)) = (prop.key(), prop.value()) else {
        return false;
    };
    // oxlint doesn't look into parentheses.
    if is_proto_key(key) || value.file().language().is_oxlint() && value.is_parenthesized() {
        return false;
    }
    match value.kind() {
        ExprKind::Fn(func) if func.kind() == FnKind::Expr => func.name().is_none(),
        ExprKind::Ident(name) => {
            ast_utils::get_static_key_name(key).is_some_and(|it| *it == *name.bytes())
        }
        _ => false,
    }
}

/// True if `e`, an identifier named `arguments`, refers to a variable of a non-arrow function or of the global scope.
fn is_arguments_of_function(e: Expr) -> bool {
    let Some(symbol) = e.reference().and_then(Reference::symbol) else {
        return false;
    };
    let scope = symbol.scope();
    match scope.kind() {
        ScopeKind::Global => true,
        ScopeKind::Function => matches!(scope.node(), Node::Func(func) if !func.is_arrow()),
        _ => false,
    }
}

/// True if `arrow` has a `this`, `super`, `new.target` or `arguments` that would mean something else in a method.
fn has_lexical_identifier(arrow: Func) -> bool {
    let mut pending = vec![Node::Func(arrow)];
    while let Some(node) = pending.pop() {
        match node {
            Node::Func(func) => {
                let defines_its_own =
                    func.has_body() && !matches!(func.kind(), FnKind::Arrow | FnKind::StaticBlock);
                if defines_its_own {
                    continue;
                }
            }
            Node::Expr(e) => match e.kind() {
                ExprKind::Super | ExprKind::NewTarget => return true,
                ExprKind::This if !e.is_jsx_tag_name() => return true,
                ExprKind::Ident(name) if name.is("arguments") && is_arguments_of_function(e) => {
                    return true;
                }
                _ => {}
            },
            _ => {}
        }
        node.for_each_child(|child| pending.push(child));
    }
    false
}

/// ESLint's `makeFunctionShorthand`. `func` is the value of `prop`.
fn make_function_shorthand<'a>(fixer: Fixer<'a>, prop: Prop<'a>, func: Func<'a>) -> Option<Fix> {
    let file = fixer.file();
    let (key, value) = (prop.key()?.span(file), prop.value()?.span());
    if file.comments_exist_between(key, value) {
        return None;
    }
    let mut method = Vec::new();
    if func.is_async() {
        method.extend_from_slice(b"async ");
    }
    if func.is_generator() {
        method.push(b'*');
    }
    method.extend_from_slice(file.slice(key));
    match func.arrow_span() {
        None => {
            // `function`, `async function`
            let first = next_token(file.text(), value.start);
            let keyword = if func.is_async() {
                next_token(file.text(), first.end)
            } else {
                first
            };
            let function_token = match file.slice(keyword) == b"function" {
                true => keyword,
                false => file
                    .tokens_in(value)
                    .find(|token| token.is_keyword("function"))?
                    .span(),
            };
            let token_before_params = match func.is_generator() {
                true => Some(next_token(file.text(), function_token.end))
                    .filter(|it| file.slice(*it) == b"*")
                    .or_else(|| file.token_after(function_token).map(|it| it.span()))?,
                false => function_token,
            };
            method.extend_from_slice(file.slice(Span::new(token_before_params.end, value.end)));
        }
        Some(arrow) => {
            // The first token that isn't `async`.
            let start = file
                .tokens_in(value)
                .nth(usize::from(func.is_async()))?
                .start();
            let params = file.slice(Span::new(start, file.token_before(arrow)?.end()));
            let should_add_parens = func.params().len() == 1
                && func
                    .params()
                    .first()
                    .is_some_and(|it| it.span().start == start);
            if should_add_parens {
                method.push(b'(');
            }
            method.extend_from_slice(params);
            if should_add_parens {
                method.push(b')');
            }
            method.extend_from_slice(file.slice(Span::new(arrow.end, value.end)));
        }
    }
    Some(fixer.replace(Span::new(key.start, prop.span().end), method))
}

/// ESLint's `makeFunctionLongform`. `func` is the value of `prop`.
fn make_function_longform<'a>(fixer: Fixer<'a>, prop: Prop<'a>, func: Func<'a>) -> Option<Fix> {
    let file = fixer.file();
    let key = prop.key()?.span(file);
    let mut longform = file.slice(key).to_vec();
    longform.extend_from_slice(if func.is_async() {
        &b": async function"[..]
    } else {
        b": function"
    });
    if func.is_generator() {
        longform.push(b'*');
    }
    Some(fixer.replace(Span::new(prop.span().start, key.end), longform))
}

impl ObjectShorthand {
    #[inline]
    fn applies_to_methods(&self) -> bool {
        matches!(self.apply, Some(Apply::Always | Apply::Methods))
    }

    #[inline]
    fn applies_to_props(&self) -> bool {
        matches!(self.apply, Some(Apply::Always | Apply::Properties))
    }

    /// ESLint's `checkConsistency`
    fn check_consistency<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let ExprKind::Object(props) = e.kind() else {
            return;
        };
        let (mut longform, mut shorthand) = (0, 0);
        for prop in props {
            match prop.kind() {
                PropKind::Init => longform += 1,
                PropKind::Shorthand | PropKind::Method => shorthand += 1,
                PropKind::Getter | PropKind::Setter | PropKind::Spread => {}
            }
        }
        if longform == 0 || utils::is_assignment_target(e) {
            return;
        }
        if shorthand > 0 {
            cx.report(e, UNEXPECTED_MIX);
        } else if self.apply == Some(Apply::ConsistentAsNeeded)
            && props
                .iter()
                .filter(|it| can_have_shorthand(*it))
                .all(is_redundant)
        {
            cx.report(e, EXPECTED_ALL_PROPERTIES_SHORTHANDED);
        }
    }

    fn find<'a>(
        &self,
        prop: Prop<'a>,
        key: Key<'a>,
        value: Expr<'a>,
        file: &'a File<'a>,
    ) -> Option<Finding<'a>> {
        match (prop.kind(), value.as_fn(), value.as_ident()) {
            (PropKind::Method, Some(func), _) => {
                let message = if self.apply == Some(Apply::Never) {
                    EXPECTED_METHOD_LONGFORM
                } else if self.avoids_quotes && is_string_literal_key(key, file) {
                    EXPECTED_LITERAL_METHOD_LONGFORM
                } else {
                    return None;
                };
                Some(Finding::MethodLongform(message, func))
            }
            (PropKind::Shorthand, ..) if self.apply == Some(Apply::Never) => match key.kind() {
                KeyKind::Ident(name) => Some(Finding::PropertyLongform(name)),
                _ => None,
            },
            (PropKind::Init, Some(func), _) if self.applies_to_methods() && func.name().is_none() => {
                let name = ast_utils::get_static_key_name(key);
                let name = name.as_deref();
                // For oxlint, only an identifier key can name a constructor.
                let can_be_constructor =
                    !file.language().is_oxlint() || matches!(key.kind(), KeyKind::Ident(_));
                if (self.ignores_constructors
                    && can_be_constructor
                    && name.is_some_and(is_constructor))
                    || (self.methods_ignore_pattern.as_ref())
                        .is_some_and(|pattern| name.is_some_and(|name| pattern.test(name)))
                    || (self.avoids_quotes && is_string_literal_key(key, file))
                {
                    return None;
                }
                let is_method = match func.kind() {
                    FnKind::Expr => true,
                    FnKind::Arrow => {
                        self.avoids_explicit_return_arrows
                            && matches!(func.body(), FnBody::Block(_))
                            && !has_lexical_identifier(func)
                    }
                    _ => false,
                };
                is_method.then_some(Finding::MethodShorthand(func))
            }
            (PropKind::Init, _, Some(name)) if self.applies_to_props() => {
                let is_quoted = match key.kind() {
                    KeyKind::Ident(key) if key == name => false,
                    KeyKind::String(key) if key == name && !self.avoids_quotes => true,
                    _ => return None,
                };
                // A JSDoc type annotation would be lost. ESLint 8 doesn't look.
                let has_type_annotation = file.language().eslint_major >= 9 && file.comments_in(prop).any(|comment| {
                    let value = comment.comment_value();
                    let start = if is_quoted {
                        value
                    } else {
                        strings::trim_js_whitespace_start(value)
                    };
                    comment.kind() == TokenKind::Block
                        && start.starts_with(b"*")
                        && strings::contains(value, b"@type")
                });
                (!has_type_annotation).then_some(Finding::PropertyShorthand(name))
            }
            _ => None,
        }
    }

    /// Fast check: true if [`ObjectShorthand::find`] may find a problem with a property of this kind whose value is
    /// `value`.
    #[inline]
    fn may_find(&self, prop: Prop, value: Expr) -> bool {
        match prop.kind() {
            PropKind::Method => self.apply == Some(Apply::Never) || self.avoids_quotes,
            PropKind::Shorthand => self.apply == Some(Apply::Never),
            PropKind::Init => match value.tag() {
                ExprTag::Fn => self.applies_to_methods(),
                ExprTag::Ident => self.applies_to_props(),
                _ => false,
            },
            _ => false,
        }
    }

    #[inline(never)]
    fn check_property<'a>(&self, prop: Prop<'a>, value: Expr<'a>, cx: &mut Cx<'a, Self>) {
        let Some(key) = prop.key() else {
            return;
        };
        let Some(finding) = self.find(prop, key, value, cx.file()) else {
            return;
        };
        let is_in_pattern =
            matches!(prop.parent(), Node::Expr(object) if utils::is_assignment_target(object));
        if is_proto_key(key) || is_in_pattern {
            return;
        }
        match finding {
            Finding::MethodLongform(message, func) => {
                cx.report(prop, message)
                    .fix(|fixer| make_function_longform(fixer, prop, func));
            }
            Finding::PropertyLongform(name) => {
                cx.report(prop, EXPECTED_PROPERTY_LONGFORM).fix(|fixer| {
                    fixer.insert_after(key.span(fixer.file()), [&b": "[..], name.bytes()].concat())
                });
            }
            Finding::MethodShorthand(func) => {
                // oxlint points at the function.
                let location = if cx.language().is_oxlint() {
                    value.span()
                } else {
                    prop.span()
                };
                let report = cx
                    .report(location, EXPECTED_METHOD_SHORTHAND)
                    .called_with(prop);
                report.fix(|fixer| make_function_shorthand(fixer, prop, func));
            }
            Finding::PropertyShorthand(name) => {
                cx.report(prop, EXPECTED_PROPERTY_SHORTHAND).fix(|fixer| {
                    let has_comments = fixer.file().comments_in(prop).next().is_some();
                    (!has_comments).then(|| fixer.replace(prop, name))
                });
            }
        }
    }
}

impl Rule for ObjectShorthand {
    const META: Meta = Meta::eslint("object-shorthand", Kind::Suggestion)
        .fixable(Fixable::Code)
        .reports_on_exit();
    const ON: On = On::new().exprs(&[ExprTag::Object]).props();
    no_state!();

    fn new(options: &Options) -> Self {
        let params = options.object(1);
        let pattern = params
            .str("methodsIgnorePattern")
            .filter(|it| !it.is_empty());
        ObjectShorthand {
            apply: match options.str(0).unwrap_or("always") {
                "always" => Some(Apply::Always),
                "methods" => Some(Apply::Methods),
                "properties" => Some(Apply::Properties),
                "never" => Some(Apply::Never),
                "consistent" => Some(Apply::Consistent),
                "consistent-as-needed" => Some(Apply::ConsistentAsNeeded),
                _ => None,
            },
            ignores_constructors: params.bool_or("ignoreConstructors", false),
            methods_ignore_pattern: pattern.and_then(|it| Regex::from_option(it.as_bytes(), "u").ok()),
            avoids_quotes: params.bool_or("avoidQuotes", false),
            avoids_explicit_return_arrows: params.bool_or("avoidExplicitReturnArrows", false),
        }
    }

    fn validate(options: &Options) -> Result<(), Vec<u8>> {
        options.validate_patterns(options.object(1), &["methodsIgnorePattern"], "u")
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        let mut on = On::new();
        if matches!(self.apply, Some(Apply::Consistent | Apply::ConsistentAsNeeded)) {
            on = on.exprs(&[ExprTag::Object]);
        }
        if matches!(self.apply, Some(Apply::Always | Apply::Methods | Apply::Properties | Apply::Never))
            || self.avoids_quotes
        {
            on = on.props();
        }
        on
    }

    fn expr<'a>(&self, e: Expr<'a>, cx: &mut Cx<'a, Self>) {
        self.check_consistency(e, cx);
    }

    fn prop<'a>(&self, prop: Prop<'a>, cx: &mut Cx<'a, Self>) {
        if !prop.is_jsx_attribute()
            && let Some(value) = prop.value()
            && self.may_find(prop, value)
        {
            self.check_property(prop, value, cx);
        }
    }
}
