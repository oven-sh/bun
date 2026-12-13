use super::{Chain, Expr, ExprId, ExprKind, FAR_IN_BRACKETS, FileBuilder, FileIn, Items, Storage};
use crate::atom::Atom;

bitflags::bitflags! {
    #[derive(Copy, Clone, PartialEq, Eq, Hash, Debug, Default)]
    pub struct ExprFlags: u8 {
        const PARENTHESIZED = 1 << 0;
        const BRACKET_ACCESS = 1 << 1;
        const OPTIONAL_CHAIN_LINK = 1 << 2;
        const PRIVATE_NAME = 1 << 3;
        const TEMPLATE_LITERAL = 1 << 4;
        const RESOLVED_AT_RUNTIME = 1 << 5;
        /// A literal that the copy of a factory has where the source reads a parameter.
        const PASSED_LITERAL = 1 << 6;
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct TemplatePart {
    pub cooked: Option<Atom>,
    pub raw: Atom,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum MemberKey {
    Name(Atom),
    PrivateName(Atom),
    Computed(ExprId),
}

#[inline]
pub fn kind_flags(kind: &ExprKind) -> ExprFlags {
    match *kind {
        ExprKind::Dot { chain, .. } => chain_flags(chain),
        ExprKind::Index { chain, .. } => ExprFlags::BRACKET_ACCESS | chain_flags(chain),
        ExprKind::PrivateIdentifier(_) => ExprFlags::PRIVATE_NAME,
        _ => ExprFlags::empty(),
    }
}

#[inline]
pub(super) fn chain_flags(chain: Chain) -> ExprFlags {
    match chain {
        Chain::Start => ExprFlags::OPTIONAL_CHAIN_LINK,
        Chain::No | Chain::Continue => ExprFlags::empty(),
    }
}

impl<S: Storage> FileIn<S> {
    #[inline]
    pub fn expr_flags(&self, e: ExprId) -> ExprFlags {
        self.expr_flags.item(e.idx()).copied().unwrap_or_default()
    }

    pub fn template_parts(&self, template: ExprId) -> &[TemplatePart] {
        let starts = &self.template_part_starts;
        let Ok(at) = starts.binary_search_by_key(&template, |start| start.0) else {
            return &[];
        };
        let first = starts[at].1 as usize;
        let len = self.template_part_count(template);
        self.template_parts.get(first..first + len).unwrap_or(&[])
    }

    pub(super) fn template_part_count(&self, template: ExprId) -> usize {
        match self.exprs.item(template.idx()).map(|expr| expr.kind) {
            Some(ExprKind::Template { exprs }) => exprs.len() + 1,
            _ => 1,
        }
    }

    #[inline]
    pub fn member_key(&self, e: ExprId) -> Option<(ExprId, MemberKey)> {
        match self.exprs.item(e.idx())?.kind {
            ExprKind::Dot { obj, name, .. }
                if self.expr_flags(e).contains(ExprFlags::PRIVATE_NAME) =>
            {
                Some((obj, MemberKey::PrivateName(name)))
            }
            ExprKind::Dot { obj, name, .. } => Some((obj, MemberKey::Name(name))),
            ExprKind::Index { obj, index, .. } => Some((obj, self.index_member_key(index))),
            _ => None,
        }
    }

    #[inline]
    pub fn written_kind(&self, e: ExprId) -> ExprKind {
        match self.exprs[e.idx()].kind {
            ExprKind::Dot {
                obj,
                chain,
                name_before_end: FAR_IN_BRACKETS,
                ..
            } => {
                let index = ExprId(e.0 - 1);
                ExprKind::Index { obj, index, chain }
            }
            kind => kind,
        }
    }

    #[inline]
    pub fn checked_kind(&self, e: ExprId) -> ExprKind {
        match self[e].kind {
            ExprKind::Dot {
                name_before_end: FAR_IN_BRACKETS,
                ..
            } if !self.is_js() => self.written_kind(e),
            kind => kind,
        }
    }

    #[inline]
    pub fn is_written_in_brackets(&self, e: ExprId) -> bool {
        self.expr_flags(e).contains(ExprFlags::BRACKET_ACCESS)
    }

    pub fn index_member_key(&self, index: ExprId) -> MemberKey {
        match self.exprs.item(index.idx()).map(|expr| expr.kind) {
            Some(ExprKind::String(text)) => MemberKey::Name(text),
            Some(ExprKind::Template { exprs }) if exprs.is_empty() => {
                MemberKey::Name(self.id_at(self.template_texts(exprs), 0))
            }
            _ => MemberKey::Computed(index),
        }
    }

    pub fn is_name_resolved_by_transpiler(&self, access: ExprId, name: &[u8]) -> bool {
        if let ExprKind::Index { index, .. } = self.exprs[access.idx()].kind
            && self.expr_flags(index).contains(ExprFlags::PASSED_LITERAL)
        {
            return false;
        }
        !self.is_written_in_brackets(access) || name.is_ascii()
    }

    pub fn jsx_attribute_text(&self, value: ExprId) -> Atom {
        let texts = &self.jsx_attribute_texts;
        if let Ok(at) = texts.binary_search_by_key(&value, |text| text.0) {
            return texts[at].1;
        }
        match self.exprs.item(value.idx()).map(|expr| expr.kind) {
            Some(ExprKind::String(text)) => text,
            _ => {
                debug_assert!(false, "the value of a JSX attribute is a string");
                Atom::NONE
            }
        }
    }

    #[inline]
    pub fn type_assertion_operand(&self, e: ExprId) -> Option<ExprId> {
        match self.exprs.item(e.idx())?.kind {
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr)
            | ExprKind::Instantiation { expr, .. } => Some(expr),
            _ => None,
        }
    }

    #[inline]
    pub fn is_count(&self, e: ExprId) -> bool {
        self.has_counters
            && matches!(self.exprs.item(e.idx()).map(|it| it.kind), Some(ExprKind::Call(it)) if self[it].close_pos == super::COUNTS_COVERAGE)
    }

    #[inline]
    pub fn is_count_statement(&self, s: super::StmtId) -> bool {
        self.has_counters
            && matches!(self.stmts.item(s.idx()).map(|it| it.kind), Some(super::StmtKind::Expr(it)) if self.is_count(it))
    }

    /// What is written where a counter and one statement stand for the body `s`. `NONE` for an `else` that is not written.
    pub fn body_without_counters(&self, s: super::StmtId) -> super::StmtId {
        if !self.has_counters {
            return s;
        }
        match self.stmts.item(s.idx()).map(|it| it.kind) {
            Some(super::StmtKind::Expr(it)) if self.is_count(it) => super::StmtId::NONE,
            Some(super::StmtKind::Block(list)) if list.len() == 2 => {
                let first: super::StmtId = self.id_at(list, 0);
                match self[first].start == self[s].start && self.is_count_statement(first) {
                    true => self.id_at(list, 1),
                    false => s,
                }
            }
            _ => s,
        }
    }

    /// To look at, not to lower in the place of `list`.
    pub fn statements_without_counters(
        &self,
        list: super::IdList<super::StmtId>,
    ) -> impl Iterator<Item = super::StmtId> {
        self.ids(list).filter(|&it| !self.is_count_statement(it))
    }

    /// To look at, not to lower in the place of `list`.
    pub fn declarations_without_counters(
        &self,
        list: super::Span<super::VarDeclId>,
    ) -> impl Iterator<Item = super::VarDeclId> {
        list.iter().filter(|&it| !self.is_count(self[it].init))
    }

    /// To look at, not to lower in the place of `e`.
    #[inline]
    pub fn without_counters(&self, mut e: ExprId) -> ExprId {
        while self.has_counters
            && let Some(ExprKind::Binary { op, left, right }) =
                self.exprs.item(e.idx()).map(|it| it.kind)
            && op == super::BinOp::Comma
            && self.is_count(left)
        {
            e = right;
        }
        e
    }

    /// To look at, not to lower in the place of `e`.
    #[inline]
    pub fn skip_counters_and_type_assertions(&self, e: ExprId) -> ExprId {
        let mut e = self.without_counters(e);
        while let Some(operand) = self.type_assertion_operand(e) {
            e = self.without_counters(operand);
        }
        e
    }

    #[inline]
    pub fn skip_type_assertions(&self, mut e: ExprId) -> ExprId {
        while let Some(operand) = self.type_assertion_operand(e) {
            e = operand;
        }
        e
    }
}

impl FileBuilder {
    #[inline]
    pub fn add_flags(&mut self, e: ExprId, flags: ExprFlags) {
        self.expr_flags[e.idx()] |= flags;
    }

    #[inline]
    pub fn pop_expr(&mut self) -> Option<Expr> {
        self.expr_flags.pop();
        self.exprs.pop()
    }
}
