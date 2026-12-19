use bun_ast::{Loader, Log, ScopedAstAlloc, Source};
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
    let backing_arena = Arena::new();
    let arena = backing_arena.alloc_ast_arena();
    let _scope = ScopedAstAlloc::with_spill(arena);
    let source = Source::init_path_string(path, text);
    let mut options = create_parser_options(loader, settings);
    options.features.commonjs_at_runtime = true;
    options.features.lower_using = false;
    let define = Define::with_pure_globals(/* omit_unused_global_calls */ true);
    let log = Log::init();
    let parsed =
        Parser::init(options, &log, &source, &define, arena).and_then(|parser| parser.parse());
    parsed.is_ok() && !log.has_errors()
}
