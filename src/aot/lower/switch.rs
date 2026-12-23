mod dispatch;
mod loops_by_case;
#[cfg(test)]
mod tests;

pub(in crate::lower) use self::loops_by_case::KnownCase;

use bun_sema::atom::Atom;
use bun_sema::bind::SymbolId;
use bun_sema::fold::{Constant, FoldedValue};
use bun_sema::hir::{CaseId, ExprId, ExprKind, Span, StmtId};

use super::condition::TestedField;
use super::control::BreakTargetKind;
use super::counted_places::CountedNode;
use super::{FileLowering, FunctionLowering, scope};
use crate::ir::{BlockId, TypeTable, ValueId};

struct ClauseGroup {
    first: u32,
    end: u32,
    body: BlockId,
}

#[derive(Copy, Clone)]
struct CaseTest {
    expression: ExprId,
    constant: FoldedValue,
    read_off: Option<SymbolId>,
    target: BlockId,
}

#[derive(Copy, Clone)]
struct Subject {
    value: ValueId,
    local: Option<SymbolId>,
    field: Option<TestedField>,
}

impl Subject {
    fn is_narrowed_on_edges(self) -> bool {
        self.local.is_some() || self.field.is_some()
    }
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(in crate::lower) fn lower_switch(
        &mut self,
        statement: StmtId,
        expr: ExprId,
        cases: Span<CaseId>,
    ) {
        let switched_by_kind = self.find_operand_switched_by_kind(expr, cases);
        let subject = match switched_by_kind {
            Some(operand) => {
                let value = self.lower_typeof_operand(operand);
                let local = scope::find_tested_local(self, operand);
                Subject {
                    value,
                    local: local.filter(|&local| self.read_local(local) == value),
                    field: None,
                }
            }
            None => Subject {
                value: self.lower_expression(expr),
                local: scope::find_tested_local(self, expr),
                field: self.find_tested_field(expr),
            },
        };
        let scope = self.enter_own_scope(statement);
        let after = self.create_block();
        self.push_break_target(statement, BreakTargetKind::Switch, after);

        let groups = self.create_clause_groups(cases);
        let hir = self.file.hir;
        let mut tests = Vec::with_capacity(cases.len());
        let mut default_target = after;
        for group in &groups {
            for index in group.first..group.end {
                match hir[cases.at(index as usize)].test.some() {
                    Some(expression) => {
                        let mut constant = find_constant(self.file, expression);
                        let mut read_off = None;
                        if matches!(constant, FoldedValue::Unknown)
                            && let Some((variable, value)) =
                                self.file.find_member_of_enum_that_stays_as_born(expression)
                        {
                            constant = FoldedValue::Constant(value);
                            read_off = Some(variable);
                        }
                        tests.push(CaseTest {
                            expression,
                            constant,
                            read_off,
                            target: group.body,
                        });
                    }
                    None => default_target = group.body,
                }
            }
        }
        let target_of_case = match switched_by_kind {
            Some(_) => None,
            None => self.find_target_of_case(expr, &tests, default_target),
        };
        match switched_by_kind {
            Some(_) => {
                let names = tests.iter().filter_map(|test| match test.constant {
                    FoldedValue::Constant(Constant::String(name)) => Some((name, test.target)),
                    _ => None,
                });
                let names: Vec<(Atom, BlockId)> = names.collect();
                self.jump_by_typeof(subject.value, subject.local, &names, default_target);
            }
            None => match target_of_case {
                Some(target) => self.jump(target),
                None => self.emit_dispatch(subject, &tests, default_target),
            },
        }
        for (index, group) in groups.iter().enumerate() {
            self.continue_in(group.body);
            self.count(CountedNode::Case(cases.at(group.end as usize - 1)));
            if target_of_case.is_none() || !self.builder.is_unreachable() {
                self.lower_statements(hir[cases.at(group.end as usize - 1)].body);
            }
            let next = groups.get(index + 1).map_or(after, |next| next.body);
            self.jump(next);
        }

        self.pop_jump_target();
        self.continue_in(after);
        self.leave_own_scope(scope);
    }

    fn find_operand_switched_by_kind(
        &mut self,
        subject: ExprId,
        cases: Span<CaseId>,
    ) -> Option<ExprId> {
        let operand = self.find_typeof_operand(subject)?;
        let hir = self.file.hir;
        let is_written_text = cases.iter().all(|case| match hir[case].test.some() {
            Some(test) => matches!(
                find_constant(self.file, test),
                FoldedValue::Constant(Constant::String(_))
            ),
            None => true,
        });
        is_written_text.then_some(operand)
    }

    fn create_clause_groups(&mut self, cases: Span<CaseId>) -> Vec<ClauseGroup> {
        let hir = self.file.hir;
        let mut groups = Vec::new();
        let mut first = 0;
        while first < cases.len {
            let mut end = first + 1;
            while end < cases.len
                && hir[cases.at(end as usize - 1)].body.is_empty()
                && !self.file.counts_executions()
            {
                end += 1;
            }
            let body = self.create_block();
            groups.push(ClauseGroup { first, end, body });
            first = end;
        }
        groups
    }
}

fn fits_every_asserted_type(
    file: &mut FileLowering<'_, '_, '_, '_>,
    expression: ExprId,
    constant: Constant,
) -> bool {
    let mut current = expression;
    while let Some(operand) = file.hir.type_assertion_operand(current) {
        if let ExprKind::As { ty, .. } = file.hir[current].kind {
            let asserted = file.assertion_position(ty).ty;
            let fits = match constant {
                Constant::Number(number) => {
                    asserted == TypeTable::NUMBER
                        || (asserted == TypeTable::INT32
                            && f64::from(number as i32).to_bits() == number.to_bits())
                }
                Constant::String(_) => asserted == TypeTable::STRING,
                _ => false,
            };
            if !fits {
                return false;
            }
        }
        current = operand;
    }
    true
}

fn find_constant(file: &mut FileLowering<'_, '_, '_, '_>, expression: ExprId) -> FoldedValue {
    let inner = file.skip_type_syntax(expression);
    let folded = match file.decisions().constant(file.hir, inner) {
        FoldedValue::Unknown => match file.find_enum_member_read(inner) {
            Some(_) if file.find_member_of_loaded_module(inner).is_some() => FoldedValue::Unknown,
            Some(value) => FoldedValue::Constant(value),
            None => FoldedValue::Unknown,
        },
        folded @ (FoldedValue::Constant(_) | FoldedValue::ConstantOutsideDeadZone(_)) => folded,
    };
    match folded {
        FoldedValue::Constant(constant) | FoldedValue::ConstantOutsideDeadZone(constant)
            if !file.passes_every_assertion(expression, constant)
                && !fits_every_asserted_type(file, expression, constant) =>
        {
            FoldedValue::Unknown
        }
        _ => folded,
    }
}
