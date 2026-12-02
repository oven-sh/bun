use bun_ast::{ASTMemoryAllocator, Loader, Log, Source};
use bun_js_parser::{Define, Parser, ParserOptions};
use bun_options_types::jsx;
use bun_sema::session::Arena;

pub(crate) fn is_taken_by_bun_run(path: &[u8], text: &[u8], loader: Loader) -> bool {
    let arena = Arena::new();
    let mut store = ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    let source = Source::init_path_string(path, text);
    let mut options = ParserOptions::init(jsx::Pragma::default(), loader);
    options.warn_about_unbundled_modules = false;
    options.tree_shaking = true;
    let features = &mut options.features;
    features.standard_decorators = !loader.is_typescript();
    features.trim_unused_imports = loader.is_typescript();
    features.commonjs_at_runtime = true;
    features.no_macros = true;
    features.top_level_await = true;
    features.allow_runtime = true;
    features.lower_using = false;
    let define = Define::with_pure_globals(false, true);
    let mut log = Log::init();
    let parsed =
        Parser::init(options, &mut log, &source, &define, &arena).and_then(|parser| parser.parse());
    parsed.is_ok() && !log.has_errors()
}
