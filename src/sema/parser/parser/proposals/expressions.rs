//! Proposals that are expressions or patterns. An expression that stands for one says so: `ExprFlags::proposal`.
//!
//! | source | `Proposal` | HIR |
//! | --- | --- | --- |
//! | `function.sent` | `FunctionSent` | `NewTarget` |
//! | `throw a` | `ThrowExpression` | `Unary(Void)` |
//! | the `?` of `f(?)` | `ArgumentPlaceholder` | `NewTarget` |
//! | the `%A` of `%A()` | `V8IntrinsicIdentifier` | `NewTarget` with the name |
//! | the `void` of `[void] = a` | `VoidPattern` | `NewTarget` |
//! | the `void` of `let [void] = a` | | `PatKind::Ident` with the name `void` |
//! | `a \|> b(%)` | `HackPipeline` | `Binary(UShr)` |
//! | its `%` | `TopicReference` | `NewTarget` |
//! | `a \|> b` | `FSharpPipeline` | `Binary(UShr)` |
//! | the `await` of `a \|> await` | | `Await(Missing)` |
//! | `a::b`, `::b` | `BindExpression` | `ImportCall` of `a` and `b`, of `b` |
//! | `do { }`, `async do { }` | `DoExpression` | `ImportCall` of the block: a `Fn` that is a `StaticBlock`, `ASYNC` or not |
//! | `module { }` | `ModuleExpression` | the same |

use super::Proposals;
use crate::parser::runtime_syntax::Prologue;
use crate::parser::{Parser, ctx};
use crate::token::T;
use bun_sema::atom::{Atom, known};
use bun_sema::hir::*;

/// Babel's `inHackPipelineBody` and `seenTopicReference`.
#[derive(Copy, Clone, PartialEq, Eq)]
pub(crate) enum Topic {
    Unbound,
    Unused,
    Used,
}

impl<const GENERAL: bool> Parser<'_, GENERAL> {
    /// Adds an expression without children that stands for `proposal` and ends with the previous token.
    fn finish_leaf(&mut self, proposal: Proposal, name: Atom, pos: u32) -> ExprId {
        let e = self.finish_expr(ExprKind::NewTarget(name), pos);
        self.f.add_flags(e, proposal.into());
        e
    }

    /// The same for one that consists of the current token.
    fn token_proposal(&mut self, proposal: Proposal) -> ExprId {
        let e = self.token_expr(ExprKind::NewTarget(known::empty));
        self.f.add_flags(e, proposal.into());
        e
    }

    /// The same for one that has `children`.
    fn finish_parent(&mut self, proposal: Proposal, children: &[ExprId], pos: u32) -> ExprId {
        let (args, phase) = (self.f.list(children), ImportPhase::Evaluation);
        let e = self.finish_expr(ExprKind::ImportCall { args, phase }, pos);
        self.f.add_flags(e, proposal.into());
        e
    }

    /// The kind of `e`, unless it's in parentheses.
    fn bare_kind(&self, e: ExprId) -> Option<ExprKind> {
        let is_bare = !self.f.expr_flags(e).contains(ExprFlags::PARENTHESIZED);
        self.f
            .exprs
            .get(e.idx())
            .filter(|_| is_bare)
            .map(|it| it.kind)
    }

    /// `parseExprAtom`, at a token that starts no expression of the language.
    #[cold]
    pub(crate) fn primary_expression_of_proposal(&mut self) -> ExprId {
        match (self.token(), self.options.proposals) {
            _ if self.has_context(ctx::DECORATOR) => self.missing_expression(1109),
            (T::Do | T::Async, _) => self.do_expression(),
            (T::Module, _) => self.module_expression(),
            (T::ColonColon, _) => self.bind_expression(self.pos(), None),
            (T::LessThan, _) if self.options.language.has_jsx() => self.jsx_element_or_fragment(),
            (T::Percent, Proposals::V8Intrinsics) => self.v8_intrinsic(),
            (T::Percent | T::PercentEquals, _) if self.topic != Topic::Unbound => {
                // `parseTopicReferenceThenEqualsSign`
                self.split_token(T::Percent);
                self.topic = Topic::Used;
                self.token_proposal(Proposal::TopicReference)
            }
            _ => self.missing_expression(1109),
        }
    }

    // ───────────────────────────── `function.sent` ─────────────────────────────

    /// `parseFunctionOrFunctionSent`, at the `.` after the `function` at `start`.
    #[cold]
    pub(crate) fn function_sent(&mut self, start: u32) -> ExprId {
        self.next();
        if self.context & (ctx::YIELD | ctx::DECORATOR) != ctx::YIELD || self.lx.text() != b"sent" {
            self.fail();
        }
        let (name, _) = self.identifier_name();
        self.finish_leaf(Proposal::FunctionSent, name, start)
    }

    /// At a `function` that starts a statement.
    #[inline(always)]
    pub(crate) fn is_at_function_sent(&mut self) -> bool {
        self.has_proposals() && self.peek() == T::Dot
    }

    // ───────────────────────────── `f(?)` ─────────────────────────────

    #[cold]
    pub(crate) fn argument_placeholder(&mut self) -> ExprId {
        self.token_proposal(Proposal::ArgumentPlaceholder)
    }

    /// For arguments that Babel parses without `allowPlaceholder`.
    #[cold]
    pub(crate) fn reject_argument_placeholders(&mut self, args: IdList<ExprId>) {
        let placeholder = Some(Proposal::ArgumentPlaceholder);
        if (self.f.ids(args)).any(|it| self.f.expr_flags(it).proposal() == placeholder) {
            self.fail();
        }
    }

    // ───────────────────────────── `%A()` ─────────────────────────────

    /// `parseV8Intrinsic`
    fn v8_intrinsic(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        let (name, _) = self.identifier();
        if self.token() != T::OpenParen {
            self.fail();
        }
        self.finish_leaf(Proposal::V8IntrinsicIdentifier, name, start)
    }

    // ───────────────────────────── `void` in a pattern ─────────────────────────────

    /// Where a binding pattern can start.
    #[inline(always)]
    pub(crate) fn is_at_void_pattern(&self) -> bool {
        self.has_proposals() && self.token() == T::Void
    }

    /// `parseVoidPattern` in `parseBindingAtom`
    #[cold]
    pub(crate) fn void_pattern(&mut self) -> PatId {
        let pat = self.add_pat(PatKind::Ident(known::void), self.lx.start, self.lx.end);
        self.next();
        pat
    }

    /// `parseMaybeAssignAllowInOrVoidPattern`, at a `void` in an expression. See `check_void_targets`.
    #[cold]
    pub(crate) fn try_void_pattern_in_expression(&mut self) -> Option<ExprId> {
        let has_operand = !matches!(self.peek(), T::Comma | T::CloseBracket | T::CloseBrace);
        (!has_operand).then(|| self.token_proposal(Proposal::VoidPattern))
    }

    /// A `void` has no default and is no rest element, no parameter property and no declaration but a `using`. It has
    /// no type where Babel first reads the parameters as expressions.
    fn check_void_bindings(&mut self) {
        let f = &self.f;
        let void = |it: &Pat| matches!(it.kind, PatKind::Ident(known::void));
        let is_void = |pat: PatId| f.pats.get(pat.idx()).is_some_and(void);
        let flags = Flags::REST | Flags::PARAMETER_PROPERTY;
        let is_using = |it: &VarDecl| matches!(it.kind, VarKind::Using | VarKind::AwaitUsing);
        let is_typed = |it: &Param| it.ty.is_some() || it.flags.contains(Flags::OPTIONAL);
        let starts_as_expression = |it: &&Func| {
            it.kind == FnKind::Arrow
                && (it.type_params.is_empty() || !it.flags.contains(Flags::ASYNC))
        };
        if (f.pat_elems.iter()).any(|it| (it.default.is_some() || it.is_rest) && is_void(it.pat))
            || (f.pat_props.iter())
                .any(|it| (it.default.is_some() || it.is_rest) && is_void(it.value))
            || (f.params.iter())
                .any(|it| (it.default.is_some() || it.flags.intersects(flags)) && is_void(it.pat))
            || (f.var_decls.iter()).any(|it| !is_using(it) && is_void(it.pat))
            || (f.fns.iter().filter(starts_as_expression))
                .flat_map(|it| &f.params[it.params.range()])
                .any(|it| is_typed(it) && is_void(it.pat))
        {
            self.fail();
        }
    }

    /// `toAssignable` and `checkExpressionErrors`: each `void` among the expressions is an element of an assignment
    /// target.
    fn check_void_targets(&mut self) {
        let f = &self.f;
        let assigned = f.exprs.iter().filter_map(|it| match it.kind {
            ExprKind::Assign { target, .. } => Some(target),
            _ => None,
        });
        let in_loop_heads = f.stmts.iter().filter_map(|it| match it.kind {
            StmtKind::ForIn { left, .. } | StmtKind::ForOf { left, .. } => match f[left].kind {
                StmtKind::Expr(target) => Some(target),
                _ => None,
            },
            _ => None,
        });
        let mut targets: Vec<ExprId> = assigned.chain(in_loop_heads).collect();
        let is_void = |it: ExprFlags| it.proposal() == Some(Proposal::VoidPattern);
        let mut misplaced = f.expr_flags.iter().filter(|it| is_void(**it)).count();
        let rest = |operand: ExprId| (!is_void(f.expr_flags(operand))).then_some(operand);
        while let Some(target) = targets.pop() {
            match self.bare_kind(target) {
                _ if is_void(f.expr_flags(target)) => misplaced -= 1,
                Some(ExprKind::Array(elements)) => targets.extend(f.ids(elements)),
                Some(ExprKind::Object(props)) => {
                    targets.extend(
                        f.props[props.range()]
                            .iter()
                            .filter_map(|it| match it.kind {
                                PropKind::Spread => rest(it.value),
                                _ => Some(it.value),
                            }),
                    );
                }
                Some(ExprKind::Spread(operand)) => targets.extend(rest(operand)),
                _ => {}
            }
        }
        if misplaced > 0 {
            self.fail();
        }
    }

    /// Call at the end of the file.
    #[cold]
    pub(crate) fn check_file_with_proposals(&mut self) {
        // An `aw\u0061it` that wasn't taken as a name.
        if self.f.diagnostics.iter().any(|it| it.code == 1260) {
            self.fail();
        }
        self.check_void_bindings();
        self.check_void_targets();
    }

    // ───────────────────────────── `|>` ─────────────────────────────

    /// `parseExprOp`, at the `|>` after `left`, which starts at `start`. No operator binds less tightly.
    #[cold]
    pub(crate) fn pipeline(
        &mut self,
        mut left: ExprId,
        (start, full): (u32, u32),
        allow_return_type: bool,
    ) -> ExprId {
        if self.is_too_deep() {
            return left;
        }
        if self.has_context(ctx::FSHARP_PIPELINE_BODY) {
            return left;
        }
        while self.eat(T::BarGreaterThan) {
            let (proposal, right) = match self.options.proposals {
                Proposals::HackPipelines => (
                    Proposal::HackPipeline,
                    self.hack_pipe_body(allow_return_type),
                ),
                Proposals::FSharpPipelines => (
                    Proposal::FSharpPipeline,
                    self.fsharp_pipeline_body(allow_return_type),
                ),
                _ => {
                    self.fail();
                    return left;
                }
            };
            let op = BinOp::UShr;
            left = self.finish_expr(ExprKind::Binary { op, left, right }, start);
            self.f.add_flags(left, proposal.into());
            left = self.binary_expression_rest(0, left, start);
        }
        self.assignment_expression_rest(left, (start, full), allow_return_type)
    }

    /// `parseHackPipeBody`
    fn hack_pipe_body(&mut self, allow_return_type: bool) -> ExprId {
        let outer = std::mem::replace(&mut self.topic, Topic::Unused);
        let body = self.assignment_expression_or_higher(allow_return_type);
        let topic = std::mem::replace(&mut self.topic, outer);
        let requires_parentheses = match self.bare_kind(body) {
            Some(ExprKind::Fn(func)) => self.f[func].kind == FnKind::Arrow,
            Some(ExprKind::Assign { .. } | ExprKind::Cond { .. } | ExprKind::Yield { .. }) => true,
            _ => false,
        };
        if requires_parentheses || topic != Topic::Used {
            self.fail();
        }
        body
    }

    /// `parseFSharpPipelineBody`
    fn fsharp_pipeline_body(&mut self, allow_return_type: bool) -> ExprId {
        let (start, full) = (self.pos(), self.full_start());
        if self.token() == T::Await && self.has_context(ctx::AWAIT) {
            self.next();
            if self.is_binary_operator() && !matches!(self.token(), T::As | T::Satisfies) {
                self.fail();
            }
            let missing = self.add_expr(ExprKind::Missing, self.prev_end(), self.prev_end());
            return self.finish_expr(ExprKind::Await(missing), start);
        }
        let saved = self.enter_context(ctx::FSHARP_PIPELINE_BODY, 0);
        let arrow = match self.token() {
            T::OpenParen | T::Async => self.try_arrow_function(allow_return_type),
            _ => None,
        };
        let mut body = arrow.unwrap_or_else(|| self.binary_expression(0));
        if self.token() == T::EqualsGreaterThan {
            body = self.assignment_expression_rest(body, (start, full), allow_return_type);
        }
        // Here an arrow function can be a left operand: `a |> () => {} + b`.
        body = self.binary_expression_rest(0, body, start);
        self.context = saved;
        body
    }

    // ───────────────────────────── `::` ─────────────────────────────

    /// At the `::` after `object`.
    #[cold]
    pub(crate) fn can_bind(&self, object: ExprId) -> bool {
        !self.has_context(ctx::DECORATOR)
            && !matches!(self.bare_kind(object), Some(ExprKind::Instantiation { .. }))
    }

    /// `parseBind`, at the `::` after `object`, and `parseExprAtom` at a `::`.
    #[cold]
    pub(crate) fn bind_expression(&mut self, start: u32, object: Option<ExprId>) -> ExprId {
        if self.is_too_deep() {
            return ExprId::NONE;
        }
        self.next();
        // `parseNoCallExpr`
        let (callee_start, first) = (self.pos(), self.token());
        let atom = self.primary_expression();
        let is_import_call =
            first == T::Import && matches!(self.bare_kind(atom), Some(ExprKind::ImportCall { .. }));
        let is_super_without_access =
            first == T::Super && !matches!(self.token(), T::Dot | T::OpenBracket);
        let saved = self.enter_context(ctx::CALLEE_OF_BIND, 0);
        let callee = self.expression_rest(callee_start, atom, false);
        self.context = saved;
        // `a::b?.<T>()` calls `a::b`.
        let starts_chain = self.token() == T::QuestionDot
            && !matches!(self.peek(), T::LessThan | T::LessThanLessThan);
        let is_member = matches!(
            self.bare_kind(callee),
            Some(ExprKind::Dot { .. } | ExprKind::Index { .. })
        );
        if is_import_call || is_super_without_access || starts_chain {
            self.fail();
        }
        match object {
            Some(object) => self.finish_parent(Proposal::BindExpression, &[object, callee], start),
            None if is_member => self.finish_parent(Proposal::BindExpression, &[callee], start),
            None => self.missing_expression(1109),
        }
    }

    // ───────────────────────────── `do { }`, `module { }` ─────────────────────────────

    /// At `async` or `module`.
    #[cold]
    pub(crate) fn is_at_async_do_or_module_expression(&mut self) -> bool {
        let second = match self.token() {
            T::Async => T::Do,
            _ => T::OpenBrace,
        };
        self.look_ahead(|p| {
            p.next();
            p.token() == second && !p.newline_before()
        })
    }

    /// `parseDo`
    fn do_expression(&mut self) -> ExprId {
        let start = self.pos();
        let inherited = ctx::YIELD | ctx::AWAIT | ctx::DISALLOW_RETURN;
        let (flags, context) = match self.eat(T::Async) {
            true => (Flags::ASYNC, ctx::AWAIT | ctx::DISALLOW_RETURN),
            false => (Flags::empty(), self.context & inherited),
        };
        self.next();
        let block = self.block_in_expression(flags, context);
        self.finish_parent(Proposal::DoExpression, &[block], start)
    }

    /// `parseModuleExpression`
    fn module_expression(&mut self) -> ExprId {
        let start = self.pos();
        self.next();
        // `<!--` starts no comment in a module.
        let is_script = std::mem::take(&mut self.lx.is_script);
        let block = self.block_in_expression(Flags::empty(), ctx::AWAIT);
        self.lx.is_script = is_script;
        self.finish_parent(Proposal::ModuleExpression, &[block], start)
    }

    fn block_in_expression(&mut self, flags: Flags, context: u32) -> ExprId {
        let open = self.pos();
        let (body, _) = self.function_block(context, Prologue::None);
        let func = self.f.add_fn(Func {
            kind: FnKind::StaticBlock,
            flags,
            name: Atom::NONE,
            name_pos: open,
            type_params: Span::EMPTY,
            params: Span::EMPTY,
            this_param: ParamId::NONE,
            ret: TypeNodeId::NONE,
            body,
            anchor: open,
            start: open,
            text_start: open,
            strictness: Strictness::Sloppy,
        });
        self.finish_expr(ExprKind::Fn(func), open)
    }
}
