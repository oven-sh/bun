#![warn(unused_must_use)]
pub mod parse_entry;
pub(crate) mod parse_fn;
pub(crate) mod parse_import_export;
pub(crate) mod parse_jsx;
pub(crate) mod parse_prefix;
pub(crate) mod parse_property;
pub(crate) mod parse_skip_typescript;
pub(crate) mod parse_stmt;
pub mod parse_suffix;
pub(crate) mod parse_typescript;
pub(crate) mod reassignments;

use bun_collections::VecExt;

use bun_alloc::{ArenaVec as BumpVec, ArenaVecExt as _};

use crate::Error;

use bun_ast::LexerLog as _;

use crate::lexer::T;
use crate::p::P;
use crate::parser::{
    AwaitOrYield, ClassSide, DeferredArrowArgErrors, DeferredErrors, ExprListLoc,
    FnOrArrowDataParse, InvalidLocTag, LexicalDecl, LocList, ParenExprOpts, ParseBindingOptions,
    ParseClassOptions, ParseStatementOptions, ParsedPath, Placement, PropertyOpts,
    SkipTypeParameterResult, StmtList, TypeArgumentsIn, TypeParameterFlag,
};
use bun_ast as js_ast;
use bun_ast::expr::EFlags;
use bun_ast::op::Level;
use bun_ast::{ArrayBinding, StrictModeKind};
use bun_ast::{B, Binding, E, Expr, ExprNodeIndex, ExprNodeList, Flags, G, LocRef, S, Stmt};

/// How parentheses between "?" and ":" are read when a ":" or "=>" follows them.
#[derive(Clone, Copy)]
struct MarkedParens {
    body_flags: EFlags,
    /// The flags of the body in the attempt. `None`: these are parameters, no attempt.
    attempt_flags: Option<EFlags>,
}

/// Not inlined: `parse_suffix` would compute it at its entry, for every expression.
#[cold]
#[inline(never)]
fn carried_mark(flags: EFlags) -> EFlags {
    match flags {
        EFlags::AfterQuestionAndBeforeColon | EFlags::AfterQuestionAndBeforeColonCarried => {
            EFlags::AfterQuestionAndBeforeColonCarried
        }
        EFlags::AfterQuestionAndBeforeColonInTypedArrow => flags,
        _ => EFlags::None,
    }
}

/// tsc decides at first sight that "()", "(...a", "(a:" and "(a?" start an arrow function. Ask while the first item is the only one: a later item sets the same records.
#[cold]
fn is_first_sight_arrow_head(
    first: Option<&Expr>,
    type_colon_range: bun_ast::Range,
    errors: &DeferredErrors,
) -> bool {
    let has_type_or_question =
        type_colon_range.len > 0 || errors.invalid_expr_after_question.is_some();
    match first.map(|first| &first.data) {
        None | Some(js_ast::expr::Data::ESpread(_)) => true,
        Some(js_ast::expr::Data::EIdentifier(_)) => has_type_or_question,
        // "(a: T = b"
        Some(js_ast::expr::Data::EBinary(binary)) => {
            has_type_or_question
                && binary.op == js_ast::op::Code::BinAssign
                && matches!(binary.left.data, js_ast::expr::Data::EIdentifier(_))
        }
        Some(_) => false,
    }
}

#[cold]
#[inline(never)]
fn marked_parens(
    opts: ParenExprOpts,
    items: &[Expr],
    first_sight_at_comma: Option<bool>,
    has_spread: bool,
    has_trailing_comma: bool,
    type_colon_range: bun_ast::Range,
    errors: &DeferredErrors,
    is_arrow_fn: bool,
) -> MarkedParens {
    let is_first_sight = !opts.after_type_parameters
        && first_sight_at_comma
            .unwrap_or_else(|| is_first_sight_arrow_head(items.first(), type_colon_range, errors));
    // The body of a first sight arrow function is a new expression, as in tsc. A body behind a return type is in a typed arrow function.
    let body_flags = if is_first_sight {
        EFlags::None
    } else if is_arrow_fn {
        opts.flags
    } else {
        EFlags::AfterQuestionAndBeforeColonInTypedArrow
    };
    // No second ":" is needed for a first sight head in a typed arrow function, as in tsc, and behind type parameters for parentheses that are no cast.
    let is_decided = opts.force_arrow_fn
        || (is_first_sight && opts.flags == EFlags::AfterQuestionAndBeforeColonInTypedArrow)
        || (opts.after_type_parameters
            && (type_colon_range.len > 0
                || errors.invalid_expr_after_question.is_some()
                || (!opts.is_async && (items.is_empty() || has_spread))));
    let is_no_expression = opts.flags != EFlags::AfterQuestionAndBeforeColon
        && (type_colon_range.len > 0
            || errors.invalid_expr_after_question.is_some()
            || errors.invalid_expr_default_value.is_some()
            || (!opts.is_async && (items.is_empty() || has_spread || has_trailing_comma)));
    let attempt_flags = if is_decided || is_no_expression {
        None
    } else if is_first_sight
        && opts.is_async
        && opts.flags == EFlags::AfterQuestionAndBeforeColonCarried
    {
        // In an arrow function body or an assignment, `async()` is a call only if no reading leaves a ":" for the conditional.
        Some(EFlags::AfterQuestionAndBeforeColonInTypedArrow)
    } else {
        Some(body_flags)
    };
    MarkedParens {
        body_flags,
        attempt_flags,
    }
}

// File-split mixin: Round-C lowered `const JSX: JSXTransformType` → `J: JsxT`,
// so this is a direct `impl P` block.

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    #[inline]
    pub(crate) fn parse_expr_or_bindings(
        &mut self,
        level: Level,
        errors: Option<&mut DeferredErrors>,
        expr: &mut Expr,
    ) -> Result<(), Error> {
        self.parse_expr_common(level, errors, EFlags::None, expr)
    }
    #[inline]
    pub fn parse_expr(&mut self, level: Level) -> Result<Expr, Error> {
        let mut expr = Expr::EMPTY;
        self.parse_expr_common(level, None, EFlags::None, &mut expr)?;
        Ok(expr)
    }
    #[inline]
    pub(crate) fn parse_expr_with_flags(
        &mut self,
        level: Level,
        flags: EFlags,
        expr: &mut Expr,
    ) -> Result<(), Error> {
        self.parse_expr_common(level, None, flags, expr)
    }
    /// What an arrow function body and the right side of an assignment get from the flags of their expression.
    #[inline]
    pub(crate) fn carried_flags(flags: EFlags) -> EFlags {
        if Self::IS_TYPESCRIPT_ENABLED && flags != EFlags::None {
            carried_mark(flags)
        } else {
            EFlags::None
        }
    }
    // Otherwise it is copied into the handler of every operator.
    #[inline(never)]
    pub(crate) fn parse_expr_common(
        &mut self,
        level: Level,
        mut errors: Option<&mut DeferredErrors>,
        flags: EFlags,
        expr: &mut Expr,
    ) -> Result<(), Error> {
        if !self.stack_check.is_safe_to_recurse() {
            return Err(crate::Error::StackOverflow);
        }

        if self.lexer.has_pure_comment_before || self.lexer.has_no_side_effects_comment_before {
            return self.parse_annotated_expr(level, errors, flags, expr);
        }
        *expr = self.parse_prefix(level, errors.as_deref_mut(), flags)?;

        // About half of all expressions end here
        let token = self.lexer.token;
        if matches!(
            token,
            T::TCloseParen | T::TCloseBracket | T::TCloseBrace | T::TSemicolon
        ) | ((token == T::TComma) & level.gte(Level::Comma))
        {
            return Ok(());
        }
        self.parse_suffix(expr, level, errors, flags)
    }

    #[inline(never)]
    fn parse_annotated_expr(
        &mut self,
        level: Level,
        mut errors: Option<&mut DeferredErrors>,
        flags: EFlags,
        expr: &mut Expr,
    ) -> Result<(), Error> {
        let had_pure_comment_before =
            self.lexer.has_pure_comment_before && !self.options.ignore_dce_annotations;
        let had_no_side_effects_comment_before = self.lexer.has_no_side_effects_comment_before;
        *expr = self.parse_prefix(level, errors.as_deref_mut(), flags)?;
        // `errors` is reborrowed via as_deref_mut for each call site.

        if had_no_side_effects_comment_before {
            self.attach_no_side_effects_comment(expr);
        }

        // There is no formal spec for "__PURE__" comments but from reverse-
        // engineering, it looks like they apply to the next CallExpression or
        // NewExpression. So in "/* @__PURE__ */ a().b() + c()" the comment applies
        // to the expression "a().b()".

        if had_pure_comment_before && level.lt(Level::Call) {
            self.parse_suffix(expr, Level::Call.sub(1), errors.as_deref_mut(), flags)?;
            match &mut expr.data {
                js_ast::expr::Data::ECall(ex) => {
                    ex.can_be_unwrapped_if_unused = js_ast::CanBeUnwrapped::IfUnused;
                }
                js_ast::expr::Data::ENew(ex) => {
                    ex.can_be_unwrapped_if_unused = js_ast::CanBeUnwrapped::IfUnused;
                }
                _ => {}
            }
        }

        self.parse_suffix(expr, level, errors, flags)?;
        Ok(())
    }

    #[cold]
    fn attach_no_side_effects_comment(&self, expr: &mut Expr) {
        if self.options.ignore_dce_annotations {
            return;
        }
        match &mut expr.data {
            js_ast::expr::Data::EArrow(e) => e.flags |= Flags::Arrow::HasNoSideEffectsComment,
            js_ast::expr::Data::EFunction(e) => {
                e.func.flags |= Flags::Function::HasNoSideEffectsComment;
            }
            _ => {}
        }
    }

    #[cold]
    pub(crate) fn parse_stmt_after_no_side_effects_comment(
        &mut self,
        opts: &mut ParseStatementOptions<'a>,
    ) -> Result<Stmt, Error> {
        self.lexer.has_no_side_effects_comment_before = false;
        let stmt = self.parse_stmt(opts)?;
        self.attach_no_side_effects_comment_to_stmt(stmt);
        Ok(stmt)
    }

    #[cold]
    pub(crate) fn attach_no_side_effects_comment_to_stmt(&mut self, mut stmt: Stmt) {
        if let js_ast::StmtData::SExportDefault(export) = stmt.data
            && let js_ast::StmtOrExpr::Stmt(value) = export.value
        {
            stmt = value;
        }
        match stmt.data {
            js_ast::StmtData::SFunction(mut s) if !self.options.ignore_dce_annotations => {
                s.func.flags |= Flags::Function::HasNoSideEffectsComment;
                if let Some(name) = s.func.name {
                    self.reassignments.has_annotated_function = true;
                    self.symbols[name.ref_.inner_index() as usize]
                        .set_call_can_be_unwrapped_if_unused(true);
                }
            }
            // As in Rollup, the comment only counts for the first declaration of a "const".
            js_ast::StmtData::SLocal(mut s) if s.kind == S::Kind::KConst => {
                if let Some(decl) = s.decls.first_mut()
                    && let Some(value) = &mut decl.value
                {
                    self.attach_no_side_effects_comment(value);
                    if value.has_no_side_effects_comment() {
                        self.declare_without_side_effects(decl.binding);
                    }
                }
            }
            _ => {}
        }
    }

    #[cold]
    fn declare_without_side_effects(&mut self, binding: js_ast::Binding) {
        // The binding of a "declare const" has no symbol.
        if let js_ast::b::B::BIdentifier(id) = binding.data
            && id.r#ref.is_symbol()
        {
            self.symbols[id.r#ref.inner_index() as usize].set_call_can_be_unwrapped_if_unused(true);
        }
    }

    pub(crate) fn meaning_of_await_before_token(&mut self) -> AwaitOrYield {
        if self.fn_or_arrow_data_parse.await_is_undecided
            && self.fn_or_arrow_data_parse.allow_await == AwaitOrYield::AllowIdent
            && !self.is_postfix_update()
            && !self.is_binary_operator()
            && self.is_start_of_expression()
            && !self.is_use_of_variable_named_await()
        {
            self.decide_top_level_await();
        }
        self.fn_or_arrow_data_parse.allow_await
    }

    /// It can be a global in a `.cjs` file, a `var` above, or a `function await` anywhere.
    #[cold]
    fn is_use_of_variable_named_await(&mut self) -> bool {
        let can_follow_name = self.lexer.has_newline_before
            || matches!(
                self.lexer.token,
                T::TOpenParen
                    | T::TOpenBracket
                    | T::TNoSubstitutionTemplateLiteral
                    | T::TTemplateHead
            );
        can_follow_name
            && *self.may_declare_await.get_or_insert_with(|| {
                let has_text =
                    |text: &[u8]| bun_core::strings::contains(self.source.contents(), text);
                self.source.path.text.ends_with(b".cjs")
                    || (self.symbols.iter()).any(|it| {
                        it.kind == js_ast::symbol::Kind::Hoisted && it.original_name == b"await"
                    })
                    || has_text(b"function await(")
                    || has_text(b"function await (")
            })
    }

    /// Whether the "++" or "--" belongs to the name before it: "await++" and not "await ++x".
    fn is_postfix_update(&mut self) -> bool {
        matches!(self.lexer.token, T::TPlusPlus | T::TMinusMinus)
            && !self.lexer.has_newline_before
            && !self.next_token_matches(|p| {
                !p.lexer.has_newline_before
                    && !p.is_binary_operator()
                    && crate::parse::parse_prefix::can_start_operand(p.lexer.token)
            })
    }

    fn meaning_of_await_at_statement_start(&mut self) -> AwaitOrYield {
        if self.fn_or_arrow_data_parse.await_is_undecided
            && self.next_token_matches(|p| p.lexer.is_contextual_keyword(b"using"))
        {
            self.decide_top_level_await();
        }
        self.fn_or_arrow_data_parse.allow_await
    }

    pub(crate) fn parse_yield_expr(&mut self, loc: bun_ast::Loc) -> Result<Expr, Error> {
        let p = self;
        let mut is_star = false;
        let mut value: Option<ExprNodeIndex> = None;
        p.lexer.record_operator(loc);
        // Nothing after a line break belongs to the "yield".
        if !p.lexer.has_newline_before {
            // Parse a yield-from expression, which yields from an iterator
            is_star = p.lexer.token == T::TAsterisk;
            if is_star {
                p.lexer.next()?;
            }
            // After "*" the operand is parsed whatever follows.
            if is_star || p.is_start_of_expression_or_shift_assign() {
                value = Some(p.parse_expr(Level::Yield)?);
            }
        }

        // `parseAssignmentExpressionOrHigher` returns it as it is: like the body of an arrow
        // function it ends the assignment expression.
        p.after_arrow_body_loc = p.lexer.loc();
        Ok(p.new_expr(E::Yield { value, is_star }, loc))
    }

    /// `isStartOfExpression`. TypeScript's scanner always produces `>` first and only rescans on request, so until then `>>=` and `>>>=`
    /// count as binary operators, and a binary operator counts as the start of an expression with a missing left operand.
    #[cold]
    #[inline(never)]
    pub(crate) fn is_start_of_expression_or_shift_assign(&mut self) -> bool {
        self.is_start_of_expression()
            || matches!(
                self.lexer.token,
                T::TGreaterThanGreaterThanEquals | T::TGreaterThanGreaterThanGreaterThanEquals
            )
    }

    fn written_class_decorators(&self) -> G::ClassDecorators {
        if self.options.features.standard_decorators {
            G::ClassDecorators::StandardToLower
        } else {
            G::ClassDecorators::Present
        }
    }

    // By the time we call this, the identifier and type parameters have already
    // been parsed. We need to start parsing from the "extends" clause.
    pub(crate) fn parse_class(
        &mut self,
        class_keyword: bun_ast::Range,
        name: Option<js_ast::LocRef>,
        class_opts: &ParseClassOptions<'a>,
    ) -> Result<G::Class, Error> {
        let p = self;
        let mut extends: Option<Expr> = None;
        let mut decorators = match class_opts.ts_decorators {
            [] => G::ClassDecorators::None,
            _ => p.written_class_decorators(),
        };

        if p.lexer.token == T::TExtends {
            p.lexer.next()?;
            extends = Some(p.parse_expr(Level::New)?);

            // TypeScript's type argument parser inside expressions backtracks if the
            // first token after the end of the type parameter list is "{", so the
            // parsed expression above will have backtracked if there are any type
            // arguments. This means we have to re-parse for any type arguments here.
            // This seems kind of wasteful to me but it's what the official compiler
            // does and it probably doesn't have that high of a performance overhead
            // because "extends" clauses aren't that frequent, so it should be ok.
            if Self::IS_TYPESCRIPT_ENABLED {
                let _ = p.skip_type_script_type_arguments::<{ TypeArgumentsIn::Type }>()?;
            }
        }

        if Self::IS_TYPESCRIPT_ENABLED {
            if p.lexer.is_contextual_keyword(b"implements") {
                p.lexer.next()?;

                loop {
                    p.skip_type_script_type(Level::Lowest)?;
                    if p.lexer.token != T::TComma {
                        break;
                    }
                    p.lexer.next()?;
                }
            }
        }

        let body_loc = p.lexer.loc();
        p.lexer.expect(T::TOpenBrace)?;
        let mut properties = BumpVec::<G::Property>::new_in(p.arena);
        let mut has_constructor = false;

        // Allow "in" and private fields inside class bodies
        let old_allow_in = p.allow_in;
        let old_allow_private_identifiers = p.allow_private_identifiers;
        p.allow_in = true;
        p.allow_private_identifiers = true;

        // A scope is needed for private identifiers
        p.push_scope_for_parse_pass(js_ast::scope::Kind::ClassBody, body_loc);

        while !p.lexer.token.is_close_brace_or_eof() {
            if p.lexer.token == T::TSemicolon {
                p.lexer.next()?;
                continue;
            }

            // `opts` is fully
            // reinitialized here every iteration before any read, so declare
            // per-iteration.
            let mut opts = PropertyOpts {
                placement: Placement::Class {
                    side: ClassSide::Instance,
                    is_ts_abstract: false,
                },
                allow_ts_decorators: class_opts.allow_ts_decorators,
                class_has_extends: extends.is_some(),
                has_argument_decorators: false,
                ..Default::default()
            };

            // Parse decorators for this property
            let first_decorator_loc = p.lexer.loc();
            let property_scope_index = p.current_scope.children.len();
            if opts.allow_ts_decorators {
                opts.ts_decorators = p.parse_type_script_decorators()?.into();
                opts.has_class_decorators = class_opts.ts_decorators.len() > 0;
            }

            // This property may turn out to be a type in TypeScript, which should be ignored
            if let Some(property) =
                p.parse_property(js_ast::g::PropertyKind::Normal, &mut opts, None)?
            {
                let property = properties.push_mut(property);
                if let Some(starts) = &mut p.starts_for_parse_only {
                    let named_at = match property.class_static_block_ref() {
                        Some(block) => Some(block.loc),
                        None => property.key.map(|key| key.loc),
                    };
                    if let Some(named_at) = named_at {
                        starts
                            .class_elements
                            .insert(named_at.start, first_decorator_loc.start);
                    }
                }
                if property.flags.contains(Flags::Property::IsMethod)
                    && property
                        .flags
                        .is_disjoint(Flags::Property::IsStatic | Flags::Property::IsComputed)
                    && let Some(key) = property.key
                    && key
                        .data
                        .as_e_string()
                        .is_some_and(|name| name.eql_comptime(b"constructor"))
                    && core::mem::replace(&mut has_constructor, true)
                {
                    p.log().add_error(
                        Some(p.source),
                        key.loc,
                        b"Classes cannot contain more than one constructor",
                    );
                }

                if opts.ts_decorators.len() > 0 {
                    decorators = p.written_class_decorators();

                    // Forbid decorators on class constructors
                    if let Some(key) = property.key {
                        if let js_ast::expr::Data::EString(str_) = &key.data {
                            if str_.eql_comptime(b"constructor") {
                                p.log().add_error(
                                    Some(p.source),
                                    first_decorator_loc,
                                    b"TypeScript does not allow decorators on class constructors",
                                );
                            }
                        }
                    }
                }

                if opts.has_argument_decorators && decorators == G::ClassDecorators::None {
                    decorators = G::ClassDecorators::Present;
                }
            } else {
                if opts.ts_decorators.len() > 0 && decorators == G::ClassDecorators::None {
                    decorators = G::ClassDecorators::Present;
                }
                // The property was dropped (e.g. a TypeScript overload signature or
                // abstract method), which drops its decorators and computed key too.
                // Discard any scopes recorded while parsing them.
                p.discard_scopes_up_to(property_scope_index);
            }
        }

        if class_opts.is_type_script_declare {
            p.pop_and_discard_scope();
        } else {
            p.pop_scope();
        }

        p.allow_in = old_allow_in;
        p.allow_private_identifiers = old_allow_private_identifiers;
        let close_brace_loc = p.lexer.loc();
        p.lexer.expect(T::TCloseBrace)?;

        let has_auto_accessor =
            (properties.iter()).any(|prop| prop.kind == G::PropertyKind::AutoAccessor);
        Ok(G::Class {
            class_name: name,
            extends,
            close_brace_loc,
            // `class_opts` holds a shared slice; the visit pass writes to this one.
            ts_decorators: ExprNodeList::from_arena_slice(class_opts.ts_decorators)
                .leak()
                .into(),
            class_keyword,
            body_loc,
            properties: bun_ast::StoreSlice::new_mut(properties.into_bump_slice_mut()),
            decorators,
            has_auto_accessor,
        })
    }

    pub(crate) fn parse_template_parts(
        &mut self,
        include_raw: bool,
    ) -> Result<(bun_ast::StoreSlice<E::TemplatePart>, bun_ast::Loc), Error> {
        let p = self;
        let mut parts = BumpVec::<E::TemplatePart>::with_capacity_in(1, p.arena);
        // Allow "in" inside template literals
        let old_allow_in = p.allow_in;
        p.allow_in = true;
        // Reassigned every iteration of the (always-entered) loop body before
        // any read; the loop's only `break` is after the assignment.
        let mut tail_loc;

        'parse_template_part: loop {
            p.lexer.next()?;
            let value = p.parse_expr(Level::Lowest)?;
            tail_loc = p.lexer.loc();
            p.lexer.rescan_close_brace_as_template_token()?;

            let tail: E::TemplateContents = if !include_raw {
                E::TemplateContents::Cooked(p.lexer.to_e_string()?)
            } else {
                E::TemplateContents::Raw(p.lexer.raw_template_contents().into())
            };

            parts.push(E::TemplatePart {
                value,
                tail_loc,
                tail,
            });

            if p.lexer.token == T::TTemplateTail {
                p.lexer.next()?;
                break 'parse_template_part;
            }
            debug_assert!(p.lexer.token != T::TEndOfFile);
        }

        p.allow_in = old_allow_in;

        // `from_bump` leaks into the arena and wraps the unique `&'bump mut [T]`
        // so mutable provenance is preserved for the visit pass.
        Ok((bun_ast::StoreSlice::from_bump(parts), tail_loc))
    }

    // This assumes the caller has already checked for TStringLiteral or TNoSubstitutionTemplateLiteral
    pub(crate) fn parse_string_literal(&mut self) -> Result<Expr, Error> {
        let p = self;
        let loc = p.lexer.loc();
        let mut str_ = p.lexer.to_e_string()?;
        str_.prefer_template = p.lexer.token == T::TNoSubstitutionTemplateLiteral;

        let expr = p.new_expr(str_, loc);
        p.lexer.next()?;
        Ok(expr)
    }

    pub(crate) fn parse_call_args(&mut self) -> Result<ExprListLoc, Error> {
        // Allow "in" inside call arguments; restored on every exit path
        let old_allow_in = self.allow_in;
        self.allow_in = true;
        let result = self.parse_call_args_inner();
        self.allow_in = old_allow_in;
        result
    }

    fn parse_call_args_inner(&mut self) -> Result<ExprListLoc, Error> {
        let p = self;
        let mut args: smallvec::SmallVec<[Expr; 4]> = smallvec::SmallVec::new();
        p.lexer.expect(T::TOpenParen)?;

        while p.lexer.token != T::TCloseParen {
            let loc = p.lexer.loc();
            let is_spread = p.lexer.token == T::TDotDotDot;
            if is_spread {
                // p.mark_syntax_feature(compat.rest_argument, p.lexer.range());
                p.lexer.next()?;
            }
            let mut arg = p.parse_expr(Level::Comma)?;
            if is_spread {
                arg = p.new_expr(E::Spread { value: arg }, loc);
            }
            args.push(arg);
            if p.lexer.token != T::TComma {
                break;
            }
            p.lexer.next()?;
        }
        let close_paren_loc = p.lexer.loc();
        p.lexer.expect(T::TCloseParen)?;
        Ok(ExprListLoc {
            list: ExprNodeList::from_arena_slice(&args),
            loc: close_paren_loc,
        })
    }

    /// Parentheses with a rest argument that has an initializer are still a parameter list, with an error.
    #[cold]
    fn has_only_rest_initializers(invalid_log: &LocList) -> bool {
        invalid_log
            .iter()
            .all(|invalid| invalid.kind == InvalidLocTag::RestInitializer)
    }

    /// This assumes that the open parenthesis has already been parsed by the caller
    pub(crate) fn parse_paren_expr(
        &mut self,
        loc: bun_ast::Loc,
        level: Level,
        opts: ParenExprOpts,
    ) -> Result<Expr, Error> {
        let p = self;
        let mut items_list = BumpVec::<Expr>::new_in(p.arena);
        let mut errors = DeferredErrors::default();
        let mut spread_range = bun_ast::Range::default();
        let mut type_colon_range = bun_ast::Range::default();
        let mut comma_after_spread = bun_ast::Loc::EMPTY;
        let mut first_sight_at_comma: Option<bool> = None;
        let mut commas: u32 = 0;

        // Push a scope assuming this is an arrow function. It may not be, in which
        // case we'll need to roll this change back. This has to be done ahead of
        // parsing the arguments instead of later on when we hit the "=>" token and
        // we know it's an arrow function because the arguments may have default
        // values that introduce new scopes and declare new symbols. If this is an
        // arrow function, then those new scopes will need to be parented under the
        // scope of the arrow function itself.
        p.push_scope_for_parse_pass(js_ast::scope::Kind::FunctionArgs, loc);

        // Allow "in" inside parentheses
        let old_allow_in = p.allow_in;
        p.allow_in = true;

        // Forbid "await" and "yield", but only for arrow functions
        let old_fn_or_arrow_data = p.fn_or_arrow_data_parse.clone();
        p.fn_or_arrow_data_parse.arrow_arg_errors = DeferredArrowArgErrors::default();
        p.fn_or_arrow_data_parse.track_arrow_arg_errors = true;

        // Scan over the comma-separated arguments or expressions
        while p.lexer.token != T::TCloseParen {
            let is_spread = p.lexer.token == T::TDotDotDot;

            if is_spread {
                spread_range = p.lexer.range();
                // p.markSyntaxFeature()
                p.lexer.next()?;
            }

            // We don't know yet whether these are arguments or expressions, so parse
            p.latest_arrow_arg_loc = p.lexer.loc();

            let mut item = Expr::EMPTY;
            p.parse_expr_or_bindings(Level::Comma, Some(&mut errors), &mut item)?;

            if is_spread {
                item = p.new_expr(E::Spread { value: item }, spread_range.loc);
            }

            // Skip over types
            if Self::IS_TYPESCRIPT_ENABLED && p.lexer.token == T::TColon {
                type_colon_range = p.lexer.range();
                p.lexer.next()?;
                p.skip_parameter_type(item.loc)?;
            }

            // There may be a "=" after the type (but not after an "as" cast)
            if Self::IS_TYPESCRIPT_ENABLED
                && p.lexer.token == T::TEquals
                && !p.forbid_suffix_after_as_loc.eql(p.lexer.loc())
            {
                p.lexer.next()?;
                let rhs = p.parse_expr(Level::Comma)?;
                item = Expr::assign(item, rhs);
            }

            items_list.push(item);

            if p.lexer.token != T::TComma {
                break;
            }

            if Self::IS_TYPESCRIPT_ENABLED
                && opts.flags.is_after_question_and_before_colon()
                && first_sight_at_comma.is_none()
            {
                first_sight_at_comma = Some(is_first_sight_arrow_head(
                    items_list.first(),
                    type_colon_range,
                    &errors,
                ));
            }

            // Spread arguments must come last. If there's a spread argument followed
            if is_spread {
                comma_after_spread = p.lexer.loc();
            }

            // Eat the comma token
            p.lexer.next()?;
            commas += 1;
        }
        let items: &'a [Expr] = items_list.into_bump_slice();

        // The parenthetical construct must end with a close parenthesis
        p.lexer.expect(T::TCloseParen)?;

        // Restore "in" operator status before we parse the arrow function body
        p.allow_in = old_allow_in;

        // Also restore "await" and "yield" expression errors
        let mut arrow_arg_errors = p.fn_or_arrow_data_parse.arrow_arg_errors;
        p.fn_or_arrow_data_parse = old_fn_or_arrow_data;

        // Are these arguments to an arrow function?
        let mut is_arrow_fn = p.lexer.token == T::TEqualsGreaterThan;
        // Not in esbuild: a cast, "!", type arguments or more parentheses cannot be parameters, so a ":" behind them is not a return type.
        if is_arrow_fn
            || opts.force_arrow_fn
            || (Self::IS_TYPESCRIPT_ENABLED
                && p.lexer.token == T::TColon
                && level.lte(Level::Assign)
                && !errors.has_erased_syntax
                && opts.flags != EFlags::TsCastOperand)
        {
            // Arrow functions are not allowed inside certain expressions
            if level.gt(Level::Assign) {
                p.lexer.unexpected()?;
                return Err(crate::Error::SyntaxError);
            }

            let mut invalid_log = LocList::new_in(p.arena);
            let mut args = BumpVec::<G::Arg>::new_in(p.arena);

            if opts.is_async {
                // markl,oweredsyntaxpoksdpokasd
            }

            // First, try converting the expressions to bindings
            for mut item in items.iter().copied() {
                let mut is_spread = false;
                if let js_ast::expr::Data::ESpread(spread) = &item.data {
                    is_spread = true;
                    item = spread.value;
                }

                let tuple = p.convert_expr_to_binding_and_initializer(
                    &mut item,
                    &mut invalid_log,
                    is_spread,
                );
                // double allocations
                args.push(G::Arg {
                    binding: tuple.binding.unwrap_or(Binding {
                        data: B::B::BMissing(B::Missing {}),
                        loc: item.loc,
                    }),
                    default: tuple.expr,
                    ..Default::default()
                });
            }

            if let Some(loc) = errors.invalid_parens
                && invalid_log.is_empty()
            {
                invalid_log.push(crate::parser::InvalidLoc {
                    loc,
                    kind: crate::parser::InvalidLocTag::Parentheses,
                });
            }

            let mut arrow_data = FnOrArrowDataParse {
                allow_await: if opts.is_async {
                    AwaitOrYield::AllowExpr
                } else {
                    AwaitOrYield::AllowIdent
                },
                ..Default::default()
            };

            let marked =
                if Self::IS_TYPESCRIPT_ENABLED && opts.flags.is_after_question_and_before_colon() {
                    Some(marked_parens(
                        opts,
                        items,
                        first_sight_at_comma,
                        spread_range.len > 0,
                        commas as usize == items.len(),
                        type_colon_range,
                        &errors,
                        is_arrow_fn,
                    ))
                } else {
                    None
                };

            // Avoid parsing TypeScript code like "a ? (1 + 2) : (3 + 4)" as an arrow
            // function. The ":" after the ")" may be a return type annotation, so we
            // attempt to convert the expressions to bindings first before deciding
            // whether this is an arrow function, and only pick an arrow function if
            // there were no conversion errors.
            if Self::IS_TYPESCRIPT_ENABLED
                && p.lexer.token == T::TColon
                && (invalid_log.is_empty() || Self::has_only_rest_initializers(&invalid_log))
                && !errors.has_erased_syntax
            {
                if let Some(MarkedParens {
                    attempt_flags: Some(attempt_flags),
                    ..
                }) = marked
                {
                    // Only do this very expensive check if we must
                    is_arrow_fn = p
                        .is_type_script_arrow_return_type_after_question_and_before_colon(
                            &arrow_data,
                            attempt_flags,
                        )?;
                    if is_arrow_fn {
                        // We know this will succeed because we've already done it once above
                        p.lexer.next()?;
                        p.skip_typescript_return_type()?;
                    }
                } else {
                    // Otherwise, do the less expensive check
                    is_arrow_fn = p.try_skip_type_script_arrow_return_type_with_backtracking()?;
                }
            }

            if is_arrow_fn || opts.force_arrow_fn {
                p.maybe_comma_spread_error(comma_after_spread);
                p.log_arrow_arg_errors(&mut arrow_arg_errors);

                // Now that we've decided we're an arrow function, report binding pattern
                // conversion errors
                if !invalid_log.is_empty() {
                    for loc_ in invalid_log.iter() {
                        loc_.add_error(p.log(), p.source);
                    }
                }
                let args_slice: &'a mut [G::Arg] = args.into_bump_slice_mut();
                let body_flags = marked.map_or(EFlags::None, |marked| marked.body_flags);
                let mut arrow = p.parse_arrow_body(args_slice, &mut arrow_data, body_flags)?;
                arrow.is_async = opts.is_async;
                arrow.has_rest_arg = spread_range.len > 0;
                p.pop_scope();
                return Ok(p.new_expr(arrow, loc));
            }
        }

        // If we get here, it's not an arrow function so undo the pushing of the
        // scope we did earlier. This needs to flatten any child scopes into the
        // parent scope as if the scope was never pushed in the first place.
        p.pop_and_flatten_scope();

        // If this isn't an arrow function, then types aren't allowed
        if type_colon_range.len > 0 {
            p.log()
                .add_range_error(Some(p.source), type_colon_range, b"Unexpected \":\"");
            return Err(crate::Error::SyntaxError);
        }

        // Are these arguments for a call to a function named "async"?
        if opts.is_async {
            p.log_expr_errors(&mut errors);
            let async_ref = p.store_name_in_ref(b"async");
            let async_expr = p.new_expr(
                E::Identifier {
                    ref_: async_ref,
                    ..Default::default()
                },
                loc,
            );
            return Ok(p.new_expr(
                E::Call {
                    target: async_expr,
                    kind: E::CallKind::Plain,
                    args: ExprNodeList::from_arena_slice(items),
                    ..Default::default()
                },
                loc,
            ));
        }

        // Is this a chain of expressions and comma operators?
        if let Some(mut value) = items.iter().copied().reduce(Expr::join_with_comma) {
            p.log_expr_errors(&mut errors);
            if spread_range.len > 0 {
                p.log()
                    .add_range_error(Some(p.source), spread_range, b"Unexpected \"...\"");
                return Err(crate::Error::SyntaxError);
            }

            p.mark_expr_as_parenthesized(&mut value);
            return Ok(value);
        }

        // Indicate that we expected an arrow function
        p.lexer.expected(T::TEqualsGreaterThan)?;
        Err(crate::Error::SyntaxError)
    }

    pub(crate) fn parse_label_name(&mut self) -> Result<Option<js_ast::LocRef>, Error> {
        let p = self;
        if p.lexer.token != T::TIdentifier || p.lexer.has_newline_before {
            return Ok(None);
        }

        let name = LocRef {
            loc: p.lexer.loc(),
            ref_: p.store_name_in_ref(p.lexer.identifier),
        };
        p.lexer.next()?;
        Ok(Some(name))
    }

    pub(crate) fn parse_class_stmt(
        &mut self,
        loc: bun_ast::Loc,
        opts: &mut ParseStatementOptions<'a>,
    ) -> Result<Stmt, Error> {
        let p = self;
        let mut name: Option<js_ast::LocRef> = None;
        let class_keyword = p.lexer.range();
        if p.lexer.token == T::TClass {
            //marksyntaxfeature
            p.lexer.next()?;
        } else {
            p.lexer.expected(T::TClass)?;
        }

        let is_identifier = p.lexer.token == T::TIdentifier;

        if !opts.is_name_optional()
            || (is_identifier
                && (!Self::IS_TYPESCRIPT_ENABLED || p.lexer.identifier != b"implements"))
        {
            let name_loc = p.lexer.loc();
            let name_text = p.lexer.identifier;
            p.record_await_binding(name_text);
            p.lexer.expect(T::TIdentifier)?;

            // We must return here
            // or the lexer will crash loop!
            // example:
            // export class {}
            if !is_identifier {
                return Err(crate::Error::SyntaxError);
            }

            if p.is_await_reserved() && name_text == b"await" {
                p.log().add_range_error(
                    Some(p.source),
                    p.lexer.range(),
                    b"Cannot use \"await\" as an identifier here",
                );
            }

            name = Some(LocRef {
                loc: name_loc,
                ref_: js_ast::Ref::NONE,
            });
            if !opts.is_typescript_declare {
                name.as_mut().unwrap().ref_ =
                    p.declare_symbol(js_ast::symbol::Kind::Class, name_loc, name_text);
            }
        }

        // Even anonymous classes can have TypeScript type parameters
        if Self::IS_TYPESCRIPT_ENABLED {
            let _ = p.skip_type_script_type_parameters(
                TypeParameterFlag::ALLOW_IN_OUT_VARIANCE_ANNOTATIONS
                    | TypeParameterFlag::ALLOW_CONST_MODIFIER,
            )?;
        }
        let mut class_opts = ParseClassOptions {
            allow_ts_decorators: true,
            is_type_script_declare: opts.is_typescript_declare,
            ..Default::default()
        };
        if let Some(dec) = &opts.ts_decorators {
            class_opts.ts_decorators = dec.values;
        }

        p.push_scope_for_parse_pass(js_ast::scope::Kind::ClassName, loc);
        let class = p.parse_class(class_keyword, name, &class_opts)?;

        if Self::IS_TYPESCRIPT_ENABLED {
            if opts.is_typescript_declare {
                p.pop_and_discard_scope();
                if opts.scope.is_namespace() && opts.is_export() {
                    p.has_non_local_export_declare_inside_namespace = true;
                }

                return Ok(p.s(S::TypeScript {}, loc));
            }
        }

        p.pop_scope();
        Ok(p.s(
            S::Class {
                class,
                is_export: opts.is_export(),
            },
            loc,
        ))
    }

    pub(crate) fn parse_clause_alias(&mut self, kind: &[u8]) -> Result<&'a [u8], Error> {
        let p = self;
        let loc = p.lexer.loc();

        // The alias may now be a utf-16 (not wtf-16) string (see https://github.com/tc39/ecma262/pull/2154)
        if p.lexer.token == T::TStringLiteral {
            let alias = p.lexer.to_e_string()?;
            if !alias.is_utf8()
                && let Some(problem) =
                    char::decode_utf16(alias.slice16().iter().copied()).find_map(Result::err)
            {
                p.log().add_range_error_fmt(Some(p.source), p.lexer.range(), format_args!("This {} alias is invalid because it contains the unpaired Unicode surrogate U+{:X}", bstr::BStr::new(kind), problem.unpaired_surrogate()));
            }
            return Ok(alias.string(p.arena));
        }

        // The alias may be a keyword
        if !p.lexer.is_identifier_or_keyword() {
            p.lexer.expect(T::TIdentifier)?;
        }

        let alias = p.lexer.identifier;
        p.check_for_non_bmp_code_point(loc, alias);
        Ok(alias)
    }

    pub(crate) fn parse_expr_or_let_stmt(
        &mut self,
        opts: &mut ParseStatementOptions<'a>,
    ) -> Result<js_ast::StmtOrExpr, Error> {
        let p = self;
        let token_range = p.lexer.range();

        if p.lexer.token != T::TIdentifier {
            return Ok(js_ast::StmtOrExpr::Expr(p.parse_expr(Level::Lowest)?));
        }

        let raw = p.lexer.raw();
        if raw == b"let" {
            p.lexer.next()?;

            match p.lexer.token {
                T::TIdentifier | T::TOpenBracket | T::TOpenBrace => {
                    if opts.lexical_decl == LexicalDecl::AllowAll
                        || !p.lexer.has_newline_before
                        || p.lexer.token == T::TOpenBracket
                    {
                        if opts.lexical_decl != LexicalDecl::AllowAll {
                            p.forbid_lexical_decl(token_range.loc);
                        }

                        let decls = p.parse_and_declare_decls(js_ast::symbol::Kind::Other, opts)?;
                        return Ok(js_ast::StmtOrExpr::Stmt(p.s(
                            S::Local {
                                kind: js_ast::LocalKind::KLet,
                                decls,
                                is_export: opts.is_export(),
                                ..Default::default()
                            },
                            token_range.loc,
                        )));
                    }
                }
                _ => {}
            }
        } else if raw == b"using" {
            // Handle an "using" declaration
            if opts.is_export() {
                p.log().add_error(
                    Some(p.source),
                    token_range.loc,
                    b"Cannot use \"export\" with a \"using\" declaration",
                );
            }

            p.lexer.next()?;

            // "for (using of x)" assigns to "using", and "for (using of = x;;)" declares "of"
            let is_for_of_target = opts.is_for_loop_init
                && p.lexer.is_contextual_keyword(b"of")
                && !p.next_token_matches(|p| matches!(p.lexer.token, T::TEquals | T::TColon));

            if p.lexer.token == T::TIdentifier && !p.lexer.has_newline_before && !is_for_of_target {
                if opts.lexical_decl != LexicalDecl::AllowAll {
                    p.forbid_lexical_decl(token_range.loc);
                }
                // p.markSyntaxFeature(.using, token_range.loc);
                opts.is_using_statement = true;
                let decls = p.parse_and_declare_decls(js_ast::symbol::Kind::Constant, opts)?;
                if opts.is_typescript_declare {
                    // TypeScript does not allow "using" declarations in ambient
                    // contexts ("declare using x", "declare namespace { using x }").
                    // Their bindings are also never declared as symbols, so
                    // require_initializers (which looks up the binding's symbol)
                    // must not run here.
                    p.log().add_error(
                        Some(p.source),
                        token_range.loc,
                        b"Cannot use \"declare\" with a \"using\" declaration",
                    );
                } else if !opts.is_for_loop_init {
                    p.require_initializers(js_ast::LocalKind::KUsing, decls.slice());
                }
                return Ok(js_ast::StmtOrExpr::Stmt(p.s(
                    S::Local {
                        kind: js_ast::LocalKind::KUsing,
                        decls,
                        is_export: false,
                        ..Default::default()
                    },
                    token_range.loc,
                )));
            }
        } else if raw == b"await"
            && p.meaning_of_await_at_statement_start() == AwaitOrYield::AllowExpr
            && p.next_token_matches(|p| p.is_await_before_operand(p.lexer.token))
        {
            // Handle an "await using" declaration
            if opts.is_export() {
                p.log().add_error(
                    Some(p.source),
                    token_range.loc,
                    b"Cannot use \"export\" with an \"await using\" declaration",
                );
            }

            if p.fn_or_arrow_data_parse.is_top_level {
                p.top_level_await_keyword = token_range;
            }

            p.lexer.next()?;
            p.check_ambiguous_await();

            let raw2 = p.lexer.raw();
            let mut value = if p.lexer.token == T::TIdentifier && raw2 == b"using" {
                'value: {
                    // const using_loc = p.saveExprCommentsHere();
                    let using_range = p.lexer.range();
                    p.lexer.next()?;
                    if p.lexer.token == T::TIdentifier && !p.lexer.has_newline_before {
                        // It's an "await using" declaration if we get here
                        if opts.lexical_decl != LexicalDecl::AllowAll {
                            p.forbid_lexical_decl(using_range.loc);
                        }
                        // p.markSyntaxFeature(.using, using_range.loc);
                        opts.is_using_statement = true;
                        let decls =
                            p.parse_and_declare_decls(js_ast::symbol::Kind::Constant, opts)?;
                        if opts.is_typescript_declare {
                            p.log().add_error(
                                Some(p.source),
                                token_range.loc,
                                b"Cannot use \"declare\" with an \"await using\" declaration",
                            );
                        } else if !opts.is_for_loop_init {
                            p.require_initializers(js_ast::LocalKind::KAwaitUsing, decls.slice());
                        }
                        return Ok(js_ast::StmtOrExpr::Stmt(p.s(
                            S::Local {
                                kind: js_ast::LocalKind::KAwaitUsing,
                                decls,
                                is_export: false,
                                ..Default::default()
                            },
                            token_range.loc,
                        )));
                    }
                    p.lexer.record_operator(token_range.loc);
                    let r = p.store_name_in_ref(raw2);
                    break 'value p.new_expr(
                        E::Identifier {
                            ref_: r,
                            ..Default::default()
                        },
                        // TODO: implement saveExprCommentsHere and use using_loc here
                        using_range.loc,
                    );
                }
            } else {
                p.lexer.record_operator(token_range.loc);
                p.parse_expr(Level::Prefix)?
            };

            if p.lexer.token == T::TAsteriskAsterisk {
                p.lexer.unexpected()?;
            }
            p.parse_suffix(&mut value, Level::Prefix, None, EFlags::None)?;
            let mut expr = p.new_expr(E::Await { value }, token_range.loc);
            p.parse_suffix(&mut expr, Level::Lowest, None, EFlags::None)?;
            return Ok(js_ast::StmtOrExpr::Expr(expr));
        } else {
            return Ok(js_ast::StmtOrExpr::Expr(p.parse_expr(Level::Lowest)?));
        }

        // Parse the remainder of this expression that starts with an identifier
        let ref_ = p.store_name_in_ref(raw);
        let mut expr = p.new_expr(
            E::Identifier {
                ref_,
                ..Default::default()
            },
            token_range.loc,
        );
        p.parse_suffix(&mut expr, Level::Lowest, None, EFlags::None)?;
        Ok(js_ast::StmtOrExpr::Expr(expr))
    }

    pub(crate) fn parse_binding(&mut self, opts: ParseBindingOptions) -> Result<Binding, Error> {
        let p = self;
        if !p.stack_check.is_safe_to_recurse() {
            return Err(crate::Error::StackOverflow);
        }
        let loc = p.lexer.loc();

        match p.lexer.token {
            T::TIdentifier => {
                let name = p.lexer.identifier;
                if (p.is_await_reserved() && name == b"await")
                    || (p.fn_or_arrow_data_parse.allow_yield != AwaitOrYield::AllowIdent
                        && name == b"yield")
                {
                    // TODO: add fmt to addRangeError
                    p.log().add_range_error(
                        Some(p.source),
                        p.lexer.range(),
                        b"Cannot use \"yield\" or \"await\" here.",
                    );
                }

                p.record_await_binding(name);
                let ref_ = p.store_name_in_ref(name);
                p.lexer.next()?;
                return Ok(p.b(B::Identifier { r#ref: ref_ }, loc));
            }
            T::TOpenBracket => {
                if !opts.is_using_statement {
                    p.lexer.next()?;
                    let mut is_single_line = !p.lexer.has_newline_before;
                    let mut items = BumpVec::<ArrayBinding>::new_in(p.arena);
                    let mut has_spread = false;

                    // "in" expressions are allowed
                    let old_allow_in = p.allow_in;
                    p.allow_in = true;

                    while p.lexer.token != T::TCloseBracket {
                        if p.lexer.token == T::TComma {
                            items.push(ArrayBinding {
                                binding: Binding {
                                    data: B::B::BMissing(B::Missing {}),
                                    loc: p.lexer.loc(),
                                },
                                default_value: None,
                            });
                        } else {
                            if p.lexer.token == T::TDotDotDot {
                                p.lexer.next()?;
                                has_spread = true;

                                // This was a bug in the ES2015 spec that was fixed in ES2016
                                if p.lexer.token != T::TIdentifier {
                                    // p.markSyntaxFeature(compat.NestedRestBinding, p.lexer.Range())
                                }
                            }

                            let binding = p.parse_binding(opts)?;

                            let mut default_value: Option<Expr> = None;
                            if !has_spread && p.lexer.token == T::TEquals {
                                p.lexer.next()?;
                                default_value = Some(p.parse_expr(Level::Comma)?);
                            }

                            items.push(ArrayBinding {
                                binding,
                                default_value,
                            });

                            // Commas after spread elements are not allowed
                            if has_spread && p.lexer.token == T::TComma {
                                p.log().add_range_error(
                                    Some(p.source),
                                    p.lexer.range(),
                                    b"Unexpected \",\" after rest pattern",
                                );
                                return Err(crate::Error::SyntaxError);
                            }
                        }

                        if p.lexer.token != T::TComma {
                            break;
                        }

                        if p.lexer.has_newline_before {
                            is_single_line = false;
                        }
                        p.lexer.next()?;

                        if p.lexer.has_newline_before {
                            is_single_line = false;
                        }
                    }

                    p.allow_in = old_allow_in;

                    if p.lexer.has_newline_before {
                        is_single_line = false;
                    }
                    p.lexer.expect(T::TCloseBracket)?;
                    return Ok(p.b(
                        B::Array {
                            items: bun_ast::StoreSlice::new_mut(items.into_bump_slice_mut()),
                            has_spread,
                            is_single_line,
                        },
                        loc,
                    ));
                }
            }
            T::TOpenBrace => {
                if !opts.is_using_statement {
                    // p.markSyntaxFeature(compat.Destructuring, p.lexer.Range())
                    p.lexer.next()?;
                    let mut is_single_line = !p.lexer.has_newline_before;
                    let mut properties = BumpVec::<B::Property>::new_in(p.arena);

                    // "in" expressions are allowed
                    let old_allow_in = p.allow_in;
                    p.allow_in = true;

                    while p.lexer.token != T::TCloseBrace {
                        let property = p.parse_property_binding()?;
                        let is_spread = property.flags.contains(Flags::Property::IsSpread);
                        properties.push(property);

                        // Commas after spread elements are not allowed
                        if is_spread && p.lexer.token == T::TComma {
                            p.log().add_range_error(
                                Some(p.source),
                                p.lexer.range(),
                                b"Unexpected \",\" after rest pattern",
                            );
                            return Err(crate::Error::SyntaxError);
                        }

                        if p.lexer.token != T::TComma {
                            break;
                        }

                        if p.lexer.has_newline_before {
                            is_single_line = false;
                        }
                        p.lexer.next()?;
                        if p.lexer.has_newline_before {
                            is_single_line = false;
                        }
                    }

                    p.allow_in = old_allow_in;

                    if p.lexer.has_newline_before {
                        is_single_line = false;
                    }
                    let close_brace_loc = p.lexer.loc();
                    p.lexer.expect(T::TCloseBrace)?;

                    return Ok(p.b(
                        B::Object {
                            properties: bun_ast::StoreSlice::new_mut(
                                properties.into_bump_slice_mut(),
                            ),
                            is_single_line,
                            close_brace_loc,
                        },
                        loc,
                    ));
                }
            }
            _ => {}
        }

        p.lexer.expect(T::TIdentifier)?;
        Ok(Binding {
            loc,
            data: B::B::BMissing(B::Missing {}),
        })
    }

    pub(crate) fn parse_property_binding(&mut self) -> Result<B::Property, Error> {
        let p = self;
        // Every match arm below assigns `key` (or `return`s) before any read.
        let key: Expr;
        let mut flags = Flags::PROPERTY_NONE;

        match p.lexer.token {
            T::TDotDotDot => {
                p.lexer.next()?;
                p.forbid_await_or_yield_as_name(p.lexer.identifier, p.lexer.loc());
                let ident_ref = p.store_name_in_ref(p.lexer.identifier);
                let value = p.b(B::Identifier { r#ref: ident_ref }, p.lexer.loc());
                p.lexer.expect(T::TIdentifier)?;
                return Ok(B::Property {
                    key: p.new_expr(E::Missing {}, p.lexer.loc()),
                    flags: Flags::Property::IsSpread.into(),
                    value,
                    default_value: None,
                });
            }
            T::TNumericLiteral => {
                key = p.new_expr(E::Number::new(p.lexer.number), p.lexer.loc());
                // check for legacy octal literal
                p.lexer.next()?;
            }
            T::TStringLiteral => {
                // Not `PreferQuotedKey`, unlike in esbuild: libraries read these names in `fn.toString()`.
                key = p.parse_string_literal()?;
            }
            T::TBigIntegerLiteral => {
                key = p.new_expr(
                    E::BigInt {
                        value: p.lexer.identifier.into(),
                    },
                    p.lexer.loc(),
                );
                // p.markSyntaxFeature(compat.BigInt, p.lexer.Range())
                p.lexer.next()?;
            }
            T::TOpenBracket => {
                flags |= Flags::Property::IsComputed;
                p.lexer.next()?;
                key = p.parse_expr(Level::Comma)?;
                p.lexer.expect(T::TCloseBracket)?;
            }
            _ => {
                let name = p.lexer.identifier;
                let loc = p.lexer.loc();

                if !p.lexer.is_identifier_or_keyword() {
                    p.lexer.expect(T::TIdentifier)?;
                }

                p.lexer.next()?;

                key = p.new_expr(
                    E::String {
                        data: name.into(),
                        ..Default::default()
                    },
                    loc,
                );

                if p.lexer.token != T::TColon && p.lexer.token != T::TOpenParen {
                    p.forbid_await_or_yield_as_name(name, loc);
                    let ref_ = p.store_name_in_ref(name);
                    let value = p.b(B::Identifier { r#ref: ref_ }, loc);
                    let mut default_value: Option<Expr> = None;
                    if p.lexer.token == T::TEquals {
                        p.lexer.next()?;
                        default_value = Some(p.parse_expr(Level::Comma)?);
                    }

                    return Ok(B::Property {
                        flags: Flags::PROPERTY_NONE,
                        key,
                        value,
                        default_value,
                    });
                }
            }
        }

        p.lexer.expect(T::TColon)?;
        let value = p.parse_binding(ParseBindingOptions::default())?;

        let mut default_value: Option<Expr> = None;
        if p.lexer.token == T::TEquals {
            p.lexer.next()?;
            default_value = Some(p.parse_expr(Level::Comma)?);
        }

        Ok(B::Property {
            flags,
            key,
            value,
            default_value,
        })
    }

    pub(crate) fn parse_and_declare_decls(
        &mut self,
        kind: js_ast::symbol::Kind,
        opts: &mut ParseStatementOptions<'a>,
    ) -> Result<G::DeclList, Error> {
        let p = self;
        let mut decls: smallvec::SmallVec<[G::Decl; 4]> = smallvec::SmallVec::new();

        loop {
            // Forbid "let let" and "const let" but not "var let"
            if (kind == js_ast::symbol::Kind::Other || kind == js_ast::symbol::Kind::Constant)
                && p.lexer.is_contextual_keyword(b"let")
            {
                p.log().add_range_error(
                    Some(p.source),
                    p.lexer.range(),
                    b"Cannot use \"let\" as an identifier here",
                );
            }

            let mut value: Option<js_ast::Expr> = None;
            let mut local = p.parse_binding(ParseBindingOptions {
                is_using_statement: opts.is_using_statement,
            })?;
            p.declare_binding(kind, &mut local, opts);

            // Skip over types
            if Self::IS_TYPESCRIPT_ENABLED {
                // "let foo!"
                let is_definite_assignment_assertion =
                    p.lexer.token == T::TExclamation && !p.lexer.has_newline_before;
                if is_definite_assignment_assertion {
                    p.lexer.next()?;
                }

                // "let foo: number"
                if is_definite_assignment_assertion || p.lexer.token == T::TColon {
                    p.lexer.expect(T::TColon)?;
                    p.skip_type_script_type(Level::Lowest)?;
                }
            }

            if p.lexer.token == T::TEquals {
                p.lexer.next()?;
                let value = value.insert(p.parse_expr(Level::Comma)?);
                if value.has_no_side_effects_comment() && kind == js_ast::symbol::Kind::Constant {
                    p.declare_without_side_effects(local);
                }
            }
            if kind == js_ast::symbol::Kind::Hoisted
                && let Some(value) = value
            {
                p.note_var_with_value(&local, value);
            }

            decls.push(G::Decl {
                binding: local,
                value,
            });

            if p.lexer.token != T::TComma {
                break;
            }
            p.lexer.next()?;
        }

        Ok(G::DeclList::from_arena_slice(&decls))
    }

    /// At the token after an `await` that is read as the keyword.
    pub(crate) fn check_ambiguous_await(&mut self) {
        if !self.options.purpose.rejects_ambiguity() {
            return;
        }
        let data = &self.fn_or_arrow_data_parse;
        let is_ambiguous = data.is_field_initializer
            || data.is_top_level
                && !self.is_module_so_far()
                // After a name these end the statement or are an operator, which decides what a later `/` is.
                && (self.lexer.has_newline_before
                    || matches!(
                        self.lexer.token,
                        T::TSlash
                            | T::TSlashEquals
                            | T::TLessThan
                            | T::TPlusPlus
                            | T::TMinusMinus
                    ));
        if is_ambiguous {
            self.log().add_range_error(
                Some(self.source),
                self.lexer.range(),
                b"This has another meaning where \"await\" is a name",
            );
        }
    }

    /// What follows an ambiguous token does not count: it can be in a string or a comment.
    fn is_module_so_far(&self) -> bool {
        let path = self.source.path.text;
        path.ends_with(b".mjs")
            || path.ends_with(b".mts")
            || if TYPESCRIPT {
                self.has_esm_statement_that_is_not_erased
            } else {
                self.esm_import_keyword.len > 0 || self.esm_export_keyword.len > 0
            }
    }

    pub(crate) fn parse_path(&mut self) -> Result<ParsedPath<'a>, Error> {
        let p = self;
        let text = p.lexer.utf8_string_value()?;
        let mut path = ParsedPath {
            loc: p.lexer.loc(),
            text,
            is_macro: false,
            is_assert: false,
            import_tag: bun_ast::ImportRecordTag::None,
            attributes: Default::default(),
        };

        if p.lexer.token == T::TNoSubstitutionTemplateLiteral {
            p.lexer.next()?;
        } else {
            p.lexer.expect(T::TStringLiteral)?;
        }

        if p.lexer.token == T::TWith
            || (!p.lexer.has_newline_before && p.lexer.is_contextual_keyword(b"assert"))
        {
            path.is_assert = p.lexer.token != T::TWith;
            path.attributes = p.parse_import_attributes()?;
            if p.options.purpose.is_compare() {
                return Ok(path);
            }
            path.is_macro = path.attributes.has(b"type", b"macro");
            if let Some(graph) = path.attributes.find(b"bunBakeGraph") {
                if graph.value == b"ssr" {
                    path.import_tag = bun_ast::ImportRecordTag::BakeResolveToSsrGraph;
                } else {
                    p.lexer.add_range_error(
                        p.source.range_of_string(graph.value_loc),
                        format_args!("'bunBakeGraph' can only be set to 'ssr'"),
                    )?;
                }
            }
        }

        Ok(path)
    }

    #[cold]
    fn parse_import_attributes(&mut self) -> Result<bun_ast::ImportAttributes<'a>, Error> {
        let p = self;
        let what = if p.lexer.token == T::TWith {
            "attribute"
        } else {
            "assertion"
        };
        p.lexer.next()?;
        p.lexer.expect(T::TOpenBrace)?;

        let mut entries = BumpVec::new_in(p.arena);
        let mut duplicates = bun_collections::HashMap::<&[u8], bun_ast::Range>::default();
        while p.lexer.token != T::TCloseBrace {
            let key_range = p.lexer.range();
            let key = if p.lexer.is_identifier_or_keyword() {
                p.lexer.identifier
            } else if p.lexer.token == T::TStringLiteral {
                p.lexer.utf8_string_value()?
            } else {
                p.lexer.expected(T::TIdentifier)?;
                return Err(Error::SyntaxError);
            };
            if let Some(first) = duplicates.insert(key, key_range) {
                let key = bun_core::fmt::quote(key);
                p.log().add_range_error_fmt_with_note(
                    Some(p.source),
                    key_range,
                    format_args!("Duplicate import {what} {key}"),
                    format_args!("The first {key} was here"),
                    first,
                );
            }
            p.lexer.next()?;
            p.lexer.expect(T::TColon)?;

            if p.lexer.token == T::TStringLiteral {
                entries.push(bun_ast::ImportAttribute {
                    key,
                    value: p.lexer.utf8_string_value()?,
                    key_loc: key_range.loc,
                    value_loc: p.lexer.loc(),
                });
            }
            p.lexer.expect(T::TStringLiteral)?;

            if p.lexer.token != T::TComma {
                break;
            }
            p.lexer.next()?;
        }

        p.lexer.expect(T::TCloseBrace)?;
        Ok(bun_ast::ImportAttributes {
            entries: entries.into_bump_slice(),
        })
    }

    /// What the string literal statement at `loc`, a member of a directive prologue, becomes:
    /// an `S::Directive`, or an `S::Empty` when it is dropped. `None` leaves it as it is.
    /// `is_prologue` is false for the string that `Purpose::Compare` keeps at the start of a
    /// list that has no prologue: it does not make the code strict.
    #[cold]
    #[inline(never)]
    fn directive_data(
        &mut self,
        loc: bun_ast::Loc,
        string: &E::String,
        is_prologue: bool,
    ) -> Option<js_ast::stmt::Data> {
        let p = self;
        let source: &'a bun_ast::Source<'a> = p.source;
        let dropped = Some(js_ast::stmt::Data::SEmpty(S::Empty {}));
        let is_use_strict = is_prologue && is_use_strict_token(source.contents(), loc);

        if is_use_strict {
            mark_use_strict(p.current_scope, p.outer_scopes.last_mut());
        }

        let value: &'a [u8] = if p.options.purpose.is_compare() {
            // The text is kept as written because an escape makes it a different directive.
            string_token_text(source.contents(), loc)
        } else if !is_use_strict && string.eql_comptime(b"use strict") {
            // `"use\x20strict"` has the value of a Use Strict Directive but is not one, and
            // the printer writes the value. As the last statement of a REPL line it stays a
            // string expression, which is the result of the line.
            return if p.options.repl_mode
                && p.is_in_module_scope()
                && p.lexer.token == T::TEndOfFile
            {
                None
            } else {
                dropped
            };
        } else if string.eql_comptime(b"use asm") && !p.options.repl_mode {
            // In the REPL the directive stays a string
            // statement so it evaluates as the result,
            // like node ('use asm' prints 'use asm').
            return dropped;
        } else {
            string.string(p.arena)
        };
        let directive = S::Directive {
            value: bun_ast::StoreStr::new(value),
        };
        Some(Stmt::alloc(directive, loc).data)
    }

    pub(crate) fn parse_stmts_up_to(
        &mut self,
        eend: T,
        _opts: &mut ParseStatementOptions<'a>,
    ) -> Result<StmtList<'a>, Error> {
        let p = self;
        let mut opts = *_opts;
        let mut stmts = StmtList::new_in(p.arena);

        let mut return_without_semicolon_start: i32 = -1;
        opts.lexical_decl = LexicalDecl::AllowAll;
        let is_prologue = core::mem::take(&mut opts.allow_directive_prologue);
        // `Purpose::Compare` keeps the string that starts any list of statements, as it is written.
        let mut is_directive_prologue = is_prologue || p.options.purpose.is_compare();

        loop {
            for comment in p.lexer.comments_to_preserve_before.iter() {
                let loc = if p.options.purpose.locates_comments() {
                    comment.loc
                } else {
                    p.lexer.loc()
                };
                let text = p.comment_text(comment.loc, comment.text.slice()).into();
                stmts.push(p.s(S::Comment { text }, loc));
            }
            p.lexer.comments_to_preserve_before.clear();

            if p.lexer.token == eend {
                break;
            }

            let mut current_opts = opts;
            let mut stmt = p.parse_stmt(&mut current_opts)?;

            if TYPESCRIPT && eend == T::TEndOfFile {
                use js_ast::StmtData::*;
                p.has_esm_statement_that_is_not_erased |= matches!(
                    stmt.data,
                    SImport(_)
                        | SExportClause(_)
                        | SExportDefault(_)
                        | SExportFrom(_)
                        | SExportStar(_)
                );
            }

            // Skip TypeScript types entirely
            if Self::IS_TYPESCRIPT_ENABLED {
                if let js_ast::stmt::Data::STypeScript(_) = stmt.data {
                    continue;
                }
            }

            let mut skip = matches!(stmt.data, js_ast::stmt::Data::SEmpty(_));
            // Parse one or more directives at the beginning
            if is_directive_prologue {
                is_directive_prologue = false;
                if let js_ast::stmt::Data::SExpr(expr) = &stmt.data
                    && let js_ast::expr::Data::EString(str_) = &expr.value.data
                    // A directive is a string literal token that starts the statement:
                    // `("use strict")` and a template literal end the prologue.
                    && !str_.prefer_template
                    && expr.value.loc.start == stmt.loc.start
                {
                    is_directive_prologue = true;
                    let string = *str_;
                    if let Some(data) = p.directive_data(stmt.loc, &string, is_prologue) {
                        skip = matches!(data, js_ast::stmt::Data::SEmpty(_));
                        stmt.data = data;
                    }
                }
            }

            if !skip {
                stmts.push(stmt);
            }

            // Warn about ASI and return statements. Here's an example of code with
            // this problem: https://github.com/rollup/rollup/issues/3729
            if !p.options.suppress_warnings_about_weird_code {
                let mut needs_check = true;
                if let js_ast::stmt::Data::SReturn(ret) = &stmt.data {
                    if ret.value.is_none() && !p.latest_return_had_semicolon {
                        return_without_semicolon_start = stmt.loc.start;
                        needs_check = false;
                    }
                }

                if needs_check && return_without_semicolon_start != -1 {
                    if let js_ast::stmt::Data::SExpr(_) = &stmt.data {
                        p.log().add_warning(
                    Some(p.source),
                            bun_ast::Loc { start: return_without_semicolon_start + 6 },
                            b"The following expression is not returned because of an automatically-inserted semicolon",
                        );
                    }

                    return_without_semicolon_start = -1;
                }
            }
        }

        Ok(stmts)
    }

    /// One-token lookahead: advance past the current token, evaluate `pred`,
    /// then unconditionally restore the lexer (including `is_log_disabled`).
    #[inline]
    fn next_token_matches(&mut self, pred: impl FnOnce(&Self) -> bool) -> bool {
        let old_lexer = self.lexer.snapshot();
        self.lexer.is_log_disabled = true;
        let result = matches!(self.lexer.next(), Ok(())) && pred(self);
        self.lexer.restore(&old_lexer);
        result
    }

    #[inline]
    fn check_for_arrow_after_the_current_token(&mut self) -> bool {
        self.next_token_matches(|p| p.lexer.token == T::TEqualsGreaterThan)
    }

    /// This parses an expression. This assumes we've already parsed the "async"
    /// keyword and are currently looking at the following token.
    pub(crate) fn parse_async_prefix_expr(
        &mut self,
        async_range: bun_ast::Range,
        level: Level,
        flags: EFlags,
    ) -> Result<Expr, Error> {
        let p = self;
        if let Some(starts) = &mut p.starts_for_parse_only {
            starts
                .async_arrow_parameters
                .insert(async_range.loc.start, p.lexer.loc().start);
        }
        // "async function() {}"
        if !p.lexer.has_newline_before && p.lexer.token == T::TFunction {
            return p.parse_fn_expr(async_range.loc, true);
        }

        // Check the precedence level to avoid parsing an arrow function in
        // "new async () => {}". This also avoids parsing "new async()" as
        // "new (async())()" instead.
        if !p.lexer.has_newline_before && level.lt(Level::Member) {
            match p.lexer.token {
                // "async => {}"
                T::TEqualsGreaterThan => {
                    if level.lte(Level::Assign) {
                        let async_ref = p.store_name_in_ref(b"async");
                        let arg_binding = p.b(B::Identifier { r#ref: async_ref }, async_range.loc);
                        let args: &'a mut [G::Arg] = p.arena.alloc_slice_fill_with(1, |_| G::Arg {
                            binding: arg_binding,
                            ..Default::default()
                        });
                        p.push_scope_for_parse_pass(
                            js_ast::scope::Kind::FunctionArgs,
                            async_range.loc,
                        );
                        let mut data = FnOrArrowDataParse {
                            needs_async_loc: async_range.loc,
                            ..Default::default()
                        };
                        let arrow_body = p.parse_arrow_body(args, &mut data, flags)?;
                        p.pop_scope();
                        return Ok(p.new_expr(arrow_body, async_range.loc));
                    }
                }
                // "async x => {}"
                T::TIdentifier => {
                    if level.lte(Level::Assign) {
                        // p.markLoweredSyntaxFeature();

                        // In TypeScript, "async <ident>" not followed by "=>" treats "async" as
                        // a plain identifier (e.g. "async as T"), matching tsc's two-token
                        // lookahead in isUnParenthesizedAsyncArrowFunctionWorker (TypeScript#8444).
                        // Nor is "for await (async of x)" an arrow function.
                        let is_arrow_fn = !(Self::IS_TYPESCRIPT_ENABLED
                            || p.lexer.identifier == b"of")
                            || p.check_for_arrow_after_the_current_token();

                        if is_arrow_fn {
                            let ref_ = p.store_name_in_ref(p.lexer.identifier);
                            let arg_loc = p.lexer.loc();
                            let arg_binding = p.b(B::Identifier { r#ref: ref_ }, arg_loc);
                            let args: &'a mut [G::Arg] =
                                p.arena.alloc_slice_fill_with(1, |_| G::Arg {
                                    binding: arg_binding,
                                    ..Default::default()
                                });
                            p.lexer.next()?;

                            p.push_scope_for_parse_pass(
                                js_ast::scope::Kind::FunctionArgs,
                                async_range.loc,
                            );

                            let mut data = FnOrArrowDataParse {
                                allow_await: AwaitOrYield::AllowExpr,
                                needs_async_loc: args[0].binding.loc,
                                ..Default::default()
                            };
                            // Pop the scope on the error path too.
                            let mut arrow_body = match p.parse_arrow_body(args, &mut data, flags) {
                                Ok(body) => body,
                                Err(e) => {
                                    p.pop_scope();
                                    return Err(e);
                                }
                            };
                            arrow_body.is_async = true;
                            p.pop_scope();
                            return Ok(p.new_expr(arrow_body, async_range.loc));
                        }
                    }
                }

                // "async()"
                // "async () => {}"
                T::TOpenParen => {
                    p.lexer.next()?;
                    return p.parse_paren_expr(
                        async_range.loc,
                        level,
                        ParenExprOpts {
                            is_async: true,
                            flags,
                            ..Default::default()
                        },
                    );
                }

                // "async<T>()"
                // "async <T>() => {}"
                T::TLessThan => {
                    if Self::IS_TYPESCRIPT_ENABLED
                        && (!p.is_jsx_enabled() || p.is_ts_arrow_fn_jsx()?)
                    {
                        let less_than = p.lexer.loc();
                        match p
                            .try_skip_type_script_type_parameters_then_open_paren_with_backtracking(
                            )? {
                            SkipTypeParameterResult::DidNotSkipAnything => {}
                            result => {
                                p.lexer.next()?;
                                let expr = p.parse_paren_expr(
                                    async_range.loc,
                                    level,
                                    ParenExprOpts {
                                        is_async: true,
                                        force_arrow_fn: result
                                            == SkipTypeParameterResult::DefinitelyTypeParameters,
                                        flags: if p.is_jsx_enabled() {
                                            EFlags::None
                                        } else {
                                            flags
                                        },
                                        after_type_parameters: true,
                                        ..Default::default()
                                    },
                                )?;
                                if !matches!(expr.data, js_ast::expr::Data::EArrow(_)) {
                                    p.lexer.record_type_arguments(less_than);
                                }
                                return Ok(expr);
                            }
                        }
                    }
                }

                _ => {}
            }
        }

        // "async"
        // "async + 1"
        let async_ref = p.store_name_in_ref(b"async");
        Ok(p.new_expr(
            E::Identifier {
                ref_: async_ref,
                ..Default::default()
            },
            async_range.loc,
        ))
    }
}

/// A Use Strict Directive is the token `"use strict"` or `'use strict'`. An escape or a line
/// continuation gives the same string value but no directive.
fn is_use_strict_token(contents: &[u8], loc: bun_ast::Loc) -> bool {
    const RAW: &[u8] = b"use strict";
    let start = loc.i() + 1;
    let end = start + RAW.len();
    contents.get(start..end) == Some(RAW) && contents.get(end) == contents.get(loc.i())
}

/// What a Use Strict Directive does to the scope of the body it starts.
fn mark_use_strict(scope: &mut js_ast::Scope, parent: Option<&mut &mut js_ast::Scope>) {
    scope.strict_mode = StrictModeKind::ExplicitStrictMode;
    // The directive of a function body also makes its parameters strict:
    // `function f(arguments) { "use strict" }` is a syntax error.
    if scope.kind == js_ast::scope::Kind::FunctionBody
        && let Some(parent) = parent
        && parent.kind == js_ast::scope::Kind::FunctionArgs
        && parent.strict_mode == StrictModeKind::SloppyMode
    {
        // The scopes that they already hold follow in `hoist_symbols`: this attempt at a function can still be abandoned.
        parent.strict_mode = StrictModeKind::ExplicitStrictMode;
    }
}

/// The text between the quotes of the string literal token at `loc`, as it is written.
fn string_token_text(contents: &[u8], loc: bun_ast::Loc) -> &[u8] {
    let text = &contents[loc.i()..];
    let mut end = 1;
    while text.get(end).is_some_and(|c| *c != text[0]) {
        end += 1 + usize::from(text[end] == b'\\');
    }
    &text[1..end.min(text.len())]
}
