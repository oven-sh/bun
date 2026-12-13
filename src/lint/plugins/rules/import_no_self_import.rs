use crate::import_resolve::Resolvers;
use crate::module_visitor::{Systems, Visitor};
use bun_lint::paths;
use bun_lint::prelude::*;
use bun_lint::rule::Plugin;
use bun_lint_oxlint::module_record::{
    get_loaded_module, in_hash_order, is_waiting_for_modules, requested_modules,
};

/// Forbid a module from importing itself.
pub struct NoSelfImport;

const IMPORTS_ITSELF: &Message = &Message::new("", "Module imports itself.");
const OXLINT: &Message = &Message::new("", "A module importing itself is not allowed");

/// oxlint doesn't check `require`.
fn visitor(tool: Tool) -> Visitor {
    Visitor::of(Systems {
        esmodule: true,
        commonjs: tool == Tool::Eslint,
        amd: false,
    })
}

impl Rule for NoSelfImport {
    const META: Meta = Meta::plugin(Plugin::Import, "no-self-import", Kind::Problem)
        .recommended()
        .needs_modules();
    const ON: On = On::new().finish();
    type State<'a> = ();

    fn new(_: &Options) -> Self {
        NoSelfImport
    }

    fn start<'a>(&self, file: &'a File<'a>) -> Option<()> {
        let tool = file.language().tool();
        // oxlint only knows about modules it has already read.
        if tool == Tool::Oxlint && is_waiting_for_modules(file) {
            return None;
        }
        let is_on_the_disk = file.modules().is_some() && file.path() != b"<text>";
        (is_on_the_disk && visitor(tool).may_visit(file)).then_some(())
    }

    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let file = cx.file();
        let tool = file.language().tool();
        if tool == Tool::Oxlint {
            // oxlint only has the top-level declarations, uses its own resolver, and reports the specifier.
            let Some(me) = file.modules().and_then(|it| it.find(file.path())) else {
                return;
            };
            for (request, requested_modules) in in_hash_order(requested_modules(file)) {
                if get_loaded_module(file, request.bytes()).is_some_and(|it| it.module == me) {
                    for requested_module in requested_modules {
                        cx.report(requested_module.span, OXLINT);
                    }
                }
            }
            return;
        }
        let visited = visitor(tool).visit(file);
        let Some(resolvers) = Resolvers::of(file.settings()) else {
            return;
        };
        let file_path = paths::portable(file.path(), file.path());
        for it in visited {
            if resolvers.resolve(file, it.specifier, it.module_system).file() == Some(&file_path[..]) {
                cx.report(it.importer, IMPORTS_ITSELF);
            }
        }
    }
}
