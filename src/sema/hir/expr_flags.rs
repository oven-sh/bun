use super::{Chain, Expr, ExprId, ExprKind, FAR_IN_BRACKETS, FileBuilder, FileIn, Items, Storage};
use crate::atom::Atom;

bitflags::bitflags! {
    #[derive(Copy, Clone, PartialEq, Eq, Hash, Debug, Default)]
    pub struct ExprFlags: u16 {
        const PARENTHESIZED = 1 << 0;
        const BRACKET_ACCESS = 1 << 1;
        const OPTIONAL_CHAIN_LINK = 1 << 2;
        const PRIVATE_NAME = 1 << 3;
        const TEMPLATE_LITERAL = 1 << 4;
        const RESOLVED_AT_RUNTIME = 1 << 5;
        /// A literal that the copy of a factory has where the source reads a parameter.
        const PASSED_LITERAL = 1 << 6;
        /// From the React Compiler, which runs after the parser has applied `--define`.
        const REPLACED_BY_PARSER = 1 << 7;
        /// Part of the value of a `--define`. Its id can be higher than its parent's.
        const WRITTEN_FOR_DEFINE = 1 << 8;
        /// The bits that hold a [`Proposal`].
        const PROPOSAL = 0xF << 12;
    }
}

/// The proposal that an expression stands for, named after Babel's node where it has one. `proposals/` in
/// `bun_sema_parser` says which kind of expression stands for which.
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Proposal {
    FunctionSent,
    ThrowExpression,
    ArgumentPlaceholder,
    V8IntrinsicIdentifier,
    VoidPattern,
    HackPipeline,
    TopicReference,
    FSharpPipeline,
    BindExpression,
    DoExpression,
    ModuleExpression,
    ImportSync,
}

impl Proposal {
    /// Indexed by discriminant.
    const ALL: [Proposal; 12] = [
        Proposal::FunctionSent,
        Proposal::ThrowExpression,
        Proposal::ArgumentPlaceholder,
        Proposal::V8IntrinsicIdentifier,
        Proposal::VoidPattern,
        Proposal::HackPipeline,
        Proposal::TopicReference,
        Proposal::FSharpPipeline,
        Proposal::BindExpression,
        Proposal::DoExpression,
        Proposal::ModuleExpression,
        Proposal::ImportSync,
    ];
    const SHIFT: u32 = ExprFlags::PROPOSAL.bits().trailing_zeros();
}

const _: () = {
    assert!(Proposal::ALL.len() <= (ExprFlags::PROPOSAL.bits() >> Proposal::SHIFT) as usize);
    let mut at = 0;
    while at < Proposal::ALL.len() {
        assert!(Proposal::ALL[at] as usize == at);
        at += 1;
    }
};

impl From<Proposal> for ExprFlags {
    fn from(proposal: Proposal) -> ExprFlags {
        ExprFlags::from_bits_retain((proposal as u16 + 1) << Proposal::SHIFT)
    }
}

impl ExprFlags {
    #[inline]
    pub fn proposal(self) -> Option<Proposal> {
        let index = usize::from(self.bits() >> Proposal::SHIFT).checked_sub(1)?;
        Proposal::ALL.get(index).copied()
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

    /// No `--define` applies to it, because none applies twice.
    pub fn is_replaced_by_parser(&self, e: ExprId) -> bool {
        self.expr_flags(e)
            .intersects(ExprFlags::REPLACED_BY_PARSER | ExprFlags::WRITTEN_FOR_DEFINE)
    }

    /// Whether all of `value` stands in front of `name`.
    #[inline]
    pub fn ends_before(&self, value: ExprId, name: ExprId) -> bool {
        value < name
            && (!self
                .expr_flags(name)
                .contains(ExprFlags::WRITTEN_FOR_DEFINE)
                || self.exprs[value.idx()].end <= self.exprs[name.idx()].pos)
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
