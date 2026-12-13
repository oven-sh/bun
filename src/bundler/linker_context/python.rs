//! Only running a Python module shows its exports, so imports read them off a namespace object that the runtime makes.

use crate::linker_context_mod::StmtList;
use crate::mal_prelude::*;
use crate::options::{Format, Loader};
use crate::{BundledAst, Index, LinkerContext, WrapKind};
use bun_alloc::Arena;
use bun_ast::{
    ClauseItem, E, ExportsKind, Expr, ExprNodeList, G, ImportItemStatus, ImportKind, ImportRecord,
    Loc, OpCode, Range, Ref, S, Stmt, StmtData, StoreSlice, StoreStr,
};
use bun_collections::VecExt;

/// The first argument of a wrapper. See `RUNTIME_PYTHON`.
#[derive(Clone, Copy)]
enum Load {
    Statement,
    Require,
    ImportCall,
    Main,
}

fn call(arena: &Arena, target: Ref, args: &[Expr]) -> Expr {
    let call = E::Call {
        target: Expr::init_identifier(target, Loc::EMPTY),
        args: ExprNodeList::from_slice(args),
        ..Default::default()
    };
    Expr::allocate(arena, call, Loc::EMPTY)
}

fn load(arena: &Arena, wrapper: Ref, how: Load, rest: &[Expr]) -> Expr {
    let how = Expr::allocate(arena, E::Number::new(f64::from(how as u8)), Loc::EMPTY);
    call(arena, wrapper, &[&[how], rest].concat())
}

fn boolean(arena: &Arena, value: bool) -> Expr {
    Expr::allocate(arena, E::Boolean { value }, Loc::EMPTY)
}

fn array(arena: &Arena, items: &[Expr]) -> Expr {
    let array = E::Array {
        items: ExprNodeList::from_slice(items),
        is_single_line: true,
        ..Default::default()
    };
    Expr::allocate(arena, array, Loc::EMPTY)
}

fn arrow(arena: &Arena, stmts: &mut [Stmt], is_async: bool) -> Expr {
    let body = G::FnBody {
        stmts: StoreSlice::new_mut(stmts),
        loc: Loc::EMPTY,
    };
    let arrow = E::Arrow {
        is_async,
        body,
        ..Default::default()
    };
    Expr::allocate(arena, arrow, Loc::EMPTY)
}

impl<'a> LinkerContext<'_, 'a> {
    pub(crate) fn is_python(&self, file: u32) -> bool {
        self.bundles_python
            && self.parse_graph().input_files.items_loader()[file as usize] == Loader::Python
    }

    pub(crate) fn is_beside_python(&self, file: u32) -> bool {
        self.bundles_python && self.graph.ast.items_target()[file as usize].is_bun()
    }

    /// Only the runtime knows whether it has to be waited for.
    pub(crate) fn asks_whether_to_wait(&self, file: u32) -> bool {
        let flags = self.graph.meta.items_flags()[file as usize];
        self.is_python(file)
            || (self.is_beside_python(file)
                && flags.wrap == WrapKind::Esm
                && flags.is_async_or_has_async_dependency)
    }

    pub(crate) fn hosts_python(&self, chunk: &crate::Chunk) -> bool {
        self.get_source(chunk.entry_point.source_index()).path.text == bun_ast::python::HOST
    }

    fn is_first_entry_point(&self, file: u32) -> bool {
        self.parse_graph().entry_points.first().map(|it| it.get()) == Some(file)
    }

    /// `Bun.python(name, "site:host", archives, modules, globals, import.meta.main)`
    fn python_argument(&self, file: u32, index: usize) -> Expr {
        let parts = self.graph.ast.items_parts()[file as usize].as_slice();
        let mut stmts = parts.iter().flat_map(|part| part.stmts.slice());
        let call = stmts.find_map(|stmt| stmt.data.s_expr()?.value.data.e_call());
        call.expect("_bun_build.py writes the call").args.slice()[index]
    }

    fn python_behind_export_stars(&self, root: u32) -> Vec<u32> {
        let (mut seen, mut pending) = (Vec::new(), vec![root]);
        while let Some(file) = pending.pop() {
            let kind = self.graph.ast.items_exports_kind()[file as usize];
            if kind == ExportsKind::EsmWithDynamicFallback && !seen.contains(&file) {
                seen.push(file);
                let records = self.graph.ast.items_import_records()[file as usize].as_slice();
                let stars = &self.graph.ast.items_export_star_import_records()[file as usize];
                let targets = stars.iter().map(|&it| records[it as usize].source_index);
                pending.extend(targets.rev().filter(|it| it.is_valid()).map(|it| it.get()));
            }
        }
        seen.retain(|&file| self.is_python(file));
        seen
    }

    pub(crate) fn python_namespace_for_export_star(&self, arena: &Arena, files: &[u32]) -> Expr {
        let names: Vec<Expr> = (files.iter().map(|&it| self.python_argument(it, 0))).collect();
        let function = self.runtime_function(b"__pythonNamespace");
        call(arena, function, &[array(arena, &names)])
    }

    pub(crate) fn python_module(&self, arena: &Arena, file: u32) -> Expr {
        let exports = self.graph.ast.items_exports_ref()[file as usize];
        let dot = E::Dot {
            target: Expr::init_identifier(exports, Loc::EMPTY),
            name: b"default".into(),
            ..Default::default()
        };
        Expr::allocate(arena, dot, Loc::EMPTY)
    }

    /// Nothing waits for `__main__`.
    pub(crate) fn keep_await_of_python_main_to_itself(&mut self) {
        let Some(main) = self.parse_graph().entry_points.first() else {
            return;
        };
        if self.is_python(main.get()) {
            let ast = self.graph.ast.split_mut();
            ast.top_level_await_keyword[main.get() as usize] = Range::NONE;
            for record in ast.import_records[main.get() as usize].as_mut_slice() {
                if record.kind == ImportKind::Stmt {
                    record.kind = ImportKind::Require;
                }
            }
        }
    }

    pub(crate) fn create_python_namespaces(
        &mut self,
        reachable: &[Index],
    ) -> Result<(), bun_alloc::AllocError> {
        let arena = self.graph.arena();
        let function = self.runtime_function(b"__pythonNamespace");
        for file in reachable.iter().map(|it| it.get()) {
            let modules = self.python_behind_export_stars(file);
            let value = if self.is_python(file) {
                call(arena, function, &[self.python_argument(file, 0)])
            } else if modules.is_empty() {
                continue;
            } else {
                let key = E::String::init(b"__proto__");
                let mut object = E::Object::default();
                object.properties.push(G::Property {
                    key: Some(Expr::allocate(arena, key, Loc::EMPTY)),
                    value: Some(self.python_namespace_for_export_star(arena, &modules)),
                    ..Default::default()
                });
                Expr::allocate(arena, object, Loc::EMPTY)
            };
            let part = bun_ast::NAMESPACE_EXPORT_PART_INDEX;
            let parts = self.graph.ast.items_parts()[file as usize].as_slice();
            let exports = parts[part as usize].stmts.slice_mut()[0].data.s_local_mut();
            exports.expect("step 5 declares it").decls.slice_mut()[0].value = Some(value);
            (self.graph).generate_symbol_import_and_use(file, part, function, 1, Index::RUNTIME)?;
        }
        Ok(())
    }

    pub(crate) fn use_symbols_of_wrapper_that_asks(
        &mut self,
        file: u32,
        part: u32,
    ) -> Result<(), bun_alloc::AllocError> {
        let exports = self.graph.ast.items_exports_ref()[file as usize];
        let functions: &[&[u8]] = match self.is_python(file) {
            true => &[b"__python"],
            false => &[b"__esmAsync", b"__wait"],
        };
        if self.is_python(file) {
            (self.graph).generate_symbol_import_and_use(
                file,
                part,
                exports,
                1,
                Index::init(file),
            )?;
        }
        functions.iter().try_for_each(|name| {
            (self.graph).generate_runtime_symbol_import_and_use(file, Index::part(part), name, 1)
        })
    }

    /// An empty statement ends the imports.
    pub(crate) fn wrapper_that_asks(&self, arena: &Arena, file: u32, stmts: &mut [Stmt]) -> Expr {
        let end = stmts
            .iter()
            .position(|it| matches!(it.data, StmtData::SEmpty(_)));
        let (imports, body) = stmts.split_at_mut(end.expect("the caller adds it"));
        let has_await = !self.graph.ast.items_top_level_await_keyword()[file as usize].is_empty();
        let body = arrow(arena, &mut body[1..], has_await && !self.is_python(file));
        if !self.is_python(file) {
            let is_main = boolean(arena, self.is_first_entry_point(file));
            let args = [arrow(arena, imports, false), body, is_main];
            return call(arena, self.runtime_function(b"__esmAsync"), &args);
        }
        let exports = self.graph.ast.items_exports_ref()[file as usize];
        let flags = self.graph.meta.items_flags()[file as usize];
        let args = [
            Expr::init_identifier(exports, Loc::EMPTY),
            self.python_argument(file, 0),
            boolean(arena, flags.is_async_or_has_async_dependency),
            body,
        ];
        call(arena, self.runtime_function(b"__python"), &args)
    }

    /// Going through a promise shows what waits for the chunk.
    pub(crate) fn await_in_chunk(&self, arena: &Arena, file: u32) -> Stmt {
        let wrapper = self.graph.ast.items_wrapper_ref()[file as usize];
        let value = load(arena, wrapper, Load::ImportCall, &[]);
        Stmt::allocate_expr(arena, Expr::allocate(arena, E::Await { value }, Loc::EMPTY))
    }

    /// For an import statement of a wrapped ES module.
    pub(crate) fn append_init_beside_python(
        &self,
        arena: &Arena,
        stmts: &mut StmtList,
        ast: &BundledAst<'_>,
        record: u32,
    ) {
        let importer = ast.exports_ref.source_index();
        let imported = ast.import_records[record as usize].source_index.get();
        let flags = self.graph.meta.items_flags();
        let is_written =
            |it: Ref| self.graph.symbol(it).import_item_status != ImportItemStatus::Generated;
        let named = ast.named_imports.keys().iter();
        let named = named
            .zip(ast.named_imports.values())
            .filter(|(symbol, it)| {
                it.import_record_index == record && !it.alias_is_star && is_written(**symbol)
            });
        let star = ast.export_star_import_records.contains(&record);
        let names: Vec<Expr> = (named.filter_map(|(_, it)| Some(it.alias?.slice())))
            .chain(star.then_some(b"*".as_slice()))
            .filter(|&name| name != b"default" && self.is_python(imported))
            .map(|name| Expr::allocate(arena, E::String::init(name), Loc::EMPTY))
            .collect();
        let loader = self.parse_graph().input_files.items_loader()[importer as usize];
        let checks = [array(arena, &names), boolean(arena, loader.is_typescript())];
        let wrapper = self.graph.ast.items_wrapper_ref()[imported as usize];
        let wrap = flags[importer as usize].wrap;
        let mut value = match (wrap, names.is_empty()) {
            (WrapKind::Cjs, _) => load(arena, wrapper, Load::Require, &checks),
            (_, false) => load(arena, wrapper, Load::Statement, &checks),
            (_, true) => call(arena, wrapper, &[]),
        };
        if flags[imported as usize].is_async_or_has_async_dependency {
            value = match wrap {
                WrapKind::None if !self.is_python(imported) => {
                    let stmt = self.await_in_chunk(arena, imported);
                    return stmts.inside_wrapper_prefix.append_in_order(stmt);
                }
                WrapKind::None => Expr::allocate(arena, E::Await { value }, Loc::EMPTY),
                WrapKind::Esm => call(arena, self.runtime_function(b"__wait"), &[value]),
                WrapKind::Cjs => value,
            };
        }
        (stmts.inside_wrapper_prefix).append_in_order(Stmt::allocate_expr(arena, value));
    }

    /// `init_foo(3, import.meta.main) || init_foo()`
    pub(crate) fn run_python_entry_point(&self, arena: &Arena, file: u32) -> Stmt {
        let wrapper = self.graph.ast.items_wrapper_ref()[file as usize];
        let flags = self.graph.meta.items_flags();
        let mut records = self.graph.ast.items_import_records()[file as usize].iter();
        let may_wait = crate::python::has_await(&self.get_source(file).contents)
            || records.any(|it| {
                it.source_index.is_valid()
                    && flags[it.source_index.get() as usize].is_async_or_has_async_dependency
            });
        let value = load(arena, wrapper, Load::ImportCall, &[]);
        let right = match (may_wait, self.options.output_format) {
            (false, _) => call(arena, wrapper, &[]),
            (true, Format::Esm) => Expr::allocate(arena, E::Await { value }, Loc::EMPTY),
            (true, _) => value,
        };
        let either = E::Binary {
            op: OpCode::BinLogicalOr,
            left: load(arena, wrapper, Load::Main, &[self.python_argument(file, 5)]),
            right,
        };
        Stmt::allocate_expr(arena, Expr::allocate(arena, either, Loc::EMPTY))
    }

    /// The record behind the namespace object, which the loader does not evaluate.
    fn request_python<'r>(
        &self,
        arena: &'r Arena,
        records: &mut Vec<ImportRecord<'r>>,
        file: u32,
    ) -> u32 {
        let name = self.python_argument(file, 0).data.e_string();
        let name = bun_core::handle_oom(name.expect("_bun_build.py writes it").string(arena));
        let key = arena.alloc_slice_copy(&[b"python:bundled:", name].concat());
        records.push(ImportRecord {
            range: Range::NONE,
            path: bun_paths::fs::Path::init(key),
            kind: ImportKind::Stmt,
            tag: Default::default(),
            loader: None,
            source_index: Index::INVALID,
            original_path: key,
            flags: Default::default(),
        });
        records.len() as u32 - 1
    }

    /// `export { name as alias } from`, if `namespace` is that of a Python module.
    pub(crate) fn export_from_python<'r>(
        &self,
        arena: &'r Arena,
        records: &mut Vec<ImportRecord<'r>>,
        namespace: Ref,
        name: &[u8],
        alias: &[u8],
    ) -> Option<Stmt> {
        let file = Some(namespace.source_index()).filter(|&it| self.is_python(it))?;
        let item = ClauseItem {
            alias: StoreStr::new(alias),
            original_name: StoreStr::new(name),
            ..Default::default()
        };
        let export = S::ExportFrom {
            items: StoreSlice::new_mut(arena.alloc_slice_fill_iter([item])),
            namespace_ref: Ref::NONE,
            import_record_index: self.request_python(arena, records, file),
            is_single_line: true,
        };
        Some(Stmt::allocate(arena, export, Loc::EMPTY))
    }

    pub(crate) fn export_stars_from_python<'r>(
        &self,
        arena: &'r Arena,
        records: &mut Vec<ImportRecord<'r>>,
        entry_point: u32,
    ) -> Vec<Stmt> {
        let modules = self.python_behind_export_stars(entry_point).into_iter();
        let export = |file: u32| {
            let export = S::ExportStar {
                namespace_ref: Ref::NONE,
                alias: None,
                import_record_index: self.request_python(arena, records, file),
            };
            Stmt::allocate(arena, export, Loc::EMPTY)
        };
        modules.map(export).collect()
    }
}
