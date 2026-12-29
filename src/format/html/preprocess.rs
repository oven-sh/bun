//! Prettier's `language-html/print-preprocess.js`.
//!
//! Prettier walks the tree once per step. Each step only looks at a node and its children, so here all steps run on
//! a node, in the same order, before its children are visited. Only the last step runs after them.

use super::ast::{Flags, Id, Kind, Node, Span, Tree};
use super::data::Display;
use super::utilities::{is_pre_like, is_script_like_tag};
use super::{Options, Parser};
use crate::options::HtmlWhitespaceSensitivity;
use bun_core::strings;
use std::borrow::Cow;

struct Preprocessor<'t, 'a, 'o> {
    tree: &'t mut Tree<'a>,
    options: &'o Options<'o>,
    stack_check: bun_core::StackCheck,
    is_nested_too_deeply: bool,
}

/// Tracks whether whitespace at the start and at the end of an SVG `<text>`, or of an element inside one, would be
/// rendered. It's collapsed next to other whitespace and at either end of the `<text>`.
#[derive(Copy, Clone)]
struct SvgTextEdges {
    start: bool,
    end: bool,
}

/// The part of an SVG that a node is in.
#[derive(Copy, Clone)]
enum SvgScope {
    None,
    Text(SvgTextEdges),
    ForeignObject,
}

impl SvgScope {
    fn text_edges(self) -> Option<SvgTextEdges> {
        match self {
            SvgScope::Text(edges) => Some(edges),
            SvgScope::None | SvgScope::ForeignObject => None,
        }
    }
}

/// Where a node is for `convertAngularNonBindableNodesToText`, which doesn't look into ICU expressions.
#[derive(Copy, Clone, PartialEq, Eq)]
enum BindingScope {
    Bindable,
    NonBindable,
}

/// True if the first `}}` in `expression` ends an interpolation of Vue. It does for oxfmt. Prettier passes over one in a
/// string, and takes a quote in a regular expression or a comment for the start of a string.
fn ends_at_first_braces(expression: &[u8], options: &Options<'_>) -> bool {
    let (mut quote, mut is_escaped) = (None, false);
    let mut is_slash_outside_strings = |&byte: &u8| {
        match byte {
            _ if std::mem::take(&mut is_escaped) => {}
            b'\\' => is_escaped = true,
            _ if quote == Some(byte) => quote = None,
            b'"' | b'\'' | b'`' if quote.is_none() => quote = Some(byte),
            _ => {}
        }
        byte == b'/' && quote.is_none()
    };
    options.parser == Parser::Vue
        && strings::contains(expression, b"}}")
        && (options.format.html_flavor.is_oxfmt()
            || expression.iter().any(&mut is_slash_outside_strings))
}

/// Returns false if the tree is nested too deeply.
pub(crate) fn preprocess<'a>(tree: &mut Tree<'a>, options: &Options<'_>) -> bool {
    let root = tree.root;
    tree[root].css_display = tree.css_display(root, false, options);
    let mut preprocessor = Preprocessor {
        tree,
        options,
        stack_check: crate::stack::check_for_tree(),
        is_nested_too_deeply: false,
    };
    preprocessor.visit(root, SvgScope::None, BindingScope::Bindable);
    !preprocessor.is_nested_too_deeply
}

/// `value[start..end]`
pub(crate) fn slice<'a>(value: &Cow<'a, [u8]>, start: usize, end: usize) -> Cow<'a, [u8]> {
    match value {
        Cow::Borrowed(value) => Cow::Borrowed(&value[start..end]),
        Cow::Owned(value) => Cow::Owned(value[start..end].to_vec()),
    }
}

/// `ParseLocation.moveBy`: returns the offset `units` UTF-16 code units after `start` in `text`.
fn moved_by(text: &[u8], start: u32, mut units: u32) -> u32 {
    let mut at = start as usize;
    while units > 0
        && let Some(&first) = text.get(at)
    {
        let len = match first {
            ..0xC0 => 1,
            0xC0..0xE0 => 2,
            0xE0..0xF0 => 3,
            0xF0.. => 4,
        };
        units = units.saturating_sub(if len == 4 { 2 } else { 1 });
        at += len;
    }
    at.min(text.len()) as u32
}

impl<'a> Preprocessor<'_, 'a, '_> {
    fn visit(&mut self, id: Id, scope: SvgScope, mut binding_scope: BindingScope) {
        if !self.stack_check.is_safe_to_recurse() {
            self.is_nested_too_deeply = true;
            return;
        }
        let has_children_property = self.tree[id].has_children_property();
        if !has_children_property {
            binding_scope = BindingScope::Bindable;
        } else if self.is_element_with_ng_non_bindable(id) {
            binding_scope = BindingScope::NonBindable;
        }
        if binding_scope == BindingScope::NonBindable {
            self.convert_angular_non_bindable_children(id);
            (self.tree[id].flags).insert(Flags::HAS_OR_IS_IN_NG_NON_BINDABLE);
        }
        if has_children_property {
            self.remove_ignorable_first_lf(id);
            self.merge_ie_conditional_start_end_comment_into_element_opening_tag(id);
            self.merge_adjacent_text_nodes(id);
            self.extract_interpolation(id);
        }
        self.extract_whitespaces(id);
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            let is_in_svg_foreign_object =
                matches!(scope, SvgScope::ForeignObject) || self.is_svg_foreign_object(child);
            self.tree[child].css_display =
                self.tree
                    .css_display(child, is_in_svg_foreign_object, self.options);
            self.add_is_self_closing(child);
            self.add_has_htm_component_closing_tag(child);
            if self.options.parser == Parser::Vue
                && (self.tree[id].has(Flags::IS_IN_V_PRE)
                    || (self.tree.attrs(child).iter()).any(|attr| &attr.name[..] == b"v-pre"))
            {
                self.tree[child].flags.insert(Flags::IS_IN_V_PRE);
            }
            let inherited = self.tree[id].flags & Flags::HAS_OR_IS_IN_NG_NON_BINDABLE;
            self.tree[child].flags.insert(inherited);
        }
        if has_children_property {
            self.add_is_space_sensitive(id, scope.text_edges());
        }
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            if !matches!(
                self.tree[child].kind,
                Kind::Text | Kind::Comment | Kind::DocType
            ) {
                let scope = match scope {
                    SvgScope::ForeignObject => scope,
                    _ if self.is_svg_foreign_object(child) => SvgScope::ForeignObject,
                    SvgScope::None | SvgScope::Text(_) => self
                        .svg_text_edges(child, scope.text_edges())
                        .map_or(SvgScope::None, SvgScope::Text),
                };
                self.visit(child, scope, binding_scope);
            }
        }
        if has_children_property {
            self.merge_simple_element_into_text(id);
        }
        // Prettier does this when it prints the block.
        if self.tree[id].kind == Kind::AngularControlFlowBlock
            && let (Some(first), Some(last)) = (self.tree.first_child(id), self.tree.last_child(id))
        {
            self.tree[first].flags.insert(Flags::HAS_LEADING_SPACES);
            self.tree[last].flags.insert(Flags::HAS_TRAILING_SPACES);
        }
        // Cached, because every child without an end tag checks it when it's printed.
        let preserves_content = self.tree.should_preserve_content(id, self.options);
        self.tree[id]
            .flags
            .set(Flags::PRESERVES_CONTENT, preserves_content);
    }

    fn is_svg_foreign_object(&self, id: Id) -> bool {
        let node = &self.tree[id];
        node.kind == Kind::Element && node.namespace == b"svg" && &node.name[..] == b"foreignObject"
    }

    /// Returns the edges of `id`. `parent_edges` is `None` if the parent isn't in a `<text>`.
    fn svg_text_edges(&self, id: Id, parent_edges: Option<SvgTextEdges>) -> Option<SvgTextEdges> {
        let node = &self.tree[id];
        if node.kind != Kind::Element || node.namespace != b"svg" {
            return None;
        }
        let Some(parent_edges) = parent_edges else {
            let is_ignored = matches!(
                self.options.format.html_whitespace_sensitivity,
                HtmlWhitespaceSensitivity::Ignore
            );
            return (&node.name[..] == b"text" && !is_ignored).then_some(SvgTextEdges {
                start: false,
                end: false,
            });
        };
        Some(SvgTextEdges {
            start: !node.has(Flags::HAS_LEADING_SPACES)
                && (self.tree.prev(id).is_some() || parent_edges.start),
            end: !node.has(Flags::HAS_TRAILING_SPACES)
                && (self.tree.next(id).is_some() || parent_edges.end),
        })
    }

    /// `isElementWithNgNonBindable`
    fn is_element_with_ng_non_bindable(&self, id: Id) -> bool {
        self.options.parser == Parser::Angular
            && self.tree.attribute(id, b"ngNonBindable").is_some()
    }

    /// `createOriginalTextNode`
    fn original_text_node(&mut self, span: Span) -> Id {
        let value = span.of(self.options.original_text).to_vec();
        self.tree.add(Node::text(Cow::Owned(value), span))
    }

    /// `convertAngularNonBindableChildren`, without the descendants of elements.
    fn convert_angular_non_bindable_children(&mut self, id: Id) {
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            match self.tree[child].kind {
                // Prettier takes all text between the spans of the children. The span of an element without an end tag
                // ends with its start tag, so `@if (a) {<li>b}` becomes `@if (a) {<li>b</li>b}`.
                Kind::AngularControlFlowBlock => {
                    let start = self.original_text_node(self.tree[child].start_span);
                    self.tree.insert_before(child, start);
                    while let Some(block_child) = self.tree.first_child(child) {
                        self.tree.remove(block_child);
                        self.tree.insert_before(child, block_child);
                    }
                    let end = self.original_text_node(self.tree[child].end_span);
                    self.tree.replace(child, end);
                    next = self.tree.next(start);
                }
                Kind::AngularLetDeclaration => {
                    let text = self.original_text_node(self.tree[child].span);
                    self.tree.replace(child, text);
                }
                _ => {}
            }
        }
    }

    fn remove_ignorable_first_lf(&mut self, id: Id) {
        let node = &self.tree[id];
        // With a merged condition, the first child was still a comment when Prettier ran this step.
        if node.kind != Kind::Element
            || !node.tag_definition.ignore_first_lf
            || node.has(Flags::HAS_CONDITION)
        {
            return;
        }
        let Some(first) = self.tree.first_child(id) else {
            return;
        };
        if self.tree[first].kind != Kind::Text || self.tree[first].value.first() != Some(&b'\n') {
            return;
        }
        if self.tree[first].value.len() == 1 {
            self.tree.remove(first);
        } else {
            let text = &mut self.tree[first];
            text.value = slice(&text.value, 1, text.value.len());
            text.span.start += 1;
        }
    }

    /// `<!--[if ...]><!--><target><!--<![endif]-->`
    fn merge_ie_conditional_start_end_comment_into_element_opening_tag(&mut self, id: Id) {
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            if self.tree[child].kind != Kind::Element {
                continue;
            }
            let (Some(start_comment), Some(end_comment)) =
                (self.tree.prev(child), self.tree.first_child(child))
            else {
                continue;
            };
            let start_span = self.tree[child].start_span;
            let is_target = self.tree[start_comment].kind == Kind::IeConditionalStartComment
                && self.tree[start_comment].span.end == start_span.start
                && self.tree[end_comment].kind == Kind::IeConditionalEndComment
                && self.tree[end_comment].span.start == start_span.end;
            if !is_target {
                continue;
            }
            self.tree.remove(start_comment);
            self.tree.remove(end_comment);
            let start_span = Span::new(
                self.tree[start_comment].span.start,
                self.tree[end_comment].span.end,
            );
            let condition = std::mem::take(&mut self.tree[start_comment].value);
            let node = &mut self.tree[child];
            node.value = condition;
            node.flags.insert(Flags::HAS_CONDITION);
            node.span = Span::new(start_span.start, node.span.end);
            node.start_span = start_span;
        }
    }

    fn merge_adjacent_text_nodes(&mut self, id: Id) {
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            if self.tree[child].kind != Kind::Text {
                continue;
            }
            let Some(prev) = self
                .tree
                .prev(child)
                .filter(|&prev| self.tree[prev].kind == Kind::Text)
            else {
                continue;
            };
            let (value, end) = (
                std::mem::take(&mut self.tree[child].value),
                self.tree[child].span.end,
            );
            let node = &mut self.tree[prev];
            node.value.to_mut().extend_from_slice(&value);
            node.span.end = end;
            self.tree.remove(child);
        }
    }

    fn extract_interpolation(&mut self, id: Id) {
        // `canHaveInterpolation`
        if self.options.parser == Parser::Html
            || is_script_like_tag(&self.tree[id], self.options)
            || self.tree[id].has(Flags::HAS_OR_IS_IN_NG_NON_BINDABLE)
        {
            return;
        }
        // It has just been extracted, and a string in it can look like another one.
        if self.tree[id].kind == Kind::Interpolation {
            return;
        }
        // Vue doesn't compile anything under `v-pre`, so `{{a+b}}` is rendered as text. Prettier prints `{{ a + b }}`.
        if self.tree[id].has(Flags::IS_IN_V_PRE) {
            return;
        }
        let mut next = self.tree.first_child(id);
        while let Some(child) = next {
            next = self.tree.next(child);
            if self.tree[child].kind != Kind::Text {
                continue;
            }
            if self.tree[child].value.is_empty() {
                self.tree.remove(child);
                continue;
            }
            if !strings::contains(&self.tree[child].value, b"{{") {
                // `start.moveBy(value.length)`: a merged text's value is shorter than the source between its start and
                // its end.
                let node = &mut self.tree[child];
                if node.value.len() != node.span.len() as usize {
                    let units = strings::wtf8_len_utf16(&node.value);
                    node.span.end = moved_by(self.options.original_text, node.span.start, units);
                }
                continue;
            }
            let value = std::mem::take(&mut self.tree[child].value);
            let (base, prev) = (self.tree[child].span.start, self.tree.prev(child));
            // `splitInterpolation`
            let all_tokens = &self.tree.interpolation_tokens;
            let mut tokens = all_tokens.partition_point(|&(text, _)| text < child)
                ..all_tokens.partition_point(|&(text, _)| text <= child);
            let is_split_at_tokens = !tokens.is_empty()
                && !(all_tokens.get(tokens.clone()).unwrap_or_default().iter()).any(|(_, it)| {
                    ends_at_first_braces(it.of(self.options.original_text), self.options)
                });
            let mut from = 0;
            loop {
                let found = match is_split_at_tokens {
                    true => tokens.next().and_then(|index| {
                        let (_, expression) = self.tree.interpolation_tokens.get(index)?;
                        Some((
                            expression.start.checked_sub(base + 2)? as usize,
                            expression.end.checked_sub(base)? as usize,
                        ))
                    }),
                    // `value.split(/\{\{(.+?)\}\}/s)`
                    false => strings::index_of(&value[from..], b"{{")
                        .map(|at| from + at)
                        .and_then(|open| {
                            let close = strings::index_of(value.get(open + 3..)?, b"}}")?;
                            Some((open, open + 3 + close))
                        }),
                };
                let text_end = found.map_or(value.len(), |(open, _)| open);
                if text_end > from {
                    let span = Span::new(base + from as u32, base + text_end as u32);
                    let text = self
                        .tree
                        .add(Node::text(slice(&value, from, text_end), span));
                    self.tree.insert_before(child, text);
                }
                let Some((open, close)) = found else {
                    break;
                };
                let inner = Span::new(base + open as u32 + 2, base + close as u32);
                let interpolation = self.tree.add(Node::new(
                    Kind::Interpolation,
                    Span::new(inner.start - 2, inner.end + 2),
                ));
                let text = self
                    .tree
                    .add(Node::text(slice(&value, open + 2, close), inner));
                self.tree.append_child(interpolation, text);
                self.tree.insert_before(child, interpolation);
                from = close + 2;
            }
            self.tree.remove(child);
            // Prettier's loop goes on with the second of the new nodes. They have no tokens.
            if is_split_at_tokens {
                let first = match prev {
                    Some(prev) => self.tree.next(prev),
                    None => self.tree.first_child(id),
                };
                next = first.and_then(|first| self.tree.next(first));
            }
        }
    }

    fn extract_whitespaces(&mut self, id: Id) {
        let is_blank = match self.tree.first_child(id) {
            None => true,
            Some(first) => {
                self.tree.next(first).is_none()
                    && self.tree[first].kind == Kind::Text
                    && self.tree[first].value.trim_ascii().is_empty()
            }
        };
        if is_blank {
            let has_dangling_spaces = self.tree.has_children(id);
            self.tree[id]
                .flags
                .set(Flags::HAS_DANGLING_SPACES, has_dangling_spaces);
            self.tree.clear_children(id);
            return;
        }
        let is_whitespace_sensitive = self.tree.is_whitespace_sensitive(id, self.options);
        let is_indentation_sensitive = is_pre_like(&self.tree[id]);
        if !is_whitespace_sensitive {
            let mut next_child = self.tree.first_child(id);
            while let Some(child) = next_child {
                let (prev, next) = (self.tree.prev(child), self.tree.next(child));
                next_child = next;
                if self.tree[child].kind != Kind::Text {
                    continue;
                }
                let value = &self.tree[child].value;
                let leading = value.len() - value.trim_ascii_start().len();
                let trailing = value.len() - leading - value[leading..].trim_ascii_end().len();
                let (is_all_whitespace, is_empty) =
                    (leading + trailing == value.len(), value.is_empty());
                if is_all_whitespace {
                    self.tree.remove(child);
                } else {
                    let node = &mut self.tree[child];
                    node.value = slice(&node.value, leading, node.value.len() - trailing);
                    node.span = Span::new(
                        node.span.start + leading as u32,
                        node.span.end.saturating_sub(trailing as u32),
                    );
                    node.flags.set(Flags::HAS_LEADING_SPACES, leading > 0);
                    node.flags.set(Flags::HAS_TRAILING_SPACES, trailing > 0);
                }
                if (leading > 0 || (is_all_whitespace && !is_empty))
                    && let Some(prev) = prev
                {
                    self.tree[prev].flags.insert(Flags::HAS_TRAILING_SPACES);
                }
                if (trailing > 0 || (is_all_whitespace && !is_empty))
                    && let Some(next) = next
                {
                    self.tree[next].flags.insert(Flags::HAS_LEADING_SPACES);
                }
            }
        }
        let flags = &mut self.tree[id].flags;
        flags.set(Flags::IS_WHITESPACE_SENSITIVE, is_whitespace_sensitive);
        flags.set(Flags::IS_INDENTATION_SENSITIVE, is_indentation_sensitive);
    }

    fn add_is_self_closing(&mut self, id: Id) {
        let node = &mut self.tree[id];
        let is_self_closing = !node.has_children_property()
            || (node.kind == Kind::Element
                && (node.tag_definition.is_void
                    || (node.has(Flags::HAS_END_SPAN) && node.start_span == node.end_span)));
        node.flags.set(Flags::IS_SELF_CLOSING, is_self_closing);
    }

    fn add_has_htm_component_closing_tag(&mut self, id: Id) {
        let node = &mut self.tree[id];
        if node.kind != Kind::Element {
            return;
        }
        // `/^<\s*\/\s*\/\s*>$/`
        let has_htm_component_closing_tag = node.end_span().is_some_and(|span| {
            let Some(mut rest) = span.of(self.options.original_text).strip_prefix(b"<") else {
                return false;
            };
            for expected in *b"//>" {
                match strings::trim_js_whitespace_start(rest).split_first() {
                    Some((&first, after)) if first == expected => rest = after,
                    _ => return false,
                }
            }
            rest.is_empty()
        });
        node.flags.set(
            Flags::HAS_HTM_COMPONENT_CLOSING_TAG,
            has_htm_component_closing_tag,
        );
    }

    fn add_is_space_sensitive(&mut self, id: Id, svg_text_edges: Option<SvgTextEdges>) {
        let Some(first) = self.tree.first_child(id) else {
            let is_sensitive = self.tree.is_dangling_space_sensitive(id, self.options)
                || svg_text_edges.is_some_and(|edges| edges.start && edges.end);
            self.tree[id]
                .flags
                .set(Flags::IS_DANGLING_SPACE_SENSITIVE, is_sensitive);
            return;
        };
        let mut next = Some(first);
        while let Some(child) = next {
            next = self.tree.next(child);
            let mut is_leading = self.tree.is_leading_space_sensitive(child, self.options);
            let mut is_trailing = self.tree.is_trailing_space_sensitive(child, self.options);
            // Prettier treats every SVG element as a block and puts it on its own line. Inside a `<text>` the elements
            // are one run of text, so `H<tspan>2</tspan>O` would render as "H 2 O". Nodes that already have whitespace
            // next to them keep Prettier's behavior.
            if let Some(edges) = svg_text_edges {
                let node = &self.tree[child];
                is_leading |= match self.tree.prev(child) {
                    Some(_) => !node.has(Flags::HAS_LEADING_SPACES),
                    None => edges.start,
                };
                is_trailing |= match next {
                    Some(_) => !node.has(Flags::HAS_TRAILING_SPACES),
                    None => edges.end,
                };
            }
            let flags = &mut self.tree[child].flags;
            flags.set(Flags::IS_LEADING_SPACE_SENSITIVE, is_leading);
            flags.set(Flags::IS_TRAILING_SPACE_SENSITIVE, is_trailing);
        }
        self.keep_inline_content_joined_across_hidden_blocks(first);
        // In order, so each node sees the final flag of its previous sibling and the not yet adjusted flag of its next
        // one.
        let mut next = Some(first);
        while let Some(child) = next {
            next = self.tree.next(child);
            if self
                .tree
                .prev_of(child)
                .is_some_and(|prev| !prev.has(Flags::IS_TRAILING_SPACE_SENSITIVE))
            {
                self.tree[child]
                    .flags
                    .remove(Flags::IS_LEADING_SPACE_SENSITIVE);
            }
            if self
                .tree
                .next_of(child)
                .is_some_and(|next| !next.has(Flags::IS_LEADING_SPACE_SENSITIVE))
            {
                self.tree[child]
                    .flags
                    .remove(Flags::IS_TRAILING_SPACE_SENSITIVE);
            }
        }
    }

    /// True for an element that renders nothing inline but that Prettier treats as a block.
    fn is_hidden_block(&self, id: Id) -> bool {
        let node = &self.tree[id];
        node.kind == Kind::Element
            && node.css_display == Display::Block
            && node.namespace.is_empty()
            && matches!(
                &node.name[..],
                b"script" | b"dialog" | b"param" | b"source" | b"track"
            )
    }

    /// Prettier puts a hidden block on its own line, so `a<script></script>b` renders as "a b". If the content before
    /// and after it is inline and there's no whitespace in between, this marks all of it as whitespace-sensitive so
    /// that none is added. `first` is the first sibling. The siblings must already have the sensitivity flags that
    /// Prettier computes.
    fn keep_inline_content_joined_across_hidden_blocks(&mut self, first: Id) {
        let can_be_space_sensitive = |node: &Node<'_>| {
            !matches!(node.kind, Kind::FrontMatter | Kind::AngularControlFlowBlock)
        };
        let mut next = Some(first);
        while let Some(start) = next {
            next = self.tree.next(start);
            if !self.is_hidden_block(start) {
                continue;
            }
            let mut end = start;
            while let Some(following) = self.tree.next(end).filter(|&it| {
                self.is_hidden_block(it) && !self.tree[it].has(Flags::HAS_LEADING_SPACES)
            }) {
                end = following;
            }
            next = self.tree.next(end);
            let (before, after) = (self.tree.prev(start), next);
            let leading = Flags::IS_LEADING_SPACE_SENSITIVE | Flags::HAS_LEADING_SPACES;
            let trailing = Flags::IS_TRAILING_SPACE_SENSITIVE | Flags::HAS_TRAILING_SPACES;
            if self.tree[start].flags & leading != Flags::IS_LEADING_SPACE_SENSITIVE
                || self.tree[end].flags & trailing != Flags::IS_TRAILING_SPACE_SENSITIVE
                || !before.is_none_or(|it| can_be_space_sensitive(&self.tree[it]))
                || !after.is_none_or(|it| can_be_space_sensitive(&self.tree[it]))
            {
                continue;
            }
            if let Some(before) = before {
                self.tree[before]
                    .flags
                    .insert(Flags::IS_TRAILING_SPACE_SENSITIVE);
            }
            if let Some(after) = after {
                self.tree[after]
                    .flags
                    .insert(Flags::IS_LEADING_SPACE_SENSITIVE);
            }
            let mut hidden = Some(start);
            while let Some(id) = hidden {
                self.tree[id]
                    .flags
                    .insert(Flags::IS_LEADING_SPACE_SENSITIVE | Flags::IS_TRAILING_SPACE_SENSITIVE);
                hidden = self.tree.next(id).filter(|_| id != end);
            }
        }
    }

    fn is_simple_element(&self, id: Id) -> bool {
        let node = &self.tree[id];
        node.kind == Kind::Element
            && !node.has_attrs()
            && !node.has_start_tag_comments()
            && self.tree.only_child(id).is_some_and(|only| {
                let only = &self.tree[only];
                only.kind == Kind::Text
                    && !only.value.iter().any(u8::is_ascii_whitespace)
                    && !only
                        .flags
                        .intersects(Flags::HAS_LEADING_SPACES | Flags::HAS_TRAILING_SPACES)
            })
            && node.has(Flags::IS_LEADING_SPACE_SENSITIVE | Flags::IS_TRAILING_SPACE_SENSITIVE)
            && !node
                .flags
                .intersects(Flags::HAS_LEADING_SPACES | Flags::HAS_TRAILING_SPACES)
            && self
                .tree
                .prev_of(id)
                .is_some_and(|prev| prev.kind == Kind::Text)
            && self
                .tree
                .next_of(id)
                .is_some_and(|next| next.kind == Kind::Text)
    }

    fn merge_simple_element_into_text(&mut self, id: Id) {
        let mut next_child = self.tree.first_child(id);
        while let Some(child) = next_child {
            next_child = self.tree.next(child);
            if !self.is_simple_element(child) {
                continue;
            }
            let (Some(prev), Some(next), Some(only)) = (
                self.tree.prev(child),
                self.tree.next(child),
                self.tree.first_child(child),
            ) else {
                continue;
            };
            next_child = self.tree.next(next);
            let mut value = std::mem::take(&mut self.tree[prev].value).into_owned();
            let (namespace, name) = self.tree[child].raw_name();
            for (open, close) in [
                (&b"<"[..], &self.tree[only].value[..]),
                (b"</", &self.tree[next].value),
            ] {
                value.extend_from_slice(open);
                if !namespace.is_empty() {
                    value.extend_from_slice(namespace);
                    value.push(b':');
                }
                value.extend_from_slice(name);
                value.push(b'>');
                value.extend_from_slice(close);
            }
            let (end, flags) = (self.tree[next].span.end, self.tree[next].flags);
            let text = &mut self.tree[prev];
            text.value = Cow::Owned(value);
            text.span.end = end;
            text.flags.set(
                Flags::IS_TRAILING_SPACE_SENSITIVE,
                flags.contains(Flags::IS_TRAILING_SPACE_SENSITIVE),
            );
            text.flags.set(
                Flags::HAS_TRAILING_SPACES,
                flags.contains(Flags::HAS_TRAILING_SPACES),
            );
            self.tree.remove(child);
            self.tree.remove(next);
        }
    }
}
