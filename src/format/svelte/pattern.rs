//! The plugin's `_expandNode`, which prints the patterns of `{#each}`, `{:then}` and `{:catch}`.

use crate::html::js::Parse;
use crate::options::ScriptLanguage;
use crate::stack::Stack;
use bun_lint::ast::{Expr, ExprKind, File, Key, KeyKind, Pat, PatKind, PropKind, StmtKind};

/// A node that makes the plugin throw `unknown node type`.
struct Unknown;

struct Expander<'f, 's> {
    file: &'f File<'f>,
    out: Vec<u8>,
    stack: &'s Stack,
}

impl<'f> Expander<'f, '_> {
    fn push(&mut self, text: &[u8]) {
        self.out.extend_from_slice(text);
    }

    /// Calls `write` for each item, with commas in between.
    fn join<T>(
        &mut self,
        items: impl Iterator<Item = T>,
        mut write: impl FnMut(&mut Self, T) -> Result<(), Unknown>,
    ) -> Result<(), Unknown> {
        for (index, item) in items.enumerate() {
            if index > 0 {
                self.push(b",");
            }
            write(self, item)?;
        }
        Ok(())
    }

    /// Removes the leading space of what was written since `start`: `.slice(1)`.
    fn remove_first_from(&mut self, start: usize) {
        if start < self.out.len() {
            self.out.remove(start);
        }
    }

    /// Writes a property's key and the `:`. Before a pattern the plugin prints `key.name`, which a literal key
    /// doesn't have, so it prints `undefined:`.
    fn key(&mut self, key: Key<'f>) {
        let key_text = self.file.slice(key.inner_span(self.file));
        match key.is_computed() {
            true => [&b" ["[..], key_text, b"]:"]
                .iter()
                .for_each(|it| self.push(it)),
            false => [&b" "[..], key_text, b":"]
                .iter()
                .for_each(|it| self.push(it)),
        }
    }

    /// `left = right`
    fn with_default(&mut self, pattern: Pat<'f>, default: Option<Expr<'f>>) -> Result<(), Unknown> {
        self.pattern(pattern)?;
        if let Some(default) = default {
            self.push(b" =");
            self.expression(default);
        }
        Ok(())
    }

    fn pattern(&mut self, pattern: Pat<'f>) -> Result<(), Unknown> {
        if !self.stack.has_room() {
            return Ok(());
        }
        match pattern.kind() {
            PatKind::Missing => Err(Unknown),
            PatKind::Ident(name) => {
                self.push(b" ");
                self.push(name.bytes());
                Ok(())
            }
            PatKind::Array(elements) => {
                self.push(b" [");
                let start = self.out.len();
                self.join(elements.iter(), |it, element| {
                    let Some(pattern) = element.pat() else {
                        it.push(b" ");
                        return Ok(());
                    };
                    if !element.is_rest() {
                        return it.with_default(pattern, element.default());
                    }
                    it.push(b" ...");
                    let start = it.out.len();
                    it.pattern(pattern)?;
                    it.remove_first_from(start);
                    Ok(())
                })?;
                self.remove_first_from(start);
                self.push(b"]");
                Ok(())
            }
            PatKind::Object(properties) => {
                self.push(b" {");
                self.join(properties.iter(), |it, property| {
                    let value = property.value();
                    let Some(key) = property.key().filter(|_| !property.is_rest()) else {
                        it.push(b" ...");
                        let start = it.out.len();
                        it.pattern(value)?;
                        it.remove_first_from(start);
                        return Ok(());
                    };
                    // The plugin also drops the key wherever there's a default, and where a computed key equals the
                    // name: `b: c = 1` becomes `c = 1` and `[a]: a` becomes `a`.
                    let is_shorthand = matches!(
                        (key.kind(), value.kind()),
                        (KeyKind::Ident(key), PatKind::Ident(name)) if key.bytes() == name.bytes()
                    );
                    if !is_shorthand {
                        it.key(key);
                    }
                    it.with_default(value, property.default())
                })?;
                self.push(b" }");
                Ok(())
            }
        }
    }

    /// Writes a default value. The plugin only handles identifiers, literals, arrays and objects, and throws for
    /// `a = -1`. This port prints anything else verbatim.
    fn expression(&mut self, e: Expr<'f>) {
        let start = self.out.len();
        if self.known_expression(e).is_err() {
            self.out.truncate(start);
            self.push(b" ");
            self.push(self.file.slice(e.outer_span()));
        }
    }

    fn known_expression(&mut self, e: Expr<'f>) -> Result<(), Unknown> {
        if !self.stack.has_room() {
            return Ok(());
        }
        match e.kind() {
            ExprKind::Ident(_)
            | ExprKind::Null
            | ExprKind::True
            | ExprKind::False
            | ExprKind::Number(_)
            | ExprKind::String(_)
            | ExprKind::BigInt(_)
            | ExprKind::Decimal(_)
            | ExprKind::Regex(_) => {
                self.push(b" ");
                self.push(e.text());
                Ok(())
            }
            ExprKind::Array(elements) => {
                self.push(b" [");
                let start = self.out.len();
                self.join(elements.iter(), |it, element| match element.kind() {
                    ExprKind::Missing => {
                        it.push(b" ");
                        Ok(())
                    }
                    _ => {
                        it.expression(element);
                        Ok(())
                    }
                })?;
                self.remove_first_from(start);
                self.push(b"]");
                Ok(())
            }
            ExprKind::Object(properties) => {
                self.push(b" {");
                self.join(properties.iter(), |it, property| {
                    let (Some(key), Some(value)) = (property.key(), property.value()) else {
                        return Err(Unknown);
                    };
                    if !matches!(property.kind(), PropKind::Init | PropKind::Shorthand) {
                        return Err(Unknown);
                    }
                    it.key(key);
                    it.expression(value);
                    Ok(())
                })?;
                self.push(b" }");
                Ok(())
            }
            _ => Err(Unknown),
        }
    }
}

pub(crate) const BEFORE_PATTERN: &[u8] = b"function _(";

pub(crate) fn path_of(language: ScriptLanguage) -> &'static [u8] {
    match language {
        ScriptLanguage::TypeScript => b"dummy.ts",
        ScriptLanguage::JavaScript => b"dummy.js",
    }
}

/// `key`'s span relative to the end of [`BEFORE_PATTERN`], if the key is `name` and ends before `value_start`.
#[optimize(size)]
fn repeated_key<'f>(
    file: &'f File<'f>,
    key: Key<'f>,
    name: &[u8],
    value_start: u32,
) -> Option<(usize, usize)> {
    let (span, before) = (key.inner_span(file), BEFORE_PATTERN.len());
    (matches!(key.kind(), KeyKind::Ident(it) if it.bytes() == name)
        && !key.is_computed()
        && span.end <= value_start)
        .then(|| (span.start as usize - before, span.end as usize - before))
}

/// Spans of the keys in `pattern` that equal the identifier after them, like the first `a` in `{ a: a }`. `expand`
/// drops such a key from a pattern and adds one to an object in a default: `{ b = { a } }` becomes
/// `{ b = { a: a } }`.
#[optimize(size)]
pub(crate) fn repeated_keys(
    parse: Parse<'_>,
    pattern: &[u8],
    language: ScriptLanguage,
) -> Vec<(usize, usize)> {
    let mut keys = Vec::new();
    let program = [BEFORE_PATTERN, pattern, b"\n) {}"].concat();
    parse.module(path_of(language), &program, &mut |file| {
        let Some(StmtKind::Fn(function)) = file.body().iter().next().map(|it| it.kind()) else {
            return;
        };
        let mut patterns: Vec<Pat<'_>> = function.params().iter().map(|it| it.pat()).collect();
        let mut defaults: Vec<Expr<'_>> = Vec::new();
        while let Some(pattern) = patterns.pop() {
            match pattern.kind() {
                PatKind::Array(elements) => {
                    patterns.extend(elements.iter().filter_map(|it| it.pat()));
                    defaults.extend(elements.iter().filter_map(|it| it.default()));
                }
                PatKind::Object(properties) => {
                    for property in properties.iter() {
                        let value = property.value();
                        patterns.push(value);
                        defaults.extend(property.default());
                        if let (Some(key), PatKind::Ident(name)) = (property.key(), value.kind()) {
                            keys.extend(repeated_key(file, key, name.bytes(), value.span().start));
                        }
                    }
                }
                PatKind::Ident(_) | PatKind::Missing => {}
            }
        }
        while let Some(default) = defaults.pop() {
            match default.kind() {
                ExprKind::Array(elements) => defaults.extend(elements.iter()),
                ExprKind::Object(properties) => {
                    for property in properties.iter() {
                        let (Some(key), Some(value)) = (property.key(), property.value()) else {
                            continue;
                        };
                        defaults.push(value);
                        if let ExprKind::Ident(name) = value.kind() {
                            keys.extend(repeated_key(file, key, name.bytes(), value.span().start));
                        }
                    }
                }
                _ => {}
            }
        }
    });
    keys
}

/// `_expandNode(pattern)`
pub(crate) fn expand(
    parse: Parse<'_>,
    pattern: &[u8],
    language: ScriptLanguage,
    stack: &Stack,
) -> Vec<u8> {
    let verbatim = || [b" ", pattern].concat();
    // Fast path: most patterns are a single identifier.
    if bun_lint::utils::text::is_identifier_name(pattern) {
        return verbatim();
    }
    let program = [BEFORE_PATTERN, pattern, b"\n) {}"].concat();
    let mut expanded = None;
    parse.module(path_of(language), &program, &mut |file| {
        if file.has_parse_errors() {
            return;
        }
        let Some(StmtKind::Fn(function)) = file.body().iter().next().map(|it| it.kind()) else {
            return;
        };
        let Some(parameter) = function.params().iter().next() else {
            return;
        };
        // The plugin drops comments.
        if file.comments().into_iter().next().is_some() {
            return;
        }
        let mut expander = Expander {
            file,
            out: Vec::new(),
            stack,
        };
        if expander.pattern(parameter.pat()).is_ok() {
            expanded = Some(expander.out);
        }
    });
    expanded.unwrap_or_else(verbatim)
}
