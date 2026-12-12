//! Finds the constants and the function calls that the printer inlines after linking (`late_fold.rs`).

use crate::p::P;
use bun_ast::b::B;
use bun_ast::simplify::HelperContext as _;
use bun_ast::symbol::{self, SymbolFlags, follow_symbols};
use bun_ast::{
    ConstValuesMap, E, Expr, ExprData, G, ImportKind, ImportRecordFlags, Ref, StmtData, flags,
};

/// A long value would make the output larger than a reference does.
fn is_short_constant(value: &Expr) -> bool {
    match value.data {
        ExprData::ENull(_)
        | ExprData::EUndefined(_)
        | ExprData::EBoolean(_)
        | ExprData::EBranchBoolean(_) => true,
        ExprData::ENumber(number) => {
            let value = number.value();
            value == (value as i64) as f64 || value.to_string().len() <= 8
        }
        ExprData::EString(string) => string.next.is_none() && string.len() <= 3,
        _ => false,
    }
}

fn callee_of(call: &E::Call) -> Option<Ref> {
    match call.target.data {
        ExprData::EIdentifier(id) => Some(id.ref_),
        ExprData::EImportIdentifier(id) => Some(id.ref_),
        _ => None,
    }
}

impl<const TYPESCRIPT: bool> P<'_, '_, TYPESCRIPT> {
    #[inline]
    pub(crate) fn inlines_after_linking(&self) -> bool {
        self.should_mangle() && self.options.bundle && !self.options.features.hot_module_reloading
    }

    /// Without imports, no other file can read a constant before it is initialized.
    pub(crate) fn exported_const_values(&self) -> Result<ConstValuesMap, bun_alloc::AllocError> {
        let mut exported = ConstValuesMap::default();
        if !self.inlines_after_linking()
            || self.const_values.is_empty()
            || self.import_records.items().iter().any(|record| {
                matches!(record.kind, ImportKind::Stmt | ImportKind::Require)
                    && !record
                        .flags
                        .intersects(ImportRecordFlags::IS_UNUSED | ImportRecordFlags::IS_INTERNAL)
            })
        {
            return Ok(exported);
        }

        for export in self.named_exports.values() {
            // The result of a macro is in `const_values` for a "let" too.
            if let Some(value) = self.const_values.get(&export.ref_)
                && self.symbols[export.ref_.inner_index() as usize].kind == symbol::Kind::Constant
                && is_short_constant(&value.unwrap_inlined())
            {
                exported.put(export.ref_, value.unwrap_inlined())?;
            }
        }
        Ok(exported)
    }

    pub(crate) fn mark_empty_or_identity_function(&mut self, func: &G::Fn) {
        use flags::Function::{HasRestArg, IsAsync, IsGenerator};
        let plain_arg = |arg: &G::Arg| match arg.binding.data {
            B::BIdentifier(id) if arg.default.is_none() => Some(id.r#ref),
            _ => None,
        };
        let returned = |stmt: StmtData| match stmt {
            StmtData::SReturn(s) => Some(s.value?.data.e_identifier()?.ref_),
            _ => None,
        };

        let Some(name) = func.name else { return };
        if !func.flags.is_disjoint(IsAsync | IsGenerator | HasRestArg)
            || func.args.iter().any(|arg| plain_arg(arg).is_none())
        {
            return;
        }
        let flag = match (func.args.slice(), func.body.stmts.slice()) {
            (_, []) => SymbolFlags::IS_EMPTY_FUNCTION,
            ([arg], [stmt]) if returned(stmt.data) == plain_arg(arg) => {
                SymbolFlags::IS_IDENTITY_FUNCTION
            }
            _ => return,
        };
        self.symbols[name.ref_.inner_index() as usize].flags |= flag;
    }

    /// Takes the marks off again where the name may come to hold something else.
    pub(crate) fn unmark_mutated_functions(&mut self) {
        let marks = SymbolFlags::IS_EMPTY_FUNCTION | SymbolFlags::IS_IDENTITY_FUNCTION;
        for index in 0..self.symbols.len() {
            let symbol = &mut self.symbols[index];
            // A direct "eval" or a "with" pins the name.
            if symbol.has_been_assigned_to() || symbol.must_not_be_renamed() || symbol.has_link() {
                symbol.flags -= marks;
            }
            // "function f() {} var f = g"
            if symbol.has_link() && !symbol.remove_overwritten_function_declaration() {
                let link = symbol.link.get();
                let merged = follow_symbols(&self.symbols, link);
                self.symbols[merged.inner_index() as usize].flags -= marks;
            }
        }
    }

    /// `E::Call` has no room for a flag, so this keeps the file's other calls of the function too.
    pub(crate) fn keep_call(&mut self, call: &E::Call) {
        if !self.is_control_flow_dead
            && let Some(ref_) = callee_of(call)
            && let Some(symbol) = self.symbols.get_mut(ref_.inner_index() as usize)
        {
            symbol.set_calls_are_kept(true);
        }
    }

    pub(crate) fn record_symbol_call_use(&mut self, call: &E::Call) {
        let Some(ref_) = callee_of(call) else { return };
        let mut names = call.args.iter().filter_map(|arg| arg.data.e_identifier());
        // "id?.(a?.b).c" is not "a?.b.c"
        let joins_chains = call.optional_chain.is_some()
            && call
                .single_non_spread_arg()
                .is_some_and(bun_ast::simplify::is_optional_chain);
        if joins_chains || names.any(|id| self.is_only_arg(id.ref_)) {
            return self.keep_call(call);
        }
        let may_be_inlined = (self.symbols.get(ref_.inner_index() as usize)).is_some_and(|it| {
            matches!(
                it.kind,
                symbol::Kind::HoistedFunction | symbol::Kind::Import
            )
        });
        // The React Compiler can move the callee out of the call.
        if may_be_inlined && !self.is_control_flow_dead && self.react_compiler.is_none() {
            self.symbol_call_uses.push(bun_ast::SymbolCallUse {
                ref_,
                is_single_non_spread_arg: call.single_non_spread_arg().is_some(),
            });
        }
    }
}
