//! The attributes of `cargo mordant prove`. In a normal build they are tool attributes and do
//! nothing. Under `prove` they resolve to these macros, which wrap the argument (the clause) in a
//! closure for rustc to type-check and pass it to a marker function of `mordant_ghost` for the
//! prover to find. The invariant of a type becomes a method instead.

use proc_macro::{Delimiter, Group, Ident, Spacing, Span, TokenStream, TokenTree};

/// A precondition: each caller has to prove it.
#[proc_macro_attribute]
pub fn requires(clause: TokenStream, item: TokenStream) -> TokenStream {
    on_function(item, Attribute::Condition(clause, When::Entry))
}

/// A postcondition. `result` is the return value, and `old(e)` is `e` at entry.
#[proc_macro_attribute]
pub fn ensures(clause: TokenStream, item: TokenStream) -> TokenStream {
    on_function(item, Attribute::Condition(clause, When::Exit))
}

/// A condition on `self` that holds for each value of a type, or a condition that holds before each
/// iteration of a loop.
#[proc_macro_attribute]
pub fn invariant(clause: TokenStream, item: TokenStream) -> TokenStream {
    let item: Tokens = item.into_iter().collect();
    match invariant_impl(&item, clause) {
        Some(method) => [stream(&item), method].into_iter().collect(),
        None => refused(&item, Reason::Misplaced),
    }
}

/// Proves termination: this value must be non-negative and must drop before a loop repeats or the
/// function recurses. Comma-separated values are ordered lexicographically.
#[proc_macro_attribute]
pub fn decreases(clause: TokenStream, item: TokenStream) -> TokenStream {
    on_function(item, Attribute::Decreases(clause))
}

/// Proof steps before a statement. Later attributes can use the names that they bind with `let`.
#[proc_macro_attribute]
pub fn by(_: TokenStream, item: TokenStream) -> TokenStream {
    refused(&item.into_iter().collect::<Tokens>(), Reason::Misplaced)
}

/// The prover assumes the other attributes and does not check the body. The argument is the reason.
#[proc_macro_attribute]
pub fn trusted(reason: TokenStream, item: TokenStream) -> TokenStream {
    on_function(item, Attribute::Trusted(reason))
}

/// It writes only through its `&mut` parameters and keeps no pointer to them. It writes no cell and
/// runs no callback.
#[proc_macro_attribute]
pub fn leaf(_: TokenStream, item: TokenStream) -> TokenStream {
    on_function(item, Attribute::Leaf)
}

type Tokens = Vec<TokenTree>;

const PRELUDE: &str = "#[allow(unused_imports)] use ::mordant_ghost::{
    Int, Same as _, Seq, View as _, __core::{assert, matches}, exists, forall, implies, int
};";

const QUIET: &str = "#[allow(unused_parens)]";

struct Refusal(Span, Reason);

#[derive(Clone, Copy)]
enum Reason {
    /// A function's attribute expands the attributes in its body, so `by` or a loop attribute that
    /// rustc expands separately is misplaced.
    Misplaced,
    SecondMeasure,
    UnexplainedTrust,
    ItemInClause,
    MacroInClause,
    ReturnInClause,
    MisplacedOld,
    NoBody,
    AmbiguousName,
    SavedInConstFn,
    Async,
    DuplicateParameter,
    CfgOnParameter,
    UnnamedParameter,
    InMacroCall,
    ByWithoutStatement,
    PatternInLet,
    NotOnLoop,
    IterationsWithoutFor,
    IterationsBeforeLoop,
    BlockInLoopHeader,
    NoLoopBody,
}

impl Reason {
    fn message(self) -> &'static str {
        match self {
            Reason::Misplaced => {
                "this attribute isn't allowed here, or the enclosing function has no `mordant` attribute"
            }
            Reason::SecondMeasure => "use a single `decreases` with comma-separated values",
            Reason::UnexplainedTrust => "give a reason: `trusted(\"..\")`",
            Reason::ItemInClause => "items and attributes aren't allowed inside this attribute",
            Reason::MacroInClause => {
                "only the macros `assert!`, `implies!` and `matches!` are allowed inside this attribute"
            }
            Reason::ReturnInClause => "`return` isn't allowed inside this attribute",
            Reason::MisplacedOld => {
                "`old(..)` and `iterations()` aren't allowed in this position, nor `old(..)` on `result`"
            }
            Reason::NoBody => {
                "this function has no body. Put the attribute on a function that calls it"
            }
            Reason::AmbiguousName => "this name is ambiguous, because the function uses it too",
            Reason::SavedInConstFn => {
                "a `const fn` can't save a value with `by(let ..)`, or with `old(..)` in its body"
            }
            Reason::Async => "`async` functions aren't supported",
            Reason::DuplicateParameter => "two parameters have the same name",
            Reason::CfgOnParameter => "`cfg` on a parameter isn't supported",
            Reason::UnnamedParameter => "give this parameter a name",
            Reason::InMacroCall => "`mordant` attributes aren't allowed inside a macro call",
            Reason::ByWithoutStatement => "`by(..)` must be on a statement",
            Reason::PatternInLet => "write `let name = value`",
            Reason::NotOnLoop => "this attribute must be directly on a loop",
            Reason::IterationsWithoutFor => "`iterations()` only works on `for` loops",
            Reason::IterationsBeforeLoop => {
                "`by(..)` runs before this loop, so `iterations()` would count an outer one"
            }
            Reason::BlockInLoopHeader => {
                "put parentheses around this, so that its block isn't parsed as the loop body"
            }
            Reason::NoLoopBody => "could not find the body of this loop",
        }
    }
}

impl Refusal {
    /// At the attribute that is being expanded.
    fn here(why: Reason) -> Refusal {
        Refusal(Span::call_site(), why)
    }

    fn into_error(self) -> TokenStream {
        let why = format!("mordant: {}", self.1.message());
        text(
            self.0,
            &format!("::mordant_ghost::__core::compile_error! {{ {why:?} }}"),
        )
    }
}

/// Keeps an item, so that its uses cause no more errors. An expression is replaced by the error.
fn refused(item: &[TokenTree], why: Reason) -> TokenStream {
    let is_item = item_length(without_attributes(item)).is_some();
    let item = stream(if is_item { item } else { &[] });
    [Refusal::here(why).into_error(), item]
        .into_iter()
        .collect()
}

/// Parses `source` with its span at `place`. The variables that it declares are hygienic, so user
/// code cannot name them.
fn text(place: Span, source: &str) -> TokenStream {
    fn placed(tokens: TokenStream, span: Span) -> TokenStream {
        let place = |mut token| {
            if let TokenTree::Group(inner) = &token {
                token = Group::new(inner.delimiter(), placed(inner.stream(), span)).into();
            }
            token.set_span(span);
            token
        };
        tokens.into_iter().map(place).collect()
    }
    let tokens = source
        .parse()
        .expect("the macro's templates are valid tokens");
    placed(tokens, Span::mixed_site().located_at(place))
}

/// `source` with each `$` replaced by the next of `parts`.
fn template<const N: usize>(place: Span, source: &str, parts: [TokenStream; N]) -> TokenStream {
    fn fill(tokens: TokenStream, parts: &mut dyn Iterator<Item = TokenStream>) -> TokenStream {
        let each = |token: TokenTree| match &token {
            TokenTree::Group(it) => with_stream(it, fill(it.stream(), parts)).into(),
            _ if is_punct(Some(&token), '$') => parts.next().expect("one part for each `$`"),
            _ => token.into(),
        };
        tokens.into_iter().map(each).collect()
    }
    fill(text(place, source), &mut parts.into_iter())
}

/// An identifier that is not hygienic, so clauses can name it.
fn visible_ident(name: &str) -> TokenStream {
    TokenTree::from(Ident::new(name, Span::call_site())).into()
}

fn with_stream(like: &Group, tokens: TokenStream) -> TokenTree {
    let mut new = Group::new(like.delimiter(), tokens);
    new.set_span(like.span());
    new.into()
}

fn stream(tokens: &[TokenTree]) -> TokenStream {
    tokens.iter().cloned().collect()
}

/// The name without `r#`.
fn unraw(name: &impl ToString) -> String {
    name.to_string().trim_start_matches("r#").to_string()
}

fn is_ident(token: Option<&TokenTree>, idents: &[&str]) -> bool {
    matches!(token, Some(TokenTree::Ident(it)) if idents.contains(&&*it.to_string()))
}

fn is_punct(token: Option<&TokenTree>, punct: char) -> bool {
    matches!(token, Some(TokenTree::Punct(it)) if it.as_char() == punct)
}

fn group(token: Option<&TokenTree>, delimiter: Delimiter) -> Option<&Group> {
    match token {
        Some(TokenTree::Group(it)) if it.delimiter() == delimiter => Some(it),
        _ => None,
    }
}

/// Removes the invisible delimiters that `macro_rules!` puts around a fragment.
fn unwrapped(tokens: &[TokenTree]) -> Tokens {
    match tokens {
        [TokenTree::Group(it)] if it.delimiter() == Delimiter::None => {
            unwrapped(&it.stream().into_iter().collect::<Tokens>())
        }
        _ => tokens.to_vec(),
    }
}

/// Whether the token at `at` is a field, a method or a later segment of a path.
fn is_member(tokens: &[TokenTree], at: usize) -> bool {
    let before = |back: usize, punct| at >= back && is_punct(tokens.get(at - back), punct);
    before(1, '.') && !before(2, '.') || before(1, ':') && before(2, ':')
}

/// The indices of the tokens outside angle brackets.
fn outside_angle_brackets(tokens: &[TokenTree]) -> impl Iterator<Item = usize> {
    let mut depth = 0usize;
    (0..tokens.len()).filter(move |&at| {
        let arrow = at > 0 && is_punct(tokens.get(at - 1), '-');
        if is_punct(tokens.get(at), '<') {
            depth += 1;
        } else if is_punct(tokens.get(at), '>') && !arrow {
            depth = depth.saturating_sub(1);
        } else {
            return depth == 0;
        }
        false
    })
}

fn split_commas(tokens: &[TokenTree]) -> Vec<&[TokenTree]> {
    let mut start = 0;
    let mut parts = Vec::new();
    for at in outside_angle_brackets(tokens).filter(|&at| is_punct(tokens.get(at), ',')) {
        parts.push(&tokens[start..at]);
        start = at + 1;
    }
    parts.push(&tokens[start..]);
    parts.retain(|part| !part.is_empty());
    parts
}

fn without_attributes(mut tokens: &[TokenTree]) -> &[TokenTree] {
    while is_punct(tokens.first(), '#') && group(tokens.get(1), Delimiter::Bracket).is_some() {
        tokens = &tokens[2..];
    }
    tokens
}

/// What follows the visibility and the qualifiers of an item.
fn without_qualifiers(mut tokens: &[TokenTree]) -> &[TokenTree] {
    let idents = ["pub", "const", "async", "unsafe", "extern", "default"];
    while is_ident(tokens.first(), &idents)
        || matches!(tokens, [TokenTree::Literal(_), ..])
        || matches!(tokens, [TokenTree::Group(it), ..] if it.delimiter() != Delimiter::Brace)
    {
        tokens = &tokens[1..];
    }
    tokens
}

fn marker(name: &str, place: Span, closure: TokenStream) -> TokenStream {
    let source = format!("{{ {QUIET} ::mordant_ghost::__mordant_{name}($); }}");
    template(place, &source, [closure])
}

/// The clause in a block that imports `mordant_ghost`'s names. Types of a signature stay outside
/// the block, so that they resolve as in the code.
fn with_prelude(place: Span, clause: TokenStream) -> TokenStream {
    if let Some(refusal) = find_forbidden(clause.clone()) {
        return template(place, "{ $ }", [refusal.into_error()]);
    }
    let source = format!("{{ {PRELUDE} ($) }}");
    template(place, &source, [with_visible_groups(clause)])
}

/// rustc ignores the invisible delimiters around a `macro_rules!` fragment in the output of a
/// procedural macro, so `$e * 2` would lose its precedence.
fn with_visible_groups(tokens: TokenStream) -> TokenStream {
    let tokens = tokens.into_iter().map(|token| {
        let TokenTree::Group(group) = token else {
            return token;
        };
        let inner = with_visible_groups(group.stream());
        if group.delimiter() != Delimiter::None || inner.clone().into_iter().count() == 1 {
            return with_stream(&group, inner);
        }
        with_stream(
            &Group::new(Delimiter::Parenthesis, TokenStream::new()),
            inner,
        )
    });
    tokens.collect()
}

/// Finds what a clause may not contain. An item can change what the code means, an attribute can
/// change what rustc accepts, and a macro can expand to either.
fn find_forbidden(clause: TokenStream) -> Option<Refusal> {
    const ITEMS: &str = "const enum extern fn impl macro_rules mod static struct trait type use";
    const ALLOWED_BEFORE_BANG: [&str; 5] = ["assert", "implies", "matches", "if", "match"];
    let tokens: Tokens = clause.into_iter().collect();
    tokens.iter().enumerate().find_map(|(at, token)| {
        let ident = unraw(token);
        let is_lifetime = is_punct(tokens.get(at.wrapping_sub(1)), '\'');
        let starts_item = ITEMS.split(' ').any(|it| is_ident(Some(token), &[it]));
        let is_called = group(tokens.get(at + 1), Delimiter::Parenthesis).is_some()
            || is_member(&tokens, at + 3);
        let is_macro = matches!(&tokens[at..], [TokenTree::Ident(_), punct, TokenTree::Group(_), ..]
            if is_punct(Some(punct), '!'));
        let why = if let TokenTree::Group(it) = token {
            return find_forbidden(it.stream());
        } else if ident == "#" || !is_lifetime && starts_item {
            Reason::ItemInClause
        } else if is_macro
            && (is_member(&tokens, at) || !is_ident(Some(token), &ALLOWED_BEFORE_BANG))
        {
            Reason::MacroInClause
        } else if is_ident(Some(token), &["return"]) {
            Reason::ReturnInClause
        } else if is_called && ["old", "iterations"].contains(&&*ident) {
            Reason::MisplacedOld
        } else {
            return None;
        };
        Some(Refusal(token.span(), why))
    })
}

/// A marker whose closure captures the variables in scope.
fn closure_marker(name: &str, place: Span, clause: TokenStream) -> TokenStream {
    marker(
        name,
        place,
        template(place, "|| $", [with_prelude(place, clause)]),
    )
}

/// The spans of `decreases` among the leading attributes of `tokens`.
fn measures(tokens: &[TokenTree]) -> impl Iterator<Item = Span> {
    let attributes = &tokens[..tokens.len() - without_attributes(tokens).len()];
    attributes.iter().filter_map(|it| {
        let ident = group(Some(it), Delimiter::Bracket)?
            .stream()
            .into_iter()
            .nth(3);
        is_ident(ident.as_ref(), &["decreases"]).then(|| it.span())
    })
}

fn measure(place: Span, clause: TokenStream) -> TokenStream {
    closure_marker("decreases", place, template(place, "$,", [clause]))
}

/// A `let` that saves what `value` evaluates to at this point.
fn saved_let(place: Span, name: &str, value: TokenStream) -> TokenStream {
    let source = format!(
        "#[allow(unused_variables)] let {name} = {{ {QUIET} let __value = ::mordant_ghost::__kept(|| $); __value }};"
    );
    template(place, &source, [with_prelude(place, value)])
}

/// `impl<..> Name<..> where .. { fn __mordant_invariant_N(&self) -> bool }`
fn invariant_impl(item: &[TokenTree], clause: TokenStream) -> Option<TokenStream> {
    let signature = without_attributes(item);
    let [keyword, name, rest @ ..] = without_qualifiers(signature) else {
        return None;
    };
    if !is_ident(Some(keyword), &["struct", "enum"]) {
        return None;
    }
    let here = Span::call_site();
    let after = outside_angle_brackets(rest).next().unwrap_or_default();
    let (mut declared, mut given) = (TokenStream::new(), TokenStream::new());
    for part in split_commas(rest.get(1..after.saturating_sub(1)).unwrap_or_default()) {
        let part = without_attributes(part);
        let default = outside_angle_brackets(part).find(|&at| is_punct(part.get(at), '='));
        let named = match part {
            [first, ..] if is_ident(Some(first), &["const"]) => &part[1..2],
            [first, ..] if is_punct(Some(first), '\'') => &part[..2],
            _ => &part[..1],
        };
        let bounded = &part[..default.unwrap_or(part.len())];
        declared.extend(template(here, "$,", [stream(bounded)]));
        given.extend(template(here, "$,", [stream(named)]));
    }
    let bounds = outside_angle_brackets(rest).find(|&at| is_ident(rest.get(at), &["where"]));
    let bounds = bounds.map_or(&[][..], |at| &rest[at..rest.len() - 1]);
    // Unique, since each invariant of the type has fewer attribute tokens below it than the last.
    let number = item.len() - signature.len();
    let source = format!(
        "impl<$> $<$> $ {{
            #[allow(dead_code)] {QUIET}
            fn __mordant_invariant_{number}(&$) -> bool $
        }}"
    );
    let (name, this) = (name.clone().into(), visible_ident("self"));
    let parts = [
        declared,
        name,
        given,
        stream(bounds),
        this,
        with_prelude(here, clause),
    ];
    Some(template(here, &source, parts))
}

enum Attribute {
    Condition(TokenStream, When),
    Decreases(TokenStream),
    Trusted(TokenStream),
    Leaf,
}

impl Attribute {
    fn into_marker(self, signature: &[TokenTree]) -> Result<TokenStream, Refusal> {
        let parsed = Signature::of(signature)?;
        let here = Span::call_site();
        match self {
            Attribute::Condition(clause, when) => Ok(parsed.condition(clause, when)),
            Attribute::Decreases(clause) => match measures(signature).next() {
                Some(place) => Err(Refusal(place, Reason::SecondMeasure)),
                None => Ok(measure(here, clause)),
            },
            Attribute::Trusted(reason) => {
                let said = reason.to_string();
                if !said.starts_with('"') || said.trim_matches('"').trim().is_empty() {
                    return Err(Refusal::here(Reason::UnexplainedTrust));
                }
                Ok(closure_marker("trusted", here, reason))
            }
            Attribute::Leaf => Ok(closure_marker("leaf", here, TokenStream::new())),
        }
    }
}

/// Expands the attributes in the body and puts the marker at its start, so the marker of the last
/// attribute comes first.
fn on_function(item: TokenStream, attribute: Attribute) -> TokenStream {
    let item: Tokens = item.into_iter().collect();
    let Some((body, signature)) = item.split_last() else {
        return refused(&item, Reason::Misplaced);
    };
    let block = unwrapped(std::slice::from_ref(body));
    let is_function = is_ident(
        without_qualifiers(without_attributes(signature)).first(),
        &["fn"],
    );
    let Some(block) = group(block.first(), Delimiter::Brace).filter(|_| is_function) else {
        let why = if is_function {
            Reason::NoBody
        } else {
            Reason::Misplaced
        };
        return refused(&item, why);
    };
    let mut clauses = BodyClauses {
        in_block: true,
        ..BodyClauses::default()
    };
    let mut code = clauses.read(&block.stream().into_iter().collect::<Tokens>());
    for name in &clauses.names {
        let all = [signature, &code, &clauses.at_entry];
        if all.iter().any(|it| uses(it, &unraw(name))) {
            clauses
                .refused
                .push(Refusal(name.span(), Reason::AmbiguousName));
        }
    }
    let mut start = 0;
    while is_punct(code.get(start), '#') && is_punct(code.get(start + 1), '!') {
        start += 3;
    }
    code.splice(start..start, clauses.at_entry);
    match attribute.into_marker(signature) {
        Ok(marker) => {
            // Items of the body would shadow the names in the clause.
            // The span keeps the edition, which decides when temporaries are dropped.
            let rest = with_stream(block, stream(&code.split_off(start)));
            code.extend(marker.into_iter().chain([rest]));
        }
        Err(refusal) => clauses.refused.push(refusal),
    }
    if uses(qualifiers(signature), "const") && uses(&code, "__value") {
        clauses.refused.push(Refusal::here(Reason::SavedInConstFn));
    }
    let errors = clauses.refused.into_iter().map(Refusal::into_error);
    errors
        .chain([
            text(Span::call_site(), "#[allow(unused_braces)]"),
            with_parameters_used(signature),
            with_stream(block, stream(&code)).into(),
        ])
        .collect()
}

fn qualifiers(signature: &[TokenTree]) -> &[TokenTree] {
    let qualified = without_attributes(signature);
    &qualified[..qualified.len() - without_qualifiers(qualified).len()]
}

/// Allows unused parameters, because a lemma often uses them only in its clauses.
fn with_parameters_used(signature: &[TokenTree]) -> TokenStream {
    let mut signature = signature.to_vec();
    if let Some((at, list)) = parameters(&signature) {
        let tokens: Tokens = list.stream().into_iter().collect();
        let each = |it| template(list.span(), "#[allow(unused_variables)] $,", [stream(it)]);
        signature[at] = with_stream(list, split_commas(&tokens).into_iter().map(each).collect());
    }
    stream(&signature)
}

fn parameters(signature: &[TokenTree]) -> Option<(usize, &Group)> {
    let start = signature.len() - without_qualifiers(without_attributes(signature)).len();
    let mut places = outside_angle_brackets(&signature[start..]).map(|at| start + at);
    places.find_map(|at| Some((at, group(signature.get(at), Delimiter::Parenthesis)?)))
}

/// Whether `name` occurs other than as a field, a method or a later segment of a path.
fn uses(tokens: &[TokenTree], name: &str) -> bool {
    tokens.iter().enumerate().any(|(at, token)| match token {
        TokenTree::Group(it) => uses(&it.stream().into_iter().collect::<Tokens>(), name),
        _ => unraw(token) == name && !is_member(tokens, at),
    })
}

fn has_cfg_attribute(tokens: &[TokenTree]) -> bool {
    tokens.iter().enumerate().any(|(at, token)| {
        let TokenTree::Group(it) = token else {
            return false;
        };
        let inner: Tokens = it.stream().into_iter().collect();
        match is_punct(tokens.get(at.wrapping_sub(1)), '#') {
            true => uses(&inner, "cfg") || uses(&inner, "cfg_attr"),
            false => has_cfg_attribute(&inner),
        }
    })
}

#[derive(Clone, Copy, PartialEq)]
enum When {
    Entry,
    Exit,
}

struct Signature {
    parameters: Vec<Parameter>,
    /// The return type. Empty if there is none.
    result: Tokens,
}

struct Parameter {
    /// Without `mut`.
    pattern: Tokens,
    /// The type in the closure of a clause. `()` for `impl Trait`, which closures cannot take.
    kind: TokenStream,
    /// A `&mut T`. A clause gets it as `&T`, and `ensures` gets two: at entry and at exit.
    is_mut_ref: bool,
    /// The type that must contain no `&mut`: the parameter's, or `*const T` for a `&mut T`.
    owned: TokenStream,
}

impl Signature {
    fn of(signature: &[TokenTree]) -> Result<Signature, Refusal> {
        if uses(qualifiers(signature), "async") {
            return Err(Refusal::here(Reason::Async));
        }
        let (at, list) = parameters(signature).ok_or(Refusal::here(Reason::Misplaced))?;
        let tokens: Tokens = list.stream().into_iter().collect();
        let result = signature[at + 1..].iter();
        let result = result.take_while(|&it| !is_ident(Some(it), &["where"]));
        let parameters = split_commas(&tokens).into_iter().map(Parameter::of);
        let parameters = parameters.collect::<Result<Vec<_>, _>>()?;
        let names: Vec<_> = parameters.iter().filter_map(Parameter::name).collect();
        if (0..names.len()).any(|at| names[..at].contains(&names[at])) {
            return Err(Refusal::here(Reason::DuplicateParameter));
        }
        Ok(Signature {
            parameters,
            result: unwrapped(&result.skip(2).cloned().collect::<Tokens>()),
        })
    }

    /// The marker of a closure that takes the parameters at entry. For `ensures` it also takes the
    /// `&mut` parameters at exit, and the result.
    fn condition(self, clause: TokenStream, when: When) -> TokenStream {
        let here = Span::call_site();
        let mut_refs = || self.parameters.iter().filter(|it| it.is_mut_ref);
        let mut list = TokenStream::new();
        let owned = |it: &Parameter| template(here, "$,", [it.owned.clone()]);
        let mut kinds: TokenStream = self.parameters.iter().map(owned).collect();
        let mut take = |pattern, kind| {
            let source = "#[allow(unused_variables)] $: $,";
            list.extend(template(here, source, [pattern, kind]));
        };
        for it in &self.parameters {
            take(it.named(when == When::Exit), it.kind.clone());
        }
        if when == When::Exit {
            mut_refs().for_each(|it| take(it.named(false), it.kind.clone()));
            let kind = if self.result.is_empty() || uses(&self.result, "impl") {
                text(here, "()")
            } else {
                stream(&self.result)
            };
            kinds.extend(kind.clone());
            take(visible_ident("result"), kind);
        }
        let parts = [list, kinds, with_prelude(here, self.renamed(clause, false))];
        let source = "|$| -> bool { let _: ::mordant_ghost::__Read<($)>; $ }";
        let closure = template(here, source, parts);
        let name = match when {
            When::Entry => "requires",
            When::Exit => "ensures",
        };
        marker(name, here, closure)
    }

    /// Expands `old(..)` and renames the parameters as in the closure.
    fn renamed(&self, clause: TokenStream, old: bool) -> TokenStream {
        let tokens: Tokens = clause.into_iter().collect();
        let mut out = TokenStream::new();
        let mut at = 0;
        while let Some(token) = tokens.get(at) {
            let is_free = !is_member(&tokens, at);
            let next = tokens.get(at + 1);
            at += 1;
            let is_named = |it: &&Parameter| it.name() == Some(unraw(token));
            if let TokenTree::Group(inner) = token {
                out.extend([with_stream(inner, self.renamed(inner.stream(), old))]);
            } else if is_free
                && is_ident(Some(token), &["old"])
                && let Some(argument) = group(next, Delimiter::Parenthesis)
                && !uses(&tokens[at..=at], "result")
            {
                let inner = self.renamed(argument.stream(), true);
                let is_whole = is_punct(argument.stream().into_iter().next().as_ref(), '*');
                let source = if is_whole { OLD_VALUE } else { OLD_PLACE };
                out.extend(template(argument.span(), source, [inner]));
                at += 1;
            } else if is_free
                && !is_punct(next, ':')
                && let Some(name) =
                    (self.parameters.iter().find(is_named)).and_then(|it| it.other_name(old))
            {
                out.extend(text(token.span(), &name));
            } else {
                out.extend([token.clone()]);
            }
        }
        out
    }
}

/// Between `__then` and `__now` the prover reads cells as they were at entry.
const OLD_PLACE: &str = "(*::mordant_ghost::__now(::mordant_ghost::__then(), &($)))";
const OLD_VALUE: &str =
    "::mordant_ghost::__now(::mordant_ghost::__then(), ::mordant_ghost::__owned(&($)))";

impl Parameter {
    fn of(tokens: &[TokenTree]) -> Result<Parameter, Refusal> {
        if has_cfg_attribute(tokens) {
            return Err(Refusal(tokens[0].span(), Reason::CfgOnParameter));
        }
        let tokens = without_attributes(tokens);
        let is_colon = |&at: &usize| {
            matches!(&tokens[at], TokenTree::Punct(it) if *it == ':'
                && (it.spacing() == Spacing::Alone || !is_punct(tokens.get(at + 1), ':')))
                && !is_punct(tokens.get(at.wrapping_sub(1)), ':')
        };
        let (pattern, mut kind) = match outside_angle_brackets(tokens).find(is_colon) {
            Some(colon) => (&tokens[..colon], unwrapped(&tokens[colon + 1..])),
            None => {
                let (puncts, name) = tokens.split_at(tokens.len() - 1);
                let puncts = if is_punct(puncts.first(), '&') {
                    puncts
                } else {
                    &[]
                };
                let kind = template(name[0].span(), "$ Self", [stream(puncts)]);
                (name, kind.into_iter().collect())
            }
        };
        let mutable = if is_punct(kind.get(1), '\'') { 3 } else { 1 };
        let is_mut_ref = is_punct(kind.first(), '&') && is_ident(kind.get(mutable), &["mut"]);
        let mut pattern = unwrapped(pattern);
        if is_ident(pattern.first(), &["mut"]) {
            pattern.remove(0);
        }
        let is_hidden = uses(&kind, "impl");
        let owned = if is_hidden {
            kind = text(tokens[0].span(), "()").into_iter().collect();
            stream(&kind)
        } else if is_mut_ref {
            kind.remove(mutable);
            template(tokens[0].span(), "*const $", [stream(&kind[mutable..])])
        } else {
            stream(&kind)
        };
        let it = Parameter {
            pattern,
            kind: stream(&kind),
            is_mut_ref: is_mut_ref && !is_hidden,
            owned,
        };
        let needs_name = is_mut_ref || is_hidden || uses(&it.pattern, "mut");
        if needs_name && it.name().is_none() && !is_ident(it.pattern.first(), &["_"]) {
            return Err(Refusal(tokens[0].span(), Reason::UnnamedParameter));
        }
        Ok(it)
    }

    /// The name, if the pattern is an identifier other than `_`.
    fn name(&self) -> Option<String> {
        match &self.pattern[..] {
            [TokenTree::Ident(name)] => Some(unraw(name)).filter(|it| it != "_"),
            _ => None,
        }
    }

    /// The name in the closure, if it differs.
    fn other_name(&self, old: bool) -> Option<String> {
        let name = self.name()?;
        if old && self.is_mut_ref {
            Some(format!("__old_{name}"))
        } else {
            (name == "self").then(|| "__self".into())
        }
    }

    fn named(&self, old: bool) -> TokenStream {
        let other = self.other_name(old);
        other.map_or_else(|| stream(&self.pattern), |it| text(Span::call_site(), &it))
    }
}

/// The attributes on statements and loops of one function body.
#[derive(Default)]
struct BodyClauses {
    /// What goes at the start of the body: a `let` for each `old(e)`.
    at_entry: Tokens,
    old_count: usize,
    /// The names that `by` binds with `let`.
    names: Vec<Ident>,
    in_block: bool,
    refused: Vec<Refusal>,
}

impl BodyClauses {
    /// The code with its `mordant` attributes replaced by markers.
    fn read(&mut self, mut tokens: &[TokenTree]) -> Tokens {
        let mut out = Tokens::new();
        while let Some(token) = tokens.first() {
            let rest = without_attributes(tokens);
            let (attributes, rest) = tokens.split_at(tokens.len() - rest.len());
            if let Some(length) = item_length(rest) {
                let (item, rest) = tokens.split_at(attributes.len() + length);
                out.extend_from_slice(item);
                tokens = rest;
            } else if !attributes.is_empty() {
                let before = out.len();
                let of_loop = self.attributes(attributes, &mut out);
                if loop_parts(rest).is_some() && uses(&out[before..], "__mordant_iterations") {
                    let place = out[before].span();
                    (self.refused).push(Refusal(place, Reason::IterationsBeforeLoop));
                }
                tokens = rest;
                if let Some(place) = of_loop.first().map(TokenTree::span) {
                    match self.desugared_loop(rest, &of_loop, place) {
                        Ok((code, rest)) => {
                            out.extend(code);
                            tokens = rest;
                        }
                        Err(refusal) => self.refused.push(refusal),
                    }
                }
            } else {
                out.push(match token {
                    TokenTree::Group(it) => self.read_group(it, is_punct(out.last(), '!')),
                    _ => token.clone(),
                });
                tokens = &tokens[1..];
            }
        }
        out
    }

    /// A macro may treat a marker differently from the attribute, so attributes in macro arguments
    /// are rejected.
    fn read_group(&mut self, group: &Group, is_for_macro: bool) -> TokenTree {
        let tokens: Tokens = group.stream().into_iter().collect();
        if is_for_macro && uses(&tokens, "mordant") {
            self.refused
                .push(Refusal(group.span(), Reason::InMacroCall));
        }
        let was_in_block = self.in_block;
        self.in_block = group.delimiter() == Delimiter::Brace;
        let code = self.read(&tokens);
        self.in_block = was_in_block;
        with_stream(group, stream(&code))
    }

    /// Emits the `by` steps of one statement under its `cfg`, then its other attributes. Returns
    /// the markers of `invariant` and `decreases`.
    fn attributes(&mut self, all: &[TokenTree], out: &mut Tokens) -> Tokens {
        let idents = |it: &[TokenTree]| -> Tokens {
            (group(it.get(1), Delimiter::Bracket).into_iter())
                .flat_map(Group::stream)
                .collect()
        };
        let is_cfg = |it: &&[TokenTree]| is_ident(idents(it).first(), &["cfg"]);
        let cfg: Tokens = all.chunks(2).filter(is_cfg).flatten().cloned().collect();
        let starts_statement = self.in_block
            && out.last().is_none_or(|it| match it {
                TokenTree::Group(it) => it.delimiter() != Delimiter::Parenthesis,
                _ => is_punct(Some(it), ';'),
            });
        let second = measures(all).nth(1);
        (self.refused).extend(second.map(|place| Refusal(place, Reason::SecondMeasure)));
        let (mut others, mut of_loop) = (Tokens::new(), Tokens::new());
        for attribute in all.chunks(2) {
            let place = attribute[1].span();
            match &idents(attribute)[..] {
                [tool, _, _, ident, TokenTree::Group(clause)]
                    if is_ident(Some(tool), &["mordant"]) =>
                {
                    match &*ident.to_string() {
                        "by" if !starts_statement => {
                            self.refused
                                .push(Refusal(place, Reason::ByWithoutStatement));
                        }
                        "by" => out.extend(self.steps(place, clause.stream(), &cfg)),
                        "invariant" => {
                            let clause = self.hoisted(clause.stream());
                            of_loop.extend(closure_marker("loop", place, clause));
                        }
                        "decreases" => {
                            of_loop.extend(measure(place, self.hoisted(clause.stream())))
                        }
                        _ => others.extend_from_slice(attribute),
                    }
                }
                _ => others.extend_from_slice(attribute),
            }
        }
        out.extend(others);
        of_loop
    }

    fn steps(&mut self, place: Span, steps: TokenStream, cfg: &[TokenTree]) -> Tokens {
        let steps: Tokens = steps.into_iter().collect();
        // Starts with an empty marker, so that a `by` with only `let` statements is counted too.
        let empty = closure_marker("ghost", place, TokenStream::new());
        let mut out: Tokens = cfg.iter().cloned().chain(empty).collect();
        for step in steps.split(|it| is_punct(Some(it), ';')) {
            let statement = match step {
                [] => continue,
                [first, TokenTree::Ident(name), equals, value @ ..]
                    if is_ident(Some(first), &["let"]) && is_punct(Some(equals), '=') =>
                {
                    let value = self.hoisted(stream(value));
                    self.names.push(name.clone());
                    saved_let(place, &format!("__kept_{}", unraw(name)), value)
                }
                [first, ..] if is_ident(Some(first), &["let"]) => {
                    self.refused
                        .push(Refusal(first.span(), Reason::PatternInLet));
                    continue;
                }
                _ => {
                    let step = self.hoisted(stream(step));
                    closure_marker("ghost", place, template(place, "{ $; }", [step]))
                }
            };
            out.extend(cfg.iter().cloned().chain(statement));
        }
        out
    }

    /// Replaces `old(e)`, `iterations()` and the names that `by` binds with variables.
    fn hoisted(&mut self, clause: TokenStream) -> TokenStream {
        let tokens: Tokens = clause.into_iter().collect();
        let mut out = TokenStream::new();
        let mut at = 0;
        while let Some(token) = tokens.get(at) {
            let is_free = !is_member(&tokens, at);
            let argument = group(tokens.get(at + 1), Delimiter::Parenthesis).filter(|_| is_free);
            at += 1;
            if let TokenTree::Group(inner) = token {
                out.extend([with_stream(inner, self.hoisted(inner.stream()))]);
            } else if let Some(value) = argument.filter(|_| is_ident(Some(token), &["old"])) {
                let name = format!("__old_{}", self.old_count);
                self.old_count += 1;
                out.extend(text(value.span(), &name));
                self.at_entry
                    .extend(saved_let(value.span(), &name, value.stream()));
                at += 1;
            } else if argument.is_some() && is_ident(Some(token), &["iterations"]) {
                out.extend(text(token.span(), "__mordant_iterations"));
                at += 1;
            } else if is_free && self.names.iter().any(|it| unraw(it) == unraw(token)) {
                out.extend(text(token.span(), &format!("__kept_{}", unraw(token))));
            } else {
                out.extend([token.clone()]);
            }
        }
        out
    }

    /// Desugars the loop at the start of `tokens` to `loop`, with `markers` at the start of each
    /// iteration. Also returns the remaining tokens.
    fn desugared_loop<'a>(
        &mut self,
        tokens: &'a [TokenTree],
        markers: &[TokenTree],
        place: Span,
    ) -> Result<(TokenStream, &'a [TokenTree]), Refusal> {
        let (label, keyword, rest) = loop_parts(tokens).ok_or(Refusal(place, Reason::NotOnLoop))?;
        let kind = keyword.to_string();
        if kind != "for" && uses(markers, "__mordant_iterations") {
            return Err(Refusal(place, Reason::IterationsWithoutFor));
        }
        let markers = stream(markers);
        let length = if kind == "loop" {
            0
        } else {
            header_length(rest, kind == "for")?
        };
        let (signature, label) = (&rest[..length], stream(label));
        let body = stream(&self.read(&rest[length..=length]));
        let place = keyword.span();
        let code = match &*kind {
            "loop" => template(place, "$ loop { $ $ }", [label, markers, body]),
            "while" => {
                let parts = [label, markers, stream(&self.read(signature)), body];
                template(place, "$ loop { $ if $ $ else { break } }", parts)
            }
            _ => {
                let mut halves = signature.splitn(2, |it| is_ident(Some(it), &["in"]));
                let pattern = stream(halves.next().unwrap_or_default());
                let items = stream(&self.read(halves.next().unwrap_or_default()));
                template(place, FOR, [items, label, markers, pattern, body])
            }
        };
        Ok((code, &rest[length + 1..]))
    }
}

/// The label, the keyword and the rest, if `tokens` start with a loop.
fn loop_parts(tokens: &[TokenTree]) -> Option<(&[TokenTree], &TokenTree, &[TokenTree])> {
    let labelled = if is_punct(tokens.first(), '\'') { 3 } else { 0 };
    let (label, rest) = tokens.split_at(labelled.min(tokens.len()));
    let (keyword, rest) = rest.split_first()?;
    is_ident(Some(keyword), &["loop", "while", "for"]).then_some((label, keyword, rest))
}

const FOR: &str = "
{
    match ::mordant_ghost::__core::iter::IntoIterator::into_iter($) {
        mut __mordant_iter => {
            let mut __mordant_count = ::mordant_ghost::Int::of(0);
            $ loop {
                let __mordant_iterations = __mordant_count;
                $
                match ::mordant_ghost::__core::iter::Iterator::next(&mut __mordant_iter) {
                    ::mordant_ghost::__core::option::Option::None => break,
                    ::mordant_ghost::__core::option::Option::Some($) => {
                        __mordant_count = __mordant_iterations + 1;
                        $
                    }
                }
            }
        }
    };
}";

/// The length of the nested item at the start of `tokens`, which expands its own attributes.
fn item_length(tokens: &[TokenTree]) -> Option<usize> {
    if !matches!(tokens.first(), Some(TokenTree::Ident(_))) {
        return None;
    }
    let rest = without_qualifiers(tokens);
    let idents = ["struct", "enum", "impl", "mod", "trait", "macro_rules"];
    let is_named = matches!(rest.get(1), Some(TokenTree::Ident(_)));
    if !is_ident(rest.first(), &idents) && !(is_named && is_ident(rest.first(), &["fn"])) {
        return None;
    }
    let is_end = |&at: &usize| {
        is_punct(rest.get(at), ';') || group(rest.get(at), Delimiter::Brace).is_some()
    };
    Some(tokens.len() - rest.len() + outside_angle_brackets(rest).find(is_end)? + 1)
}

/// The number of tokens between the keyword of a loop and its body, which is the first block
/// outside a pattern. A header with a block of its own is refused.
fn header_length(tokens: &[TokenTree], mut in_pattern: bool) -> Result<usize, Refusal> {
    let with_block = ["if", "match", "unsafe", "const", "loop", "while", "for"];
    for (at, token) in tokens.iter().enumerate() {
        let before = tokens.get(at.wrapping_sub(1));
        if in_pattern {
            let ends = is_punct(Some(token), '=') && !is_punct(before, '.');
            in_pattern = !ends && !is_ident(Some(token), &["in"]);
        } else if is_ident(Some(token), &["let"]) {
            in_pattern = true;
        } else if is_ident(Some(token), &with_block) {
            return Err(Refusal(token.span(), Reason::BlockInLoopHeader));
        } else if group(Some(token), Delimiter::Brace).is_some() {
            let is_operand = is_ident(before, &["in", "async", "move"])
                || matches!(before, Some(TokenTree::Punct(it)) if *it != '.' && *it != '?')
                || at == 0;
            return if is_operand {
                Err(Refusal(token.span(), Reason::BlockInLoopHeader))
            } else {
                Ok(at)
            };
        }
    }
    Err(Refusal::here(Reason::NoLoopBody))
}
