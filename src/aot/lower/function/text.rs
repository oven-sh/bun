use bun_core::strings;
use bun_sema::atom::number_to_string;
use bun_sema::bind::Parent;
use bun_sema::check::spans::skip_trivia_back;
use bun_sema::erasure::{
    PackedTypeRanges, ReplacedText, TypeRanges, find_type_ranges_beside_what_is_laid,
};
use bun_sema::fold::{Constant, Decision};
use bun_sema::hir::{
    BinOp, ExprId, ExprKind, File, FnBody, FnId, PropKind, Stmt, StmtId, StmtKind, end_of_expr,
    find_transpiled_mark, start_of,
};
use bun_sema::module_format::list_this_of_file;
use bun_sort::SortByNumber;
use rustc_hash::{FxHashMap, FxHashSet};

use super::text_of_heads::{find_parentheses_left_by_types, find_text_of_heads};
use super::text_of_jsx::find_text_written_for_jsx;
use super::text_read_back::{
    ChangesOfText, FunctionsToReadBack, find_difference_in_kept_texts,
    find_difference_in_printed_functions,
};
use super::text_replaced_by_bundling::find_text_replaced_by_bundling;
use crate::diagnostic_codes::Code;
use crate::diagnostics::Span;
use crate::ir::FunctionKey;
use crate::ir::generated::{ModuleKind, SourceRange};
use crate::load::SourceKind;
use crate::lower::FileLowering;
use crate::lower::quoted_source::PrintedFunctions;

impl FileLowering<'_, '_, '_, '_> {
    fn is_left_out_of_text(&self, expression: ExprId) -> bool {
        let may_be_left_out = !matches!(
            self.hir[expression].kind,
            ExprKind::Call(_) | ExprKind::Assign { .. } | ExprKind::Await(_) | ExprKind::New(_)
        );
        may_be_left_out && self.reads_only_what_bun_run_leaves_out(expression, true)
    }

    fn find_operands_left_out(&self, list: ExprId) -> Vec<(u32, u32)> {
        let hir = self.hir;
        let decisions = self.decisions();
        let mut found = Vec::new();
        let mut waiting = vec![list];
        while let Some(operand) = waiting.pop() {
            if let ExprKind::Binary {
                op: BinOp::Comma,
                left,
                right,
            } = hir[operand].kind
            {
                waiting.extend([left, right]);
                continue;
            }
            let is_written_in_place = matches!(
                decisions.decision(operand),
                Decision::Constant(_) | Decision::Data(_)
            );
            if !is_written_in_place && self.is_left_out_of_text(operand) {
                found.push((hir[operand].pos, hir[operand].end));
            }
        }
        found
    }

    pub(in crate::lower) fn finish_function_sources(&mut self) -> PackedTypeRanges {
        let hir = self.hir;
        let atoms = &self.queries.files().atoms;
        let is_of_program = self.inputs.sources.kind(self.file) == SourceKind::Program;
        let stands_as_written = is_of_program && find_transpiled_mark(&hir.text).is_some();
        let written = self.values_written_in_place.take();
        let minifies = self.inputs.options.minifies_whitespace;
        let values = written.iter().copied().filter(|_| minifies).collect();
        let written = written.into_iter().filter(|_| !stands_as_written);
        let mut values_first_in_text = Vec::new();
        let replaced = written.filter_map(|(expression, value)| {
            let (start, end) = (hir[expression].pos, hir[expression].end);
            if start >= end || end as usize > hir.text.len() {
                return None;
            }
            let text = match value {
                Constant::Number(number) => {
                    print_number(number, hir.text.get(end as usize) == Some(&b'.'))
                }
                Constant::String(text) => print_string(atoms.bytes(text)),
                _ => return None,
            };
            if let Some(&first @ (b'(' | b'"')) = text.first() {
                values_first_in_text.push((expression, first));
            }
            Some(ReplacedText {
                start,
                end,
                text: text.into_boxed_slice(),
            })
        });
        let mut replaced: Vec<ReplacedText> = replaced.collect();
        replaced.append(&mut self.find_private_names_in_text());
        let has_enum_in_function = !self.enums_written_as_code.is_empty();
        replaced.append(&mut self.enums_written_as_code);
        let written_by_loader = hir.texts_written_by_loader.iter();
        replaced.extend(written_by_loader.map(|written| ReplacedText {
            start: written.start,
            end: written.end,
            text: atoms.bytes(written.text).into(),
        }));
        if has_enum_in_function || !hir.modules.is_empty() {
            self.add_names_of_containers(&mut replaced);
        }
        let (jsx_mode, jsx) = (self.compiled.jsx_mode, self.compiled.jsx);
        let mut written_for_jsx = find_text_written_for_jsx(hir, atoms, jsx_mode, jsx);
        let stretches_of_jsx = written_for_jsx.iter().map(|part| (part.start, part.end));
        let stretches_of_jsx: Vec<(u32, u32)> = stretches_of_jsx.collect();
        replaced.append(&mut written_for_jsx);
        let decorators = hir.decorators.iter().filter(|_| hir.legacy_decorators);
        let decorators = decorators.map(|&(_, decorator)| {
            let name = start_of(hir, decorator) as usize;
            let sign = skip_trivia_back(&hir.text, name) as u32 - 1;
            (sign, end_of_expr(hir, decorator))
        });
        let mut not_evaluated: Vec<(u32, u32)> = decorators.collect();
        let mut left_out: Vec<(u32, u32)> = Vec::new();
        replaced.extend(not_evaluated.iter().map(|&(start, end)| ReplacedText {
            start,
            end,
            text: Box::default(),
        }));
        let statements = hir.stmts.iter().enumerate();
        for (index, statement) in statements.filter(|_| !stands_as_written) {
            let StmtKind::Expr(expression) = statement.kind else {
                continue;
            };
            let is_left_out = self.is_left_out_of_text(expression);
            let is_list = matches!(
                hir[expression].kind,
                ExprKind::Binary {
                    op: BinOp::Comma,
                    ..
                }
            );
            if !is_left_out && !is_list {
                continue;
            }
            let id = StmtId(index as u32);
            let above = match self.bound.parent_of_stmt(id) {
                Parent::Stmt(above) => hir[above].kind,
                _ => StmtKind::Empty,
            };
            let is_head_of_loop = match above {
                StmtKind::For { init: head, .. }
                | StmtKind::ForIn { left: head, .. }
                | StmtKind::ForOf { left: head, .. } => head == id,
                _ => false,
            };
            if is_head_of_loop {
                continue;
            }
            if !is_left_out {
                let operands = self.find_operands_left_out(expression);
                replaced.extend(operands.iter().map(|&(start, end)| ReplacedText {
                    start,
                    end,
                    text: match follows_keyword(hir, start) {
                        true => Box::new(*b" 0"),
                        false => Box::new(*b"0"),
                    },
                }));
                left_out.extend(&operands);
                not_evaluated.extend(operands);
                continue;
            }
            let Some(SourceRange { start, end }) = text_range_of_statement(hir, id) else {
                continue;
            };
            left_out.push((start, end));
            not_evaluated.push((start, end));
            let in_front = match self.bound.parent_of_stmt(id) {
                Parent::FnBody(function) => match hir[function].body {
                    FnBody::Block(statements) => hir
                        .ids(statements)
                        .take_while(|&it| it != id)
                        .filter(|&it| !hir.is_erased_statement(it))
                        .last(),
                    _ => None,
                },
                _ => None,
            };
            let ends_directive = in_front.is_some_and(|it| {
                matches!(hir[it].kind, StmtKind::Directive { .. })
                    && last_byte_of_statement(hir, it) != Some(b';')
            });
            replaced.push(ReplacedText {
                start,
                end,
                // The first `;` only ends a directive that has none.
                text: match ends_directive {
                    true => Box::new(*b";;"),
                    false => Box::new(*b";"),
                },
            });
        }
        let this_of_file: &[u8] = match self.inputs.modules.kind(self.file) {
            _ if self.compiled.analysis.has_esm_syntax => b"null",
            ModuleKind::CommonJs => b"exports",
            _ => b"undefined",
        };
        let written_as_this = list_this_of_file(hir).into_iter();
        let written_as_this = written_as_this.filter(|_| !stands_as_written);
        replaced.extend(written_as_this.map(|this| ReplacedText {
            start: hir[this].pos,
            end: hir[this].end,
            text: this_of_file.into(),
        }));
        let decisions = self.decisions();
        values_first_in_text.sort_numbers();
        values_first_in_text.dedup();
        if !stands_as_written {
            replaced.append(&mut find_text_replaced_by_bundling(
                hir,
                self.bound,
                decisions,
                atoms,
                values_first_in_text,
                self.counts_executions(),
            ));
        }
        remove_parts_inside(&mut replaced, left_out);
        let written_end = hir.written_text_end();
        replaced.retain(|it| it.start <= written_end);
        let reparses = self.inputs.options.reparses_function_sources;
        let printed = match is_of_program && !stands_as_written && minifies {
            true => self.print_functions_of_file(&replaced, &stretches_of_jsx, values),
            false => None,
        };
        let mut to_read_back = FunctionsToReadBack::default();
        if let Some(printed) = printed {
            let functions = self.use_printed_functions(&printed);
            if !reparses {
                return PackedTypeRanges::of_text(printed.text);
            }
            to_read_back = FunctionsToReadBack {
                jsx: stretches_of_jsx.clone(),
                text_replaced: replaced.iter().flat_map(|it| &*it.text).copied().collect(),
                functions,
                printed: Some(printed),
            };
        }
        let folded = decisions.as_folded_by_bun_run();
        let is_printed_by_bun = is_of_program && !stands_as_written;
        let lays_heads = self.inputs.options.embeds_function_source && is_printed_by_bun;
        let mut changes = None;
        let ranges = find_type_ranges_beside_what_is_laid(hir, replaced, |types, replaced| {
            if lays_heads {
                if !hir.is_js {
                    let mut parentheses = find_parentheses_left_by_types(hir, replaced);
                    replaced.append(&mut parentheses);
                }
                let mut heads = find_text_of_heads(hir, types, replaced);
                replaced.append(&mut heads);
                replaced.retain(|it| it.start <= written_end);
            }
            changes = reparses
                .then(|| ChangesOfText::new(hir, &folded, replaced))
                .map(|changes| changes.written_anew_at(stretches_of_jsx))
                .map(|changes| changes.not_evaluated_by_text_at(not_evaluated));
        });
        if let Some(changes) = changes.take_if(|_| to_read_back.printed.is_some()) {
            self.read_back_printed_functions(&ranges, &to_read_back, changes);
        }
        if let Some(printed) = to_read_back.printed {
            return PackedTypeRanges::of_text(printed.text);
        }
        if !ranges.is_empty() || reparses {
            let mut texts = Vec::new();
            let ends = EndsOfTexts::new(hir);
            let embeds_sources = self.inputs.options.embeds_function_source;
            let written_by_loader = hir.functions_written_by_loader.iter();
            let written_by_loader: FxHashMap<FnId, SourceRange> = written_by_loader
                .filter(|_| embeds_sources)
                .map(|written| {
                    let text = hir.texts_written_by_loader[written.text as usize];
                    let start = match text.start < text.end {
                        true => ranges.map_start(text.start),
                        false => ranges.map_end(text.end) - atoms.bytes(text.text).len() as u32,
                    };
                    let range = SourceRange {
                        start: start + written.start_in_text,
                        end: start + written.end_in_text,
                    };
                    (written.function, range)
                })
                .collect();
            self.fragment.map_function_source_ranges(|key, text| {
                if let FunctionKey::Source(source) = key
                    && let Some(&written) = written_by_loader.get(&source.function)
                {
                    return written;
                }
                texts.push((text.start, text.end));
                SourceRange {
                    start: ranges.map_start(text.start),
                    end: ends.map(&ranges, text.start, text.end),
                }
            });
            if let Some(changes) = changes {
                self.reparse_function_sources(&ranges, texts, changes);
            }
        }
        ranges.pack()
    }

    /// Returns where each function was written and is printed.
    fn use_printed_functions(
        &mut self,
        printed: &PrintedFunctions,
    ) -> Vec<(SourceRange, SourceRange)> {
        let mut functions = Vec::new();
        self.fragment.map_function_source_ranges(|_, text| {
            let Some(found) = printed.find(text) else {
                return SourceRange { start: 0, end: 0 };
            };
            functions.push((text, found));
            found
        });
        functions
    }

    /// Returns `None` if a function of the file keeps its text as written. Then all of them do, so that no text is kept twice.
    fn print_functions_of_file(
        &mut self,
        replaced: &[ReplacedText],
        stretches_of_jsx: &[(u32, u32)],
        enum_member_values: FxHashMap<ExprId, Constant>,
    ) -> Option<PrintedFunctions> {
        let hir = self.hir;
        let options = &self.inputs.options;
        let is_printed = options.embeds_function_source
            && hir.decorators.is_empty()
            && hir.copied_factories.is_empty()
            && hir.known_evaluations.is_empty()
            && hir.texts_written_by_loader.is_empty()
            && hir.functions_written_by_loader.is_empty();
        if !is_printed {
            return None;
        }
        let mut texts = Vec::new();
        self.fragment.map_function_source_ranges(|_, text| {
            if text.start < text.end {
                texts.push(text);
            }
            text
        });
        if texts.is_empty() {
            return None;
        }
        let mut starts: Vec<u32> = texts.iter().map(|text| text.start).collect();
        starts.sort_numbers();
        let of_jsx: FxHashSet<(u32, u32)> = stretches_of_jsx.iter().copied().collect();
        let is_printed_anyway = |part: &ReplacedText| {
            let is_punctuation =
                part.start == part.end && matches!(&*part.text, b";" | b";;" | b"(" | b")" | b" ");
            is_punctuation || of_jsx.contains(&(part.start, part.end))
        };
        let mut replaced: Vec<&ReplacedText> = (replaced.iter())
            .filter(|part| !is_printed_anyway(part))
            .collect();
        replaced.sort_by_number(|part| (part.start, part.end));
        let printed = self.print_functions(&starts, &replaced, enum_member_values);
        let are_all_printed = texts.iter().all(|&text| printed.find(text).is_some());
        are_all_printed.then_some(printed)
    }

    fn read_back_printed_functions(
        &mut self,
        ranges: &TypeRanges,
        printed: &FunctionsToReadBack,
        changes: ChangesOfText,
    ) {
        let atoms = &self.queries.files().atoms;
        let path = self.inputs.sources.diagnostic_path(self.file);
        let count = &mut self.function_sources_reparsed;
        let difference = find_difference_in_printed_functions(
            self.hir, atoms, ranges, printed, changes, path, count,
        );
        if let Some(difference) = difference {
            let span = Span {
                file: self.file,
                start: difference.start,
                end: difference.end,
            };
            let code = Code::FunctionSourceReparseMismatch;
            self.diagnostics.report(code, span, &[&difference.message]);
        }
    }

    fn reparse_function_sources(
        &mut self,
        ranges: &TypeRanges,
        texts: Vec<(u32, u32)>,
        changes: ChangesOfText,
    ) {
        let atoms = &self.queries.files().atoms;
        let path = self.inputs.sources.diagnostic_path(self.file);
        let count = &mut self.function_sources_reparsed;
        let difference =
            find_difference_in_kept_texts(self.hir, atoms, ranges, texts, changes, path, count);
        if let Some(difference) = difference {
            let span = Span {
                file: self.file,
                start: difference.start,
                end: difference.end,
            };
            let code = Code::FunctionSourceReparseMismatch;
            self.diagnostics.report(code, span, &[&difference.message]);
        }
    }

    fn add_names_of_containers(&self, replaced: &mut Vec<ReplacedText>) {
        let (hir, bound) = (self.hir, self.bound);
        let atoms = &self.queries.files().atoms;
        for (index, expression) in hir.exprs.iter().enumerate() {
            let ExprKind::Ident(name) = expression.kind else {
                continue;
            };
            let identifier = ExprId(index as u32);
            let Some(container) = self.find_member_container(identifier) else {
                continue;
            };
            let (container, name) = (atoms.bytes(bound.symbol(container).name), atoms.bytes(name));
            let is_shorthand = match bound.parent_of_expr(identifier) {
                Parent::Prop(property) => hir[property].kind == PropKind::Shorthand,
                _ => false,
            };
            let text = match is_shorthand {
                true => [name, b": ", container, b".", name].concat(),
                false => [container, b".", name].concat(),
            };
            replaced.push(ReplacedText {
                start: expression.pos,
                end: expression.end,
                text: text.into_boxed_slice(),
            });
        }
    }
}

/// What is written right behind a function is part of its text only if it ends the body of an arrow: `() => (<T>{})`.
pub(super) struct EndsOfTexts {
    starts_of_arrows_without_braces: FxHashSet<u32>,
}

impl EndsOfTexts {
    pub(super) fn new(hir: &File<'_>) -> EndsOfTexts {
        let without_braces = hir
            .fns
            .iter()
            .filter(|it| matches!(it.body, FnBody::Expr(_)));
        EndsOfTexts {
            starts_of_arrows_without_braces: without_braces.map(|it| it.text_start).collect(),
        }
    }

    pub(super) fn map(&self, ranges: &TypeRanges, start: u32, end: u32) -> u32 {
        match self.starts_of_arrows_without_braces.contains(&start) {
            true => ranges.map_end(end),
            false => ranges.map_offset(end),
        }
    }
}

fn remove_parts_inside(replaced: &mut Vec<ReplacedText>, mut left_out: Vec<(u32, u32)>) {
    left_out.sort_by_number(|&(start, end)| (start, u32::MAX - end));
    let mut outermost: Vec<(u32, u32)> = Vec::with_capacity(left_out.len());
    for range in left_out {
        if outermost.last().is_none_or(|last| last.1 < range.1) {
            outermost.push(range);
        }
    }
    replaced.retain(|part| {
        let next = outermost.partition_point(|range| range.0 <= part.start);
        let Some(&(start, end)) = next.checked_sub(1).and_then(|at| outermost.get(at)) else {
            return true;
        };
        let is_written_for_stretch = (part.start, part.end) == (start, end);
        let stands_behind = part.start >= end && *part.text != *b")";
        is_written_for_stretch || stands_behind || part.end > end
    });
}

/// No name can stand right in front of an expression.
pub(super) fn follows_keyword(hir: &File<'_>, start: u32) -> bool {
    let in_front = hir.text.get((start as usize).wrapping_sub(1));
    in_front.is_some_and(u8::is_ascii_lowercase)
}

/// A statement without text has an empty range: what the parser or a loader added. Not told apart: output of the React Compiler that has the range of an expression.
fn text_range_of_statement(hir: &File<'_>, statement: StmtId) -> Option<SourceRange> {
    let Stmt { start, loc, .. } = hir[statement];
    (start < loc.end).then_some(SourceRange {
        start,
        end: loc.end,
    })
}

pub(super) fn last_byte_of_statement(hir: &File<'_>, statement: StmtId) -> Option<u8> {
    let text = text_range_of_statement(hir, statement)?;
    hir.text.get(text.end as usize - 1).copied()
}

/// What is left out of a branch that never runs: the inside of a block, or another statement up to its `;`. The printer of whole functions finds the branch by this range.
pub(in crate::lower) fn inside_of_dead_branch(
    hir: &File<'_>,
    branch: StmtId,
) -> Option<SourceRange> {
    let SourceRange { start, end } = text_range_of_statement(hir, branch)?;
    let (start, end) = match hir[branch].kind {
        StmtKind::Block(_) => (start + 1, end - 1),
        _ if last_byte_of_statement(hir, branch) == Some(b';') => (start, end - 1),
        _ => return None,
    };
    Some(SourceRange { start, end })
}

/// What is left out where the `else` of an `if` never runs and goes: from the end of the other branch to its own end.
pub(in crate::lower) fn else_of_dead_branch(
    hir: &File<'_>,
    yes: StmtId,
    no: StmtId,
) -> Option<SourceRange> {
    let (yes, no) = (
        text_range_of_statement(hir, yes)?,
        text_range_of_statement(hir, no)?,
    );
    (yes.end <= no.start).then_some(SourceRange {
        start: yes.end,
        end: no.end,
    })
}

pub(in crate::lower) fn print_number(number: f64, is_followed_by_dot: bool) -> Vec<u8> {
    if number.is_nan() {
        return b"(0/0)".to_vec();
    }
    let digits = match number.is_finite() {
        true => number_to_string(number.abs()),
        false => b"1/0".to_vec(),
    };
    match (number.is_sign_negative(), number.is_finite()) {
        (true, _) => [&b"(-"[..], &digits, b")"].concat(),
        (false, false) => [&b"("[..], &digits, b")"].concat(),
        (false, true) if is_followed_by_dot => [&digits[..], b" "].concat(),
        (false, true) => digits,
    }
}

pub(in crate::lower) fn print_string(text: &[u8]) -> Vec<u8> {
    let mut printed = vec![b'"'];
    for unit in strings::wtf8_to_utf16(text) {
        match unit {
            0x22 | 0x5C => printed.extend([b'\\', unit as u8]),
            0x20..=0x7E => printed.push(unit as u8),
            _ => printed.extend(format!("\\u{unit:04X}").bytes()),
        }
    }
    printed.push(b'"');
    printed
}

#[cfg(test)]
mod tests {
    use bun_sema::hir::{FileBuilder, IdList, TextRange};
    use bun_sema::session::Session;

    use super::*;

    #[test]
    fn statement_without_text_is_asked_nothing() {
        let text = b";{a;}b";
        let session = Session::new();
        let mut file = FileBuilder::default();
        file.text = text.to_vec().into();
        let (block, other) = (StmtKind::Block(IdList::EMPTY), StmtKind::Debugger);
        let at = |pos: u32, end: u32| TextRange { pos, end };
        let mut add = |kind: StmtKind, start: u32, loc: TextRange| {
            file.add_stmt_node(Stmt { kind, start, loc })
        };
        let written = [
            add(block, 1, at(1, 5)),
            add(other, 2, at(2, 4)),
            add(other, 5, at(5, 6)),
        ];
        // Without text: at the start of the file, right behind a `;`, and as `FileBuilder::stmt` leaves a statement.
        let made = [(0, at(0, 0)), (1, at(1, 1)), (5, TextRange::default())];
        let made = made.map(|(start, loc)| [add(block, start, loc), add(other, start, loc)]);
        let (hir, _) = file.into_arena(session.arena(), &session);
        let pair = |range: Option<SourceRange>| range.map(|range| (range.start, range.end));
        let ask = |statement: StmtId| {
            let last = last_byte_of_statement(&hir, statement);
            (last, pair(inside_of_dead_branch(&hir, statement)))
        };
        let ask_else = |yes: StmtId, no: StmtId| pair(else_of_dead_branch(&hir, yes, no));
        assert_eq!(ask(written[0]), (Some(b'}'), Some((2, 4))));
        assert_eq!(ask(written[1]), (Some(b';'), Some((2, 3))));
        assert_eq!(ask(written[2]), (Some(b'b'), None));
        assert_eq!(ask_else(written[1], written[2]), Some((4, 6)));
        for &statement in made.as_flattened() {
            assert_eq!(ask(statement), (None, None));
            assert_eq!(ask_else(written[1], statement), None);
            assert_eq!(ask_else(statement, written[2]), None);
        }
    }
}
