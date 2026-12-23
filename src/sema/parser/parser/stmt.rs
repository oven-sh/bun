//! Statements and declarations.

use super::declared::Declares;
use super::runtime_syntax::Prologue;
use super::{ListKind, Parser, ctx, oxc, take_span};
use crate::token::T;
use crate::{Goal, Rejection};
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;
use bun_sema::resolve::ParserFamily;

/// Where a node's first token starts (`pos`), and `node.Pos()` (`full`).
#[derive(Copy, Clone)]
pub(crate) struct Start {
    pub(crate) pos: u32,
    pub(crate) full: u32,
}

/// `ModifierToFlag`
pub(crate) fn modifier_flag(token: T) -> Flags {
    match token {
        T::Abstract => Flags::ABSTRACT,
        T::Accessor => Flags::ACCESSOR,
        T::Async => Flags::ASYNC,
        T::Const => Flags::CONST,
        T::Declare => Flags::AMBIENT,
        T::Default => Flags::DEFAULT,
        T::Export => Flags::EXPORT,
        T::In => Flags::IN,
        T::Out => Flags::OUT,
        T::Override => Flags::OVERRIDE,
        T::Private => Flags::PRIVATE,
        T::Protected => Flags::PROTECTED,
        T::Public => Flags::PUBLIC,
        T::Readonly => Flags::READONLY,
        T::Static => Flags::STATIC,
        _ => Flags::empty(),
    }
}

/// Caches `is_start_of_declaration`'s result for a long run of modifiers. `answer` applies to every
/// token that starts between `from` and `to`, in `context`.
#[derive(Copy, Clone)]
pub(crate) struct DeclarationScan {
    pub(crate) from: u32,
    pub(crate) to: u32,
    pub(crate) context: u32,
    pub(crate) answer: bool,
}

/// `parseModifiersEx`'s arguments, which depend on what the modifiers are on.
#[derive(Copy, Clone, PartialEq)]
pub(crate) enum ModifiersOf {
    /// A statement, a class expression, a parameter or a member of an object literal. Decorators are allowed.
    Declaration,
    /// `const` is a modifier.
    TypeParameter,
    TypeMember,
    /// Decorators are allowed, `const` is a modifier, and the `static` of `static {` isn't.
    ClassMember,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Jump {
    Continue,
    Break,
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    #[inline(always)]
    pub(crate) fn start(&self) -> Start {
        Start {
            pos: self.lx.start,
            full: self.lx.full_start,
        }
    }

    /// `finishNode` for a statement that ends with the previous token.
    #[inline]
    pub(crate) fn add_stmt(
        &mut self,
        kind: StmtKind,
        start: Start,
        modifiers: Span<ModifierId>,
    ) -> StmtId {
        let id = StmtId(self.f.stmts.len() as u32);
        if !modifiers.is_empty() {
            self.f.modifiers_of_stmts.push((id, modifiers));
        }
        self.finish_statement(id, &kind, start.pos, self.prev_end());
        self.f.stmts.push(Stmt {
            kind,
            start: start.pos,
            loc: TextRange {
                pos: start.full,
                end: self.prev_end(),
            },
        });
        id
    }

    /// `parseStatement`
    ///
    /// Anything with a large stack frame is kept out of line, because this frame is paid at each
    /// level of `if (a) if (b) ..`.
    pub(crate) fn statement(&mut self) -> StmtId {
        if self.is_too_deep() {
            return StmtId::NONE;
        }
        let start = self.start();
        match self.token() {
            T::Semicolon => {
                self.next();
                self.add_stmt(StmtKind::Empty, start, Span::EMPTY)
            }
            T::OpenBrace => self.block(),
            T::Var | T::Const => self.declaration(),
            T::Let if self.is_let_declaration() => self.declaration(),
            T::Await if self.is_await_using_declaration() => self.declaration(),
            T::Using if self.is_using_declaration() => self.declaration(),
            T::Function if self.is_at_function_sent() => self.expression_or_labeled_statement(),
            T::Function | T::Class | T::Enum | T::At => self.declaration(),
            T::Identifier if self.is_at_struct() => self.declaration(),
            T::Export if self.is_at_proposed_export() => self.proposed_export(),
            T::If => self.if_statement(),
            T::Do => self.do_statement(),
            T::While => self.while_statement(),
            T::For => self.for_statement(),
            T::Continue | T::Break => self.break_or_continue(),
            T::Return => self.return_statement(),
            T::With => self.with_statement(),
            T::Switch => self.switch_statement(),
            T::Throw => self.throw_statement(),
            T::Try => self.try_statement(),
            T::Catch | T::Finally if self.recovers() => self.try_statement(),
            T::Debugger => {
                self.next();
                self.semicolon();
                self.add_stmt(StmtKind::Debugger, start, Span::EMPTY)
            }
            // In a declaration, only `function` can follow `async`.
            T::Async if self.is_ecmascript && !self.next_is_function_on_same_line() => {
                self.expression_or_labeled_statement()
            }
            T::Async
            | T::Interface
            | T::Type
            | T::Module
            | T::Namespace
            | T::Declare
            | T::Export
            | T::Import
            | T::Private
            | T::Protected
            | T::Public
            | T::Abstract
            | T::Accessor
            | T::Static
            | T::Readonly
            | T::Global
                if self.is_start_of_declaration() =>
            {
                self.declaration()
            }
            // `isStartOfStatement`: "they may be the start of a class member if an identifier
            // immediately follows. Otherwise they're an identifier in an expression statement."
            T::Private | T::Protected | T::Public | T::Accessor | T::Static | T::Readonly
                if !self.is_ecmascript
                    && !self.recovers()
                    // oxc treats them as names: `static as any = 1`.
                    && !self.options.dialect.is_oxc()
                    && self.is_followed_by_word_on_same_line() =>
            {
                self.fail();
                StmtId::NONE
            }
            _ => self.expression_or_labeled_statement(),
        }
    }

    /// `nextTokenIsBindingIdentifierOrStartOfDestructuring`
    fn is_let_declaration(&mut self) -> bool {
        let is_ecmascript = self.is_ecmascript || self.options.dialect.is_oxc();
        self.look_ahead(|p| {
            p.next();
            match p.token() {
                T::OpenBrace | T::OpenBracket => true,
                // acorn's `isLet`
                T::In | T::InstanceOf if is_ecmascript => false,
                // Babel's `isReservedWordOnNewLineAfterLet`, which meriyah and oxfmt's oxc have too.
                token
                    if token.is_reserved_word()
                        && p.newline_before()
                        && p.options.attach_comments
                        && !matches!(
                            p.options.dialect.family,
                            ParserFamily::Estree | ParserFamily::FlowParser(_)
                        ) =>
                {
                    false
                }
                token if is_ecmascript && !p.options.compiles => token.is_identifier_or_keyword(),
                _ => p.is_binding_identifier(),
            }
        })
    }

    /// `parseStatement` where a declaration isn't allowed: the body of an `if`, a loop, a `with` or a label. For acorn
    /// and oxc, `let` is a name there unless a `[` or a name with an escape follows.
    pub(crate) fn embedded_statement(&mut self) -> StmtId {
        // `let: let: ..` recurses without going through `statement`.
        if self.is_too_deep() {
            return StmtId::NONE;
        }
        if self.token() == T::Let && (self.is_ecmascript || self.options.dialect.is_oxc()) {
            let is_declaration = self.look_ahead(|p| {
                p.next();
                p.token() == T::OpenBracket || p.token() == T::Identifier && p.lx.has_escape
            });
            if !is_declaration {
                return self.expression_or_labeled_statement();
            }
        }
        if self.token() == T::Abstract && self.is_flow_parser() {
            return self.expression_or_labeled_statement();
        }
        let statement = self.statement();
        if self.reads_jsdoc() {
            self.statement_jsdoc(statement);
        }
        match self.f.stmts.get(statement.idx()).map(|it| it.kind) {
            Some(StmtKind::Var(_) | StmtKind::Fn(_) | StmtKind::Class(_)) => {
                self.f.rare_syntax |= rare::DECLARATION_AS_BODY;
                if self.reports_like_oxc() {
                    oxc::declaration_as_body(&mut self.f, statement);
                }
            }
            Some(
                StmtKind::Interface(_)
                | StmtKind::TypeAlias(_)
                | StmtKind::Enum(_)
                | StmtKind::Module(_),
            ) if self.reports_like_oxc() => oxc::declaration_as_body(&mut self.f, statement),
            _ => {}
        }
        statement
    }

    /// `nextTokenIsBindingIdentifierOrStartOfDestructuringOnSameLine`
    fn next_is_binding_on_same_line(&mut self, disallow_of: bool) -> bool {
        // `flow-parser` has no `using`.
        if self.has_gaps_of_flow_parser() {
            return false;
        }
        self.next();
        if disallow_of && self.token() == T::Of {
            return matches!(self.peek(), T::Equals | T::Semicolon | T::Colon);
        }
        (self.is_binding_identifier() || self.token() == T::OpenBrace || self.is_at_void_pattern())
            && !self.newline_before()
    }

    fn is_using_declaration(&mut self) -> bool {
        self.look_ahead(|p| p.next_is_binding_on_same_line(false))
    }

    fn is_await_using_declaration(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            // acorn and oxc require `using` on the same line as `await`.
            p.token() == T::Using
                && !(p.newline_before() && (p.is_ecmascript || p.options.dialect.is_oxc()))
                && p.next_is_binding_on_same_line(false)
        })
    }

    /// `isStartOfDeclaration`
    pub(crate) fn is_start_of_declaration(&mut self) -> bool {
        // Fast path for the most common case, where the text is enough to know the scan's answer.
        let is_known_by_text = match self.token() {
            T::Import => self.is_followed_by_bytes(b" {"),
            T::Export => {
                self.is_followed_by_bytes(b" const ")
                    || self.is_followed_by_bytes(b" function ")
                    || self.is_followed_by_bytes(b" class ")
                    || self.is_followed_by_bytes(b" default ")
                    || self.is_followed_by_bytes(b" {")
            }
            _ => false,
        };
        if is_known_by_text {
            return true;
        }
        // The scan steps over one modifier at a time and keeps no state, so it gives the same answer from each of them.
        // Without this cache, `declare declare ..` is scanned once from each word.
        let from = self.pos();
        let context = self.context & (ctx::YIELD | ctx::AWAIT);
        let known = self.declaration_scan;
        if known.context == context && known.from <= from && from <= known.to {
            return known.answer;
        }
        let mut to = from;
        let answer = self.look_ahead(|p| p.is_declaration(&mut to));
        if to - from > 64 {
            self.declaration_scan = DeclarationScan {
                from,
                to,
                context,
                answer,
            };
        }
        answer
    }

    /// `nextTokenIsIdentifierOnSameLine`
    #[inline]
    fn next_is_identifier_on_same_line(&mut self) -> bool {
        self.next();
        self.is_identifier() && !self.newline_before()
    }

    /// `isDeclaration`. `last`: set to the start of the last token the loop looked at.
    fn is_declaration(&mut self, last: &mut u32) -> bool {
        let first = self.pos();
        loop {
            *last = self.pos();
            match self.token() {
                T::Var | T::Let | T::Const | T::Function | T::Class | T::Enum => return true,
                T::Using => return self.is_using_declaration(),
                T::Await => return self.is_await_using_declaration(),
                T::Identifier if self.is_at_struct() => return true,
                // oxc accepts `type await = 1` and `interface await {}` in an async function.
                T::Interface | T::Type if self.options.dialect.is_oxc() => {
                    self.next();
                    return (self.is_identifier() || self.token() == T::Await)
                        && !self.newline_before();
                }
                T::Interface | T::Type => return self.next_is_identifier_on_same_line(),
                T::Defer | T::Source if self.recovers() => {
                    return self.next_is_identifier_on_same_line();
                }
                T::Module | T::Namespace => {
                    self.next();
                    // oxc clears the await context for the declaration.
                    return !self.newline_before()
                        && (self.is_identifier()
                            || self.token() == T::String
                            || self.token() == T::Await && self.options.dialect.is_oxc());
                }
                T::Abstract
                | T::Accessor
                | T::Async
                | T::Declare
                | T::Private
                | T::Protected
                | T::Public
                | T::Readonly => {
                    let previous = self.token();
                    self.next();
                    // "ASI takes effect for this modifier." `flow-parser` has `abstract⏎class`.
                    if self.newline_before() {
                        return (previous, self.token()) == (T::Abstract, T::Class)
                            && self.is_flow_parser();
                    }
                    if previous == T::Declare && self.token() == T::Type {
                        // "If we see 'declare type', then commit to parsing a type alias."
                        return true;
                    }
                    // Before these, oxc treats a `declare` that starts the statement as a name.
                    if previous == T::Declare
                        && matches!(self.token(), T::Using | T::Await)
                        && *last == first
                        && self.options.dialect.is_oxc()
                    {
                        return false;
                    }
                    // `declare module.exports: T`
                    if previous == T::Declare
                        && matches!(self.token(), T::Module | T::Global)
                        && self.is_flow()
                    {
                        return self.token() == T::Module || self.peek() == T::OpenBrace;
                    }
                }
                T::Global if self.is_flow() => {
                    self.next();
                    return self.token() == T::OpenBrace
                        && self.has_context(ctx::AMBIENT)
                        && !self.newline_before();
                }
                T::Global => {
                    // `bun run` reads a `global` that begins a statement of code that runs as a name, and the next line as a statement of its own.
                    let is_name_at_end_of_line =
                        *last == first && self.options.compiles && !self.has_context(ctx::AMBIENT);
                    self.next();
                    return !self.is_ecmascript
                        && !(is_name_at_end_of_line && self.newline_before())
                        && matches!(self.token(), T::OpenBrace | T::Identifier | T::Export);
                }
                T::Import => {
                    self.next();
                    return matches!(self.token(), T::String | T::Asterisk | T::OpenBrace)
                        || self.token().is_identifier_or_keyword();
                }
                T::Export => {
                    self.next();
                    let mut current = self.token();
                    if current == T::Type {
                        // The native parser only looks at the token after `type`.
                        if self.recovers() {
                            self.next();
                            return matches!(self.token(), T::Asterisk | T::OpenBrace)
                                || self.is_identifier() && !self.newline_before();
                        }
                        current = self.peek();
                    }
                    if matches!(
                        current,
                        T::Equals | T::Asterisk | T::OpenBrace | T::Default | T::As | T::At
                    ) {
                        return true;
                    }
                }
                T::Static => {
                    self.next();
                    // In JavaScript that runs, a `static` at the end of a line is a name.
                    if self.options.compiles && self.is_ecmascript && self.newline_before() {
                        return false;
                    }
                }
                _ => return self.is_flow() && self.flow_is_at_declaration_word(),
            }
        }
    }

    // ───────────────────────────── modifiers ─────────────────────────────

    /// `isLiteralPropertyName`
    #[inline]
    pub(crate) fn is_literal_property_name(&self) -> bool {
        self.token().is_identifier_or_keyword()
            || matches!(self.token(), T::String | T::Number | T::BigInt)
    }

    /// `canFollowModifier`
    fn can_follow_modifier(&self) -> bool {
        matches!(
            self.token(),
            T::OpenBracket | T::OpenBrace | T::Asterisk | T::DotDotDot
        ) || self.is_literal_property_name()
            || matches!(self.token(), T::Plus | T::Minus) && self.is_flow()
    }

    /// `canFollowExportModifier`
    fn can_follow_export_modifier(&self) -> bool {
        self.token() == T::At
            || !matches!(self.token(), T::Asterisk | T::As | T::OpenBrace)
                && self.can_follow_modifier()
    }

    /// `nextTokenCanFollowDefaultKeyword`
    fn next_can_follow_default_keyword(&mut self) -> bool {
        self.next();
        match self.token() {
            T::Class | T::Function | T::At => true,
            T::Identifier if self.is_at_struct() => true,
            // oxc requires the name on the same line.
            T::Interface => {
                !self.options.dialect.is_oxc()
                    || self.look_ahead(|p| {
                        p.next();
                        !p.newline_before()
                    })
            }
            T::Abstract => self.look_ahead(|p| {
                p.next();
                p.token() == T::Class && !p.newline_before()
            }),
            T::Async => self.look_ahead(|p| {
                p.next();
                !p.newline_before()
                    && (p.token() == T::Function || p.is_flow() && p.flow_is_at_declaration_word())
            }),
            T::Enum => self.is_flow(),
            _ => self.is_flow() && self.flow_is_at_declaration_word(),
        }
    }

    /// `nextTokenCanFollowModifier`. Leaves the parser positioned after the modifier.
    pub(super) fn next_can_follow_modifier(&mut self) -> bool {
        match self.token() {
            // "'const' is only a modifier if followed by 'enum'."
            T::Const => {
                self.next();
                self.token() == T::Enum
            }
            T::Export => {
                self.next();
                match self.token() {
                    T::Default => self.look_ahead(Self::next_can_follow_default_keyword),
                    T::Type => self.look_ahead(|p| {
                        p.next();
                        p.can_follow_export_modifier()
                    }),
                    _ => self.can_follow_export_modifier(),
                }
            }
            T::Default => self.next_can_follow_default_keyword(),
            T::Static | T::Get | T::Set => {
                self.next();
                self.can_follow_modifier()
            }
            _ => {
                self.next();
                !self.newline_before() && self.can_follow_modifier()
            }
        }
    }

    /// `parseModifiers`: pushes the modifiers at the current token on `s.modifiers` and returns
    /// their flags. The caller pops them down to `base`, the stack's length before the call.
    pub(crate) fn modifiers(&mut self, of: ModifiersOf) -> Flags {
        use ModifiersOf::*;
        let allow_decorators = matches!(of, Declaration | ClassMember);
        let permit_const = matches!(of, TypeParameter | ClassMember);
        let stop_on_static_block = of == ClassMember;
        let mut flags = Flags::empty();
        // The modifiers oxc has in the same list as the next one. It starts a new list after `export @d`.
        let mut seen = Flags::empty();
        // "[...leadingDecorators, ...leadingModifiers, ...trailingDecorators, ...trailingModifiers]"
        let (mut has_trailing_decorators, mut has_trailing_modifiers) = (false, false);
        loop {
            let token = self.token();
            if token == T::At {
                if !allow_decorators {
                    self.fail_unless_recovering();
                    return flags;
                }
                if has_trailing_modifiers {
                    return flags;
                }
                has_trailing_decorators = !flags.is_empty();
                seen = Flags::empty();
                self.decorator();
                continue;
            }
            if !token.is_modifier() {
                return flags;
            }
            if token == T::Const && !permit_const && self.lx.is_const_before_binding() {
                return flags;
            }
            let pos = self.pos();
            let mark = self.lx.mark();
            let is_modifier = if token == T::Const && permit_const {
                // "We need to ensure that any subsequent modifiers appear on the same line"
                self.next();
                !self.newline_before() && self.can_follow_modifier()
            } else if token == T::Static
                && (flags.contains(Flags::STATIC)
                    || stop_on_static_block && self.peek() == T::OpenBrace)
            {
                return flags;
            } else if token == T::Default && of == ClassMember && self.options.dialect.is_oxc() {
                // oxc treats it like any other modifier.
                self.next();
                !self.newline_before() && self.can_follow_modifier()
            } else if token == T::Abstract && of == Declaration && self.is_flow_parser() {
                self.next();
                self.token() == T::Class
            } else {
                self.next_can_follow_modifier()
            };
            if !is_modifier {
                self.lx.reset(mark);
                return flags;
            }
            let flag = modifier_flag(token);
            if !seen.is_empty() && self.is_for_oxc() {
                oxc::modifier_after(&mut self.f.diagnostics, seen, flag, pos);
            }
            seen |= flag;
            flags |= flag;
            has_trailing_modifiers = has_trailing_decorators;
            self.s.modifiers.push(Modifier {
                kind: ModifierKind::Keyword(flag),
                pos,
            });
        }
    }

    /// `tryParseDecorator`: pushes the decorator on `s.modifiers`.
    pub(super) fn decorator(&mut self) {
        // The expression can be a class with decorators.
        if self.is_too_deep() {
            return;
        }
        let pos = self.pos();
        self.expect(T::At);
        let saved = self.enter_context(ctx::DECORATOR, 0);
        let expression = self.decorator_expression();
        self.context = saved;
        self.s.modifiers.push(Modifier {
            kind: ModifierKind::Decorator(expression),
            pos,
        });
    }

    /// Pops the modifiers above `base` and moves them into the file.
    pub(crate) fn take_modifiers(&mut self, base: usize) -> Span<ModifierId> {
        if self.s.modifiers.len() == base {
            return Span::EMPTY;
        }
        take_span!(self, modifiers, base)
    }

    // ───────────────────────────── declarations ─────────────────────────────

    /// `parseDeclaration`
    fn declaration(&mut self) -> StmtId {
        let start = self.start();
        let base = self.s.modifiers.len();
        // acorn stops here, no matter what else is wrong later.
        if self.recovers()
            && self.lx.is_script
            && !self.options.dialect.is_oxc()
            && matches!(self.token(), T::Import | T::Export)
        {
            self.error_at_token(1128, &[]);
        }
        // Fast path: the common declarations have no modifiers.
        let (flags, is_decorated) = match self.token() {
            T::Var
            | T::Let
            | T::Function
            | T::Class
            | T::Enum
            | T::Import
            | T::Interface
            | T::Type => (Flags::empty(), false),
            T::Const if self.lx.is_const_before_binding() => (Flags::empty(), false),
            _ => {
                let flags = self.modifiers(ModifiersOf::Declaration);
                // Also true if a keyword is repeated.
                let keywords = flags.bits().count_ones() as usize;
                (flags, self.s.modifiers.len() - base > keywords)
            }
        };
        // JavaScript allows no other modifier before a declaration.
        let is_invalid_javascript = self.is_ecmascript
            && (flags.intersects(!(Flags::EXPORT | Flags::DEFAULT | Flags::ASYNC))
                || flags.contains(Flags::ASYNC) && self.token() != T::Function
                || self.has_duplicate_modifier(base, flags));
        if is_invalid_javascript {
            match self.is_flow() {
                true => self.flow_declare_before_export(base, flags),
                // `oxc::declaration` reports what oxc reports.
                false if self.is_for_oxc() => {}
                false => self.report(),
            }
        }
        let saved = self.context;
        if flags.intersects(Flags::AMBIENT | Flags::ABSTRACT) {
            self.clear_await_like_oxc(flags);
        }
        if flags.contains(Flags::AMBIENT) {
            if self.context & (ctx::TOP_LEVEL | ctx::IN_NAMESPACE) != ctx::TOP_LEVEL {
                self.f.rare_syntax |= rare::NESTED_DECLARE;
            }
            self.context |= ctx::AMBIENT;
            // `parseClassDeclarationOrExpression`: an `await` in it never gets the statement reparsed.
            if self.recovers()
                && self.token() == T::Class
                && !flags.contains(Flags::EXPORT)
                && self.has_context(ctx::TOP_LEVEL)
            {
                self.context &= !ctx::AWAIT;
            }
        }
        let statement = self.declaration_worker(start, base, flags);
        self.context = saved;
        let is_odd = match self.options.language.is_javascript() {
            true => is_invalid_javascript,
            false => flags.intersects(!(Flags::EXPORT | Flags::DEFAULT)),
        };
        if (is_decorated || is_odd) && self.is_for_oxc() {
            let site = self.call_site();
            oxc::declaration(&mut self.f, self.lx.src, statement, site);
        }
        if self.options.language.is_javascript() {
            self.check_js_statement(statement);
        }
        statement
    }

    /// True if a keyword is repeated among the modifiers above `base`, whose combined flags are `flags`.
    fn has_duplicate_modifier(&self, base: usize, flags: Flags) -> bool {
        let modifier_list = self.s.modifiers.get(base..).unwrap_or_default();
        let is_keyword = |it: &&Modifier| matches!(it.kind, ModifierKind::Keyword(_));
        modifier_list.iter().filter(is_keyword).count() != flags.bits().count_ones() as usize
    }

    /// oxc's `parse_ts_declaration_statement` clears the await context before `declare`, `abstract`
    /// and the TypeScript-only declarations. `export` and `const enum` take a different path.
    /// `declaration` restores the context.
    #[inline]
    fn clear_await_like_oxc(&mut self, flags: Flags) {
        if self.options.dialect.is_oxc() && !flags.intersects(Flags::EXPORT | Flags::CONST) {
            self.context &= !ctx::AWAIT;
        }
    }

    /// `parseDeclarationWorker`
    fn declaration_worker(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        match self.token() {
            T::Var | T::Let | T::Const | T::Using => self.variable_statement(start, base, flags),
            T::Await if !self.recovers() || self.is_await_using_declaration() => {
                self.variable_statement(start, base, flags)
            }
            T::Function if flags.contains(Flags::AMBIENT) && self.is_flow() => {
                self.flow_declare_function(start, base, flags)
            }
            T::Function => self.function_declaration(start, base, flags),
            T::Class if flags.contains(Flags::AMBIENT) && self.is_flow() => {
                self.flow_declare_class(start, base, flags)
            }
            T::Class => self.class_declaration(start, base, flags),
            T::Interface if self.is_flow() => self.flow_interface(start, base, flags),
            T::Interface => {
                self.clear_await_like_oxc(flags);
                self.interface_declaration(start, base, flags)
            }
            T::Type if self.is_flow() => self.flow_type_alias(start, base, flags),
            T::Type => {
                self.clear_await_like_oxc(flags);
                self.type_alias_declaration(start, base, flags)
            }
            T::Enum if self.is_flow() => self.flow_enum(start, base, flags),
            T::Enum => {
                self.clear_await_like_oxc(flags);
                self.outside_await_names(|p| p.enum_declaration(start, base, flags))
            }
            T::Module if self.is_flow() && self.peek() == T::Dot => {
                self.flow_declare_module_exports(start, base)
            }
            T::Global if self.is_ecmascript && !self.is_flow() => {
                self.fail();
                StmtId::NONE
            }
            T::Global | T::Module | T::Namespace => {
                self.clear_await_like_oxc(flags);
                self.outside_await_names(|p| p.module_declaration(start, base, flags))
            }
            T::Import => self.import_declaration_or_import_equals(start, base, flags),
            T::Export => {
                if self.has_proposals()
                    && self.s.modifiers.len() > base
                    && !(flags == Flags::AMBIENT && self.is_flow())
                {
                    self.fail();
                }
                let export = self.pos();
                self.next();
                match self.token() {
                    T::Default if flags.contains(Flags::AMBIENT) && self.is_flow() => {
                        self.flow_declare_export_default_type(start, base, export)
                    }
                    T::Default | T::Equals => self.export_assignment(start, base),
                    T::As => self.namespace_export_declaration(start, base),
                    _ => self.export_declaration(start, base, self.s.export_specs.len()),
                }
            }
            _ if self.is_at_struct() => self.struct_declaration(start, base, flags),
            _ if self.is_flow() => self.flow_declaration_at_word(start, base, flags),
            _ => self.missing_declaration(start, base),
        }
    }

    /// The tail of `parseDeclarationWorker`: a `MissingDeclaration`, stored as an empty statement.
    /// Its decorators become statements before it in the list being parsed.
    #[cold]
    #[inline(never)]
    #[track_caller]
    fn missing_declaration(&mut self, start: Start, base: usize) -> StmtId {
        if !self.recovers() {
            self.fail();
            return StmtId::NONE;
        }
        let end = self.full_start();
        match self.is_for_oxc() {
            true => self.missing_declaration_like_oxc(base),
            false => self.error(1146, (end, Diagnostic::NO_LENGTH), &[]),
        }
        let base = base.min(self.s.modifiers.len());
        for modifier in self.s.modifiers.split_off(base) {
            if let ModifierKind::Decorator(expression) = modifier.kind {
                let statement = self.stray_decorator(expression, modifier.pos, end);
                self.s.ids.push(statement.0);
            }
        }
        self.add_stmt(StmtKind::Empty, start, Span::EMPTY)
    }

    /// Wraps `expression` in a statement. It belongs to a decorator that decorates nothing, which
    /// `checkDecorators` doesn't visit. `at`: its `@`. `end`: the end of the decorators.
    fn stray_decorator(&mut self, expression: ExprId, at: u32, end: u32) -> StmtId {
        let expression_span = self.f.exprs.get(expression.idx());
        let expression_span = expression_span.map_or((at, at), |it| (it.pos, it.end));
        // The outermost parentheses are the last.
        let wraps_expression = |it: &&(ExprId, u32, u32)| it.0 == expression;
        let (start, last) = match self.f.parens.iter().rfind(wraps_expression) {
            Some(&(_, open, close)) => (open, close),
            None => expression_span,
        };
        self.f.stray_decorators.push((start, end));
        let id = StmtId(self.f.stmts.len() as u32);
        self.f.stmts.push(Stmt {
            kind: StmtKind::Expr(expression),
            start,
            loc: TextRange {
                pos: at + 1,
                end: last,
            },
        });
        id
    }

    /// Adds `statement` to the list that is parsed. In compiled JavaScript `a, b;` is the statements `a;` and `b;`.
    #[inline]
    pub(crate) fn push_statement(&mut self, statement: StmtId) {
        self.s.ids.push(statement.0);
        if self.is_ecmascript
            && self.options.compiles
            && let Some(StmtKind::Expr(expression)) =
                self.f.stmts.get(statement.idx()).map(|it| it.kind)
            && self.is_comma(expression)
        {
            self.split_comma_statement(statement, expression);
        }
    }

    fn is_comma(&self, expression: ExprId) -> bool {
        let written = self.f.exprs.get(expression.idx()).map(|it| it.kind);
        matches!(
            written,
            Some(ExprKind::Binary {
                op: BinOp::Comma,
                ..
            })
        )
    }

    /// `bun run` leaves out what only reads, and the text of a function and the module format go by the whole list.
    fn is_kept(&self, operand: ExprId) -> bool {
        let mut waiting = vec![operand];
        while let Some(part) = waiting.pop() {
            // An operand that is missing has been reported as a syntax error.
            let Some(expression) = self.f.exprs.get(part.idx()) else {
                continue;
            };
            match expression.kind {
                ExprKind::Call(_)
                | ExprKind::Assign { .. }
                | ExprKind::Await(_)
                | ExprKind::Yield { .. }
                | ExprKind::Unary {
                    op: UnOp::Delete | UnOp::PreInc | UnOp::PreDec | UnOp::PostInc | UnOp::PostDec,
                    ..
                } => return true,
                ExprKind::Unary { operand, .. } => waiting.push(operand),
                ExprKind::Binary { left, right, .. } => waiting.extend([left, right]),
                ExprKind::Cond { test, branches } => {
                    let Branches { yes, no } = self.f.branches(branches);
                    waiting.extend([test, yes, no]);
                }
                _ => {}
            }
        }
        false
    }

    fn keeps_all_operands(&self, expression: ExprId) -> bool {
        let mut waiting = vec![expression];
        while let Some(operand) = waiting.pop() {
            let Some(part) = self.f.exprs.get(operand.idx()) else {
                return false;
            };
            match part.kind {
                ExprKind::Binary {
                    op: BinOp::Comma,
                    left,
                    right,
                } => waiting.extend([left, right]),
                _ if self.is_kept(operand) => {}
                _ => return false,
            }
        }
        true
    }

    fn split_comma_statement(&mut self, statement: StmtId, expression: ExprId) {
        if !self.keeps_all_operands(expression) {
            return;
        }
        let end = self.f.stmts[statement.idx()].loc.end;
        let mut waiting = vec![expression];
        let mut last = statement;
        let mut is_first = true;
        while let Some(operand) = waiting.pop() {
            if let Expr {
                kind:
                    ExprKind::Binary {
                        op: BinOp::Comma,
                        left,
                        right,
                    },
                ..
            } = self.f.exprs[operand.idx()]
            {
                self.f.exprs[operand.idx()].kind = ExprKind::Null;
                // An operand that is missing has been reported as a syntax error.
                waiting.extend([right, left].into_iter().filter(|it| it.is_some()));
                continue;
            }
            let Expr { pos, end, .. } = self.f.exprs[operand.idx()];
            if std::mem::take(&mut is_first) {
                let first = &mut self.f.stmts[statement.idx()];
                first.kind = StmtKind::Expr(operand);
                first.loc.end = end;
                continue;
            }
            last = StmtId(self.f.stmts.len() as u32);
            self.f.stmts.push(Stmt {
                kind: StmtKind::Expr(operand),
                start: pos,
                loc: TextRange { pos, end },
            });
            self.s.ids.push(last.0);
        }
        self.f.stmts[last.idx()].loc.end = end;
    }

    /// Parses `Options::part`, at its first token, into the file's only statement. Nothing after it is read.
    pub(crate) fn part(&mut self, goal: Goal) -> StmtId {
        let start = self.start();
        let statement = match goal {
            Goal::Expression => {
                let expression = self.expression_allowing_in();
                self.add_stmt(StmtKind::Expr(expression), start, Span::EMPTY)
            }
            Goal::Declaration => {
                if !matches!(self.token(), T::Var | T::Let | T::Const) {
                    self.fail();
                }
                let declarations = self.variable_declaration_list(false, Flags::empty());
                self.add_stmt(StmtKind::Var(declarations), start, Span::EMPTY)
            }
            Goal::Type => {
                let ty = self.ty();
                let alias = self.f.add_alias(Alias {
                    name: known::empty,
                    name_pos: start.pos,
                    flags: Flags::empty(),
                    type_params: Span::EMPTY,
                    ty,
                    stmt: StmtId::NONE,
                });
                let statement = self.add_stmt(StmtKind::TypeAlias(alias), start, Span::EMPTY);
                self.f[alias].stmt = statement;
                statement
            }
        };
        self.end = (self.prev_end(), self.lx.end);
        self.lx.stop();
        statement
    }

    /// `parseVariableStatement`
    fn variable_statement(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        let decls = self.variable_declaration_list(false, flags & Flags::EXPORT);
        self.semicolon();
        let modifiers = self.take_modifiers(base);
        self.add_stmt(StmtKind::Var(decls), start, modifiers)
    }

    /// `parseVariableDeclarationList`
    fn variable_declaration_list(&mut self, is_in_for: bool, flags: Flags) -> Span<VarDeclId> {
        let kind = match self.token() {
            T::Var => VarKind::Var,
            T::Let => VarKind::Let,
            T::Const => VarKind::Const,
            T::Using => {
                self.f.rare_syntax |= rare::ODD_DECLARATION;
                self.check_exported_using_like_oxc(flags, self.pos());
                VarKind::Using
            }
            _ => {
                self.note_await();
                self.suspensions += 1;
                self.f.rare_syntax |= rare::AWAIT_USING | rare::ODD_DECLARATION;
                // Same as for an `await` expression: see `operand_of_await_outside_async`.
                if self.options.dialect.is_oxc() && !self.has_context(ctx::AWAIT) {
                    self.flag_early_error(1308, (self.pos(), 0), &[]);
                }
                let keyword = self.pos();
                self.next();
                if self.token() != T::Using {
                    self.fail();
                }
                self.check_exported_using_like_oxc(flags, keyword);
                VarKind::AwaitUsing
            }
        };
        self.next();
        // `for (let of X) { }`: the list is empty, and `of` is the keyword.
        if self.recovers()
            && self.token() == T::Of
            && !self.options.dialect.is_oxc()
            && self.is_before_identifier_and_close_paren()
        {
            self.f.rare_syntax |= rare::ODD_DECLARATION;
            return Span::EMPTY;
        }
        let flags = flags | self.ambient();
        let saved = match is_in_for {
            true => self.enter_context(ctx::DISALLOW_IN, 0),
            false => self.enter_context(0, ctx::DISALLOW_IN),
        };
        let declares = match kind {
            VarKind::Var => Declares::Var,
            _ => Declares::Lexical,
        };
        let base = self.s.var_decls.len();
        let lists = self.enter_list(ListKind::VariableDeclarations);
        while self.is_at_element(ListKind::VariableDeclarations) {
            // `isListElement`, `isListTerminator`: the list can be empty, and can end with a comma.
            // The checker reports both.
            if !self.is_binding_identifier()
                && !matches!(
                    self.token(),
                    T::OpenBracket | T::OpenBrace | T::PrivateIdentifier
                )
                // The linter reports what follows the comma with oxc's message.
                && (!self.is_ecmascript
                    || self.options.dialect.is_oxc() && self.s.var_decls.len() > base)
                && (self.can_parse_semicolon() || matches!(self.token(), T::In | T::Of))
                && !self.is_at_void_pattern()
            {
                self.f.rare_syntax |= rare::ODD_DECLARATION;
                break;
            }
            // `parseVariableDeclaration`
            let full = self.full_start();
            let pat = match self.token() {
                T::PrivateIdentifier => self.missing_binding_identifier(18029),
                // `parseArrayBindingPattern`, `parseObjectBindingPattern`: `in` is an operator.
                T::OpenBracket | T::OpenBrace if is_in_for && self.recovers() => {
                    let saved = self.enter_context(0, ctx::DISALLOW_IN);
                    let pat = self.identifier_or_pattern();
                    self.context = saved;
                    pat
                }
                _ => self.identifier_or_pattern(),
            };
            self.declare_pattern(pat, declares);
            let mut flags = flags;
            if !is_in_for
                && self.token() == T::Exclamation
                && !self.newline_before()
                && matches!(
                    self.f.pats.get(pat.idx()),
                    Some(Pat {
                        kind: PatKind::Ident(_),
                        ..
                    })
                )
            {
                self.next();
                flags |= Flags::DEFINITE;
            }
            let mut ty = self.type_annotation();
            let is_name = |it: &Pat| matches!(it.kind, PatKind::Ident(_));
            let init = loop {
                let token = match self.token() {
                    T::Equals => break self.initializer(),
                    // oxc reports the `?` and continues.
                    T::Question if ty.is_none() && self.reports_like_oxc() => {
                        let at = (self.lx.start, self.lx.end);
                        oxc::optional_declaration(&mut self.f.diagnostics, at);
                        self.next();
                        ty = self.type_annotation();
                        continue;
                    }
                    token => token,
                };
                if !flags.contains(Flags::AMBIENT)
                    && !(is_in_for && matches!(token, T::Of | T::In))
                    && (kind == VarKind::Const || !self.f.pats.get(pat.idx()).is_some_and(is_name))
                {
                    self.f.rare_syntax |= rare::ODD_DECLARATION;
                    if self.has_gaps_of_flow_parser() {
                        self.fail();
                    }
                }
                if self.reports_like_oxc()
                    && !flags.contains(Flags::AMBIENT)
                    && !self.f.pats.get(pat.idx()).is_some_and(is_name)
                    && !(is_in_for && matches!(token, T::Of | T::In))
                {
                    let next = self.pos();
                    oxc::pattern_without_initializer(&mut self.f, pat, next);
                }
                break ExprId::NONE;
            };
            let declaration = VarDecl {
                pat,
                ty,
                init,
                kind,
                flags,
                loc: TextRange {
                    pos: full,
                    end: self.prev_end(),
                },
            };
            if flags.intersects(Flags::AMBIENT | Flags::DEFINITE)
                && (init.is_some()
                    || flags.contains(Flags::DEFINITE)
                    || matches!(kind, VarKind::Using | VarKind::AwaitUsing))
                && self.reports_like_oxc()
            {
                oxc::variable(&mut self.f, self.lx.src, &declaration);
            }
            if self.is_flow() {
                self.flow_check_definite_assignment(flags, ty, init);
            }
            self.s.var_decls.push(declaration);
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::VariableDeclarations, full)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        let decls = take_span!(self, var_decls, base);
        if decls.len != 1 && (decls.len == 0 || matches!(self.token(), T::Of | T::In)) {
            self.f.rare_syntax |= rare::ODD_DECLARATION;
        }
        if self.reads_jsdoc() {
            self.variable_declarations_jsdoc(decls);
        }
        decls
    }

    /// `nextIsIdentifierAndCloseParen`, in a `lookAhead`.
    #[cold]
    #[inline(never)]
    fn is_before_identifier_and_close_paren(&mut self) -> bool {
        self.look_ahead(|p| {
            p.next();
            if !p.is_identifier() {
                return false;
            }
            p.next();
            p.token() == T::CloseParen
        })
    }

    /// `parseInitializer`, at the `=`.
    #[inline]
    pub(crate) fn initializer(&mut self) -> ExprId {
        self.next();
        self.assignment_expression()
    }

    /// `parseInitializer`
    #[inline]
    pub(crate) fn optional_initializer(&mut self) -> ExprId {
        match self.token() {
            T::Equals => self.initializer(),
            _ => ExprId::NONE,
        }
    }

    /// `parseEnumDeclaration`
    fn enum_declaration(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        // `enum` is a reserved word in JavaScript. After `const` it's where a name belongs, which
        // `oxc::declaration` reports. For `let enum;` it has already been reported.
        let is_already_reported =
            |it: &Diagnostic| it.kind == DiagnosticKind::Parse && it.start == self.lx.start;
        if self.options.language.is_javascript()
            && !flags.contains(Flags::CONST)
            && self.is_for_oxc()
            && !self.f.diagnostics.last().is_some_and(is_already_reported)
        {
            self.unexpected_like_oxc();
        }
        self.next();
        if self.token() != T::Identifier && self.reports_like_oxc() {
            self.check_type_name_like_oxc(oxc::TypeName::Enum);
        }
        let (name, name_pos) = match self.is_identifier() {
            true => self.identifier(),
            false => self.missing_name(),
        };
        self.declare(
            name,
            match flags.contains(Flags::CONST) {
                true => Declares::ConstEnum,
                false => Declares::Enum,
            },
        );
        let has_members = self.expect(T::OpenBrace);
        self.open_scope();
        let saved = self.enter_context(0, self.cleared_in_types);
        let members = self.s.enum_members.len();
        let lists = self.enter_list(ListKind::EnumMembers);
        while has_members
            && self.is_in_list(T::CloseBrace)
            && self.is_at_element(ListKind::EnumMembers)
        {
            // `parseEnumMember`
            let member = self.start();
            // The checker reports a number, a computed name and so on.
            let bigint = (self.token() == T::BigInt).then(|| self.lx.text());
            let is_odd = matches!(
                self.token(),
                T::OpenBracket | T::Number | T::BigInt | T::PrivateIdentifier
            );
            let (mut key, mut name_kind, _) = self.property_name();
            if is_odd && self.reports_like_oxc() {
                let name = (member.pos, self.prev_end());
                oxc::enum_member_name(&mut self.f.diagnostics, self.lx.src, name);
            }
            if let Some(bigint_text) = bigint {
                key = PropKey::Name(self.atom(bigint_text));
            }
            let (name, computed_name) = match key {
                PropKey::Name(name) | PropKey::Private(name) => {
                    self.declare(name, Declares::EnumMember);
                    (name, ExprId::NONE)
                }
                PropKey::Computed(e) => {
                    // oxc treats `["a"]` as a name.
                    self.may_redeclare();
                    name_kind = NameKind::Identifier;
                    (Atom::NONE, e)
                }
                PropKey::None => (Atom::NONE, ExprId::NONE),
            };
            let saved = self.enter_context(0, ctx::DISALLOW_IN);
            let init = self.optional_initializer();
            self.context = saved;
            self.s.enum_members.push(EnumMember {
                name,
                name_kind,
                computed_name,
                init,
                pos: member.pos,
                loc: TextRange {
                    pos: member.full,
                    end: self.prev_end(),
                },
            });
            if !self.eat(T::Comma)
                && !self.continues_without_comma(ListKind::EnumMembers, member.full)
            {
                break;
            }
        }
        self.leave_list(lists);
        self.context = saved;
        self.close_scope();
        if has_members {
            self.expect(T::CloseBrace);
        }
        if self.reports_like_oxc() {
            oxc::enum_members(&mut self.f, &self.s.enum_members[members..]);
        }
        let members = take_span!(self, enum_members, members);
        let declaration = self.f.add_enum(Enum {
            name,
            name_pos,
            flags: self.ambient() | flags & (Flags::CONST | Flags::EXPORT),
            members,
            stmt: StmtId::NONE,
        });
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::Enum(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `parseModuleDeclaration`
    fn module_declaration(&mut self, start: Start, base: usize, flags: Flags) -> StmtId {
        let flags = self.ambient() | flags & Flags::EXPORT;
        let (name, name_pos, specifies_module);
        let mut attributes = TypeNodeId::NONE;
        match self.token() {
            // `parseAmbientExternalModuleDeclaration`
            T::Global => {
                (name, name_pos, specifies_module) = (ModuleName::Global, self.pos(), false);
                // `parseIdentifier`
                self.next_after_name();
            }
            keyword => {
                self.next();
                let mut is_string = self.token() == T::String;
                // A string is only a valid name after `module`.
                if is_string && keyword == T::Namespace {
                    match self.recovers() {
                        true => is_string = false,
                        false => self.report(),
                    }
                }
                if !is_string {
                    let modifiers = self.take_modifiers(base);
                    let identifier = self.identifier();
                    self.declare(identifier.0, Declares::Namespace);
                    return self.namespace_declaration(
                        start,
                        modifiers,
                        flags,
                        keyword == T::Module,
                        identifier,
                    );
                }
                (name, name_pos) = (ModuleName::String(self.lx.atom), self.pos());
                specifies_module = false;
                self.next_after_string();
                if self.token() == T::With && !self.is_ecmascript {
                    self.next();
                    attributes = self.type_literal();
                }
            }
        }
        let (body, has_body) = match self.token() {
            T::OpenBrace => (self.module_block(), true),
            _ => {
                self.semicolon();
                (IdList::EMPTY, false)
            }
        };
        let declaration = self.f.add_module(Module {
            name,
            name_pos,
            flags,
            attributes,
            body,
            has_body,
            specifies_module,
            is_erased: flags.contains(Flags::AMBIENT),
            stmt: StmtId::NONE,
        });
        let modifiers = self.take_modifiers(base);
        let statement = self.add_stmt(StmtKind::Module(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `parseIdentifierName`, for the `b` of `namespace a.b`.
    fn name_of_nested_namespace(&mut self) -> (Atom, u32) {
        if !self.recovers() {
            return self.identifier();
        }
        let (name, name_pos) = self.identifier_name();
        (self.note_identifier(name, name_pos), name_pos)
    }

    /// `parseModuleOrNamespaceDeclaration`, after the name.
    fn namespace_declaration(
        &mut self,
        start: Start,
        modifiers: Span<ModifierId>,
        flags: Flags,
        specifies_module: bool,
        (name, name_pos): (Atom, u32),
    ) -> StmtId {
        if self.is_too_deep() {
            return StmtId::NONE;
        }
        let body = if self.token() == T::Dot {
            self.next();
            // The `b` of `namespace a.b` is exported from `a`, and its node starts at its name.
            let inner = self.start();
            let nested = self.name_of_nested_namespace();
            let flags = flags & Flags::AMBIENT | Flags::EXPORT;
            let inner =
                self.namespace_declaration(inner, Span::EMPTY, flags, specifies_module, nested);
            // ESTree has one declaration for `a.b`.
            self.unfinish_node(NodeData::Stmt(inner));
            if self.options.language.is_javascript() {
                self.check_js_statement(inner);
            }
            self.f.list(&[inner])
        } else {
            let body = self.module_block();
            if self.reports_like_oxc() {
                let is_ambient = flags.contains(Flags::AMBIENT);
                oxc::namespace_body(&mut self.f, self.lx.src, body, is_ambient);
            }
            body
        };
        let declaration = self.f.add_module(Module {
            name: ModuleName::Ident(name),
            name_pos,
            flags,
            attributes: TypeNodeId::NONE,
            body,
            has_body: true,
            specifies_module,
            is_erased: self.f.erases_namespace(flags, body),
            stmt: StmtId::NONE,
        });
        let statement = self.add_stmt(StmtKind::Module(declaration), start, modifiers);
        self.f[declaration].stmt = statement;
        statement
    }

    /// `parseModuleBlock`
    fn module_block(&mut self) -> IdList<StmtId> {
        if !self.expect(T::OpenBrace) {
            return IdList::EMPTY;
        }
        let saved = self.enter_module_block();
        self.open_scope_for_vars();
        let prologue = match self.options.compiles {
            true => Prologue::Directives,
            false => Prologue::NoneInModuleBlock,
        };
        let list = self.statements_until_close_brace(prologue);
        self.close_scope();
        self.context = saved;
        self.expect(T::CloseBrace);
        list
    }

    /// Returns the context to restore.
    pub(super) fn enter_module_block(&mut self) -> u32 {
        // Inside a function it keeps the function's context. oxc treats an `await` in an exported
        // namespace as a top-level `await`.
        let saved = match self.has_context(ctx::TOP_LEVEL) {
            true if self.options.dialect.is_oxc() && self.has_context(ctx::AWAIT) => self.context,
            // TypeScript reparses a namespace in the module's await context.
            true if !self.first_parse_is_off() => {
                self.enter_context(0, ctx::TOP_LEVEL | self.cleared_in_types & !ctx::AWAIT)
            }
            true => self.enter_context(0, ctx::TOP_LEVEL | self.cleared_in_types),
            false => self.context,
        };
        self.context = self.context & !(ctx::IN_LOOP | ctx::IN_SWITCH)
            | ctx::IN_NAMESPACE
            | ctx::DISALLOW_RETURN;
        saved
    }

    // ───────────────────────────── statements ─────────────────────────────

    /// `parseList(PCBlockStatements, parseStatement)`. Always inlined, so an open `{` doesn't cost
    /// an extra stack frame.
    #[inline(always)]
    pub(crate) fn statements_until_close_brace(&mut self, prologue: Prologue) -> IdList<StmtId> {
        let base = self.s.ids.len();
        let lists = self.enter_list(ListKind::BlockStatements);
        let reparsed = self.jsdoc.reparsed.len();
        let strays = self.s.stray_decorators.len();
        let mut is_in_prologue = prologue == Prologue::Directives;
        while self.is_in_list(T::CloseBrace) && self.is_at_element(ListKind::BlockStatements) {
            if prologue == Prologue::NoneInModuleBlock && self.may_be_parsed_ahead() {
                for statement in self.take_parsed_ahead() {
                    self.push_statement(statement);
                }
                continue;
            }
            let statement = self.statement();
            if is_in_prologue {
                is_in_prologue = self.take_directive(statement);
            }
            self.take_stray_decorators(strays);
            if self.reads_jsdoc() {
                self.statement_jsdoc(statement);
                self.list_reparsed(reparsed);
            }
            self.push_statement(statement);
        }
        self.leave_list(lists);
        self.take_ids(base)
    }

    /// `parseBlock`
    pub(crate) fn block(&mut self) -> StmtId {
        self.open_scope();
        let block = self.block_in_open_scope();
        self.close_scope();
        block
    }

    /// `block` for a `catch` block, which shares a scope with the parameter.
    #[inline(always)]
    fn block_in_open_scope(&mut self) -> StmtId {
        let start = self.start();
        if !self.expect(T::OpenBrace) {
            return self.add_stmt(StmtKind::Block(IdList::EMPTY), start, Span::EMPTY);
        }
        let list = self.statements_until_close_brace(Prologue::None);
        self.expect_matching((T::OpenBrace, T::CloseBrace), Some(start.pos));
        if self.token() == T::Equals {
            self.equals_after_block();
        }
        self.add_stmt(StmtKind::Block(list), start, Span::EMPTY)
    }

    /// The tail of `parseBlock`, at a `=` after the `}`. Reports and skips it.
    #[cold]
    #[inline(never)]
    pub(crate) fn equals_after_block(&mut self) {
        if self.recovers() {
            self.error_at_token(2809, &[]);
            self.next();
        }
    }

    /// `(` expression `)`
    fn parenthesized_condition(&mut self) -> ExprId {
        let open = self.pos();
        let open = self.expect(T::OpenParen).then_some(open);
        let test = self.expression_allowing_in();
        self.expect_matching((T::OpenParen, T::CloseParen), open);
        test
    }

    fn if_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let test = self.parenthesized_condition();
        let yes = self.embedded_statement();
        let no = match self.eat(T::Else) {
            true => self.embedded_statement(),
            false => StmtId::NONE,
        };
        self.add_stmt(StmtKind::If { test, yes, no }, start, Span::EMPTY)
    }

    #[inline(always)]
    fn body_of_loop(&mut self) -> StmtId {
        let saved = self.enter_context(ctx::IN_LOOP, 0);
        if self.token() == T::Function && self.has_gaps_of_flow_parser() {
            self.fail();
        }
        let body = self.embedded_statement();
        self.context = saved;
        body
    }

    fn do_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let body = self.body_of_loop();
        self.expect(T::While);
        let test = self.parenthesized_condition();
        // "do;while(0)x will have a semicolon inserted before x."
        self.eat_semicolon();
        self.add_stmt(StmtKind::DoWhile { body, test }, start, Span::EMPTY)
    }

    fn while_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let test = self.parenthesized_condition();
        let body = self.body_of_loop();
        self.add_stmt(StmtKind::While { test, body }, start, Span::EMPTY)
    }

    /// `parseWithStatement`
    #[inline(never)]
    fn with_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let open = self.pos();
        let open = self.expect(T::OpenParen).then_some(open);
        let object = self.expression_allowing_in();
        let close = self.pos();
        self.expect_matching((T::OpenParen, T::CloseParen), open);
        let body = self.embedded_statement();
        let end = self.f.stmts.get(body.idx()).map_or(0, |it| it.loc.end);
        self.f.with_bodies.push((close + 1, end));
        self.add_stmt(StmtKind::With { object, body }, start, Span::EMPTY)
    }

    /// `parseForOrForInOrForOfStatement`
    #[inline(never)]
    fn for_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let is_await = self.token() == T::Await;
        if is_await {
            if self.has_gaps_of_flow_parser() && !self.has_context(ctx::AWAIT) {
                self.fail();
            }
            self.f.rare_syntax |= rare::FOR_AWAIT;
            let before = (self.has_top_level_await, self.has_plain_top_level_await);
            self.note_await();
            // For oxc, `for await` says nothing about whether the file is a module.
            if self.options.dialect.is_oxc() {
                (self.has_top_level_await, self.has_plain_top_level_await) = before;
            }
            self.next();
        }
        self.expect(T::OpenParen);
        self.open_scope();
        let mut init = StmtId::NONE;
        let (mut starts_with_let, mut starts_with_async) = (false, false);
        if self.token() != T::Semicolon {
            let at = self.start();
            starts_with_let = self.token() == T::Let;
            starts_with_async = self.token() == T::Async;
            let is_declaration = match self.token() {
                T::Let if self.is_ecmascript || self.options.dialect.is_oxc() => {
                    self.is_let_declaration()
                }
                T::Var | T::Let | T::Const => true,
                T::Using => self.look_ahead(|p| p.next_is_binding_on_same_line(true)),
                T::Await => self.is_await_using_declaration(),
                _ => false,
            };
            let kind = if is_declaration {
                StmtKind::Var(self.variable_declaration_list(true, Flags::empty()))
            } else {
                let saved = self.enter_context(ctx::DISALLOW_IN, 0);
                let expression = self.expression();
                self.context = saved;
                StmtKind::Expr(expression)
            };
            init = self.add_stmt(kind, at, Span::EMPTY);
        }
        let is_expression = |it: &Stmt| matches!(it.kind, StmtKind::Expr(_));
        // Set in every dialect, because the JavaScript checks and the oxfmt checks read the bit too.
        if matches!(self.token(), T::Of | T::In)
            && let Some(StmtKind::Var(list)) = self.f.stmts.get(init.idx()).map(|it| it.kind)
            && let Some(list) = self.f.var_decls.get(list.range())
            && list.iter().any(|it| it.init.is_some() || it.ty.is_some())
        {
            self.f.rare_syntax |= rare::ODD_LOOP_HEAD;
            if self.has_gaps_of_flow_parser() && list.iter().any(|it| it.init.is_some()) {
                self.fail();
            }
        }
        if starts_with_async
            && !is_await
            && self.token() == T::Of
            && self
                .f
                .stmts
                .get(init.idx())
                .is_some_and(|it| it.loc.end == it.start + 5)
            && self.is_for_oxc()
        {
            let at = self.prev_end() - 5;
            oxc::async_before_of(&mut self.f.diagnostics, at);
        }
        if matches!(self.token(), T::Of | T::In)
            && let Some(StmtKind::Expr(target)) = self.f.stmts.get(init.idx()).map(|it| it.kind)
        {
            self.note_target(target);
        }
        if self.token() == T::Of
            && starts_with_let
            && let Some(left) = self.f.stmts.get(init.idx()).filter(|it| is_expression(it))
        {
            let at = (left.start, left.loc.end);
            match self.is_for_oxc() {
                true => oxc::let_before_of(&mut self.f.diagnostics, at),
                false => self.report(),
            }
        }
        // oxc also parses the other loop forms after `for await`.
        let is_other_loop =
            is_await && matches!(self.token(), T::In | T::Semicolon) && self.is_for_oxc();
        let kind = if (is_await && !is_other_loop || self.token() == T::Of) && self.expect(T::Of) {
            let saved = self.enter_context(0, ctx::DISALLOW_IN);
            let expr = self.assignment_expression();
            self.context = saved;
            self.expect(T::CloseParen);
            let body = self.body_of_loop();
            StmtKind::ForOf {
                left: init,
                expr,
                body,
                is_await,
            }
        } else if self.eat(T::In) {
            let expr = self.expression_allowing_in();
            self.expect(T::CloseParen);
            if is_other_loop {
                let head = (start.pos, self.prev_end());
                oxc::await_without_of(&mut self.f.diagnostics, head);
            }
            let body = self.body_of_loop();
            StmtKind::ForIn {
                left: init,
                expr,
                body,
            }
        } else {
            self.expect(T::Semicolon);
            let test = match self.token() {
                T::Semicolon | T::CloseParen => ExprId::NONE,
                _ => self.expression_allowing_in(),
            };
            self.expect(T::Semicolon);
            let update = match self.token() {
                T::CloseParen => ExprId::NONE,
                _ => self.expression_allowing_in(),
            };
            self.expect(T::CloseParen);
            if is_other_loop {
                let head = (start.pos, self.prev_end());
                oxc::await_without_of(&mut self.f.diagnostics, head);
            }
            let body = self.body_of_loop();
            StmtKind::For {
                init,
                test,
                update,
                body,
            }
        };
        self.close_scope();
        if init.is_none() && !matches!(kind, StmtKind::For { .. }) {
            self.fail_unless_recovering();
        }
        self.add_stmt(kind, start, Span::EMPTY)
    }

    #[inline(never)]
    fn break_or_continue(&mut self) -> StmtId {
        let start = self.start();
        let jump = if self.token() == T::Break {
            Jump::Break
        } else {
            Jump::Continue
        };
        self.next();
        let label = match self.can_parse_semicolon() {
            true => Atom::NONE,
            false if !self.is_identifier() => self.missing_identifier(0, 0).0,
            false => {
                // `keyword_identifier_positions` may hold the start of the parent node instead of the
                // identifier's own position. Only the oxc dialect records the label itself.
                let label = self.lx.atom;
                let at = match self.options.dialect.is_oxc() {
                    true => self.pos(),
                    false => start.pos,
                };
                self.note_identifier(label, at);
                if !self.first_parse_is_off() && self.token() == T::Await {
                    self.note_await_as_a_name();
                }
                self.next_after_name();
                label
            }
        };
        let targets = match jump {
            Jump::Break => ctx::IN_LOOP | ctx::IN_SWITCH,
            Jump::Continue => ctx::IN_LOOP,
        };
        if label.is_some() || !self.has_context(targets) {
            self.f.rare_syntax |= rare::ODD_JUMP;
        }
        self.semicolon();
        let kind = match jump {
            Jump::Break => StmtKind::Break(label),
            Jump::Continue => StmtKind::Continue(label),
        };
        self.add_stmt(kind, start, Span::EMPTY)
    }

    fn return_statement(&mut self) -> StmtId {
        if self.has_proposals() && self.has_context(ctx::DISALLOW_RETURN) {
            self.fail();
        }
        let start = self.start();
        self.next();
        let value = match self.can_parse_semicolon() {
            true => ExprId::NONE,
            false => self.expression_allowing_in(),
        };
        self.semicolon();
        self.add_stmt(StmtKind::Return(value), start, Span::EMPTY)
    }

    fn throw_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        let value = match self.newline_before() {
            // oxc reports the line break and continues with the expression.
            true if self.is_for_oxc() => {
                let next = (self.lx.start, self.lx.end);
                oxc::line_break_after_throw(&mut self.f.diagnostics, start.pos, next);
                match self.is_start_of_expression() {
                    true => self.expression_allowing_in(),
                    false => {
                        self.unexpected_like_oxc();
                        let end = self.prev_end();
                        self.add_expr(ExprKind::Missing, end, end)
                    }
                }
            }
            // The checker reports the line break.
            true if !self.is_ecmascript => {
                let end = self.prev_end();
                self.add_expr(ExprKind::Missing, end, end)
            }
            true => {
                self.fail();
                ExprId::NONE
            }
            false => self.expression_allowing_in(),
        };
        if !self.eat_semicolon() && !self.can_parse_semicolon() {
            match self.recovers() {
                true => self.missing_semicolon_after(value),
                false => self.fail(),
            }
        }
        self.add_stmt(StmtKind::Throw(value), start, Span::EMPTY)
    }

    #[inline(never)]
    fn switch_statement(&mut self) -> StmtId {
        let start = self.start();
        self.next();
        self.expect(T::OpenParen);
        let expr = self.expression_allowing_in();
        self.expect(T::CloseParen);
        self.expect(T::OpenBrace);
        self.open_scope();
        let saved = self.enter_context(ctx::IN_SWITCH, 0);
        let base = self.s.cases.len();
        let mut defaults = 0;
        let lists = self.enter_list(ListKind::SwitchClauses);
        while self.is_in_list(T::CloseBrace) && self.is_at_element(ListKind::SwitchClauses) {
            let pos = self.pos();
            let test = match self.token() {
                T::Case => {
                    self.next();
                    self.expression_allowing_in()
                }
                T::Default => {
                    defaults += 1;
                    self.next();
                    ExprId::NONE
                }
                _ => {
                    self.fail();
                    break;
                }
            };
            self.expect(T::Colon);
            // `checkSwitchStatement` reports the second one, up to its `:`.
            if defaults == 2 && test.is_none() {
                defaults += 1;
                self.flag_early_error(1113, (pos, self.prev_end()), &[]);
            }
            let ids = self.s.ids.len();
            let reparsed = self.jsdoc.reparsed.len();
            let lists = self.enter_list(ListKind::SwitchClauseStatements);
            while !matches!(self.token(), T::Case | T::Default | T::CloseBrace | T::Eof)
                && self.is_at_element(ListKind::SwitchClauseStatements)
            {
                let statement = self.statement();
                if self.reads_jsdoc() {
                    self.statement_jsdoc(statement);
                    self.list_reparsed_of_clause(reparsed);
                }
                self.s.ids.push(statement.0);
            }
            self.leave_list(lists);
            let body = self.take_ids(ids);
            if self.reads_jsdoc() {
                self.clause_jsdoc(pos);
            }
            self.s.cases.push(Case {
                test,
                body,
                pos,
                end: self.prev_end(),
            });
        }
        self.leave_list(lists);
        self.context = saved;
        self.close_scope();
        self.expect(T::CloseBrace);
        let cases = take_span!(self, cases, base);
        self.add_stmt(StmtKind::Switch { expr, cases }, start, Span::EMPTY)
    }

    #[inline(never)]
    fn try_statement(&mut self) -> StmtId {
        let start = self.start();
        self.expect(T::Try);
        let block = self.block();
        let (mut param, mut handler, mut finalizer) = (VarDeclId::NONE, StmtId::NONE, StmtId::NONE);
        if self.eat(T::Catch) {
            self.open_scope();
            if self.eat(T::OpenParen) {
                // `parseVariableDeclaration`
                let full = self.full_start();
                let pat = self.identifier_or_pattern();
                let is_name = |it: &Pat| matches!(it.kind, PatKind::Ident(_));
                let declares = match self.f.pats.get(pat.idx()).is_some_and(is_name) {
                    true => Declares::Parameter,
                    false => Declares::Lexical,
                };
                self.declare_pattern(pat, declares);
                let ty = self.type_annotation();
                // `checkCatchClause` reports the initializer.
                let init = match self.token() {
                    T::Equals if self.recovers() => self.initializer(),
                    T::Equals => {
                        self.reject(Rejection::Reported);
                        ExprId::NONE
                    }
                    _ => ExprId::NONE,
                };
                param = self.f.add_var_decl(VarDecl {
                    pat,
                    ty,
                    init,
                    kind: VarKind::Let,
                    flags: Flags::empty(),
                    loc: TextRange {
                        pos: full,
                        end: self.prev_end(),
                    },
                });
                if self.reads_jsdoc() {
                    self.variable_declaration_jsdoc(param);
                }
                self.expect(T::CloseParen);
            }
            handler = self.block_in_open_scope();
            self.close_scope();
        }
        if self.token() == T::Finally || handler.is_none() {
            // The block starts at the keyword.
            let keyword = self.start();
            if !self.eat(T::Finally) {
                self.error_at_token(1472, &[]);
            }
            finalizer = self.block();
            if let Some(block) = self.f.stmts.get_mut(finalizer.idx()) {
                block.start = keyword.pos;
            }
        }
        let kind = StmtKind::Try {
            block,
            param,
            handler,
            finalizer,
        };
        self.add_stmt(kind, start, Span::EMPTY)
    }

    /// `parseExpressionOrLabeledStatement`
    fn expression_or_labeled_statement(&mut self) -> StmtId {
        let start = self.start();
        if self.is_flow() {
            self.flow_statement_start = start.pos;
        }
        // TypeScript 5 has `allowInAnd(parseExpression)` here, the native parser doesn't.
        let expression = match self.options.dialect.is_typescript_5() || self.is_ecmascript {
            true => self.expression_allowing_in(),
            false => self.expression(),
        };
        if self.token() == T::Colon
            && expression.idx() + 1 == self.f.exprs.len()
            && let Some(&Expr {
                kind: ExprKind::Ident(label),
                pos,
                end,
            }) = self.f.exprs.last()
            && pos == start.pos
        {
            self.pop_expr();
            self.finish_name(pos, end);
            self.next();
            let body = self.embedded_statement();
            self.f.rare_syntax |= rare::ODD_JUMP;
            return self.add_stmt(StmtKind::Labeled { label, body }, start, Span::EMPTY);
        }
        // The missing name is a label.
        if self.token() == T::Colon && self.recovers() && self.pos() == start.pos {
            self.next();
            let body = self.embedded_statement();
            let label = known::empty;
            return self.add_stmt(StmtKind::Labeled { label, body }, start, Span::EMPTY);
        }
        // `parseSemicolon`
        if !self.eat_semicolon() && !self.can_parse_semicolon() {
            return self.statement_without_semicolon(start, expression);
        }
        self.add_stmt(StmtKind::Expr(expression), start, Span::EMPTY)
    }

    /// The current token can't follow the expression statement `expression`.
    #[cold]
    fn statement_without_semicolon(&mut self, start: Start, expression: ExprId) -> StmtId {
        if self.is_flow() {
            return self.flow_declaration_after_expression(start, expression);
        }
        if !self.is_ecmascript
            && !self.options.dialect.is_oxc()
            && let Some(&Expr {
                kind: ExprKind::Ident(name),
                ..
            }) = self.f.exprs.get(expression.idx())
            && self.lx.text_of(name) == b"declare"
            && !self.is_parenthesized(expression)
        {
            self.missing_semicolon_after_declare();
            return self.add_stmt(StmtKind::Expr(expression), start, Span::EMPTY);
        }
        if self.recovers() {
            self.missing_semicolon_after(expression);
            return self.add_stmt(StmtKind::Expr(expression), start, Span::EMPTY);
        }
        self.fail();
        StmtId::NONE
    }
}
