//! `ns.f()` on the result of `import()` or `require()` passes the namespace to `f` as `this`,
//! so `this.g` in `f` is a read of `ns.g`.

use bun_ast::b::B;
use bun_ast::trivia::ThisMember;
use bun_ast::{
    ExportsKind, Expr, ExprData, G, Ref, Stmt, StmtData, StmtOrExpr, StoreSlice, StoreStr,
};
use bun_collections::MultiArrayList;
use bun_hash::{FxHashMap, FxHashSet};
use bun_sort::SharedSort;

use crate::IndexInt;
use crate::bundle_v2::BundleV2;
use crate::bundle_v2::bv2_impl::get_redirect_id;
use crate::bundled_ast::BundledAst;
use crate::mal_prelude::*;

impl BundleV2<'_> {
    /// Returns whether it found new names. A barrel may then load more files, which can read more.
    pub(crate) fn track_exports_read_through_this(&mut self) -> bool {
        let mut files_with_new_names: Vec<IndexInt> = Vec::new();
        for Reads {
            file,
            index,
            methods,
            mut aliases,
        } in reads_through_this(&self.graph.ast)
        {
            let uses = &mut self.graph.ast.items_dynamic_import_aliases_mut()[file as usize];
            let dynamic_use = &mut uses.values_mut()[index];
            dynamic_use.aliases_needing_this =
                StoreSlice::new(self.graph.heap.alloc_slice_copy(&methods));

            aliases.extend_from_slice(dynamic_use.aliases.slice());
            aliases.shared_sort_by(|a, b| a.slice().cmp(b.slice()));
            aliases.dedup();
            if aliases.len() > dynamic_use.aliases.len() {
                dynamic_use.aliases = StoreSlice::new(self.graph.heap.alloc_slice_copy(&aliases));
                files_with_new_names.push(file);
            }
        }

        files_with_new_names.dedup();
        for &file in &files_with_new_names {
            self.reschedule_barrel_imports(file);
        }
        !files_with_new_names.is_empty()
    }
}

/// What the calls on one `import()` or `require()` read off `this`.
struct Reads {
    file: IndexInt,
    /// Into the file's `dynamic_import_aliases`.
    index: usize,
    methods: Vec<StoreStr>,
    aliases: Vec<StoreStr>,
}

fn reads_through_this(ast: &MultiArrayList<BundledAst<'_>>) -> Vec<Reads> {
    let mut search = CalleeSearch {
        ast,
        star_exports: FxHashMap::default(),
        pending: Vec::new(),
        members: Vec::new(),
    };
    let mut members_of_export = FxHashMap::default();
    let mut reads = Vec::new();
    for (file, uses) in (0..).zip(ast.items_dynamic_import_aliases()) {
        for (index, (&record, dynamic_use)) in uses.keys().iter().zip(uses.values()).enumerate() {
            let Some(module) = importee(ast, file, record)
                .filter(|&it| ast.items_exports_kind()[it as usize] == ExportsKind::Esm)
            else {
                continue;
            };
            let mut called = dynamic_use.called_aliases.to_vec();
            let mut seen = FxHashSet::default();
            let (mut methods, mut aliases) = (Vec::new(), Vec::new());
            while let Some(alias) = called.pop() {
                if !seen.insert(alias) {
                    continue;
                }
                let members = members_of_export
                    .entry((module, alias))
                    .or_insert_with(|| search.run(module, alias));
                if !members.is_empty() {
                    methods.push(alias);
                }
                aliases.extend(members.iter().map(|it| it.name));
                called.extend(members.iter().filter(|it| it.is_called).map(|it| it.name));
            }
            if !methods.is_empty() {
                reads.push(Reads {
                    file,
                    index,
                    methods,
                    aliases,
                });
            }
        }
    }
    reads
}

/// Skips files that are only `module.exports = require()`, as `find_reachable_files` will.
fn importee(
    ast: &MultiArrayList<BundledAst<'_>>,
    mut file: IndexInt,
    mut record: u32,
) -> Option<IndexInt> {
    for _ in 0..ast.len() {
        let records = ast.items_import_records()[file as usize].as_slice();
        file = records.get(record as usize)?.source_index.get();
        match get_redirect_id(
            *ast.items_redirect_import_record_index()
                .get(file as usize)?,
        ) {
            Some(redirect) => record = redirect,
            None => return Some(file),
        }
    }
    None
}

/// The names that `export *` gives `file`. Of two with one name, the nearer one hides the other.
fn star_exports_of<'s>(ast: &'s MultiArrayList<BundledAst<'_>>, file: IndexInt) -> Exports<'s> {
    let mut exports = Exports::default();
    let mut seen = FxHashSet::from_iter([file]);
    let mut queue = std::collections::VecDeque::from([file]);
    while let Some(file) = queue.pop_front() {
        for &record in ast.items_export_star_import_records()[file as usize].iter() {
            if let Some(other) = importee(ast, file, record).filter(|&it| seen.insert(it)) {
                queue.push_back(other);
                for (alias, export) in ast.items_named_exports()[other as usize].iter() {
                    exports.entry(&alias[..]).or_insert((other, export.ref_));
                }
            }
        }
    }
    exports.remove(&b"default"[..]);
    exports
}

type Exports<'s> = FxHashMap<&'s [u8], (IndexInt, Ref)>;

/// Follows exports, imports and `const a = b` to a function, and collects what it reads off `this`.
struct CalleeSearch<'s, 'a> {
    ast: &'s MultiArrayList<BundledAst<'a>>,
    star_exports: FxHashMap<IndexInt, Exports<'s>>,
    pending: Vec<(IndexInt, Ref)>,
    members: Vec<ThisMember>,
}

impl CalleeSearch<'_, '_> {
    fn run(&mut self, file: IndexInt, alias: StoreStr) -> Vec<ThisMember> {
        self.visit_export(file, alias);
        let mut seen = FxHashSet::default();
        while let Some((file, ref_)) = self.pending.pop() {
            if seen.insert((file, ref_)) {
                self.visit_variable(file, ref_);
            }
        }
        core::mem::take(&mut self.members)
    }

    fn visit_export(&mut self, file: IndexInt, alias: StoreStr) {
        let ast = self.ast;
        if let Some(export) = ast.items_named_exports()[file as usize].get(alias.slice()) {
            self.pending.push((file, export.ref_));
        } else {
            let exports = self
                .star_exports
                .entry(file)
                .or_insert_with(|| star_exports_of(ast, file));
            self.pending.extend(exports.get(alias.slice()));
        }
    }

    fn visit_variable(&mut self, file: IndexInt, ref_: Ref) {
        let (ast, id) = (self.ast, file as usize);
        if let Some(import) = ast.items_named_imports()[id].get(&ref_) {
            if let Some(alias) = import.alias.filter(|_| !import.alias_is_star)
                && let Some(importee) = importee(ast, file, import.import_record_index)
            {
                self.visit_export(importee, alias);
            }
            return;
        }

        let ref_ = bun_ast::symbol::follow_symbols(ast.items_symbols()[id].as_slice(), ref_);
        let Some(declaring_parts) = ast.items_top_level_symbols_to_parts()[id].get(&ref_) else {
            return;
        };
        let parts = ast.items_parts()[id].as_slice();
        for &part in declaring_parts.iter() {
            for stmt in parts[part as usize].stmts.slice() {
                self.visit_stmt(file, ref_, stmt);
            }
        }
    }

    fn visit_stmt(&mut self, file: IndexInt, variable: Ref, stmt: &Stmt) {
        let symbols = self.ast.items_symbols()[file as usize].as_slice();
        let is_variable = |ref_: Ref| {
            ref_.is_symbol() && bun_ast::symbol::follow_symbols(symbols, ref_) == variable
        };
        match stmt.data {
            StmtData::SFunction(s) if s.func.name.is_some_and(|name| is_variable(name.ref_)) => {
                self.visit_function(file, &s.func);
            }
            StmtData::SLocal(s) => {
                for decl in s.decls.iter() {
                    if let (B::BIdentifier(id), Some(value)) = (decl.binding.data, decl.value)
                        && is_variable(id.r#ref)
                    {
                        self.visit_value(file, value);
                    }
                }
            }
            StmtData::SExportDefault(s) if is_variable(s.default_name.ref_) => match s.value {
                StmtOrExpr::Expr(value) => self.visit_value(file, value),
                StmtOrExpr::Stmt(stmt) => {
                    if let StmtData::SFunction(s) = stmt.data {
                        self.visit_function(file, &s.func);
                    }
                }
            },
            _ => {}
        }
    }

    fn visit_value(&mut self, file: IndexInt, value: Expr) {
        use bun_ast::OpCode::{BinComma, BinLogicalAnd, BinLogicalOr, BinNullishCoalescing};
        let mut values = vec![value];
        while let Some(value) = values.pop() {
            match value.data {
                ExprData::EFunction(e) => self.visit_function(file, &e.func),
                ExprData::EIdentifier(e) => self.pending.push((file, e.ref_)),
                ExprData::EImportIdentifier(e) => self.pending.push((file, e.ref_)),
                ExprData::EIf(e) => values.extend([e.yes, e.no]),
                ExprData::EBinary(e)
                    if matches!(e.op, BinLogicalAnd | BinLogicalOr | BinNullishCoalescing) =>
                {
                    values.extend([e.left, e.right]);
                }
                ExprData::EBinary(e) if e.op == BinComma => values.push(e.right),
                _ => {}
            }
        }
    }

    fn visit_function(&mut self, file: IndexInt, func: &G::Fn) {
        let trivia = self.ast.items_trivia()[file as usize];
        self.members
            .extend_from_slice(trivia.this_members_of(func.open_parens_loc));
    }
}
