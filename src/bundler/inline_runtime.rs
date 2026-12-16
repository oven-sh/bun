//! Only Bun can import "bun:wrap", so a file that is not bundled carries the helpers it uses:
//!
//! ```js
//! __helpers_1234abcd().__using(stack, value);
//! function __helpers_1234abcd() { var __using = ...; /* returns { __using } from now on */ }
//! ```
//!
//! No renamer runs without the linker, so the helpers need a scope of their own. Each use calls the
//! function because an import cycle can run a hoisted function before the file's first statement.

use bun_alloc::Arena;
use bun_ast::symbol::Kind;
use bun_ast::{Ast, PartTag, Ref, StmtData};
use bun_collections::{AutoBitSet, StringHashMap};
use bun_js_printer as js_printer;

use crate::ParseTask;
use crate::options::{BundleOptions, Format, Loader};
use crate::transpiler::ParseResult;

/// The declarations of some helpers and of what they use.
struct Helpers {
    code: Box<[u8]>,
    globals: Vec<Box<[u8]>>,
}

/// By the names of the helpers. The options that their code depends on are the same for all files.
#[derive(Default)]
pub(crate) struct RuntimeCache(StringHashMap<Helpers>);

/// Returns the code that has to follow the printed file.
pub(crate) fn replace_runtime_import<'a>(
    arena: &'a Arena,
    options: &BundleOptions,
    cache: &mut RuntimeCache,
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
        let key = names.concat();
        let function = function_name(options, ast, &key);
        let mut pin = |ref_: Ref, text: &[u8]| {
            if let Some(symbol) = ast.symbols.get_mut(ref_.inner_index() as usize) {
                symbol.kind = Kind::Unbound;
                symbol.original_name = arena.alloc_slice_copy(text);
            }
        };
        // Reserves the name.
        pin(import.namespace_ref, function.as_bytes());
        for (index, item) in import.items.iter().enumerate() {
            let access = match options.minify_identifiers {
                true => format!("{function}()[{index}]").into_bytes(),
                false => [function.as_bytes(), b"().", item.alias.slice()].concat(),
            };
            pin(item.name.ref_, &access);
        }

        let wrap = |helpers: &Helpers| helpers.wrap(options, ast, function.as_bytes(), &names);
        if let Some(helpers) = cache.0.get(&key[..]) {
            return Ok(wrap(helpers));
        }
        let helpers = print_helpers(arena, options, &names)?;
        let code = wrap(&helpers);
        cache.0.put(&key, helpers);
        return Ok(code);
    }
    Ok(Vec::new())
}

fn function_name(options: &BundleOptions, file: &Ast, key: &[u8]) -> String {
    // Scripts share their top-level names.
    let hash = bun_wyhash::hash(key) as u32;
    if !options.minify_identifiers {
        return format!("__helpers_{hash:08x}");
    }
    let is_unused =
        |name: &&str| (file.symbols.iter()).all(|it| it.original_name != name.as_bytes());
    match ["$", "_"].into_iter().find(is_unused) {
        Some(name) if !file.export_keyword.is_empty() => name.into(),
        _ => format!("${hash:08x}"),
    }
}

fn print_helpers(
    arena: &Arena,
    options: &BundleOptions,
    names: &[&[u8]],
) -> crate::Result<Helpers> {
    let source = ParseTask::get_runtime_source(options.target, Format::Iife).source;
    let (log, define) = (bun_ast::Log::init(), bun_js_parser::Define::default());
    let mut parser_options = bun_js_parser::ParserOptions::init(Default::default(), Loader::Js);
    parser_options.bundle = true;
    parser_options.tree_shaking = true;
    parser_options.features.allow_runtime = false;
    parser_options.features.minify_syntax = options.minify_syntax;
    parser_options.features.minify_identifiers = options.minify_identifiers;
    let parser = bun_js_parser::Parser::init(parser_options, &log, &source, &define, arena)?;
    let bun_js_parser::Result::Ast(mut runtime) = parser.parse()? else {
        return Err(crate::Error::ParserError);
    };

    let mut is_live = AutoBitSet::init_empty(runtime.parts.len())?;
    // The printer writes `undefined` without a symbol.
    let mut globals: Vec<Box<[u8]>> = vec![b"undefined"[..].into()];
    let exports = names.iter().filter_map(|it| runtime.named_exports.get(it));
    let mut pending: Vec<Ref> = exports.map(|export| export.ref_).collect();
    while let Some(ref_) = pending.pop() {
        let symbol = &runtime.symbols[ref_.inner_index() as usize];
        if symbol.kind == Kind::Unbound && !globals.iter().any(|it| **it == *symbol.original_name) {
            globals.push(symbol.original_name.into());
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

    // A short name could hide the function around them.
    for member in runtime.module_scope.members.values() {
        runtime.symbols[member.ref_.inner_index() as usize].set_must_not_be_renamed(true);
    }

    let symbols = core::mem::replace(&mut runtime.symbols, bun_alloc::ArenaVec::new_in(arena));
    let mut printer = js_printer::BufferPrinter::init(js_printer::BufferWriter::init());
    let mut print_options = js_printer::Options {
        minify_whitespace: options.minify_whitespace,
        minify_syntax: options.minify_syntax,
        minify_identifiers: options.minify_identifiers,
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

    let code = printer.ctx.written().into();
    Ok(Helpers { code, globals })
}

impl Helpers {
    fn wrap(
        &self,
        options: &BundleOptions,
        file: &Ast,
        function: &[u8],
        names: &[&[u8]],
    ) -> Vec<u8> {
        let is_shadowed = |name: &&[u8]| {
            (file.module_scope.members.get(name)).is_some_and(|it| {
                file.symbols[it.ref_.inner_index() as usize].kind != Kind::Unbound
            })
        };
        let shadowed_globals: Vec<&[u8]> = self
            .globals
            .iter()
            .map(|it| &**it)
            .filter(is_shadowed)
            .collect();

        let format = |pieces: &[&[u8]]| {
            let mut text = pieces.concat();
            if options.minify_whitespace {
                text.retain(|byte| !byte.is_ascii_whitespace());
            }
            text
        };
        let list = |names: &[&[u8]]| names.join(b", ".as_slice());
        let mut code = b"function ".to_vec();
        code.extend(format(&[function, b"() {\n"]));
        if !shadowed_globals.is_empty() {
            let globals = list(&shadowed_globals);
            code.extend(format(&[b"  var { ", &globals, b" } = globalThis;\n"]));
        }
        code.extend_from_slice(&self.code);
        let (open, close): (&[u8], &[u8]) = match options.minify_identifiers {
            true => (b"[", b"]"),
            false => (b"{ ", b" }"),
        };
        code.extend(format(&[
            b"  return (",
            function,
            b" = ((all) => () => all)(",
            open,
            &list(names),
            close,
            b"))();\n}\n",
        ]));
        code
    }
}
