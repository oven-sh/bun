//! Statements, and checks of variable and property declarations.
//!
//! * `with`: 1101 1300 2410. Misplaced `return`: 1108 18041. `if (x);`: 1313. Statements in ambient
//!   contexts: 1036 1183.
//! * Assignment targets of `for`-`in` and `for`-`of`: 2405 2406 2780, 2487 2781, 1106.
//! * `catch`: 1196 1197 2492.
//! * Where `await`, `for await` and `await using` are allowed: 1308 1375 1378 2524 18037, 1103 1431
//!   1432 18038, 2852 2853 2854 18054, and 1309 for all three. `yield` in a parameter initializer:
//!   2523.
//! * Variable declaration lists: 1009 1123, 1156.
//! * `using` and `await using`: 1493 1494, 1545 1546, 1547 1548, and their initializers: 2850 2851.
//!
//! Mirrors `checkWithStatement`, `checkReturnStatement`, `checkIfStatement`, `checkForInStatement`,
//! `checkForOfStatement`, `checkReferenceExpression`, `checkCatchClause`, `checkVariableStatement` and
//! `checkVariableLikeDeclaration` in TypeScript 7.1's checker.go, `checkGrammarStatementInAmbientContext`,
//! `checkGrammarForInOrForOfStatement`, `checkGrammarVariableDeclarationList`, `checkGrammarAwaitOrAwaitUsing`,
//! `checkGrammarYieldExpression` and, for `using`, `checkGrammarModifiers` in its grammarchecks.go,
//! `checkStrictModeWithStatement` in its binder.go, and `reparseTopLevelAwait` in its parser.go.
//!
//! The walk (check_source_file.rs) calls these where checker.go does. TypeScript never checks the body of a `with`
//! statement, the expression of a misplaced `return`, the expression of a `for`-`of` whose declaration list is empty,
//! or the operand of a `yield` outside a generator. The walk records the ranges it skips, and the diagnostics that the
//! passes reported there are removed when the passes are done.

use super::*;
use crate::bind::Parent;
use crate::resolve::{ModuleKind, ScriptTarget};
use crate::util::SharedSort;
use smallvec::SmallVec;

// ───────────────────────────── source text ─────────────────────────────

/// The start of the next token at or after `at`, skipping white space and comments, and whether a line break was
/// skipped.
fn next_token(text: &[u8], mut at: usize) -> (usize, bool) {
    let mut is_on_new_line = false;
    loop {
        match &text[at.min(text.len())..] {
            [b'\n' | b'\r', ..] => {
                is_on_new_line = true;
                at += 1;
            }
            [b' ' | b'\t' | 0x0b | 0x0c, ..] => at += 1,
            // A no-break space, a byte order mark.
            [0xc2, 0xa0, ..] => at += 2,
            [0xef, 0xbb, 0xbf, ..] => at += 3,
            // The line and paragraph separators.
            [0xe2, 0x80, 0xa8 | 0xa9, ..] => {
                is_on_new_line = true;
                at += 3;
            }
            [b'/', b'/', ..] => {
                while at < text.len() && !matches!(text[at], b'\n' | b'\r') {
                    at += 1;
                }
            }
            [b'/', b'*', rest @ ..] => {
                let len = bun_core::strings::index_of(rest, b"*/").map_or(rest.len(), |i| i + 2);
                is_on_new_line |= bun_core::strings::index_of_any(&rest[..len], b"\n\r").is_some();
                at += 2 + len;
            }
            _ => return (at, is_on_new_line),
        }
    }
}

/// Position of the `await` of the `for await` at `at`.
fn await_after_for(text: &[u8], at: u32) -> Option<u32> {
    if !is_word_at(text, at as usize, b"for") {
        return None;
    }
    let next = skip_trivia(text, at as usize + 3);
    is_word_at(text, next, b"await").then_some(next as u32)
}

/// How the parser treats an `await` that isn't known to be a keyword, based on the token that follows it.
#[derive(Copy, Clone, PartialEq, Eq)]
enum AfterAwait {
    /// `isAwaitExpression`: a name, a keyword or a literal on the same line. It's an `await` expression.
    Operand,
    /// It's an identifier, and the following token continues the expression: `await (x)`, `await [x]`, `await - x`.
    Continues,
    /// It's an identifier, and the following token can't continue the expression, so the statement ends.
    Ends,
}

fn after_await(text: &[u8], at: u32) -> AfterAwait {
    let (next, is_on_new_line) = next_token(text, at as usize + 5);
    let first = text.get(next).copied().unwrap_or(b';');
    let second = text.get(next + 1).copied().unwrap_or(b';');
    if is_identifier_part(first)
        || matches!(first, b'"' | b'\'')
        || first == b'.' && second.is_ascii_digit()
    {
        return if is_on_new_line {
            AfterAwait::Ends
        } else {
            AfterAwait::Operand
        };
    }
    match (first, second) {
        (b'!', b'=') => AfterAwait::Continues,
        (b'!' | b'~' | b'{' | b'@' | b'#', _) | (b'+', b'+') | (b'-', b'-') => AfterAwait::Ends,
        _ => AfterAwait::Continues,
    }
}

// ───────────────────────────── syntax ─────────────────────────────

/// The parts of `range` that aren't in any of `holes`.
fn parts_outside(range: (u32, u32), mut holes: Vec<(u32, u32)>) -> Vec<(u32, u32)> {
    holes.shared_sort_unstable();
    let (mut from, mut parts) = (range.0, Vec::new());
    for (start, end) in holes {
        if from < start {
            parts.push((from, start));
        }
        from = from.max(end);
    }
    if from < range.1 {
        parts.push((from, range.1));
    }
    parts
}

pub(super) fn is_binder_diagnostic(code: u32) -> bool {
    matches!(
        code,
        1100 | 1101 | 1102 | 1210 | 1212..=1215 | 1250..=1252 | 1262 | 1314..=1316 | 1344 | 1359 | 2300 | 2451 | 2528 | 2567 | 2668 | 5061 | 18012
    )
}

// ───────────────────────────── where `await` is allowed ─────────────────────────────

/// The context of a node, as `checkGrammarAwaitOrAwaitUsing` classifies it.
#[derive(Copy, Clone, PartialEq, Eq)]
enum AwaitContext {
    /// `NodeFlagsAwaitContext`
    Allowed,
    /// Its function-like container is a class static block.
    StaticBlock,
    /// `IsInTopLevelContext`, and not in an await context.
    TopLevel,
    /// In a function that isn't `async`, a property's initializer, an enum or a namespace.
    Other,
}

// `nodeLinks.hasReportedStatementInAmbientContext`, next to those of errors_collisions.rs
const HAS_REPORTED_STATEMENT_IN_AMBIENT_CONTEXT: u8 = 4;

#[derive(Clone, Copy, PartialEq, Eq)]
enum AwaitForm {
    /// The declaration list of an `await using`.
    Using,
    /// An `await` expression.
    Expression,
}

impl Checker<'_, '_> {
    // ───────────────────────────── statements ─────────────────────────────

    /// `checkGrammarStatementInAmbientContext`
    #[inline]
    pub(super) fn check_grammar_statement_in_ambient_context(
        &mut self,
        file: FileId,
        s: StmtId,
    ) -> bool {
        self.has_ambient_context
            && self.check_grammar_statement_in_ambient_file(file, self.hir(file).node(s))
    }

    /// Same as `check_grammar_statement_in_ambient_context`, for the block that's the body of `func`.
    #[inline]
    pub(super) fn check_grammar_function_body_in_ambient_context(
        &mut self,
        file: FileId,
        func: FnId,
    ) {
        if self.has_ambient_context {
            let hir = self.hir(file);
            self.check_grammar_statement_in_ambient_file(file, hir.body(hir.node(func)));
        }
    }

    /// Same as `check_grammar_statement_in_ambient_context`, in a file in which something is ambient: 1183 for a
    /// function's body, which covers its statements, and 1036 once in every other block.
    fn check_grammar_statement_in_ambient_file(&mut self, file: FileId, node: Node) -> bool {
        let hir = self.hir(file);
        if !hir.is_ambient(node) {
            return false;
        }
        let has_reported = HAS_REPORTED_STATEMENT_IN_AMBIENT_CONTEXT;
        let parent = hir.parent(node);
        let parent_kind = hir.kind(parent);
        let (links, code) =
            if parent_kind.is_function_like() && !self.has_node_check_flag(node, has_reported) {
                (node, 1183)
            } else if matches!(
                parent_kind,
                Kind::Block | Kind::ModuleBlock | Kind::SourceFile
            ) && !self.has_node_check_flag(parent, has_reported)
            {
                (parent, 1036)
            } else {
                return false;
            };
        // `grammarErrorOnFirstToken`
        if !self.grammar_error_at(self.span_of_token(file, hir.start(node)), code, &[]) {
            return false;
        }
        *self.node_check_flags.entry(links).or_default() |= has_reported;
        true
    }

    /// Marks `start` to `end` as a range `checkSourceFile` never visits. Diagnostics that a pass reports there are
    /// removed.
    pub(super) fn never_check(&self, file: FileId, start: u32, end: u32) {
        // Not where a query checks an expression of another file.
        if self.task.file == Some(file) {
            self.never_checked.borrow_mut().push((start, end));
        }
    }

    /// The ranges of `never_check` in the file that was checked last, where `Files::brings_declarations`. In a build they hold
    /// the code that it leaves out.
    pub fn never_checked_ranges(&self) -> &[(u32, u32)] {
        &self.never_checked_in_last_file
    }

    /// `checkStrictModeWithStatement`, `checkStrictModeLabeledStatement`: 1101 1344. The binder visits every node,
    /// whether or not the checker does.
    pub(super) fn check_strict_mode_statements(&mut self, file: FileId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        for (i, s) in hir.stmts.iter().enumerate() {
            let code = match s.kind {
                StmtKind::With { .. } => 1101,
                // A declaration can't be a jump target.
                StmtKind::Labeled { body, .. }
                    if matches!(
                        hir[body].kind,
                        StmtKind::Var(_)
                            | StmtKind::Fn(_)
                            | StmtKind::Class(_)
                            | StmtKind::Interface(_)
                            | StmtKind::TypeAlias(_)
                            | StmtKind::Enum(_)
                            | StmtKind::Module(_)
                            | StmtKind::Import(_)
                            | StmtKind::ImportEquals(_)
                            | StmtKind::ExportNamed(_)
                            | StmtKind::ExportStar { .. }
                            | StmtKind::ExportDefault(_)
                            | StmtKind::ExportAssign(_)
                            | StmtKind::ExportAsNamespace(_)
                    ) =>
                {
                    1344
                }
                _ => continue,
            };
            if !matches!(bound.parent_of_stmt(StmtId(i as u32)), Parent::None) {
                let class = self.strict_mode_statement_error_class(file, StmtId(i as u32));
                self.error_at((file, s.start, 0), code, &[]).class = class;
            }
        }
    }

    /// `checkWithStatement`: 1300 2410. The body isn't checked.
    pub(super) fn check_with_statement(
        &mut self,
        file: FileId,
        s: StmtId,
        object: ExprId,
        body: StmtId,
    ) {
        let hir = self.hir(file);
        let pos = hir[s].start;
        if !self.check_grammar_statement_in_ambient_context(file, s)
            && !has_parse_diagnostics(hir)
            && matches!(
                self.await_context_of(file, hir.node(s)),
                AwaitContext::Allowed | AwaitContext::StaticBlock
            )
        {
            self.error_at((file, pos, 0), 1300, &[]);
        }
        self.check_expression(file, object);
        // Up to `node.Statement.Pos()`.
        let end = hir[body].loc.pos;
        self.grammar_error_at((file, pos, end), 2410, &[]);
        self.leave_expressions_unvisited(file, hir.node(body));
    }

    /// Runs `leave_unvisited` for the outermost expressions below `node`.
    fn leave_expressions_unvisited(&mut self, file: FileId, node: Node) {
        let hir = self.hir(file);
        hir.for_each_child(node, &mut |child| {
            match hir.data(child) {
                NodeData::Expr(e) => self.leave_unvisited(file, e),
                _ => self.leave_expressions_unvisited(file, child),
            }
            false
        });
    }

    /// Runs after `checkSourceFile`. In the body of a `with` statement, only what a query visited has been checked.
    pub(super) fn never_check_with_bodies(&mut self, file: FileId) {
        let hir = self.hir(file);
        if hir.with_bodies.is_empty() {
            return;
        }
        for s in (0..hir.stmts.len() as u32).map(StmtId) {
            if let StmtKind::With { body, .. } = hir[s].kind
                // An empty body has no contents, and its `pos` can be 0, which isn't its real position.
                && !matches!(hir[body].kind, StmtKind::Empty)
            {
                let range = (hir[body].start, hir[body].loc.end);
                self.never_check_unless_visited_by_query(file, hir.node(body), range);
            }
        }
    }

    /// Runs after `checkSourceFile`. `checkExternalImportOrExportDeclaration` reports 1141 for a module specifier that
    /// isn't a string literal, and returns.
    pub(super) fn never_check_specifier_expressions(&self, file: FileId) {
        let hir = self.hir(file);
        let required = hir.import_equals.iter().map(|import| import.expression);
        let specifiers = hir.specifier_expressions.iter().copied();
        for specifier in specifiers.chain(required.filter(|e| e.is_some())) {
            self.never_check(
                file,
                self.start_of(file, specifier),
                self.end_of_expr(file, specifier),
            );
        }
    }

    /// `never_check` for `range`, the range of `node`, which `checkSourceFile` doesn't visit, minus the nodes below
    /// `node` that a query has computed a type from (`checkDeclarationInitializer`, `getTypeFromTypeNode`,
    /// `getTypeOfSymbol`, the flow analysis).
    pub(super) fn never_check_unless_visited_by_query(
        &mut self,
        file: FileId,
        node: Node,
        range: (u32, u32),
    ) {
        let mut visited = Vec::new();
        self.ranges_visited_by_queries(file, node, &mut visited);
        for (from, to) in parts_outside(range, visited) {
            self.never_check(file, from, to);
        }
    }

    /// `node` is an import type, or it's below the type arguments of one, which `checkImportType` doesn't visit.
    /// `getTypeFromTypeNode` resolves them if the import type refers to a generic type, and reports what's wrong with
    /// them, down to the type literals, function types and mapped types. What's in those is resolved when a query needs
    /// it.
    pub(super) fn never_check_deferred_types(&mut self, file: FileId, node: Node) {
        let hir = self.hir(file);
        if let NodeData::Type(t) = hir.data(node) {
            match hir[t].kind {
                TypeNodeKind::Object(_) | TypeNodeKind::Fn(_) | TypeNodeKind::Mapped(_) => {
                    // 2344 is reported at the type argument.
                    let range = (hir[t].pos + 1, self.end_of_type_node(file, t));
                    let instantiated = &self.p.instantiated_below_import_type_arguments;
                    if instantiated.lock().contains(&(file, t)) {
                        self.resolve_names_at_first_instantiation(file, t);
                    }
                    return self.never_check_unless_visited_by_query(file, node, range);
                }
                // `getTypeFromTypeQueryNode`: `checkExpressionWithTypeArguments` checks the type arguments.
                TypeNodeKind::Typeof { expr, args, .. }
                    if (self.p.type_node_types.get(&self.task, &(file, t))).is_some() =>
                {
                    // Only the file's own check reports a name that doesn't resolve (`note_unresolved_identifier`).
                    self.type_of_expr(file, first_identifier(hir, expr));
                    return self.check_type_nodes(file, args);
                }
                TypeNodeKind::Import { spec, args, .. } if spec.is_some() => {
                    for argument in hir.ids(args) {
                        if (self.p.type_node_types.get(&self.task, &(file, argument))).is_some() {
                            self.never_check_deferred_types(file, hir.node(argument));
                        } else {
                            self.never_check(
                                file,
                                hir[argument].pos,
                                self.end_of_type_node(file, argument),
                            );
                        }
                    }
                    return;
                }
                _ => {}
            }
        }
        hir.for_each_child(node, &mut |child| {
            self.never_check_deferred_types(file, child);
            false
        });
    }

    /// Removes `names_resolved_on_demand` from the ranges given to `never_check` from index `from` on.
    pub(super) fn check_names_resolved_on_demand(&mut self, from: usize) {
        let mut resolved = std::mem::take(&mut self.names_resolved_on_demand);
        if resolved.is_empty() {
            return;
        }
        resolved.shared_sort_unstable();
        let never_checked = self.never_checked.get_mut();
        for range in never_checked.split_off(from) {
            let inside = &resolved[resolved.partition_point(|name| name.0 < range.0)..];
            let inside = &inside[..inside.partition_point(|name| name.0 < range.1)];
            never_checked.extend(parts_outside(range, inside.to_vec()));
        }
    }

    /// The ranges of the outermost expressions, type nodes and declared names below `node` whose type is stored.
    fn ranges_visited_by_queries(
        &mut self,
        file: FileId,
        node: Node,
        visited: &mut Vec<(u32, u32)>,
    ) {
        let hir = self.hir(file);
        hir.for_each_child(node, &mut |child| {
            let range = match hir.data(child) {
                NodeData::Expr(e) if self.cached_type_of_expr(file, e).is_some() => {
                    Some((self.start_of(file, e), self.end_of_expr(file, e)))
                }
                NodeData::Type(t)
                    if (self.p.type_node_types.get(&self.task, &(file, t))).is_some() =>
                {
                    // What's in a type literal or a function type below `t` is resolved on demand too.
                    self.never_check_deferred_types(file, child);
                    Some((hir[t].pos, self.end_of_type_node(file, t)))
                }
                // Only `getTypeFromTypeQueryNode` checks the operand of a type query.
                NodeData::Type(t) if matches!(hir[t].kind, TypeNodeKind::Typeof { .. }) => {
                    return false;
                }
                NodeData::Pat(name)
                    if matches!(hir[name].kind, PatKind::Ident(_))
                        && (self.p.pat_types.get(&self.task, &(file, name))).is_some() =>
                {
                    Some((hir[name].pos, self.end_of_pat(file, name)))
                }
                _ => None,
            };
            match range {
                Some(range) => visited.push(range),
                None => self.ranges_visited_by_queries(file, child, visited),
            }
            false
        });
    }

    fn is_in_namespace(&self, file: FileId, s: StmtId) -> bool {
        let hir = self.hir(file);
        let is_namespace = |node| hir.kind(node) == Kind::ModuleDeclaration;
        hir.find_ancestor(hir.node(s), is_namespace).is_some()
    }

    /// From `checkReturnStatement`: 1108 18041. Returns the containing function unless the statement is misplaced.
    pub(super) fn check_grammar_return_statement(
        &mut self,
        file: FileId,
        s: StmtId,
    ) -> Option<FnId> {
        let hir = self.hir(file);
        if !self.check_grammar_statement_in_ambient_context(file, s) {
            let at = (file, hir[s].start, 0);
            match self.enclosing_fn(file, Parent::Stmt(s)) {
                Some(func) if hir[func].kind != FnKind::StaticBlock => return Some(func),
                Some(_) => self.early_grammar_error_at(at, 18041, &[]),
                // `bun run` wraps a CommonJS module in a function, which the body of a namespace is not part of.
                None if self.is_compiled_as_commonjs(file) && !self.is_in_namespace(file, s) => {
                    self.grammar_error_at(at, 1108, &[])
                }
                None => self.early_grammar_error_at(at, 1108, &[]),
            };
        }
        None
    }

    /// From `checkIfStatement`: 1313. Other statements that the HIR drops also appear as empty, so the source text is
    /// checked.
    pub(super) fn check_empty_then_statement(&mut self, file: FileId, s: StmtId, then: StmtId) {
        let hir = self.hir(file);
        let (text, recorded_start) = (&hir.text[..], hir[then].start);
        let start =
            if recorded_start > hir[s].start && text.get(recorded_start as usize) == Some(&b';') {
                recorded_start as usize
            } else if let StmtKind::If { test, .. } = hir[s].kind
                && let close = skip_trivia(text, self.end_of_expr(file, test) as usize)
                && text.get(close) == Some(&b')')
            {
                // An empty statement may have no recorded position.
                skip_trivia(text, close + 1)
            } else {
                return;
            };
        if text.get(start) == Some(&b';') {
            self.error_at((file, start as u32, 0), 1313, &[]);
        }
    }

    /// From `checkForOfStatement`, for a `for await`: 18038.
    pub(super) fn check_for_await_in_class_static_block(&mut self, file: FileId, s: StmtId) {
        let hir = self.hir(file);
        let container = hir.get_containing_function_or_class_static_block(hir.node(s));
        if hir.kind(container) == Kind::ClassStaticBlockDeclaration
            && let Some(start) = await_after_for(&hir.text, hir[s].start)
        {
            self.early_grammar_error_at((file, start, 0), 18038, &[]);
        }
    }

    /// `checkGrammarForInOrForOfStatement`: 1103 1431 1432, 1106, and for the variable the loop declares 1091 1188,
    /// 1189 1190, 2404 2483.
    pub(super) fn check_grammar_for_in_or_for_of_statement(
        &mut self,
        file: FileId,
        s: StmtId,
        initializer: StmtId,
    ) -> bool {
        let hir = self.hir(file);
        if self.check_grammar_statement_in_ambient_context(file, s) {
            return true;
        }
        let is_for_in = matches!(hir[s].kind, StmtKind::ForIn { .. });
        if matches!(hir[s].kind, StmtKind::ForOf { is_await: true, .. })
            && !has_parse_diagnostics(hir)
            && let Some(start) = await_after_for(&hir.text, hir[s].start)
        {
            match self.await_context_of(file, hir.node(s)) {
                AwaitContext::Allowed | AwaitContext::StaticBlock => {}
                AwaitContext::TopLevel => {
                    self.check_top_level_await(file, start, 1431, 1432);
                }
                AwaitContext::Other => {
                    let related = self.function_to_mark_async(file, hir.node(s), true);
                    let diagnostic = self.early_error_at((file, start, 0), 1103, &[]);
                    diagnostic.related_information.extend(related);
                    return true;
                }
            }
        }
        let decls = match hir[initializer].kind {
            StmtKind::Var(decls) => decls,
            // Outside an await context the expression before `of` can't be the identifier `async`.
            StmtKind::Expr(target) => {
                if !is_for_in
                    && matches!(hir[target].kind, ExprKind::Ident(name) if name == known::async_)
                    && !is_parenthesized(hir, target)
                    && matches!(
                        self.await_context_of(file, hir.node(s)),
                        AwaitContext::TopLevel | AwaitContext::Other
                    )
                {
                    if self.is_for_async_of(file, s) {
                        self.early_grammar_error_on_node(file, target, 1106, &[]);
                    } else {
                        self.grammar_error_on_node(file, target, 1106, &[]);
                    }
                }
                return false;
            }
            _ => return false,
        };
        if self.check_grammar_variable_declaration_list(file, initializer, decls)
            || decls.is_empty()
        {
            return false;
        }
        let first = &hir[decls.at(0)];
        if decls.len() > 1 {
            let second = hir[hir[decls.at(1)].pat].pos;
            let code = if is_for_in { 1091 } else { 1188 };
            self.early_grammar_error_at((file, second, 0), code, &[])
        } else if first.init.is_some() {
            // Annex B.3.5: `for (var a = 0 in o)` is JavaScript in sloppy mode.
            let is_annex_b = is_for_in
                && first.kind == VarKind::Var
                && matches!(hir[first.pat].kind, PatKind::Ident(_));
            if is_annex_b {
                self.grammar_error_on_node(file, first.pat, 1189, &[])
            } else {
                let code = if is_for_in { 1189 } else { 1190 };
                self.early_grammar_error_on_node(file, first.pat, code, &[])
            }
        } else {
            first.ty.is_some()
                && self.grammar_error_on_node(
                    file,
                    first.pat,
                    if is_for_in { 2404 } else { 2483 },
                    &[],
                )
        }
    }

    /// `checkGrammarVariableDeclarationList` for the list stored as the statement `s`: 1009, 1123, 1493 1494, 1545
    /// 1546, 1547 1548.
    pub(super) fn check_grammar_variable_declaration_list(
        &mut self,
        file: FileId,
        s: StmtId,
        decls: Span<VarDeclId>,
    ) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let Some(first) = decls.iter().next() else {
            // `declarations.Pos()`: the end of the keyword.
            let mut keyword = self.start_after_modifiers(file, s) as usize;
            if is_word_at(&hir.text, keyword, b"await") {
                keyword = skip_trivia(&hir.text, keyword + b"await".len());
            }
            let end = (keyword + word_at(&hir.text, keyword).len()) as u32;
            return self.early_grammar_error_at((file, end, end), 1123, &[]);
        };
        // `checkGrammarForDisallowedTrailingComma`: in a file without syntax errors no other comma can follow the last
        // declaration.
        let end = self.end_of_var_decl_list(file, decls);
        let comma = match hir.text.get(end as usize) {
            Some(b';') => end,
            _ => skip_trivia(&hir.text, end as usize) as u32,
        };
        if hir.text.get(comma as usize) == Some(&b',') {
            return self.early_grammar_error_at((file, comma, comma + 1), 1009, &[]);
        }
        let is_await = match hir[first].kind {
            VarKind::Using => false,
            VarKind::AwaitUsing => true,
            _ => return false,
        };
        let start = self.start_after_modifiers(file, s);
        let at = (file, start, end);
        let parent_statement_kind = match bound.parent_of_stmt(s) {
            Parent::Stmt(p) if p.is_some() => Some(hir[p].kind),
            _ => None,
        };
        let codes = match parent_statement_kind {
            Some(StmtKind::ForIn { left, .. }) if left == s => Some(([1493, 1494], true)),
            _ if hir[first].flags.contains(Flags::AMBIENT) => Some(([1545, 1546], false)),
            // A clause's statements have the `switch` as their parent.
            Some(StmtKind::Switch { .. }) => Some(([1547, 1548], true)),
            _ => None,
        };
        if let Some((codes, is_early)) = codes {
            let code = codes[usize::from(is_await)];
            return if is_early {
                self.early_grammar_error_at(at, code, &[])
            } else {
                self.grammar_error_at(at, code, &[])
            };
        }
        is_await
            && self.check_grammar_await_or_await_using(
                file,
                hir.node(s),
                start,
                &|_| at.2,
                AwaitForm::Using,
            )
    }

    /// `checkVariableStatement`, before the declarations.
    pub(super) fn check_grammar_variable_statement(
        &mut self,
        file: FileId,
        s: StmtId,
        decls: Span<VarDeclId>,
    ) {
        if (self.hir(file).stmt_modifiers(s).is_empty() || !self.check_grammar_modifiers(file, s))
            && !self.check_grammar_variable_declaration_list(file, s, decls)
        {
            self.check_grammar_for_disallowed_block_scoped_variable_statement(file, s, decls);
        }
    }

    /// `checkGrammarForDisallowedBlockScopedVariableStatement`: 1156.
    fn check_grammar_for_disallowed_block_scoped_variable_statement(
        &mut self,
        file: FileId,
        s: StmtId,
        decls: Span<VarDeclId>,
    ) {
        let hir = self.hir(file);
        let keyword = match decls.iter().next().map(|d| hir[d].kind) {
            Some(VarKind::Let) => "let",
            Some(VarKind::Const) => "const",
            Some(VarKind::Using) => "using",
            Some(VarKind::AwaitUsing) => "await using",
            Some(VarKind::Var) | None => return,
        };
        if !self.container_allows_block_scoped_variable(file, s) {
            self.early_error_at(
                (file, hir[s].start, hir[s].loc.end),
                1156,
                &[Arg::Text(keyword)],
            );
        }
    }

    /// `containerAllowsBlockScopedVariable(node.Parent)` for the statement `s`.
    pub(super) fn container_allows_block_scoped_variable(&self, file: FileId, s: StmtId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut parent = bound.parent_of_stmt(s);
        while let Parent::Stmt(p) = parent
            && p.is_some()
        {
            match hir[p].kind {
                StmtKind::Labeled { .. } => parent = bound.parent_of_stmt(p),
                StmtKind::If { .. }
                | StmtKind::While { .. }
                | StmtKind::DoWhile { .. }
                | StmtKind::For { .. }
                | StmtKind::ForIn { .. }
                | StmtKind::ForOf { .. }
                | StmtKind::With { .. } => return false,
                _ => return true,
            }
        }
        true
    }

    /// `checkTypeAliasDeclaration`, `checkInterfaceDeclaration`: 1156.
    pub(super) fn check_grammar_type_declaration(
        &mut self,
        file: FileId,
        s: StmtId,
        name: u32,
        keyword: &str,
    ) {
        if !self.container_allows_block_scoped_variable(file, s) {
            self.grammar_error_at((file, name, 0), 1156, &[Arg::Text(keyword)]);
        }
    }

    /// `checkCatchClause`, after the variable: 1196 (the caught value can be anything), 1197, and 2492 (the block can't
    /// redeclare the name).
    pub(super) fn check_catch_clause(&mut self, file: FileId, param: VarDeclId, handler: StmtId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let caught = &hir[param];
        if caught.ty.is_some() {
            let ty = self.type_from_node(file, caught.ty);
            if !self.has_any_flag(ty) && ty != TypeId::UNKNOWN {
                self.grammar_error_at((file, start_of_type(hir, caught.ty), 0), 1196, &[]);
            }
            return;
        }
        if caught.init.is_some() {
            self.early_grammar_error_at((file, self.start_of(file, caught.init), 0), 1197, &[]);
            return;
        }
        // `node.Locals()` is the scope around the block, and `Block.Locals()` is the one around its statements.
        let StmtKind::Block(list) = hir[handler].kind else {
            return;
        };
        let Some(first) = hir.ids(list).next() else {
            return;
        };
        let (clause, block) = (bound.scope_of_stmt(handler), bound.scope_of_stmt(first));
        if clause.is_none() || block.is_none() {
            return;
        }
        let block_locals = bound.scopes[block.idx()].locals;
        for &(caught_name, _) in bound.table(bound.scopes[clause.idx()].locals) {
            if let Some(block_local) = bound.lookup(block_locals, caught_name)
                && let symbol = bound.symbol(block_local)
                && symbol.flags.intersects(SymFlags::BLOCK_SCOPED_VARIABLE)
                && let Some(&declaration) = symbol.decls.get(symbol.value_declaration as usize)
            {
                self.early_grammar_error_on_node(
                    file,
                    declaration,
                    2492,
                    &[Arg::Atom(caught_name)],
                );
            }
        }
    }

    // ───────────────────────────── `await` ─────────────────────────────

    /// `checkAwaitExpression`, before the operand.
    pub(super) fn check_grammar_await_expression(&mut self, file: FileId, e: ExprId) {
        if self.is_in_body_of_async_function(file, e) {
            return;
        }
        let hir = self.hir(file);
        let start = hir[e].pos;
        if is_word_at(&hir.text, start as usize, b"await") {
            let end = |c: &Self| c.end_inside_parentheses(file, e);
            self.check_grammar_await_or_await_using(
                file,
                hir.node(e),
                start,
                &end,
                AwaitForm::Expression,
            );
        }
    }

    /// True if only expressions and statements are between `e` and the body of an `async` function: `await` is always
    /// allowed there.
    fn is_in_body_of_async_function(&self, file: FileId, e: ExprId) -> bool {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let mut at = bound.parent_of_expr(e);
        loop {
            at = match at {
                Parent::Expr(above) => bound.parent_of_expr(above),
                Parent::Stmt(above) if above.is_some() => bound.parent_of_stmt(above),
                Parent::VarInit(declaration) => Parent::Stmt(bound.var_stmt[declaration.idx()]),
                Parent::Prop(property) => Parent::Expr(bound.prop_owner[property.idx()]),
                Parent::Case(case) => Parent::Stmt(bound.case_stmt[case.idx()]),
                Parent::FnBody(function) => return hir[function].flags.contains(Flags::ASYNC),
                _ => return false,
            };
        }
    }

    /// `checkGrammarAwaitOrAwaitUsing` for the `await` expression or the declaration list of an `await using` that
    /// starts at `start`: 1308 1375 1378 2524 18037, 2852 2853 2854 18054, and 1309. `end` returns its end, and is only
    /// called when the error spans the whole node.
    fn check_grammar_await_or_await_using(
        &mut self,
        file: FileId,
        node: Node,
        start: u32,
        end: &dyn Fn(&Self) -> u32,
        form: AwaitForm,
    ) -> bool {
        let hir = self.hir(file);
        let node_context = self.await_context_of(file, node);
        // Where `await` isn't a keyword, `await (x)` is a call of an identifier with that name.
        if form == AwaitForm::Expression
            && !matches!(
                node_context,
                AwaitContext::Allowed | AwaitContext::StaticBlock
            )
            && after_await(&hir.text, start) != AfterAwait::Operand
        {
            return false;
        }
        let codes = match form {
            AwaitForm::Expression => [18037, 1375, 1378, 1308],
            AwaitForm::Using => [18054, 2853, 2854, 2852],
        };
        let mut has_error = match node_context {
            AwaitContext::Allowed => false,
            // "We report this regardless as to whether there are parse diagnostics."
            AwaitContext::StaticBlock => {
                self.early_error_at((file, start, end(self)), codes[0], &[]);
                true
            }
            _ if has_parse_diagnostics(hir) => false,
            AwaitContext::TopLevel => self.check_top_level_await(file, start, codes[1], codes[2]),
            AwaitContext::Other => {
                let related = self.function_to_mark_async(file, node, false);
                let diagnostic = self.early_error_at((file, start, 0), codes[3], &[]);
                diagnostic.related_information.extend(related);
                true
            }
        };
        if form == AwaitForm::Expression
            && hir.is_in_parameter_initializer_before_containing_function(node)
        {
            self.early_error_at((file, start, end(self)), 2524, &[]);
            has_error = true;
        }
        if form == AwaitForm::Expression && !has_error && self.is_await_refused_at(file, node) {
            self.early_error_at((file, start, 0), 1308, &[]);
            has_error = true;
        }
        has_error
    }

    /// The `switch` on `moduleKind` in `checkGrammarAwaitOrAwaitUsing` and `checkGrammarForInOrForOfStatement`, and the
    /// code before it: the diagnostics for an `await` at `start`, at the top level of a file.
    fn check_top_level_await(
        &mut self,
        file: FileId,
        start: u32,
        is_no_module: u32,
        options_do_not_have_it: u32,
    ) -> bool {
        let kind = self.module_options(file).module;
        let is_module = self.is_effective_external_module(file);
        if !is_module {
            self.error_at((file, start, 0), is_no_module, &[]);
        }
        // `GetImpliedNodeFormatForFile`: the extension decides, regardless of the module resolution mode.
        let module = self.files().module(file);
        let is_esm = module.specifies_esm || module.file_name().ends_with(b".mts");
        let supports_top_level_await = kind.is_node()
            || matches!(
                kind,
                ModuleKind::Es2022 | ModuleKind::EsNext | ModuleKind::Preserve | ModuleKind::System
            );
        if kind.is_node() && !is_esm {
            self.error_at((file, start, 0), 1309, &[]);
        } else if !supports_top_level_await || self.is_target_before_es2017() {
            self.error_at((file, start, 0), options_do_not_have_it, &[]);
        } else {
            return !is_module;
        }
        true
    }

    /// `IsEffectiveExternalModule`
    pub(super) fn is_effective_external_module(&self, file: FileId) -> bool {
        let (module, kind) = (self.files().module(file), self.module_options(file).module);
        // `isCommonJSContainingModuleKind`
        module.facts.has_module_syntax
            || (kind == ModuleKind::CommonJs || kind.is_node()) && module.is_commonjs()
    }

    /// `getContainingFunctionOrClassStaticBlock`, `NodeFlagsAwaitContext` and `IsInTopLevelContext` of `node`.
    fn await_context_of(&mut self, file: FileId, node: Node) -> AwaitContext {
        let hir = self.hir(file);
        let container = hir.get_containing_function_or_class_static_block(node);
        if hir.kind(container) == Kind::ClassStaticBlockDeclaration {
            return AwaitContext::StaticBlock;
        }
        let is_in_await_context = match hir.await_context(node) {
            Ok(is_in_it) => is_in_it,
            Err(statement) => {
                if !matches!(&self.reparsed_for_await, Some(known) if known.0 == file) {
                    // `parseSourceFileWorker`: a declaration file isn't reparsed.
                    let is_parsed_again =
                        hir.has_module_syntax && hir.kind != FileKind::Declaration;
                    let statements = if is_parsed_again {
                        let index = self.exprs_by_kind(file);
                        self.statements_reparsed_for_await(file, &index)
                    } else {
                        Vec::new()
                    };
                    self.reparsed_for_await = Some((file, statements));
                }
                let parsed_again = match &self.reparsed_for_await {
                    Some(known) => &known.1[..],
                    None => &[],
                };
                matches!(hir.data(statement), NodeData::Stmt(s) if parsed_again.binary_search(&s).is_ok())
            }
        };
        if is_in_await_context {
            AwaitContext::Allowed
        } else if hir.is_in_top_level_context(node) {
            AwaitContext::TopLevel
        } else {
            AwaitContext::Other
        }
    }

    // ───────────────────────────── declarations ─────────────────────────────

    /// From `checkVariableLikeDeclaration`: 2850 2851, or a more specific error. A value to be disposed must have the
    /// required members.
    pub(super) fn check_initializer_of_using_declaration(&mut self, file: FileId, d: VarDeclId) {
        let (hir, bound) = (self.hir(file), self.bound(file));
        let (decl, stmt) = (&hir[d], bound.var_stmt[d.idx()]);
        if decl.init.is_none() || stmt.is_none() || !matches!(hir[decl.pat].kind, PatKind::Ident(_))
        {
            return;
        }
        // `getGlobalDisposableType`, `getGlobalAsyncDisposableType`: a missing global type is reported without a file,
        // and the check is skipped.
        let is_await = decl.kind == VarKind::AwaitUsing;
        let mut target: SmallVec<[TypeId; 4]> = SmallVec::new();
        for name in [known::AsyncDisposable, known::Disposable] {
            if name == known::AsyncDisposable && !is_await {
                continue;
            }
            if self.get_global_type(name, 0).is_some() {
                target.push(self.global_ref(name, &[]));
            }
        }
        if target.len() != 1 + usize::from(is_await) {
            return;
        }
        target.extend([TypeId::NULL, TypeId::UNDEFINED]);
        let target = self.union(&target);
        // `widenTypeForVariableLikeDeclaration`: an object literal may have excess properties.
        let source = self.type_of_expr(file, decl.init);
        let source = self.get_widened_type(source);
        let at = self.error_start_of(file, decl.init);
        // An anonymous function uses the variable's name.
        let at = if at == hir[decl.pat].pos {
            self.span_of_token(file, at)
        } else {
            (file, at, self.error_end_of(file, decl.init))
        };
        if is_await {
            self.check_type_assignable_to(source, target, Some(at), Some(2851));
            return;
        }
        let mut diags = Vec::new();
        if self.check_type_assignable_to_ex(source, target, Some(at), Some(2850), Some(&mut diags))
        {
            return;
        }
        let Some(mut diagnostic) = diags.into_iter().next() else {
            return;
        };
        if self.get_global_type(known::AsyncDisposable, 0).is_some() {
            let disposable = self.global_ref(known::AsyncDisposable, &[]);
            let optional = self.union(&[disposable, TypeId::NULL, TypeId::UNDEFINED]);
            if self.is_assignable(source, optional) {
                diagnostic.message_chain.push(Reported::bare(at, 18116));
            }
        }
        self.add_diagnostic(diagnostic);
    }

    /// Reports the errors in `e` that were discarded when `e` was first checked, two messages deep.
    ///
    /// tsc calls `getTypeOfExpression(e)` whenever it prints a type that it inferred from `e`, and that checks `e`
    /// again without a cache. So these errors are reported if the type is printed again less than two messages deep.
    pub(super) fn report_discarded_errors_of(&mut self, file: FileId, e: ExprId) {
        if self.expressions_cached_with_errors_discarded.is_empty()
            && self.signatures_resolved_with_errors_discarded.is_empty()
            && self.starts_of_discarded_errors.is_empty()
            || self.serialization_level >= super::sink::MAX_SERIALIZATION_LEVEL
            || self.task.file != Some(file)
        {
            return;
        }
        let range = |c: &Self, it: ExprId| (c.start_of(file, it), c.end_of_expr(file, it));
        let (start, end) = range(self, e);
        let discarded = self.expressions_cached_with_errors_discarded.iter();
        let mut discarded = discarded.chain(&self.signatures_resolved_with_errors_discarded);
        if !discarded.any(|&it| range(self, it).0 < end && start < range(self, it).1)
            && !(self.starts_of_discarded_errors.iter()).any(|at| (start..end).contains(at))
        {
            return;
        }
        let hir = self.hir(file);
        // `getQuickTypeOfExpression`. Nothing rechecks the arguments of a resolved call, or the operand of a cast.
        let checked_again = match hir[e].kind {
            ExprKind::Call(call) | ExprKind::New(call) => hir[call].callee,
            ExprKind::As { .. } => return,
            _ => e,
        };
        let reported = self.reported.len();
        // The evaluation reports some errors and the walk reports the rest. A recheck drops what it reports unless
        // `context_free_level` says otherwise.
        let level = self.inference_contexts.len();
        let outer = std::mem::replace(&mut self.context_free_level, level);
        self.check_expression_uncached(file, checked_again, CheckMode::TYPE_ONLY);
        self.context_free_level = outer;
        self.check_expression(file, checked_again);
        // `remove_diagnostics_in_unchecked_ranges` removes what the walk reports there, but not these.
        for diagnostic in self.reported.iter_mut().skip(reported) {
            diagnostic.by_another_node = true;
        }
    }

    /// The ranges of `expressions_cached_with_errors_discarded`, where everything `checkExpression` reported was
    /// discarded, minus the nodes that `checkDeferredNodes` has checked since.
    fn ranges_checked_discarding(&self, file: FileId) -> Vec<(u32, u32)> {
        let mut ranges = Vec::new();
        for &e in &self.expressions_cached_with_errors_discarded {
            if !self.is_deferred_node.contains(&e) {
                let mut deferred = Vec::new();
                self.ranges_of_deferred_nodes(file, self.hir(file).node(e), &mut deferred);
                let range = (self.start_of(file, e), self.end_of_expr(file, e));
                ranges.extend(parts_outside(range, deferred));
            }
        }
        ranges
    }

    /// The ranges of the outermost nodes below `node` that `checkNodeDeferred` was called with.
    fn ranges_of_deferred_nodes(&self, file: FileId, node: Node, found: &mut Vec<(u32, u32)>) {
        let hir = self.hir(file);
        hir.for_each_child(node, &mut |child| {
            let expression = match hir.data(child) {
                NodeData::Expr(e) => e,
                NodeData::Prop(p) => hir[p].value,
                _ => ExprId::NONE,
            };
            if self.is_deferred_node.contains(&expression) {
                found.push((hir.start(child), self.end_of_node(file, child)));
            } else {
                self.ranges_of_deferred_nodes(file, child, found);
            }
            false
        });
    }

    /// Removes the diagnostics reported inside ranges that `checkSourceFile` never visits. Parser and binder
    /// diagnostics are kept. Runs after all passes.
    pub(super) fn remove_diagnostics_in_unchecked_ranges(&mut self, file: FileId) {
        let hir = self.hir(file);
        // Whether something has resolved the type node depends on which files were checked before.
        let is_unvisited = |start| {
            let mut nodes = self.unvisited_type_nodes.iter();
            nodes.any(|&node| (hir[node].pos..hir[node].end).contains(&start))
        };
        if (self.reported.iter()).any(|d| d.file == file && is_unvisited(d.start)) {
            self.discard_task_unless_it_sees_earlier_visits(file);
        }
        let discarded = self.ranges_checked_discarding(file);
        let never_checked = [&self.never_checked.borrow()[..], &discarded[..]].concat();
        let mut drops_discarded = false;
        if !never_checked.is_empty() {
            self.reported.retain(|d| {
                let is_kept = d.file != file
                    || !(never_checked.iter()).any(|&(from, to)| (from..to).contains(&d.start))
                    || d.by_another_node
                    // Reported on the node that isn't checked, and only by the check of its parent.
                    || matches!(d.code, 1039 | 1136 | 1141 | 1254)
                    // Likewise, on an element of a heritage clause. A class below it can have them.
                    || matches!(d.code, 1174 | 2499 | 2500)
                        && never_checked.iter().any(|&(from, _)| from == d.start)
                    || is_binder_diagnostic(d.code)
                    || hir.diagnostics.iter().any(|parsed| {
                        !matches!(
                            parsed.kind,
                            DiagnosticKind::Grammar | DiagnosticKind::Checker
                        ) && (parsed.start, parsed.code) == (d.start, d.code)
                    });
                drops_discarded |=
                    !is_kept && (discarded.iter()).any(|&(from, to)| (from..to).contains(&d.start));
                is_kept
            });
        }
        if drops_discarded {
            self.discard_task_unless_first();
        }
    }

    /// `languageVersion < ES2017`. `GetEmitScriptTarget`: an unset target means the latest.
    fn is_target_before_es2017(&self) -> bool {
        let target = self.p.files.options.target;
        target != ScriptTarget::None && target < ScriptTarget::ES2017
    }

    /// `reparseTopLevelAwait`: a module's statements in which `await` was parsed as an identifier are reparsed with
    /// `await` as a keyword, and are in an await context from then on. If that makes a statement longer than it was,
    /// the parser continues in that mode until it has passed the next such statements, or to the end of the file if
    /// there are none.
    fn statements_reparsed_for_await(&self, file: FileId, index: &ExprsByKind) -> Vec<StmtId> {
        let (hir, bound) = (self.hir(file), self.bound(file));
        // The statements in which `await` was parsed as an identifier, and whether the statement ended directly after
        // it.
        let mut flagged: Vec<(StmtId, bool)> = Vec::new();
        if let Some(name) = self.atoms().lookup(b"await") {
            for &e in index.of(ExprTag::Ident) {
                // `parsePropertyName` restores it, and to the parser `{ await }` is only a property name.
                if matches!(hir[e].kind, ExprKind::Ident(n) if n == name)
                    && !matches!(bound.parent_of_expr(e), Parent::Prop(p) if hir[p].kind == PropKind::Shorthand)
                    && let Some(s) = self.statement_with_await_identifier(file, e)
                {
                    flagged.push((s, false));
                }
            }
            // `newIdentifier`: also after a dot.
            for &e in index.of(ExprTag::Dot) {
                if matches!(hir.checked_kind(e), ExprKind::Dot { name: n, .. } if n == name)
                    && let Some(s) = self.statement_with_await_identifier(file, e)
                {
                    flagged.push((s, false));
                }
            }
        }
        for &e in index.of(ExprTag::Await) {
            let ends = match after_await(&hir.text, hir[e].pos) {
                AfterAwait::Operand => continue,
                AfterAwait::Continues => false,
                AfterAwait::Ends => true,
            };
            if let Some(s) = self.statement_with_await_identifier(file, e)
                // The first parse read it in the await context too, so it was never an identifier.
                && hir.await_context(hir.node(e)) != Ok(true)
            {
                flagged.push((s, ends));
            }
        }
        let mut reparsed = Vec::new();
        if flagged.is_empty() {
            return reparsed;
        }
        let is_flagged = |s: StmtId| flagged.iter().any(|n| n.0 == s);
        let mut continues = false;
        let mut statements = hir.ids(hir.body).peekable();
        while let Some(s) = statements.next() {
            let is_flagged_here = is_flagged(s);
            if is_flagged_here || continues {
                reparsed.push(s);
            }
            if is_flagged_here {
                if flagged.iter().any(|n| n.0 == s && n.1) {
                    continues = true;
                } else if !statements.peek().is_some_and(|&next| is_flagged(next)) {
                    continues = false;
                }
            }
        }
        reparsed.shared_sort_unstable();
        reparsed
    }

    /// The statement of the file whose `statementHasAwaitIdentifier` is set by the identifier `await` at `e`. `None` if
    /// the flag is restored on the way out, or if `await` is already a keyword there.
    fn statement_with_await_identifier(&self, file: FileId, e: ExprId) -> Option<StmtId> {
        let hir = self.hir(file);
        let mut below = hir.node(e);
        loop {
            let above = hir.parent(below);
            let kind = hir.kind(above);
            let is_lost = match kind {
                Kind::SourceFile => match hir.data(below) {
                    NodeData::Stmt(s) => return Some(s),
                    _ => return None,
                },
                Kind::Unknown
                | Kind::ModuleDeclaration
                | Kind::EnumDeclaration
                | Kind::ComputedPropertyName
                | Kind::ExportAssignment => true,
                // `parseFunctionBlock`
                Kind::Block => above.part() == Some(Part::Body),
                // `parseClassDeclarationOrExpression`: the decorators are parsed before the flag is saved.
                Kind::ClassDeclaration | Kind::ClassExpression => {
                    !matches!(hir.data(below), NodeData::Modifier(_))
                        && (hir.classes.get(hir.class_of(above).idx())).is_some_and(|c| {
                            hir.find_modifier(c.modifiers, Flags::AMBIENT).is_some()
                        })
                }
                _ => {
                    kind.is_function_like()
                        && hir.flags(above).contains(Flags::ASYNC)
                        && (matches!(hir.data(below), NodeData::Param(_))
                            || below == hir.body(above))
                }
            };
            if is_lost {
                return None;
            }
            below = above;
        }
    }

    /// 1356 at the function that contains `node`: `getContainingFunctionOrClassStaticBlock`, `GetContainingFunction`.
    /// Empty for a constructor. `is_loop`: a `for await` doesn't test whether the function is `async`.
    fn function_to_mark_async(&self, file: FileId, node: Node, is_loop: bool) -> Vec<Reported> {
        let hir = self.hir(file);
        let container = hir.get_containing_function(node);
        if container.is_none()
            || hir.kind(container) == Kind::Constructor
            || !is_loop && hir.flags(container).contains(Flags::ASYNC)
        {
            return Vec::new();
        }
        let (start, end) = self.error_range_of_fn(file, hir.function_of(container));
        vec![Reported::bare((file, start, end), 1356)]
    }

    // ───────────────────────────── unchecked ranges ─────────────────────────────

    /// `GetContainingFunction`
    pub(super) fn get_containing_function(&self, file: FileId, e: ExprId) -> Option<FnId> {
        let hir = self.hir(file);
        hir.function_of(hir.get_containing_function(hir.node(e)))
            .some()
    }
}
