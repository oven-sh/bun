//! Finds the calls that can give a script its completion value.

use crate::p::P;
use bun_ast::{E, Expr, ExprData, OpCode, Stmt, StmtData};

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    /// Keeps the calls that can give a script its completion value. `stmts` are not visited yet.
    #[cold]
    #[optimize(size)]
    pub(crate) fn keep_last_calls(&mut self, stmts: &[Stmt]) {
        if !self.stack_check.is_safe_to_recurse() {
            return;
        }
        for stmt in stmts.iter().rev() {
            match stmt.data {
                StmtData::SExpr(s) => return self.keep_last_calls_of_expr(s.value),
                StmtData::SBlock(s) => self.keep_last_calls(&s.stmts),
                StmtData::SLabel(s) => self.keep_last_calls(&[s.stmt]),
                StmtData::SFor(s) => self.keep_last_calls(&[s.body]),
                StmtData::SForIn(s) => self.keep_last_calls(&[s.body]),
                StmtData::SForOf(s) => self.keep_last_calls(&[s.body]),
                StmtData::SWhile(s) => self.keep_last_calls(&[s.body]),
                StmtData::SDoWhile(s) => self.keep_last_calls(&[s.body]),
                StmtData::SIf(s) => {
                    self.keep_last_calls(&[s.yes]);
                    self.keep_last_calls(s.no.as_slice());
                }
                StmtData::STry(s) => {
                    self.keep_last_calls(&s.body);
                    if let Some(catch) = &s.catch {
                        self.keep_last_calls(&catch.body);
                    }
                }
                StmtData::SSwitch(s) => {
                    for case in s.cases.iter() {
                        self.keep_last_calls(&case.body);
                    }
                }
                _ => continue,
            }
            // A block can be without a value.
            if !matches!(stmt.data, StmtData::SBlock(_) | StmtData::SLabel(_)) {
                return;
            }
        }
    }

    #[optimize(size)]
    fn keep_last_calls_of_expr(&mut self, expr: Expr) {
        use OpCode::{BinComma, BinLogicalAnd, BinLogicalOr, BinNullishCoalescing};
        let mut pending = vec![expr];
        while let Some(expr) = pending.pop() {
            match expr.data {
                ExprData::EIf(e) => pending.extend([e.yes, e.no]),
                ExprData::EBinary(e) if e.op == BinComma => pending.push(e.right),
                ExprData::EBinary(e)
                    if matches!(e.op, BinLogicalAnd | BinLogicalOr | BinNullishCoalescing) =>
                {
                    pending.extend([e.left, e.right])
                }
                ExprData::ECall(call) => self
                    .last_calls
                    .push(call.close_paren_loc.start.cast_unsigned()),
                _ => {}
            }
        }
    }

    pub(crate) fn is_last_call(&self, call: &E::Call) -> bool {
        let close_paren = call.close_paren_loc.start.cast_unsigned();
        self.last_calls.binary_search(&close_paren).is_ok()
    }
}
