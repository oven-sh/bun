use bun_ast::{ASTMemoryAllocator, Loader, Log, Source};
use bun_js_parser::Runtime::BunPragma;
use bun_js_parser::{Define, Parser};
use bun_sema::resolve::TranspileSettings;
use bun_sema::session::Arena;

use crate::load::source_provider::create_parser_options;

pub(crate) fn parses_in_bun_run(
    path: &[u8],
    text: &[u8],
    loader: Loader,
    settings: &TranspileSettings,
) -> bool {
    let arena = Arena::new();
    let mut store = ASTMemoryAllocator::borrowing(&arena);
    let _scope = store.enter();
    let source = Source::init_path_string(path, text);
    let mut options = create_parser_options(loader, settings);
    options.features.commonjs_at_runtime = true;
    options.features.lower_using = false;
    // `bun run` hands a `// @bun` file to JavaScriptCore as it is written.
    options.features.bun_pragma = BunPragma::Ignore;
    let define = Define::with_pure_globals(false, true);
    let log = Log::init();
    let parsed =
        Parser::init(options, &log, &source, &define, &arena).and_then(|parser| parser.parse());
    parsed.is_ok() && !log.has_errors()
}
