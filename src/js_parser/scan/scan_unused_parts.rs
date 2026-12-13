//! Tree shaking of one file, for `bun build --no-bundle`, which does not run the linker.

use bun_ast::symbol::follow_symbols;
use bun_ast::{Part, Ref, Stmt, StmtData, StmtNodeList, Symbol, flags};
use bun_collections::HashMap;

fn is_import_or_export(stmt: &Stmt) -> bool {
    match &stmt.data {
        StmtData::SImport(_)
        | StmtData::SExportClause(_)
        | StmtData::SExportDefault(_)
        | StmtData::SExportFrom(_) => true,
        StmtData::SLocal(s) => s.is_export,
        StmtData::SClass(s) => s.is_export,
        StmtData::SFunction(s) => s.func.flags.contains(flags::Function::IsExport),
        _ => false,
    }
}

#[cold]
#[optimize(size)]
pub(crate) fn remove_unused_parts(symbols: &[Symbol], parts: &mut [Part]) {
    let mut declared_in = HashMap::<Ref, Vec<usize>>::default();
    let mut pending = Vec::new();
    for (index, part) in parts.iter().enumerate() {
        for &ref_ in part.declared_symbols.refs() {
            let ref_ = follow_symbols(symbols, ref_);
            declared_in.entry(ref_).or_default().push(index);
        }
        if !part.can_be_removed_if_unused || part.stmts.iter().any(is_import_or_export) {
            pending.push(index);
        }
    }

    let mut is_live = vec![false; parts.len()];
    while let Some(index) = pending.pop() {
        if core::mem::replace(&mut is_live[index], true) {
            continue;
        }
        // An export needs every declaration of its name: "export var a; var a = 1".
        let part = &parts[index];
        for &ref_ in part
            .symbol_uses
            .keys()
            .iter()
            .chain(part.declared_symbols.refs())
        {
            let ref_ = follow_symbols(symbols, ref_);
            pending.extend(declared_in.remove(&ref_).unwrap_or_default());
        }
    }

    for (part, is_live) in parts.iter_mut().zip(is_live) {
        if !is_live {
            part.stmts = StmtNodeList::EMPTY;
        }
    }
}
