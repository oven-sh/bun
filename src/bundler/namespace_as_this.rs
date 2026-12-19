//! `ns.f()` on the result of `import()` or `require()` passes the namespace to `f` as `this`.
//! Only the file that declares `f` knows whether that lets the namespace escape.

use bun_ast::b::B;
use bun_ast::{ExportsKind, Expr, ExprData, G, Ref, Stmt, StmtData, StmtOrExpr, StoreStr, flags};
use bun_collections::MultiArrayList;
use bun_hash::FxHashSet;

use crate::IndexInt;
use crate::bundle_v2::BundleV2;
use crate::bundled_ast::{BundledAst, Flags as AstFlags};
use crate::mal_prelude::*;

impl BundleV2<'_> {
    /// Runs before the scan ends, because a barrel whose namespace escapes has more files to load.
    pub(crate) fn untrack_namespaces_used_as_this(&mut self) {
        let ast = &self.graph.ast;
        let mut search = CalleeSearch {
            ast,
            pending: Vec::new(),
            seen: FxHashSet::default(),
        };
        let mut escaped: Vec<(IndexInt, u32)> = Vec::new();
        for (file, uses) in (0..).zip(ast.items_dynamic_import_aliases()) {
            for (&record, dynamic_use) in uses.keys().iter().zip(uses.values()) {
                if let Some(importee) = search.importee(file, record)
                    && ast.items_exports_kind()[importee as usize] == ExportsKind::Esm
                    && search.any_reads_this(importee, dynamic_use.called_aliases.slice())
                {
                    escaped.push((file, record));
                }
            }
        }

        for records in escaped.chunk_by(|a, b| a.0 == b.0) {
            let file = records[0].0;
            for (_, record) in records {
                self.graph.ast.items_dynamic_import_aliases_mut()[file as usize]
                    .swap_remove(record);
            }
            self.reschedule_barrel_imports(file);
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Callee {
    Export(StoreStr),
    Variable(Ref),
}

/// Follows exports, imports and `const a = b` to a function. Each step checks its callee or queues the next.
struct CalleeSearch<'s, 'a> {
    ast: &'s MultiArrayList<BundledAst<'a>>,
    pending: Vec<(IndexInt, Callee)>,
    /// Between searches, none of these reads `this`.
    seen: FxHashSet<(IndexInt, Callee)>,
}

impl CalleeSearch<'_, '_> {
    fn any_reads_this(&mut self, file: IndexInt, aliases: &[StoreStr]) -> bool {
        self.pending
            .extend(aliases.iter().map(|&alias| (file, Callee::Export(alias))));
        while let Some((file, callee)) = self.pending.pop() {
            let reads_this = self.seen.insert((file, callee))
                && match callee {
                    Callee::Export(alias) => self.check_export(file, alias),
                    Callee::Variable(ref_) => self.check_variable(file, ref_),
                };
            if reads_this {
                self.pending.clear();
                self.seen.clear();
                return true;
            }
        }
        false
    }

    /// Skips files that are only `module.exports = require()`, as `find_reachable_files` will.
    fn importee(&self, mut file: IndexInt, mut record: u32) -> Option<IndexInt> {
        for _ in 0..self.ast.len() {
            let records = self.ast.items_import_records()[file as usize].as_slice();
            file = records.get(record as usize)?.source_index.get();
            record = *(self.ast.items_redirect_import_record_index()).get(file as usize)?;
            if record == u32::MAX {
                return Some(file);
            }
        }
        None
    }

    fn check_export(&mut self, file: IndexInt, alias: StoreStr) -> bool {
        let (ast, id) = (self.ast, file as usize);
        if ast.items_exports_kind()[id] == ExportsKind::Cjs {
            return true;
        }
        if let Some(export) = ast.items_named_exports()[id].get(alias.slice()) {
            self.pending.push((file, Callee::Variable(export.ref_)));
        } else {
            for &record in ast.items_export_star_import_records()[id].iter() {
                // All exports of CommonJS are copied at run time, so none is missing from `this`.
                if let Some(importee) = self.importee(file, record)
                    && ast.items_exports_kind()[importee as usize] != ExportsKind::Cjs
                {
                    self.pending.push((importee, Callee::Export(alias)));
                }
            }
        }
        false
    }

    fn check_variable(&mut self, file: IndexInt, ref_: Ref) -> bool {
        let (ast, id) = (self.ast, file as usize);
        if let Some(import) = ast.items_named_imports()[id].get(&ref_) {
            if let Some(alias) = import.alias.filter(|_| !import.alias_is_star)
                && let Some(importee) = self.importee(file, import.import_record_index)
            {
                self.pending.push((importee, Callee::Export(alias)));
            }
            return false;
        }

        let symbols = ast.items_symbols()[id].as_slice();
        let ref_ = bun_ast::symbol::follow_symbols(symbols, ref_);
        let symbol = &symbols[ref_.inner_index() as usize];
        if ast.items_flags()[id].contains(AstFlags::COMMONJS_LIFTED_TO_ESM) {
            return !symbol.call_ignores_this();
        }
        if symbol.has_been_assigned_to() {
            return true;
        }

        let Some(declaring_parts) = ast.items_top_level_symbols_to_parts()[id].get(&ref_) else {
            return false;
        };
        let parts = ast.items_parts()[id].as_slice();
        (declaring_parts.iter())
            .flat_map(|&part| parts[part as usize].stmts.slice())
            .any(|stmt| self.check_stmt(file, ref_, stmt))
    }

    fn check_stmt(&mut self, file: IndexInt, variable: Ref, stmt: &Stmt) -> bool {
        let symbols = self.ast.items_symbols()[file as usize].as_slice();
        let is_variable = |ref_: Ref| {
            ref_.is_symbol() && bun_ast::symbol::follow_symbols(symbols, ref_) == variable
        };
        match stmt.data {
            StmtData::SFunction(s) => {
                s.func.name.is_some_and(|name| is_variable(name.ref_)) && reads_this(&s.func)
            }
            // A `var` that the parser hoisted has no value, and its assignment is not recorded.
            StmtData::SLocal(s) => s.decls.iter().any(|decl| {
                matches!(decl.binding.data, B::BIdentifier(id) if is_variable(id.r#ref))
                    && decl.value.is_none_or(|value| self.check_value(file, value))
            }),
            StmtData::SExportDefault(s) if is_variable(s.default_name.ref_) => match s.value {
                StmtOrExpr::Expr(value) => self.check_value(file, value),
                StmtOrExpr::Stmt(stmt) => {
                    matches!(stmt.data, StmtData::SFunction(s) if reads_this(&s.func))
                }
            },
            _ => false,
        }
    }

    fn check_value(&mut self, file: IndexInt, value: Expr) -> bool {
        let ref_ = match value.data {
            ExprData::EFunction(function) => return reads_this(&function.func),
            ExprData::EIdentifier(id) => id.ref_,
            ExprData::EImportIdentifier(id) => id.ref_,
            // Assuming the worst of `export const f = make()` would keep all of zod or effect.
            _ => return false,
        };
        self.pending.push((file, Callee::Variable(ref_)));
        false
    }
}

fn reads_this(func: &G::Fn) -> bool {
    func.flags.contains(flags::Function::ReadsThis)
}
