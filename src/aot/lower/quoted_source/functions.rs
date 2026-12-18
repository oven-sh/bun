use bun_sema::atom::Atom;
use bun_sema::bind::{Binding, SymbolId};
use bun_sema::erasure::ReplacedText;
use bun_sema::fold::Constant;
use bun_sema::hir::{
    BinOp, Chain, ClassId, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, IdList, ImportPhase,
    MemberId, MemberKind, NameKind, NodeData, PatId, PatKind, PropId, PropKey, PropKind, StmtId,
    StmtKind, UnOp, VarDeclId, VarKind, end_of_expr, find_runtime_constructor,
    find_super_call_statement, parameter_properties, start_of,
};
use bun_sort::SortByNumber;
use rustc_hash::FxHashMap;
use smallvec::SmallVec;

use super::{Around, Level, PrintedOperand, Printer, append_printed_name, is_truthy};
use crate::ir::generated::SourceRange;
use crate::load::test_runner_names::written_name_of_local;
use crate::lower::FileLowering;

struct PrintedFunction {
    start_in_file: u32,
    start: u32,
    end: u32,
}

/// What `toString()` returns for the functions and classes of a file: the text that Bun prints for them.
#[derive(Default)]
pub(in crate::lower) struct PrintedFunctions {
    pub(in crate::lower) text: Vec<u8>,
    functions: Vec<PrintedFunction>,
    /// Where the file has code that does nothing, which is not printed.
    pub(in crate::lower) left_out: Vec<(u32, u32)>,
    /// Where the file has statements that are printed inside braces that it lacks.
    pub(in crate::lower) put_in_braces: Vec<(u32, u32)>,
}

impl PrintedFunctions {
    /// Finds where the function that is written at `written` in the file is printed.
    pub(in crate::lower) fn find(&self, written: SourceRange) -> Option<SourceRange> {
        if written.start >= written.end {
            return None;
        }
        let functions = &self.functions;
        let found = functions.binary_search_by_key(&written.start, |it| it.start_in_file);
        let function = &functions[found.ok()?];
        Some(SourceRange {
            start: function.start,
            end: function.end,
        })
    }
}

/// The state of a printer that prints whole functions.
#[derive(Default)]
pub(super) struct WholeFunctions<'f> {
    printed: Vec<PrintedFunction>,
    functions_around: usize,
    is_in_async_generator: bool,
    end_of_statement: usize,
    left_out: Vec<(u32, u32)>,
    put_in_braces: Vec<(u32, u32)>,
    /// Sorted by their starts.
    replaced: &'f [&'f ReplacedText],
    replaced_count: usize,
    pub(super) enum_member_values: FxHashMap<ExprId, Constant>,
}

#[derive(Clone, Copy)]
struct OpenFunction {
    start_in_file: u32,
    start: usize,
    gaps: u32,
    replaced_count: usize,
    printed_count: usize,
}

impl<'f> Printer<'f, '_, '_, '_, '_> {
    fn peek_replaced_text(&self, start: u32, end: u32) -> Option<&'f [u8]> {
        let replaced = self.whole.replaced;
        let found = replaced.binary_search_by_key(&(start, end), |part| (part.start, part.end));
        Some(&replaced[found.ok()?].text)
    }

    pub(super) fn find_replaced_text(&mut self, start: u32, end: u32) -> Option<&'f [u8]> {
        let text = self.peek_replaced_text(start, end)?;
        self.whole.replaced_count += 1;
        Some(text)
    }
}

impl Printer<'_, '_, '_, '_, '_> {
    fn is_left_out(&self, start: u32, end: u32) -> bool {
        let replaced = self.whole.replaced;
        let found = replaced.binary_search_by_key(&(start, end), |part| (part.start, part.end));
        found.is_ok_and(|found| replaced[found].text.is_empty())
    }

    fn skip_replaced_texts(&mut self, start: u32, end: u32) {
        let replaced = self.whole.replaced;
        let first = replaced.partition_point(|part| part.start < start);
        let inside = replaced[first..].iter().take_while(|part| part.start < end);
        self.whole.replaced_count += inside.filter(|part| part.end <= end).count();
    }

    /// For an expression that Bun prints as a constant.
    pub(super) fn skip_replaced_texts_of(&mut self, expression: ExprId) {
        if !self.whole.replaced.is_empty() {
            let hir = self.file.hir;
            self.skip_replaced_texts(start_of(hir, expression), end_of_expr(hir, expression));
        }
    }

    /// For an expression that Bun prints as one of its operands. Returns true if the operand would be a reference there.
    pub(super) fn skip_replaced_texts_beside(
        &mut self,
        operand: ExprId,
        expression: ExprId,
    ) -> bool {
        if self.whole.replaced.is_empty() {
            return false;
        }
        let hir = self.file.hir;
        let (operand_start, operand_end) = (start_of(hir, operand), end_of_expr(hir, operand));
        let calls_without_this =
            |part: &&&ReplacedText| part.end == operand_start && *part.text == *b"0, ";
        let replaced = self.whole.replaced;
        let behind = replaced.partition_point(|part| part.start < operand_start);
        self.skip_replaced_texts(start_of(hir, expression), operand_start);
        self.skip_replaced_texts(operand_end, end_of_expr(hir, expression));
        let start = start_of(hir, expression);
        let mut in_front = replaced[..behind]
            .iter()
            .rev()
            .take_while(|part| part.start >= start);
        in_front.any(|part| calls_without_this(&part))
    }

    pub(super) fn reference_as_value(&mut self, reference: ExprId) {
        self.text.extend_from_slice(b"(0,");
        self.expression(reference, Level::Comma, Around::default());
        self.text.push(b')');
    }
}

impl<'f> Printer<'f, '_, '_, '_, '_> {
    /// Finds what Bun leaves of a branch that never runs: the declaration of its variables.
    fn find_rest_of_dead_branch(&mut self, branch: StmtId) -> Option<&'f [u8]> {
        let hir = self.file.hir;
        let end = hir[branch].loc.end - 1;
        let start = match hir[branch].kind {
            StmtKind::Block(_) => hir[branch].start + 1,
            _ if hir.text.get(end as usize) == Some(&b';') => hir[branch].start,
            // In `else true && g`, all but the last byte is left out too, and the branch is live.
            _ => return None,
        };
        if !self.is_left_out(start, end) {
            return None;
        }
        self.skip_replaced_texts(start, end);
        let replaced = self.whole.replaced;
        let found = replaced.binary_search_by_key(&(start, start), |part| (part.start, part.end));
        Some(found.map_or(&b""[..], |found| &replaced[found].text))
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum StatementList {
    Block,
    Case,
    FunctionBody,
}

impl Printer<'_, '_, '_, '_, '_> {
    fn open_function(&mut self, start_in_file: u32) -> OpenFunction {
        self.whole.functions_around += 1;
        OpenFunction {
            start_in_file,
            start: self.text.len(),
            gaps: self.gaps,
            replaced_count: self.whole.replaced_count,
            printed_count: self.whole.printed.len(),
        }
    }

    /// A function inside another keeps its text as written if the outer one does, so the executable holds the text once.
    fn close_function(&mut self, open: OpenFunction, end_in_file: Option<u32>) {
        self.whole.functions_around -= 1;
        // The space in front of the function's first word was printed with that word.
        let is_behind_space = self.text.get(open.start) == Some(&b' ');
        self.whole.printed.push(PrintedFunction {
            start_in_file: open.start_in_file,
            start: open.start as u32 + u32::from(is_behind_space),
            end: self.text.len() as u32,
        });
        if self.whole.functions_around > 0 {
            return;
        }
        let is_printed = end_in_file.is_some_and(|end| {
            let replaced = self.whole.replaced;
            let first = replaced.partition_point(|part| part.start < open.start_in_file);
            let count = replaced[first..].partition_point(|part| part.start < end);
            self.gaps == open.gaps && self.whole.replaced_count - open.replaced_count == count
        });
        if !is_printed {
            self.whole.printed.truncate(open.printed_count);
        }
    }

    fn end_of_statement(&mut self) {
        self.text.push(b';');
        self.whole.end_of_statement = self.text.len();
    }

    /// Bun leaves out the last semicolon before a brace.
    fn closing_brace(&mut self) {
        let end = core::mem::take(&mut self.whole.end_of_statement);
        if self.text.len() == end {
            self.text.pop();
        }
        self.text.push(b'}');
    }

    fn name(&mut self, name: Atom) {
        self.space_before_name();
        let written = written_name_of_local(self.file.queries.atom_bytes(name));
        append_printed_name(written, &mut self.text);
    }

    fn is_printed_statement(&self, statement: StmtId) -> bool {
        let hir = self.file.hir;
        !matches!(hir[statement].kind, StmtKind::Empty) && !hir.is_erased_statement(statement)
    }

    /// The parser splits `a(), b();` into two statements.
    fn find_comma_operand(&self, before: StmtId, statement: StmtId) -> Option<ExprId> {
        let hir = self.file.hir;
        let (StmtKind::Expr(first), StmtKind::Expr(second)) =
            (hir[before].kind, hir[statement].kind)
        else {
            return None;
        };
        let (end, start) = (end_of_expr(hir, first), start_of(hir, second));
        let between = hir.text.get(end as usize..start as usize)?;
        let sign = between.trim_ascii_start().first();
        (sign == Some(&b',')).then_some(second)
    }

    fn statements(&mut self, statements: IdList<StmtId>, list: StatementList) {
        let mut before = None;
        let mut ends_with_expression = false;
        for statement in self.file.hir.ids(statements) {
            let is_printed_before =
                list == StatementList::Block && self.find_block_function(statement).is_some();
            if !self.is_printed_statement(statement) || is_printed_before {
                continue;
            }
            let operand = before.and_then(|before| self.find_comma_operand(before, statement));
            before = Some(statement);
            match operand {
                Some(operand) if ends_with_expression && !self.does_nothing(operand) => {
                    self.text.pop();
                    self.text.push(b',');
                    self.lowest(operand);
                    self.end_of_statement();
                }
                _ => {
                    let start = self.text.len();
                    self.statement(statement);
                    let is_expression = matches!(self.file.hir[statement].kind, StmtKind::Expr(_));
                    let prints_nothing = self.text.len() == start;
                    ends_with_expression = match prints_nothing {
                        true => ends_with_expression && operand.is_some(),
                        false => is_expression,
                    };
                }
            }
        }
    }

    /// Bun leaves out an operand like this where nothing uses its value.
    fn does_nothing(&self, expression: ExprId) -> bool {
        let hir = self.file.hir;
        let expression = self.file.skip_to_written_expression(expression);
        self.constant_of(expression).is_some()
            || self.whole.enum_member_values.contains_key(&expression)
            || match hir[expression].kind {
                ExprKind::This | ExprKind::Regex { .. } | ExprKind::Fn(_) => true,
                ExprKind::Ident(_) => {
                    matches!(
                        self.file.bound.static_binding(expression),
                        Some(Binding::Symbol(_))
                    )
                }
                ExprKind::Binary {
                    op: BinOp::Comma,
                    left,
                    right,
                } => self.does_nothing(left) && self.does_nothing(right),
                ExprKind::Binary { op, left, .. } => matches!(
                    self.find_printed_operand(op, left),
                    Some(PrintedOperand::Left(_))
                ),
                _ => false,
            }
    }

    fn leave_out(&mut self, expression: ExprId) {
        let hir = self.file.hir;
        let range = (start_of(hir, expression), end_of_expr(hir, expression));
        self.whole.left_out.push(range);
    }

    /// Prints the operands of commas that do something.
    fn unused_operands(&mut self, list: ExprId, level: Level) {
        let hir = self.file.hir;
        let mut operands: SmallVec<[ExprId; 4]> = SmallVec::new();
        let mut first = list;
        while let ExprKind::Binary {
            op: BinOp::Comma,
            left,
            right,
        } = hir[first].kind
        {
            operands.push(right);
            first = self.file.skip_to_written_expression(left);
        }
        operands.push(first);
        operands.reverse();
        let (idle, printed): (SmallVec<[ExprId; 4]>, SmallVec<[ExprId; 4]>) =
            operands.into_iter().partition(|&it| self.does_nothing(it));
        for operand in idle {
            self.leave_out(operand);
            self.skip_replaced_texts_of(operand);
        }
        match printed[..] {
            [] => return self.number(0.0, level),
            [operand] => return self.unused_expression(operand, level),
            _ => {}
        }
        let wraps = level >= Level::Comma;
        if wraps {
            self.text.push(b'(');
        }
        for (index, &operand) in printed.iter().enumerate() {
            self.comma_between(index);
            self.unused_expression(operand, Level::Comma);
        }
        if wraps {
            self.text.push(b')');
        }
    }

    fn unused_expression(&mut self, expression: ExprId, level: Level) {
        let hir = self.file.hir;
        let written = self.file.skip_to_written_expression(expression);
        let (test, branches) = match hir[written].kind {
            ExprKind::Cond { test, branches } => (self.simplify_test(test), branches),
            ExprKind::Unary {
                op: UnOp::Void | UnOp::Not,
                operand,
            } => return self.unused_expression(operand, level),
            ExprKind::Binary {
                op: BinOp::Comma, ..
            } => return self.unused_operands(written, level),
            _ => return self.expression(expression, level, Around::default()),
        };
        let branches = hir.branches(branches);
        let (own, sign, operand): (Level, &[u8], ExprId) = match (
            self.does_nothing(branches.yes),
            self.does_nothing(branches.no),
        ) {
            (true, false) => (Level::LogicalOr, b"||", branches.no),
            (false, true) => (Level::LogicalAnd, b"&&", branches.yes),
            _ => return self.expression(expression, level, Around::default()),
        };
        let left_out = match operand == branches.no {
            true => branches.yes,
            false => branches.no,
        };
        self.leave_out(left_out);
        if level >= own {
            self.text.push(b'(');
        }
        self.expression(test, own.below(), Around::default());
        self.few_characters(sign);
        self.unused_expression(operand, own);
        if level >= own {
            self.text.push(b')');
        }
    }

    pub(super) fn is_undefined(&self, expression: ExprId) -> bool {
        let expression = self.file.skip_to_written_expression(expression);
        self.constant_of(expression) == Some(Constant::Undefined)
    }

    fn find_block_function(&self, statement: StmtId) -> Option<FnId> {
        let hir = self.file.hir;
        match hir[statement].kind {
            StmtKind::Fn(function) if self.is_printed_statement(statement) => {
                let flags = hir[function].flags;
                (!flags.intersects(Flags::ASYNC | Flags::GENERATOR)).then_some(function)
            }
            _ => None,
        }
    }

    /// Bun prints a function that a block declares as `let name = function() {}` at the start of the block.
    fn block_functions(&mut self, statements: IdList<StmtId>) {
        let hir = self.file.hir;
        let mut count = 0;
        for statement in hir.ids(statements) {
            let Some(function) = self.find_block_function(statement) else {
                continue;
            };
            if !hir[function].is_strict() {
                self.gaps += 1;
            }
            match count {
                0 => self.word(b"let"),
                _ => self.text.push(b','),
            }
            self.name(hir[function].name);
            self.text.push(b'=');
            self.function(function, false, Around::default());
            count += 1;
        }
        if count > 0 {
            self.end_of_statement();
        }
    }

    fn block(&mut self, statements: IdList<StmtId>) {
        self.braces(statements, StatementList::Block);
    }

    fn braces(&mut self, statements: IdList<StmtId>, list: StatementList) {
        self.text.push(b'{');
        if list == StatementList::Block {
            self.block_functions(statements);
        }
        self.statements(statements, list);
        self.closing_brace();
    }

    fn block_of_statement(&mut self, statement: StmtId) {
        match self.file.hir[statement].kind {
            StmtKind::Block(statements) => self.block(statements),
            _ => self.gaps += 1,
        }
    }

    /// The statement under an `if`, a loop or a label.
    fn body(&mut self, statement: StmtId) {
        let start = self.text.len();
        self.statement(statement);
        if self.text.len() == start {
            self.text.push(b';');
        }
    }

    fn lowest(&mut self, expression: ExprId) {
        self.expression(expression, Level::Lowest, Around::default());
    }

    /// Bun prints `while (!!a)` as `while (a)`.
    pub(super) fn simplify_test(&self, test: ExprId) -> ExprId {
        let hir = self.file.hir;
        let mut test = test;
        loop {
            test = self.file.skip_to_written_expression(test);
            let is_truthy_constant = |operand: ExprId| {
                let constant = self.constant_of(self.file.skip_type_syntax(operand))?;
                is_truthy(constant, |text| {
                    self.file.queries.atom_bytes(text).is_empty()
                })
            };
            test = match hir[test].kind {
                ExprKind::Unary {
                    op: UnOp::Not,
                    operand,
                } => match hir[self.file.skip_to_written_expression(operand)].kind {
                    ExprKind::Unary {
                        op: UnOp::Not,
                        operand,
                    } => operand,
                    _ => return test,
                },
                ExprKind::Binary {
                    op: BinOp::And,
                    left,
                    right,
                } if is_truthy_constant(right) == Some(true) => left,
                ExprKind::Binary {
                    op: BinOp::Or,
                    left,
                    right,
                } if is_truthy_constant(right) == Some(false) => left,
                _ => return test,
            };
        }
    }

    fn head(&mut self, word: &[u8], expression: ExprId) {
        self.word(word);
        self.text.push(b'(');
        self.lowest(expression);
        self.text.push(b')');
    }

    fn test(&mut self, word: &[u8], test: ExprId) {
        self.head(word, self.simplify_test(test));
    }

    fn declaration(&mut self, declaration: VarDeclId, forbids_in: bool) {
        let declaration = self.file.hir[declaration];
        self.pattern(declaration.pat);
        if declaration.init.is_some() {
            self.text.push(b'=');
            let around = Around::forbidding_in(forbids_in);
            self.expression(declaration.init, Level::Comma, around);
        }
    }

    fn declarations(&mut self, statement: StmtId, forbids_in: bool) {
        let hir = self.file.hir;
        let StmtKind::Var(declarations) = hir[statement].kind else {
            unreachable!("only a declaration of variables has declarators");
        };
        let declarations: SmallVec<[VarDeclId; 4]> = declarations.iter().collect();
        let mut index = 0;
        while let Some(&declaration) = declarations.get(index) {
            match hir[declaration].kind {
                _ if index > 0 => self.text.push(b','),
                VarKind::Var => self.word(b"var"),
                VarKind::Let => self.word(b"let"),
                VarKind::Const => self.word(b"const"),
                VarKind::Using => self.word(b"using"),
                VarKind::AwaitUsing => self.word(b"await using"),
            }
            let count = self.count_destructured_members(&declarations[index..]);
            match count > 1 {
                true => self.destructured_members(&declarations[index..index + count]),
                false => self.declaration(declaration, forbids_in),
            }
            index += count.max(1);
        }
    }

    /// `name = object.member`
    fn find_member_initializer(&self, declaration: VarDeclId) -> Option<(SymbolId, ExprId)> {
        let (hir, bound) = (self.file.hir, self.file.bound);
        let declaration = hir[declaration];
        if !matches!(hir[declaration.pat].kind, PatKind::Ident(_))
            || matches!(declaration.kind, VarKind::Using | VarKind::AwaitUsing)
        {
            return None;
        }
        let member = self.file.skip_type_syntax(declaration.init.some()?);
        let ExprKind::Dot {
            obj,
            chain: Chain::No,
            ..
        } = hir[member].kind
        else {
            return None;
        };
        let object = self.file.skip_type_syntax(obj);
        let (ExprKind::Ident(_), Binding::Symbol(symbol)) =
            (hir[object].kind, bound.binding(object))
        else {
            return None;
        };
        let is_plain = bound.private_name_of_reference(member).is_none()
            && !hir.is_written_in_brackets(member)
            && self.constant_of(member).is_none()
            && bound.is_stable_binding(symbol)
            && bound.dynamic_lookup_scope(NodeData::Expr(object)).is_none();
        is_plain.then_some((symbol, member))
    }

    /// Bun prints `a = o.a, b = o.b` as `{ a, b } = o`.
    fn count_destructured_members(&self, declarations: &[VarDeclId]) -> usize {
        let mut of_object = None;
        let mut count = 0;
        for &declaration in declarations {
            let Some((object, _)) = self.find_member_initializer(declaration) else {
                break;
            };
            if *of_object.get_or_insert(object) != object {
                break;
            }
            count += 1;
        }
        count
    }

    fn destructured_members(&mut self, declarations: &[VarDeclId]) {
        let hir = self.file.hir;
        let mut object = None;
        self.text.push(b'{');
        for (index, &declaration) in declarations.iter().enumerate() {
            let Some((_, member)) = self.find_member_initializer(declaration) else {
                unreachable!("these declarations were counted");
            };
            let ExprKind::Dot { obj, name: key, .. } = hir[member].kind else {
                unreachable!("these declarations were counted");
            };
            object.get_or_insert(obj);
            self.comma_between(index);
            let pattern = hir[declaration].pat;
            if !matches!(hir[pattern].kind, PatKind::Ident(name) if name == key) {
                self.key(self.file.queries.atom_bytes(key), NameKind::Identifier);
                self.text.push(b':');
            }
            self.pattern(pattern);
        }
        self.few_characters(b"}=");
        if let Some(object) = object {
            self.expression(object, Level::Comma, Around::default());
        }
    }

    fn head_of_loop(&mut self, statement: StmtId) {
        match self.file.hir[statement].kind {
            StmtKind::Var(_) => self.declarations(statement, true),
            StmtKind::Expr(expression) => {
                let around = Around::forbidding_in(true);
                self.expression(expression, Level::Lowest, around);
            }
            StmtKind::Empty => {}
            _ => self.gaps += 1,
        }
    }

    fn find_else(&self, statement: StmtId) -> Option<StmtId> {
        let hir = self.file.hir;
        let StmtKind::If { yes, no, .. } = hir[statement].kind else {
            return None;
        };
        let no = no.some()?;
        let is_empty = match hir[no].kind {
            StmtKind::Block(statements) => statements.is_empty(),
            StmtKind::Empty => true,
            _ => false,
        };
        let is_printed = !is_empty && !self.is_left_out(hir[yes].loc.end, hir[no].loc.end);
        is_printed.then_some(no)
    }

    fn needs_braces_before_else(&self, statement: StmtId) -> bool {
        let hir = self.file.hir;
        let mut statement = statement;
        loop {
            statement = match hir[statement].kind {
                StmtKind::If { .. } => match self.find_else(statement) {
                    Some(no) => no,
                    None => return true,
                },
                StmtKind::For { body, .. }
                | StmtKind::ForIn { body, .. }
                | StmtKind::ForOf { body, .. }
                | StmtKind::While { body, .. }
                | StmtKind::With { body, .. }
                | StmtKind::Labeled { body, .. } => body,
                _ => return false,
            };
        }
    }

    fn condition(&mut self, statement: StmtId) {
        let hir = self.file.hir;
        let StmtKind::If { test, yes, no } = hir[statement].kind else {
            unreachable!("the caller has found an if statement");
        };
        self.head(b"if", test);
        let otherwise = self.find_else(statement);
        if let (None, Some(left_out)) = (otherwise, no.some()) {
            self.skip_replaced_texts(hir[yes].loc.end, hir[left_out].loc.end);
        }
        let rest = self.find_rest_of_dead_branch(yes);
        match hir[yes].kind {
            StmtKind::Block(statements) => match rest {
                Some(rest) => self.dead_branch_block(rest),
                None => self.block(statements),
            },
            _ if let Some(rest) = rest => self.dead_branch_statement(rest),
            _ if self.needs_braces_before_else(yes) => {
                let range = (hir[yes].start, hir[yes].loc.end);
                self.whole.put_in_braces.push(range);
                self.text.push(b'{');
                self.body(yes);
                self.closing_brace();
            }
            _ => self.body(yes),
        }
        let Some(otherwise) = otherwise else {
            return;
        };
        self.word(b"else");
        self.branch(otherwise);
    }

    fn branch(&mut self, branch: StmtId) {
        let rest = self.find_rest_of_dead_branch(branch);
        match self.file.hir[branch].kind {
            StmtKind::Block(_) if let Some(rest) = rest => self.dead_branch_block(rest),
            _ if let Some(rest) = rest => self.dead_branch_statement(rest),
            _ => self.body(branch),
        }
    }

    fn dead_branch_block(&mut self, rest: &[u8]) {
        self.text.push(b'{');
        if !rest.is_empty() {
            self.dead_branch_statement(rest);
        }
        self.closing_brace();
    }

    fn dead_branch_statement(&mut self, rest: &[u8]) {
        if rest.is_empty() {
            return self.text.push(b';');
        }
        self.print(rest);
        if self.text.last() == Some(&b';') {
            self.text.pop();
        }
        self.end_of_statement();
    }

    fn cases(&mut self, statement: StmtId) {
        let hir = self.file.hir;
        let StmtKind::Switch { expr, cases } = hir[statement].kind else {
            unreachable!("the caller has found a switch statement");
        };
        self.head(b"switch", expr);
        self.text.push(b'{');
        for case in cases.iter() {
            let case = hir[case];
            match case.test.some() {
                Some(test) => {
                    self.word(b"case");
                    self.expression(test, Level::LogicalAnd, Around::default());
                }
                None => self.word(b"default"),
            }
            self.text.push(b':');
            let mut printed = hir.ids(case.body);
            let first = printed.find(|&it| self.is_printed_statement(it));
            let has_one = !printed.any(|it| self.is_printed_statement(it));
            match first.map(|first| hir[first].kind) {
                Some(StmtKind::Block(statements)) if has_one => self.block(statements),
                _ => {
                    let is_sloppy_function = |it| {
                        self.find_block_function(it)
                            .is_some_and(|it| !hir[it].is_strict())
                    };
                    if hir.ids(case.body).any(is_sloppy_function) {
                        self.gaps += 1;
                    }
                    self.statements(case.body, StatementList::Case);
                }
            }
        }
        self.closing_brace();
    }

    fn jump(&mut self, word: &[u8], label: Atom) {
        self.word(word);
        if label != Atom::NONE {
            self.name(label);
        }
        self.end_of_statement();
    }

    pub(super) fn statement(&mut self, statement: StmtId) {
        let hir = self.file.hir;
        let written = hir[statement];
        if let Some(text) = self.find_replaced_text(written.start, written.loc.end) {
            // A statement that the bundler leaves out.
            if text != b";" {
                self.gaps += 1;
            }
            return;
        }
        if let StmtKind::Expr(expression) = written.kind
            && self.does_nothing(expression)
        {
            self.leave_out(expression);
            return self.skip_replaced_texts(written.start, written.loc.end);
        }
        match written.kind {
            StmtKind::Empty => self.text.push(b';'),
            StmtKind::Debugger => {
                self.word(b"debugger");
                self.end_of_statement();
            }
            StmtKind::Expr(expression) => {
                self.start_of_statement = self.text.len();
                self.unused_expression(expression, Level::Lowest);
                self.end_of_statement();
            }
            StmtKind::Directive { expr, raw } => {
                let literal = hir.skip_type_assertions(expr);
                let is_plain = matches!(hir[literal].kind, ExprKind::String(text) if text == raw);
                match is_plain {
                    true => self.lowest(literal),
                    // With an escape, it is not the directive that it would be without.
                    false => {
                        let written = hir[literal].pos as usize..hir[literal].end as usize;
                        self.text.extend_from_slice(&hir.text[written]);
                    }
                }
                self.end_of_statement();
            }
            StmtKind::Var(_) => {
                self.declarations(statement, false);
                self.end_of_statement();
            }
            StmtKind::Fn(function) => self.function(function, true, Around::default()),
            StmtKind::Class(class) => self.class(class, Some(written.loc.end)),
            StmtKind::Return(value) => {
                self.word(b"return");
                if value.is_some()
                    && (self.whole.is_in_async_generator || !self.is_undefined(value))
                {
                    self.lowest(value);
                }
                self.end_of_statement();
            }
            StmtKind::If { .. } => self.condition(statement),
            StmtKind::For {
                init,
                test,
                update,
                body,
            } => {
                self.word(b"for(");
                if init.is_some() {
                    self.head_of_loop(init);
                }
                self.text.push(b';');
                if test.is_some() {
                    let test = self.simplify_test(test);
                    let constant = self.constant_of(test);
                    let is_empty = |text: Atom| self.file.queries.atom_bytes(text).is_empty();
                    if constant.and_then(|it| is_truthy(it, is_empty)) != Some(true) {
                        self.lowest(test);
                    }
                }
                self.text.push(b';');
                if update.is_some() {
                    self.lowest(update);
                }
                self.text.push(b')');
                self.body(body);
            }
            StmtKind::ForIn { left, expr, body } => {
                self.word(b"for(");
                self.head_of_loop(left);
                self.word(b"in");
                self.lowest(expr);
                self.text.push(b')');
                self.body(body);
            }
            StmtKind::ForOf {
                left,
                expr,
                body,
                is_await,
            } => {
                self.word(if is_await { b"for await(" } else { b"for(" });
                let start = self.text.len();
                self.head_of_loop(left);
                // `for (async of` begins an arrow function.
                if !is_await && self.text[start..] == *b"async" {
                    self.text.insert(start, b'(');
                    self.text.push(b')');
                }
                self.word(b"of");
                self.expression(expr, Level::Comma, Around::default());
                self.text.push(b')');
                self.body(body);
            }
            StmtKind::While { test, body } => {
                self.test(b"while", test);
                self.body(body);
            }
            StmtKind::With { object, body } => {
                self.head(b"with", object);
                self.body(body);
            }
            StmtKind::DoWhile { body, test } => {
                self.word(b"do");
                self.body(body);
                self.test(b"while", test);
                self.end_of_statement();
            }
            StmtKind::Block(statements) => self.block(statements),
            StmtKind::Switch { .. } => self.cases(statement),
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } => {
                self.word(b"try");
                self.block_of_statement(block);
                if handler.is_some() {
                    self.word(b"catch");
                    if param.is_some() {
                        self.text.push(b'(');
                        self.pattern(hir[param].pat);
                        self.text.push(b')');
                    }
                    self.block_of_statement(handler);
                }
                if finalizer.is_some() {
                    self.word(b"finally");
                    self.block_of_statement(finalizer);
                }
            }
            StmtKind::Throw(value) => {
                self.word(b"throw");
                self.lowest(value);
                self.end_of_statement();
            }
            StmtKind::Break(label) => self.jump(b"break", label),
            StmtKind::Continue(label) => self.jump(b"continue", label),
            StmtKind::Labeled { label, body } => {
                self.name(label);
                self.text.push(b':');
                // A dropped body that is no block and has no `;` is replaced whole: `DEV: if (a) { var b }`
                // is `DEV: var b;`. The others are emptied like the dead branch of an `if`.
                match self.peek_replaced_text(hir[body].start, hir[body].loc.end) {
                    Some(rest) => {
                        self.skip_replaced_texts(hir[body].start, hir[body].loc.end);
                        self.dead_branch_statement(rest.strip_suffix(b";").unwrap_or(rest))
                    }
                    None => self.branch(body),
                }
            }
            StmtKind::ExportDefault(value) | StmtKind::ExportAssign(value) => {
                self.expression(value, Level::Comma, Around::default());
            }
            StmtKind::Interface(_)
            | StmtKind::TypeAlias(_)
            | StmtKind::Enum(_)
            | StmtKind::Module(_)
            | StmtKind::Import(_)
            | StmtKind::ImportEquals(_)
            | StmtKind::ExportNamed(_)
            | StmtKind::ExportStar { .. }
            | StmtKind::ExportAsNamespace(_) => self.gaps += 1,
        }
    }

    fn method_modifiers(&mut self, flags: Flags) {
        let (is_async, is_generator) = (
            flags.contains(Flags::ASYNC),
            flags.contains(Flags::GENERATOR),
        );
        if is_async {
            self.word(b"async");
        }
        if is_generator {
            self.text.push(b'*');
        }
    }

    fn body_of_function(&mut self, function: FnId, statements: IdList<StmtId>) {
        let is_async_generator = self.file.hir[function]
            .flags
            .contains(Flags::ASYNC | Flags::GENERATOR);
        let around = core::mem::replace(&mut self.whole.is_in_async_generator, is_async_generator);
        self.braces(statements, StatementList::FunctionBody);
        self.whole.is_in_async_generator = around;
    }

    fn parameters_and_block(&mut self, function: FnId) {
        let written = self.file.hir[function];
        self.parameters(function);
        match written.body {
            FnBody::Block(statements) => self.body_of_function(function, statements),
            FnBody::Expr(_) | FnBody::None => self.gaps += 1,
        }
    }

    fn function(&mut self, function: FnId, has_name: bool, around_arrow_body: Around) {
        let written = self.file.hir[function];
        let open = self.open_function(written.text_start);
        if written.flags.contains(Flags::ASYNC) {
            self.word(b"async");
        }
        match (written.kind, written.body) {
            (FnKind::Arrow, FnBody::Expr(body)) if self.is_undefined(body) => {
                self.parameters(function);
                self.few_characters(b"=>{");
                self.word(b"return");
                self.end_of_statement();
                self.closing_brace();
            }
            (FnKind::Arrow, FnBody::Expr(body)) => {
                self.parameters(function);
                self.few_characters(b"=>");
                self.start_of_arrow_body = self.text.len();
                self.expression(body, Level::Comma, around_arrow_body);
            }
            (FnKind::Arrow, FnBody::Block(statements)) => {
                self.parameters(function);
                self.few_characters(b"=>");
                self.body_of_function(function, statements);
            }
            _ => {
                self.word(b"function");
                if written.flags.contains(Flags::GENERATOR) {
                    self.text.push(b'*');
                }
                if has_name && written.name != Atom::NONE {
                    self.name(written.name);
                }
                self.parameters_and_block(function);
            }
        }
        self.close_function(open, self.file.find_end_of_function(function));
    }

    fn property_key(&mut self, key: PropKey, name_kind: NameKind) {
        match key {
            PropKey::Name(name) => {
                let name = self.file.queries.atom_bytes(name);
                if name_kind == NameKind::NumericLiteral {
                    self.space_before_name();
                }
                self.key(name, name_kind);
            }
            PropKey::Computed(key) => {
                self.text.push(b'[');
                self.expression(key, Level::Comma, Around::default());
                self.text.push(b']');
            }
            PropKey::Private(_) | PropKey::None => self.gaps += 1,
        }
    }

    fn member_key(&mut self, member: MemberId) {
        let hir = self.file.hir;
        let (key, name_kind) = hir.key_of(hir.node(member));
        let PropKey::Private(_) = key else {
            return self.property_key(key, name_kind);
        };
        let Some(((start, end), written)) = self.file.find_private_name_in_text(member) else {
            self.gaps += 1;
            return;
        };
        match self.find_replaced_text(start, end) {
            Some(replaced) => append_printed_name(replaced, &mut self.text),
            None => append_printed_name(&written, &mut self.text),
        }
    }

    fn is_printed_member(&self, member: MemberId) -> bool {
        let hir = self.file.hir;
        let member = hir[member];
        let is_type = member.flags.intersects(Flags::AMBIENT | Flags::ABSTRACT);
        match member.kind {
            MemberKind::Property => !is_type,
            MemberKind::Method
            | MemberKind::Getter
            | MemberKind::Setter
            | MemberKind::Constructor => !is_type && !matches!(hir[member.func].body, FnBody::None),
            MemberKind::StaticBlock => true,
            MemberKind::CallSignature
            | MemberKind::ConstructSignature
            | MemberKind::IndexSignature => false,
        }
    }

    fn member(&mut self, id: MemberId) {
        let hir = self.file.hir;
        let member = hir[id];
        if member.kind == MemberKind::StaticBlock {
            let open = self.open_function(hir[member.func].text_start);
            self.word(b"static");
            match hir[member.func].body {
                FnBody::Block(statements) => self.braces(statements, StatementList::FunctionBody),
                FnBody::Expr(_) | FnBody::None => self.gaps += 1,
            }
            self.close_function(open, self.file.find_end_of_function(member.func));
            return;
        }
        if member.flags.contains(Flags::STATIC) {
            self.word(b"static");
        }
        if member.kind == MemberKind::Property {
            if member.flags.contains(Flags::ACCESSOR) {
                self.word(b"accessor");
            }
            self.member_key(id);
            if member.init.is_some() {
                self.text.push(b'=');
                self.expression(member.init, Level::Comma, Around::default());
            }
            self.end_of_statement();
            return;
        }
        let written = hir[member.func];
        let open = self.open_function(written.text_start);
        match member.kind {
            MemberKind::Getter => self.word(b"get"),
            MemberKind::Setter => self.word(b"set"),
            _ => {}
        }
        self.method_modifiers(written.flags);
        match member.kind {
            MemberKind::Constructor => self.word(b"constructor"),
            _ => self.member_key(id),
        }
        match parameter_properties(hir, member.func).next() {
            Some(_) => self.constructor_with_properties(member.func),
            None => self.parameters_and_block(member.func),
        }
        self.close_function(open, self.file.find_end_of_function(member.func));
    }

    fn property_assignments(&mut self, constructor: FnId) {
        let hir = self.file.hir;
        for parameter in parameter_properties(hir, constructor) {
            let PatKind::Ident(name) = hir[hir[parameter].pat].kind else {
                continue;
            };
            self.word(b"this.");
            self.name(name);
            self.text.push(b'=');
            self.pattern(hir[parameter].pat);
            self.end_of_statement();
        }
    }

    /// The parameters that declare properties, as in `constructor(private name: string) {}`, are stored after the call of `super`.
    fn constructor_with_properties(&mut self, constructor: FnId) {
        let hir = self.file.hir;
        self.parameters(constructor);
        self.text.push(b'{');
        let super_call = find_super_call_statement(hir, constructor).map(|found| found.0);
        if super_call.is_none() {
            self.property_assignments(constructor);
        }
        let FnBody::Block(statements) = hir[constructor].body else {
            unreachable!("a constructor of a class has a body");
        };
        for statement in hir.ids(statements) {
            if self.is_printed_statement(statement) {
                self.statement(statement);
            }
            if super_call == Some(statement) {
                self.property_assignments(constructor);
            }
        }
        self.closing_brace();
    }

    fn class(&mut self, class: ClassId, end: Option<u32>) {
        let hir = self.file.hir;
        let written = hir[class];
        let open = self.open_function(written.text_start);
        self.word(b"class");
        if written.name != Atom::NONE {
            self.name(written.name);
        }
        if written.extends.is_some() {
            self.word(b"extends");
            self.expression(written.extends, Level::Postfix, Around::default());
        }
        self.text.push(b'{');
        let constructor = find_runtime_constructor(hir, class).map(|member| hir[member].func);
        for parameter in constructor
            .into_iter()
            .flat_map(|it| parameter_properties(hir, it))
        {
            if let PatKind::Ident(name) = hir[hir[parameter].pat].kind {
                self.name(name);
                self.end_of_statement();
            }
        }
        for member in written.members.iter() {
            if self.is_printed_member(member) {
                self.member(member);
            }
        }
        self.closing_brace();
        self.close_function(open, end);
    }

    pub(super) fn comma_between(&mut self, index: usize) {
        if index > 0 {
            self.text.push(b',');
        }
    }

    fn array(&mut self, items: IdList<ExprId>) {
        let hir = self.file.hir;
        self.text.push(b'[');
        for (index, item) in hir.ids(items).enumerate() {
            self.comma_between(index);
            self.expression(item, Level::Comma, Around::default());
            if index + 1 == items.len() && matches!(hir[item].kind, ExprKind::Missing) {
                self.text.push(b',');
            }
        }
        self.text.push(b']');
    }

    fn method(&mut self, property: PropId) {
        let hir = self.file.hir;
        let property = hir[property];
        let ExprKind::Fn(function) = hir[property.value].kind else {
            self.gaps += 1;
            return;
        };
        let written = hir[function];
        let open = self.open_function(written.text_start);
        match property.kind {
            PropKind::Getter => self.word(b"get"),
            PropKind::Setter => self.word(b"set"),
            _ => {}
        }
        self.method_modifiers(written.flags);
        self.property_key(property.key, property.name_kind);
        self.parameters_and_block(function);
        self.close_function(open, self.file.find_end_of_function(function));
    }

    fn object(&mut self, properties: impl Iterator<Item = PropId>) {
        let hir = self.file.hir;
        self.text.push(b'{');
        for (index, property) in properties.enumerate() {
            self.comma_between(index);
            match hir[property].kind {
                PropKind::Method | PropKind::Getter | PropKind::Setter => self.method(property),
                PropKind::Init | PropKind::Shorthand | PropKind::Spread => self.property(property),
            }
        }
        self.text.push(b'}');
    }

    /// `text` is made to stand among the written parentheses and spaces, which are not printed.
    fn replaced_expression(&mut self, text: &[u8], level: Level) {
        let wraps = match text.first() {
            Some(b'{') => self.brace_would_open_block(),
            Some(b'-') => level >= Level::Prefix,
            _ => false,
        };
        if wraps {
            self.text.push(b'(');
        }
        self.space_before_name();
        if text.starts_with(b"-") && self.text.ends_with(b"-") {
            self.text.push(b' ');
        }
        self.text.extend_from_slice(text);
        if text.iter().all(u8::is_ascii_digit) {
            self.end_of_number = self.text.len();
        }
        if wraps {
            self.text.push(b')');
        }
    }

    /// Returns false if the expression is printed as in a quoted text.
    pub(super) fn expression_of_function(
        &mut self,
        expression: ExprId,
        level: Level,
        around: Around,
    ) -> bool {
        let hir = self.file.hir;
        let (start, end) = (hir[expression].pos, hir[expression].end);
        if let Some(&value) = self.whole.enum_member_values.get(&expression) {
            self.skip_replaced_texts_of(expression);
            self.constant(value, level);
            return true;
        }
        if let Some(text) = self.find_replaced_text(start, end) {
            self.replaced_expression(text, level);
            return true;
        }
        let wraps = match hir[expression].kind {
            ExprKind::Fn(function) if hir[function].kind == FnKind::Arrow => level >= Level::Assign,
            ExprKind::Fn(_) | ExprKind::Class(_) => self.text.len() == self.start_of_statement,
            ExprKind::Object(_) => self.brace_would_open_block(),
            ExprKind::Array(_) => false,
            ExprKind::Jsx(_) => level >= Level::Postfix,
            ExprKind::ImportCall { args, phase } => {
                self.word(match phase {
                    ImportPhase::Evaluation => b"import(",
                    ImportPhase::Defer => b"import.defer(",
                    ImportPhase::Source => b"import.source(",
                });
                self.list(hir.ids(args));
                self.text.push(b')');
                return true;
            }
            _ => return false,
        };
        if wraps {
            self.text.push(b'(');
        }
        match hir[expression].kind {
            ExprKind::Fn(function) => {
                let around = Around::forbidding_in(around.forbids_in() && !wraps);
                self.function(function, true, around);
            }
            ExprKind::Class(class) => self.class(class, Some(end)),
            ExprKind::Object(properties) => self.object(properties.iter()),
            ExprKind::Array(items) => self.array(items),
            ExprKind::Jsx(jsx) => self.jsx(jsx),
            _ => unreachable!("the other expressions are printed as in a quoted text"),
        }
        if wraps {
            self.text.push(b')');
        }
        true
    }

    pub(super) fn pattern_of_function(&mut self, pattern: PatId) {
        let hir = self.file.hir;
        let written = hir[pattern];
        match written.kind {
            PatKind::Missing => {}
            PatKind::Ident(name) => self.name(name),
            PatKind::Array(elements) => {
                self.text.push(b'[');
                for (index, element) in elements.iter().enumerate() {
                    let element = hir[element];
                    self.comma_between(index);
                    if element.is_rest {
                        self.few_characters(b"...");
                    }
                    self.pattern_of_function(element.pat);
                    self.default_of_pattern(element.default);
                    let is_hole = matches!(hir[element.pat].kind, PatKind::Missing);
                    if index + 1 == elements.len() && is_hole {
                        self.text.push(b',');
                    }
                }
                self.text.push(b']');
            }
            PatKind::Object(properties) => {
                self.text.push(b'{');
                for (index, property) in properties.iter().enumerate() {
                    let property = hir[property];
                    self.comma_between(index);
                    if property.is_rest {
                        self.few_characters(b"...");
                    } else {
                        let value = hir[property.value].kind;
                        let kind = self.name_kind_in_pattern(property.key, property.name_kind);
                        let is_shorthand = kind == NameKind::Identifier
                            && matches!((property.key, value), (PropKey::Name(key), PatKind::Ident(name)) if key == name);
                        if !is_shorthand {
                            self.property_key(property.key, kind);
                            self.text.push(b':');
                        }
                    }
                    self.pattern_of_function(property.value);
                    self.default_of_pattern(property.default);
                }
                self.text.push(b'}');
            }
        }
    }
}

impl FileLowering<'_, '_, '_, '_> {
    /// `starts` and `replaced` are sorted by where they are in the file.
    pub(in crate::lower) fn print_functions(
        &self,
        starts: &[u32],
        replaced: &[&ReplacedText],
        enum_member_values: FxHashMap<ExprId, Constant>,
    ) -> PrintedFunctions {
        let hir = self.hir;
        let mut printer = Printer::of_functions(self);
        printer.whole.replaced = replaced;
        printer.whole.enum_member_values = enum_member_values;
        for statement in hir.ids(hir.body) {
            let range = hir[statement];
            let next = starts.partition_point(|&start| start < range.start);
            if starts.get(next).is_none_or(|&start| start >= range.loc.end) {
                continue;
            }
            let (length, printed) = (printer.text.len(), printer.whole.printed.len());
            printer.statement(statement);
            if printer.whole.printed.len() == printed {
                printer.text.truncate(length);
                printer.whole.end_of_statement = 0;
            }
        }
        let whole = printer.whole;
        let mut functions = whole.printed;
        functions.sort_by_number(|function| function.start_in_file);
        PrintedFunctions {
            text: printer.text,
            functions,
            left_out: whole.left_out,
            put_in_braces: whole.put_in_braces,
        }
    }
}
