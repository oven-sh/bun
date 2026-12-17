//! Where the nodes of a tree start and end.

use core::cell::RefCell;

use bun_alloc::Arena;
use bun_ast::coverage::{Span, Written};
use bun_ast::{Expr, ExprData, Loc, Ref, StmtNodeList, StoreRef, StoreStr};
use bun_collections::HashMap;
use bun_core::lexer::is_whitespace;
use bun_core::strings::lexer_step::next_codepoint_multibyte;

use crate::places::Numbered;

pub(crate) struct Comment {
    pub(crate) start: u32,
    pub(crate) end: u32,
    pub(crate) next_token: u32,
}

/// The first token of some code, and the token after it.
#[derive(Clone, Copy, Default)]
pub(crate) struct Tokens {
    pub(crate) start: u32,
    pub(crate) next: u32,
}

pub(crate) struct Tree<'a> {
    pub(crate) stmts: StoreRef<StmtNodeList>,
    pub(crate) arena: &'a Arena,
    name_of: &'a dyn Fn(Ref) -> StoreStr,
    operands: ByLoc,
    items: ByLoc,
    lists: ByLoc,
    pub(crate) text: &'a [u8],
    pub(crate) comments: Vec<Comment>,
    /// Many nodes can end at one token.
    far_starts: RefCell<HashMap<u32, u32>>,
}

pub(crate) fn offset(loc: Loc) -> u32 {
    loc.start as u32
}

/// Steps over a character.
fn is_space(text: &[u8], at: &mut usize) -> bool {
    let character = match text[*at] {
        first @ 0x80.. => next_codepoint_multibyte(text, at, first),
        byte => {
            *at += 1;
            byte.into()
        }
    };
    matches!(character, 0x0A | 0x0D | 0x2028 | 0x2029) || is_whitespace(character)
}

fn after_space(text: &[u8], start: u32) -> u32 {
    let (mut end, mut at) = (start as usize, start as usize);
    while at < text.len() && is_space(text, &mut at) {
        end = at;
    }
    end as u32
}

struct ByLoc {
    locs: Numbered,
    /// In `spans`, by the number of the `loc`.
    starts: Vec<u32>,
    spans: Vec<Span>,
}

impl ByLoc {
    fn new(text: &[u8], saved: &[Span]) -> ByLoc {
        let locs = Numbered::new(text.len(), saved.iter().map(|it| it.loc as usize));
        let number = |it: &Span| locs.number_of(it.loc as usize).unwrap_or_default() as usize;
        let (mut starts, mut end) = (vec![0; locs.count as usize + 1], 0);
        for it in saved {
            starts[number(it)] += 1;
        }
        for it in &mut starts {
            end += *it;
            *it = end;
        }
        let mut spans = saved.to_vec();
        for it in saved {
            let start = &mut starts[number(it)];
            *start -= 1;
            spans[*start as usize] = *it;
        }
        ByLoc {
            locs,
            starts,
            spans,
        }
    }

    /// From the outside.
    fn at(&self, loc: Loc) -> &[Span] {
        let number = self.locs.number_of(offset(loc) as usize);
        number.map_or(&[], |it| {
            &self.spans[self.starts[it as usize] as usize..self.starts[it as usize + 1] as usize]
        })
    }

    fn outermost(&self, loc: Loc) -> Tokens {
        let span = self.at(loc).first();
        let (start, next) = span.map_or_else(|| (offset(loc), 0), |it| (it.start, it.next));
        Tokens { start, next }
    }
}

/// In `e`, and not in the operand that it starts with. `None` if `e` has no other code.
fn outside_of_first_operand(e: &Expr) -> Option<Loc> {
    Some(match e.data {
        ExprData::EBinary(it) => it.right.loc,
        ExprData::EIf(it) => it.no.loc,
        ExprData::EIndex(it) => it.index.loc,
        ExprData::ECall(it) => it.args.first()?.loc,
        ExprData::ETemplate(it) => it.parts.first()?.value.loc,
        ExprData::EDot(_) => return None,
        ExprData::EUnary(it) if it.value.loc == e.loc => return None,
        _ => e.loc,
    })
}

impl<'a> Tree<'a> {
    pub(crate) fn new(written: Written<'a>) -> Tree<'a> {
        let mut comments = Vec::<Comment>::with_capacity(written.comments.len());
        for it in written.comments.iter().rev() {
            let next = after_space(written.text, offset(it.end()));
            let comment_after = comments.last().filter(|it| it.start == next);
            comments.push(Comment {
                start: offset(it.loc),
                end: offset(it.end()),
                next_token: comment_after.map_or(next, |it| it.next_token),
            });
        }
        comments.reverse();
        Tree {
            stmts: written.stmts,
            arena: written.arena,
            name_of: written.name_of,
            operands: ByLoc::new(written.text, &{ written.spans.operands }),
            items: ByLoc::new(written.text, &{ written.spans.items }),
            lists: ByLoc::new(written.text, &{ written.spans.lists }),
            text: written.text,
            comments,
            far_starts: RefCell::default(),
        }
    }

    pub(crate) fn name_of(&self, name: Ref) -> &'a [u8] {
        (self.name_of)(name).slice()
    }

    pub(crate) fn end_of_token_before(&self, token: u32) -> u32 {
        let first = (self.comments).partition_point(|it| it.next_token < token);
        let first = self.comments.get(first);
        self.before_space(first.map_or(token, |it| it.start.min(token)))
    }

    fn before_space(&self, end: u32) -> u32 {
        const FAR: usize = 256;
        let text = &self.text[..end as usize];
        let search = |from: Option<usize>| {
            let mut at = from.map_or(0, |it| text.len() - it);
            let mut start = at;
            while at < text.len() {
                if !is_space(text, &mut at) {
                    start = at;
                }
            }
            start as u32
        };
        match text.iter().rev().take(FAR).position(u8::is_ascii_graphic) {
            Some(near) => search(Some(near)),
            None => *(self.far_starts.borrow_mut().entry(end))
                .or_insert_with(|| search(text.iter().rev().position(u8::is_ascii_graphic))),
        }
    }

    /// The start of `written`, which is the token before `token` or as long as it.
    pub(crate) fn token_before(&self, token: u32, written: &str) -> u32 {
        (self.end_of_token_before(token)).saturating_sub(written.len() as u32)
    }

    /// Of what has `token` after words, `*`, `[` or `...`, in a list with commas.
    pub(crate) fn start_of_element(&self, mut token: u32) -> u32 {
        loop {
            let before = self.token_before(token, ",");
            if before == 0 || matches!(self.text[before as usize], b',' | b'(' | b'{') {
                return token;
            }
            token = before;
        }
    }

    /// The parser drops those of the function at `loc`.
    pub(crate) fn labels_and_function(&self, loc: Loc) -> &[Span] {
        self.items.at(loc)
    }

    /// Of a statement or an element of a class.
    pub(crate) fn tokens_of_item(&self, loc: Loc) -> Tokens {
        self.items.outermost(loc)
    }

    /// With its parentheses and types. Not for the start of another expression.
    pub(crate) fn tokens_of(&self, e: &Expr) -> Tokens {
        self.operands.outermost(e.loc)
    }

    /// After the brace or from the `case` at `loc`.
    pub(crate) fn tokens_of_list(&self, loc: Loc) -> Tokens {
        let is_brace = self.text.get(loc.i()) == Some(&b'{');
        let (Ok(number) | Err(number)) =
            (self.lists.locs).number_of(loc.i() + usize::from(is_brace));
        let Span { start, next, .. } = self.lists.spans[number as usize];
        Tokens { start, next }
    }

    /// What `e` is the start of in parentheses or after a type, from the outside, and the start of `e`.
    fn around(&self, e: &Expr) -> (&[Span], u32) {
        let spans = self.operands.at(e.loc);
        let inside = outside_of_first_operand(e).map_or(u32::MAX, offset);
        let around = spans.iter().take_while(|it| inside < it.rest).count();
        let start = spans
            .get(around)
            .map_or_else(|| offset(e.loc), |it| it.start);
        (&spans[..around], start)
    }

    pub(crate) fn start(&self, e: &Expr) -> u32 {
        self.around(e).1
    }

    /// Of `e` and of what it is the start of.
    pub(crate) fn starts(&self, e: &Expr) -> impl Iterator<Item = u32> {
        let (around, start) = self.around(e);
        let spans = &self.operands.at(e.loc)[around.len()..];
        // `<T>a()` is `<T>(a())`.
        let is_operator = matches!(e.data, ExprData::EBinary(_) | ExprData::EIf(_));
        let after_types = (spans.array_windows())
            .take_while(move |[it, _]| !is_operator && self.starts_with(it, b'<'))
            .map(|[_, it]| it);
        (around.iter().chain(after_types).map(|it| it.start)).chain([start])
    }

    fn starts_with(&self, span: &Span, token: u8) -> bool {
        span.start != span.loc && self.text[span.start as usize] == token
    }

    /// For an operand of `&&`, `||` or `??` that is such an expression too, or for a name on its own.
    pub(crate) fn has_type(&self, e: &Expr, start: u32) -> bool {
        let mut around = self.around(e).0.iter().filter(|it| it.start >= start);
        !around.all(|it| {
            (it.start == it.loc || self.starts_with(it, b'('))
                && (it.rest == it.next || matches!(self.text[it.rest as usize], b'&' | b'|' | b'?'))
        })
    }

    pub(crate) fn range(&self, tokens: Tokens) -> (u32, u32) {
        (tokens.start, self.end_of_token_before(tokens.next))
    }

    /// `tokens`, and what is in each pair of parentheses around `e`.
    pub(crate) fn layers(&self, e: &Expr, mut tokens: Tokens) -> impl Iterator<Item = Tokens> {
        let spans = self.operands.at(e.loc);
        let all = tokens;
        let inside = spans.array_windows().filter_map(move |[it, inside]| {
            let is_all = (it.start, it.rest) == (tokens.start, tokens.next);
            (is_all && self.starts_with(it, b'(')).then(|| {
                (tokens.start, tokens.next) = (inside.start, self.token_before(it.rest, ")"));
                tokens
            })
        });
        core::iter::once(all).chain(inside)
    }

    pub(crate) fn range_without_parentheses(&self, e: &Expr, tokens: Tokens) -> (u32, u32) {
        self.range(self.layers(e, tokens).last().unwrap_or(tokens))
    }
}
