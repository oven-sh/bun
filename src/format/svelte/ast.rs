//! The AST that `svelte/compiler` returns from `parse(text, { modern: true })`, limited to what
//! `prettier-plugin-svelte` reads. JavaScript is stored only as spans.

use crate::options::ScriptLanguage;
use crate::text::CommentKind;
use std::borrow::Cow;

pub type Id = u32;
pub type FragmentId = u32;

#[derive(Debug, Copy, Clone, Default, PartialEq, Eq)]
pub struct Span {
    pub start: u32,
    pub end: u32,
}

impl Span {
    pub(crate) fn new(start: usize, end: usize) -> Span {
        Span {
            start: start as u32,
            end: end as u32,
        }
    }

    pub fn of(self, text: &[u8]) -> &[u8] {
        text.get(self.start as usize..self.end as usize)
            .unwrap_or_default()
    }
}

/// An expression's ESTree node type. Only the types that some code checks get their own variant.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionKind {
    Identifier,
    StringLiteral,
    /// The text of `this="a"`, which Svelte turns into a string literal.
    Text,
    /// `null`, a number, `true`, a regular expression ..
    OtherLiteral,
    Sequence,
    Call,
    Object,
    Other,
}

/// An expression. `span` is the node without its surrounding parentheses.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct Expression {
    pub span: Span,
    pub kind: ExpressionKind,
    /// Start of the first of its `leadingComments`, or of the node if it has none.
    pub(crate) from: u32,
    /// The node with its surrounding parentheses, plus the comments before, between and after them.
    pub outer: Span,
    /// svelte-eslint-parser's `hasTypeInfo`: true if it states its own type, so no type is given to it.
    pub has_type_info: bool,
}

impl Expression {
    /// An expression without parentheses or comments around it.
    pub(crate) fn new(span: Span, kind: ExpressionKind) -> Expression {
        Expression {
            span,
            kind,
            from: span.start,
            outer: span,
            has_type_info: false,
        }
    }

    /// The start of its first leading comment, or otherwise its own start.
    pub fn from(self) -> u32 {
        self.from
    }
}

/// A pattern, with its type annotation.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct Pattern {
    /// Extends to the end of the annotation, unless the pattern is an identifier.
    pub span: Span,
    /// `typeAnnotation.typeAnnotation`, starting at the first comment after the `:`.
    pub(crate) annotation: Option<Span>,
    /// True for comments in the pattern or in the annotation.
    pub(crate) has_comments: bool,
}

impl Pattern {
    /// The span including the annotation, which an identifier's `span` excludes.
    pub fn with_annotation(self) -> Span {
        Span {
            start: self.span.start,
            end: (self.annotation).map_or(self.span.end, |it| it.end.max(self.span.end)),
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ElementKind {
    RegularElement,
    Component,
    TitleElement,
    SlotElement,
    SvelteHead,
    SvelteOptions,
    SvelteWindow,
    SvelteDocument,
    SvelteBody,
    SvelteElement,
    SvelteComponent,
    SvelteSelf,
    SvelteFragment,
    SvelteBoundary,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum DirectiveKind {
    Use,
    Animate,
    Bind,
    Class,
    On,
    Let,
    /// A transition with `intro`.
    In,
    /// A transition with `outro`.
    Out,
    /// A transition with both.
    Transition,
}

impl DirectiveKind {
    pub(crate) fn name(self) -> &'static str {
        match self {
            DirectiveKind::Use => "UseDirective",
            DirectiveKind::Animate => "AnimateDirective",
            DirectiveKind::Bind => "BindDirective",
            DirectiveKind::Class => "ClassDirective",
            DirectiveKind::On => "OnDirective",
            DirectiveKind::Let => "LetDirective",
            DirectiveKind::In | DirectiveKind::Out | DirectiveKind::Transition => {
                "TransitionDirective"
            }
        }
    }
}

/// `attribute.value`
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Value {
    True,
    /// An `ExpressionTag`.
    Tag(Id),
    /// `Text` and `ExpressionTag`.
    Parts(Vec<Id>),
}

impl Value {
    /// Its `Text` and `ExpressionTag` nodes.
    pub fn parts(&self) -> &[Id] {
        match self {
            Value::True => &[],
            Value::Tag(tag) => std::slice::from_ref(tag),
            Value::Parts(parts) => parts,
        }
    }
}

/// The `this` of `<svelte:component this={..}>` and `<svelte:element this={..}>`.
#[derive(Debug, Copy, Clone)]
pub struct This {
    /// `expression` of the component, `tag` of the element.
    pub(crate) expression: Expression,
    /// The attribute, which isn't in `attributes`.
    pub definition: Id,
}

#[derive(Debug, Clone)]
pub struct Element<'a> {
    pub kind: ElementKind,
    pub name: &'a [u8],
    pub attributes: Vec<Id>,
    pub fragment: FragmentId,
    pub this: Option<This>,
    /// The span of the `this` attribute, if its value has several parts and `this` above is only the first:
    /// `this="h{level}"`.
    pub(crate) multipart_this_attribute: Option<Span>,
    /// Offset of the start tag's `>` or `/>`.
    pub start_tag_end: u32,
    /// True if the start tag ends with `/>`.
    pub is_self_closing: bool,
}

/// `context`
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ScriptContext {
    /// `root.instance`
    Instance,
    /// `root.module`
    Module,
}

#[derive(Debug, Clone)]
pub enum Kind<'a> {
    /// The printer trims it and merges adjacent text nodes.
    Text {
        raw: Cow<'a, [u8]>,
    },
    Comment {
        data: &'a [u8],
    },
    Element(Box<Element<'a>>),
    Attribute {
        name: &'a [u8],
        value: Value,
    },
    SpreadAttribute(Expression),
    AttachTag(Expression),
    Directive {
        kind: DirectiveKind,
        name: &'a [u8],
        modifiers: Vec<&'a [u8]>,
        expression: Option<Expression>,
    },
    StyleDirective {
        name: &'a [u8],
        modifiers: Vec<&'a [u8]>,
        value: Value,
    },
    ExpressionTag(Expression),
    HtmlTag(Expression),
    RenderTag(Expression),
    /// The declarator, and its `init`.
    ConstTag(Span, Expression),
    /// The declaration.
    DeclarationTag(Span),
    DebugTag(Vec<Span>),
    IfBlock {
        is_else_if: bool,
        test: Expression,
        consequent: FragmentId,
        alternate: Option<FragmentId>,
    },
    EachBlock {
        expression: Expression,
        context: Option<Pattern>,
        index: Option<&'a [u8]>,
        key: Option<Expression>,
        body: FragmentId,
        fallback: Option<FragmentId>,
    },
    AwaitBlock {
        expression: Expression,
        value: Option<Pattern>,
        error: Option<Pattern>,
        pending: Option<FragmentId>,
        then: Option<FragmentId>,
        catch: Option<FragmentId>,
    },
    KeyBlock {
        expression: Expression,
        fragment: FragmentId,
    },
    SnippetBlock {
        /// The name.
        expression: Span,
        /// Just past the parameters' `)`.
        end_of_parameters: u32,
        body: FragmentId,
    },
    Script {
        script_context: ScriptContext,
        attributes: Vec<Id>,
        /// The text between the tags.
        content: Span,
    },
    StyleSheet {
        attributes: Vec<Id>,
        content: Span,
    },
}

#[derive(Debug, Clone)]
pub struct Node<'a> {
    pub kind: Kind<'a>,
    pub start: u32,
    pub end: u32,
}

/// `//` or `/* */` between attributes, or in an expression.
#[derive(Debug, Copy, Clone)]
pub(crate) struct Comment {
    pub(crate) span: Span,
    pub(crate) kind: CommentKind,
}

#[derive(Debug, Default)]
pub struct Tree<'a> {
    pub(crate) nodes: Vec<Node<'a>>,
    pub(crate) fragments: Vec<Vec<Id>>,
    /// `root.fragment`
    pub fragment: FragmentId,
    /// `<svelte:options>`, which isn't in the fragment.
    pub options: Option<Id>,
    pub module: Option<Id>,
    pub instance: Option<Id>,
    pub css: Option<Id>,
    /// Only the comments between attributes.
    pub(crate) comments: Vec<Comment>,
    /// The plugin's `_svelte_ts` (a `<script>` or `<style>` has `lang="ts"`), or Svelte's `ts`.
    pub(crate) language: ScriptLanguage,
    /// The tags that open blocks, `{#if a}`, in reading order.
    pub open_tags: Vec<(Id, Span)>,
    /// The end tags of the elements and blocks that have one, `</p>` and `{/if}`, in reading order. An `{:else if}` has
    /// the `{/if}` of its enclosing block.
    pub end_tags: Vec<(Id, Span)>,
    /// The tag that each clause fragment starts after: `{:else}`, `{:else if a}`, `{:then v}`, `{:catch e}`.
    pub clause_tags: Vec<(FragmentId, Span)>,
}

impl<'a> Tree<'a> {
    pub(crate) fn add(&mut self, kind: Kind<'a>, start: usize, end: usize) -> Id {
        self.nodes.push(Node {
            kind,
            start: start as u32,
            end: end as u32,
        });
        (self.nodes.len() - 1) as Id
    }

    pub(crate) fn add_fragment(&mut self) -> FragmentId {
        self.fragments.push(Vec::new());
        (self.fragments.len() - 1) as FragmentId
    }

    pub fn fragment(&self, id: FragmentId) -> &[Id] {
        self.fragments.get(id as usize).map_or(&[], |it| &it[..])
    }

    /// The component's top-level nodes in source order: the scripts, the style sheet, `<svelte:options>` and the
    /// fragment's contents.
    pub fn top_level(&self) -> Vec<Id> {
        let outside = [self.module, self.instance, self.css, self.options];
        let mut all: Vec<Id> = outside.into_iter().flatten().collect();
        all.extend_from_slice(self.fragment(self.fragment));
        crate::sort::sort_by_key(&mut all, |&it| self[it].start);
        all
    }
}

/// The span of `part` in `text`, if it's a slice of it, as the tree's names are: an `{#each}`'s index, a directive's
/// name and a component's name.
pub fn span_in(text: &[u8], part: &[u8]) -> Option<Span> {
    let start = part.as_ptr().addr().checked_sub(text.as_ptr().addr())?;
    let end = start.checked_add(part.len())?;
    (end <= text.len()).then(|| Span::new(start, end))
}

impl<'a> std::ops::Index<Id> for Tree<'a> {
    type Output = Node<'a>;

    fn index(&self, id: Id) -> &Node<'a> {
        &self.nodes[id as usize]
    }
}

impl<'a> std::ops::IndexMut<Id> for Tree<'a> {
    fn index_mut(&mut self, id: Id) -> &mut Node<'a> {
        &mut self.nodes[id as usize]
    }
}
