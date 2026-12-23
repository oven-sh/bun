//! What can follow a type that TypeScript's grammar has no place for: `T by P`, `T throws E`, `T needs F`, `T gives F`
//! and `T when C`, and the `origin` declaration. A word on the same line as the end of a type is an error in TypeScript,
//! so no program that it accepts has one.

use super::Parser;
use crate::Rejection;
use crate::token::T;
use bun_sema::hir::*;

fn kind_at(text: &[u8], start: u32, end: u32) -> Option<QualifierKind> {
    Some(match text.get(start as usize..end as usize)? {
        b"by" => QualifierKind::By,
        b"throws" => QualifierKind::Throws,
        b"needs" => QualifierKind::Needs,
        b"gives" => QualifierKind::Gives,
        b"when" => QualifierKind::When,
        b"refines" => QualifierKind::Refines,
        _ => return None,
    })
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    #[inline]
    pub(super) fn has_qualifiers(&self) -> bool {
        !self.options.language.is_javascript() && !self.options.dialect.is_typescript_5()
    }

    fn qualifier_kind(&self) -> Option<QualifierKind> {
        if self.token() != T::Identifier || self.newline_before() || self.lx.has_escape {
            return None;
        }
        kind_at(self.lx.src, self.lx.start, self.lx.end)
    }

    /// Call after a type, at an identifier on the line where the type ends.
    #[cold]
    #[inline(never)]
    pub(super) fn qualifiers(&mut self, ty: TypeNodeId) {
        while let Some(kind) = self.qualifier_kind() {
            let is_qualifier = match kind {
                QualifierKind::Throws => self.thrown_type(ty),
                _ => self.plain_qualifier(ty, kind),
            };
            if !is_qualifier {
                return;
            }
        }
    }

    fn is_operand_next(&mut self, can_be_any_type: bool) -> bool {
        self.look_ahead(|p| {
            p.next();
            !p.newline_before()
                && (p.token().is_identifier_or_keyword() || can_be_any_type && p.is_start_of_type())
        })
    }

    /// Any but `throws`. Returns false if it isn't one, or is an error.
    fn plain_qualifier(&mut self, ty: TypeNodeId, kind: QualifierKind) -> bool {
        if ty.is_none() || !self.is_operand_next(false) {
            return false;
        }
        let pos = self.pos();
        self.next();
        let start = self.pos();
        match kind {
            QualifierKind::Refines => self.refined_function(),
            _ => self.qualifier_operand(),
        }
        self.finish_qualifier(ty, kind, pos, start, TypeNodeId::NONE)
    }

    /// `throws unknown by guest needs F`: `by` belongs to the thrown type, and the rest to the type before `throws`.
    fn thrown_type(&mut self, ty: TypeNodeId) -> bool {
        if ty.is_none() || !self.is_operand_next(true) {
            return false;
        }
        let pos = self.pos();
        self.next();
        let start = self.pos();
        let thrown = self.unqualified_type();
        while self.qualifier_kind() == Some(QualifierKind::By) {
            if !self.plain_qualifier(thrown, QualifierKind::By) {
                return false;
            }
        }
        self.finish_qualifier(ty, QualifierKind::Throws, pos, start, thrown)
    }

    fn finish_qualifier(
        &mut self,
        ty: TypeNodeId,
        kind: QualifierKind,
        pos: u32,
        start: u32,
        operand_ty: TypeNodeId,
    ) -> bool {
        if self.has_failed() {
            return false;
        }
        let end = self.prev_end();
        let Some(node) = self.f.types.get_mut(ty.idx()) else {
            return false;
        };
        let end_of_type = std::mem::replace(&mut node.end, end);
        self.f.qualifiers.push(Qualifier {
            ty,
            kind,
            end_of_type,
            pos,
            operand: (start, end),
            operand_ty,
        });
        true
    }

    /// `Promise<T, E>` is a `Promise<T>` that rejects with an `E`.
    #[cold]
    #[inline(never)]
    pub(super) fn rejection_type(&mut self, ty: TypeNodeId, start: u32, args: IdList<TypeNodeId>) {
        let text = self.lx.src.get(start as usize..).unwrap_or_default();
        let is_promise = text.strip_prefix(b"Promise");
        if !is_promise.is_some_and(|rest| matches!(rest.first(), Some(b'<' | b' '))) {
            return;
        }
        let operand_ty = self.f.id_at(args, 1);
        let Some(thrown) = self.f.types.get(operand_ty.idx()) else {
            return;
        };
        self.f.qualifiers.push(Qualifier {
            ty,
            kind: QualifierKind::Rejects,
            end_of_type: thrown.pos,
            pos: thrown.pos,
            operand: (thrown.pos, thrown.end),
            operand_ty,
        });
    }

    /// Steps over a token, or over a whole template. Where an expression can start, a `/` starts a regular expression.
    fn step_over_token(&mut self) {
        // The open braces in each substitution.
        let mut open: Vec<u32> = Vec::new();
        loop {
            match (self.token(), open.last_mut()) {
                (T::TemplateHead, _) => open.push(0),
                (T::OpenBrace, Some(braces)) => *braces += 1,
                (T::CloseBrace, Some(0)) => {
                    self.lx.rescan_template_continuation();
                    if self.token() == T::TemplateTail {
                        open.pop();
                    }
                }
                (T::CloseBrace, Some(braces)) => *braces -= 1,
                _ => {}
            }
            let ends_operand = self.token().is_identifier_or_keyword()
                || matches!(
                    self.token(),
                    T::Number
                        | T::BigInt
                        | T::String
                        | T::Regex
                        | T::NoSubstitutionTemplate
                        | T::TemplateTail
                        | T::CloseBrace
                        | T::CloseParen
                        | T::CloseBracket
                );
            self.next();
            if !ends_operand && matches!(self.token(), T::Slash | T::SlashEquals) {
                self.lx.rescan_slash();
            }
            if open.is_empty() || self.token() == T::Eof || self.has_failed() {
                return;
            }
        }
    }

    /// `f on grant`, `args.every(isSafe) on value`
    fn refined_function(&mut self) {
        let mut depth = 0;
        loop {
            match self.token() {
                T::OpenParen | T::OpenBracket => depth += 1,
                T::CloseParen | T::CloseBracket => depth -= 1,
                T::Identifier if depth == 0 && self.is_at(b"on ") => {
                    self.next();
                    self.identifier_name();
                    return;
                }
                T::Eof | T::OpenBrace | T::CloseBrace | T::Semicolon => {
                    self.expect(T::Identifier);
                    return;
                }
                _ => {}
            }
            self.step_over_token();
            if self.has_failed() {
                return;
            }
        }
    }

    /// `F`, `F<..>` or `F(..)`
    fn qualifier_operand(&mut self) {
        self.identifier_name();
        let (open, close) = match self.token() {
            _ if self.newline_before() => return,
            T::LessThan => (T::LessThan, T::GreaterThan),
            T::OpenParen => (T::OpenParen, T::CloseParen),
            _ => return,
        };
        let mut depth = 0;
        loop {
            let token = self.token();
            if token == open {
                depth += 1;
            } else if token == close {
                depth -= 1;
            } else if matches!(token, T::Eof | T::OpenBrace | T::CloseBrace | T::Semicolon) {
                self.expect(close);
                return;
            }
            self.step_over_token();
            if depth == 0 || self.has_failed() {
                return;
            }
        }
    }

    /// At a `{`.
    #[inline]
    pub(super) fn is_start_of_condition(&mut self) -> bool {
        self.has_qualifiers()
            && self.look_ahead(|p| {
                p.next();
                let is_name = p.is_identifier();
                p.next();
                is_name && p.token() == T::Bar
            })
    }

    /// `{ x | x > 0 }`
    #[cold]
    #[inline(never)]
    pub(super) fn condition_type(&mut self) -> TypeNodeId {
        let pos = self.pos();
        self.next();
        let start = self.pos();
        let mut depth = 0;
        loop {
            match self.token() {
                T::CloseBrace if depth == 0 => break,
                T::OpenBrace | T::OpenParen | T::OpenBracket => depth += 1,
                T::CloseBrace | T::CloseParen | T::CloseBracket => depth -= 1,
                T::Eof | T::Semicolon => break,
                _ => {}
            }
            self.step_over_token();
            if self.has_failed() {
                break;
            }
        }
        let operand = (start, self.prev_end());
        self.expect(T::CloseBrace);
        let ty = self.finish_type(TypeNodeKind::Keyword(Keyword::Unknown), pos);
        if !self.has_failed() {
            self.f.qualifiers.push(Qualifier {
                ty,
                kind: QualifierKind::That,
                end_of_type: self.prev_end(),
                pos,
                operand,
                operand_ty: TypeNodeId::NONE,
            });
        }
        ty
    }

    #[inline]
    pub(super) fn is_origin_declaration(&mut self) -> bool {
        self.token() == T::Identifier
            && self.is_at(b"origin ")
            && self.has_qualifiers()
            && self.look_ahead(|p| {
                p.next();
                p.token().is_identifier_or_keyword()
                    && !p.newline_before()
                    && !matches!(p.token(), T::In | T::InstanceOf | T::As | T::Satisfies)
            })
    }

    #[inline]
    fn is_at(&self, text: &[u8]) -> bool {
        let rest = self.lx.src.get(self.lx.start as usize..);
        rest.is_some_and(|rest| rest.starts_with(text))
    }

    /// `origin host > user > repo | model`
    #[cold]
    #[inline(never)]
    pub(super) fn origin_declaration(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let from = self.pos();
        loop {
            if !self.token().is_identifier_or_keyword() {
                self.missing_identifier(0, 0);
                break;
            }
            self.next();
            if !self.eat(T::GreaterThan) && !self.eat(T::Bar) {
                break;
            }
        }
        let range = (from, self.prev_end());
        if self.f.origins.last().is_none_or(|last| last.0 < from) {
            self.f.origins.push(range);
        }
        self.semicolon();
        if self.has_failed() && !self.recovers() {
            self.reject(Rejection::Syntax);
        }
        self.add_stmt(StmtKind::Empty, start, Span::EMPTY)
    }
}
