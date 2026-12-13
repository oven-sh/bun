use super::{
    BinOp, Chain, Expr, ExprId, ExprKind, FAR_IN_BRACKETS, FileBuilder, FileIn, PropKey, Storage,
    UnOp,
};
use crate::atom::{Atom, known};

bitflags::bitflags! {
    #[derive(Copy, Clone, PartialEq, Eq, Hash, Debug, Default)]
    pub struct ExprFlags: u8 {
        const PARENTHESIZED = 1 << 0;
        const BRACKET_ACCESS = 1 << 1;
        const OPTIONAL_CHAIN_LINK = 1 << 2;
        const PRIVATE_NAME = 1 << 3;
        const TEMPLATE_LITERAL = 1 << 4;
        const RESOLVED_AT_RUNTIME = 1 << 5;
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
        self.expr_flags.get(e.idx()).copied().unwrap_or_default()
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
        match self.exprs.get(template.idx()).map(|expr| expr.kind) {
            Some(ExprKind::Template { exprs }) => exprs.len() + 1,
            _ => 1,
        }
    }

    #[inline]
    pub fn member_key(&self, e: ExprId) -> Option<(ExprId, MemberKey)> {
        match self.exprs.get(e.idx())?.kind {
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
        match self.exprs[e.idx()].kind {
            ExprKind::Dot {
                name_before_end: FAR_IN_BRACKETS,
                ..
            } if !self.is_js => self.written_kind(e),
            kind => kind,
        }
    }

    #[inline]
    pub fn is_written_in_brackets(&self, e: ExprId) -> bool {
        self.expr_flags(e).contains(ExprFlags::BRACKET_ACCESS)
    }

    pub fn keeps_brackets(&self, access: ExprId) -> bool {
        self.keeps_overloads && self.is_written_in_brackets(access)
    }

    /// `bun_ast::python::may_be_object`, where the file keeps overloads.
    pub fn may_be_overloaded(&self, e: ExprId, is_literal: &dyn Fn(ExprId) -> bool) -> bool {
        self.keeps_overloads && self.may_be_object(e, is_literal, 0)
    }

    /// `SideEffects::asks_for_truth`
    pub fn asks_for_truth(&self, mut test: ExprId, is_known: &dyn Fn(ExprId) -> bool) -> bool {
        loop {
            test = self.skip_type_assertions(test);
            match self.exprs[test.idx()].kind {
                _ if !self.keeps_overloads || is_known(test) => return false,
                ExprKind::Binary {
                    op: BinOp::And | BinOp::Or | BinOp::Comma,
                    right,
                    ..
                } => test = right,
                ExprKind::Call(call) | ExprKind::New(call) => return !self[call].is_pure,
                ExprKind::Object(props) => {
                    return (props.iter())
                        .any(|it| self[it].key == PropKey::Name(known::__proto__));
                }
                ExprKind::Class(class) => return self[class].extends.is_some(),
                ExprKind::ImportMeta
                | ExprKind::Fn(_)
                | ExprKind::Regex { .. }
                | ExprKind::Array(_) => return false,
                _ => return self.may_be_object(test, is_known, 0),
            }
        }
    }

    /// `__eq__` gets the other operand.
    pub fn compares_alone(&self, op: BinOp) -> bool {
        matches!(op, BinOp::EqEqEq | BinOp::NotEqEq)
            || (matches!(op, BinOp::EqEq | BinOp::NotEq) && !self.meets_python)
    }

    fn may_be_object(&self, e: ExprId, is_literal: &dyn Fn(ExprId) -> bool, depth: u32) -> bool {
        let may_be = |operand| depth > 8 || self.may_be_object(operand, is_literal, depth + 1);
        let e = self.skip_type_assertions(e);
        match self.exprs[e.idx()].kind {
            _ if is_literal(e) => false,
            ExprKind::Binary { op, left, right }
            | ExprKind::Assign {
                op: Some(op),
                target: left,
                value: right,
            } => match op {
                BinOp::EqEqEq | BinOp::NotEqEq | BinOp::Instanceof | BinOp::In | BinOp::UShr => {
                    false
                }
                BinOp::Comma => may_be(right),
                _ => may_be(right) || may_be(left),
            },
            ExprKind::Assign { value, .. } => may_be(value),
            ExprKind::Unary { op, operand } => match op {
                UnOp::Void | UnOp::Typeof | UnOp::Not | UnOp::Delete => false,
                _ => may_be(operand),
            },
            ExprKind::Cond { branches, .. } => {
                let branches = self.branches(branches);
                may_be(branches.yes) || may_be(branches.no)
            }
            ExprKind::Template { .. } | ExprKind::BigInt(_) => false,
            _ => true,
        }
    }

    pub fn index_member_key(&self, index: ExprId) -> MemberKey {
        match self.exprs.get(index.idx()).map(|expr| expr.kind) {
            Some(ExprKind::String(text)) => MemberKey::Name(text),
            Some(ExprKind::Template { exprs }) if exprs.is_empty() => {
                MemberKey::Name(self.id_at(self.template_texts(exprs), 0))
            }
            _ => MemberKey::Computed(index),
        }
    }

    fn is_literal_of_copied_factory(&self, key: ExprId) -> bool {
        let first = self.text.get(self.exprs[key.idx()].pos as usize);
        !self.copied_factories.is_empty()
            && matches!(self.exprs[key.idx()].kind, ExprKind::String(_))
            && !first.is_some_and(|first| matches!(first, b'"' | b'\'' | b'`'))
    }

    pub fn is_name_resolved_by_transpiler(&self, access: ExprId, name: &[u8]) -> bool {
        if let ExprKind::Index { index, .. } = self.exprs[access.idx()].kind
            && self.is_literal_of_copied_factory(index)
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
        match self.exprs.get(value.idx()).map(|expr| expr.kind) {
            Some(ExprKind::String(text)) => text,
            _ => {
                debug_assert!(false, "the value of a JSX attribute is a string");
                Atom::NONE
            }
        }
    }

    #[inline]
    pub fn type_assertion_operand(&self, e: ExprId) -> Option<ExprId> {
        match self.exprs.get(e.idx())?.kind {
            ExprKind::As { expr, .. }
            | ExprKind::Satisfies { expr, .. }
            | ExprKind::AsConst(expr)
            | ExprKind::NonNull(expr)
            | ExprKind::Instantiation { expr, .. } => Some(expr),
            _ => None,
        }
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
