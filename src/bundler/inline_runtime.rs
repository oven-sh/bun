//! Only Bun can import "bun:wrap", so a file that is not bundled carries the helpers it uses:
//!
//! ```js
//! __helpers_1234abcd().__using(stack, value);
//! function __helpers_1234abcd() { var __using = ...; /* returns { __using } from now on */ }
//! ```
//!
//! No renamer runs without the linker, so the helpers need a scope of their own. Each use calls the
//! function because an import cycle can run a hoisted function before the file's first statement.

use bun_alloc::AstArena;
use bun_ast::symbol::Kind;
use bun_ast::{Ast, PartTag, Ref, StmtData};
use bun_collections::AutoBitSet;
use bun_js_printer as js_printer;

use crate::ParseTask;
use crate::options::{BundleOptions, Format, Loader};
use crate::transpiler::ParseResult;

/// Returns the code that has to follow the printed file.
pub(crate) fn replace_runtime_import<'a>(
    arena: &'a AstArena<'a>,
    options: &BundleOptions,
    file: &mut ParseResult<'a>,
) -> crate::Result<Vec<u8>> {
    let ast = &mut file.ast;
    if !options.target.is_bun()
        && let Some(part) = ast.parts.iter_mut().find(|it| it.tag == PartTag::Runtime)
        && let [stmt] = part.stmts.slice()
        && let StmtData::SImport(import) = stmt.data
    {
        part.stmts = bun_ast::StoreSlice::EMPTY;
        let names: Vec<&[u8]> = import.items.iter().map(|item| item.alias.slice()).collect();
        // Scripts share their top-level names.
        let function = format!("__helpers_{:08x}", bun_wyhash::hash(&names.concat()) as u32);
        for item in import.items.iter() {
            if let Some(symbol) = ast.symbols.get_mut(item.name.ref_.inner_index() as usize) {
                let access = [function.as_bytes(), b"().", item.alias.slice()].concat();
                symbol.kind = Kind::Unbound;
                symbol.original_name = arena.alloc_slice_copy(&access);
            }
        }
        return print_helpers(arena, options, ast, function.as_bytes(), &names);
    }
    Ok(Vec::new())
}

fn print_helpers(
    arena: &AstArena,
    options: &BundleOptions,
    file: &Ast,
    function: &[u8],
    names: &[&[u8]],
) -> crate::Result<Vec<u8>> {
    let source = ParseTask::get_runtime_source(options.target, Format::Iife).source;
    let (log, define) = (bun_ast::Log::init(), bun_js_parser::Define::default());
    let mut parser_options = bun_js_parser::ParserOptions::init(Default::default(), Loader::Js);
    parser_options.bundle = true;
    parser_options.tree_shaking = true;
    parser_options.features.allow_runtime = false;
    parser_options.features.minify_syntax = options.minify_syntax;
    let parser = bun_js_parser::Parser::init(parser_options, &log, &source, &define, arena)?;
    let bun_js_parser::Result::Ast(mut runtime) = parser.parse()? else {
        return Err(crate::Error::ParserError);
    };

    let mut is_live = AutoBitSet::init_empty(runtime.parts.len())?;
    let mut shadowed_globals: Vec<&[u8]> = Vec::new();
    let exports = names.iter().filter_map(|it| runtime.named_exports.get(it));
    let mut pending: Vec<Ref> = exports.map(|export| export.ref_).collect();
    while let Some(ref_) = pending.pop() {
        let symbol = &runtime.symbols[ref_.inner_index() as usize];
        if symbol.kind == Kind::Unbound
            && let Some(member) = file.module_scope.members.get(symbol.original_name)
            && file.symbols[member.ref_.inner_index() as usize].kind != Kind::Unbound
            && !shadowed_globals.contains(&symbol.original_name)
        {
            shadowed_globals.push(symbol.original_name);
        }
        let parts = runtime.top_level_symbols_to_parts.get(&ref_);
        for index in parts.into_iter().flatten().map(|&index| index as usize) {
            if !is_live.is_set(index) {
                is_live.set(index);
                pending.extend_from_slice(runtime.parts[index].symbol_uses.keys());
            }
        }
    }

    for (index, part) in runtime.parts.iter_mut().enumerate() {
        if !is_live.is_set(index) {
            part.stmts = bun_ast::StoreSlice::EMPTY;
        }
        for stmt in part.stmts.iter() {
            if let StmtData::SLocal(mut local) = stmt.data {
                local.is_export = false;
            }
        }
    }

    let symbols = core::mem::replace(&mut runtime.symbols, bun_alloc::ArenaVec::new_in(arena));
    let mut printer = js_printer::BufferPrinter::init(js_printer::BufferWriter::init());
    let mut print_options = js_printer::Options {
        minify_whitespace: options.minify_whitespace,
        minify_syntax: options.minify_syntax,
        print_dce_annotations: options.emit_dce_annotations,
        ..Default::default()
    };
    print_options.indent.count = 1;
    js_printer::print_ast(
        &mut printer,
        arena,
        &runtime,
        bun_ast::symbol::Map::init_with_one_list(symbols.into_iter().collect()),
        &source,
        print_options,
        /* is_bun_platform */ false,
        /* generate_source_map */ false,
    )?;

    let format = |pieces: &[&[u8]]| {
        let mut text = pieces.concat();
        text.retain(|byte| !(options.minify_whitespace && byte.is_ascii_whitespace()));
        text
    };
    let list = |names: &[&[u8]]| names.join(b", ".as_slice());
    let mut code = b"function ".to_vec();
    code.extend(format(&[function, b"() {\n"]));
    if !shadowed_globals.is_empty() {
        let globals = list(&shadowed_globals);
        code.extend(format(&[b"  var { ", &globals, b" } = globalThis;\n"]));
    }
    code.extend_from_slice(printer.ctx.written());
    code.extend(format(&[
        b"  return (",
        function,
        b" = ((all) => () => all)({ ",
        &list(names),
        b" }))();\n}\n",
    ]));
    Ok(code)
}
