use bun_lint::prelude::*;
use bun_lint::utils::ancestor_memo::AncestorMemo;
use bun_lint::utils::{ast_utils, text};

/// Enforce a maximum number of statements allowed in function blocks.
pub struct MaxStatements {
    /// `None` for `{ "maximum": 0 }`, where upstream compares against `undefined`.
    max: Option<usize>,
    ignore_top_level_functions: bool,
}

const EXCEED: &Message = &Message::new(
    "exceed",
    "{{name}} has too many statements ({{count}}). Maximum allowed is {{max}}.",
);

#[derive(Default)]
pub struct State<'a> {
    /// By the index of a function or static block: the total length of the `BlockStatement`s in it, not counting its
    /// own body or anything in nested functions and static blocks.
    in_blocks: Vec<u32>,
    /// The function or static block that contains a block.
    enclosing_functions: AncestorMemo<'a, Func<'a>>,
    /// With `ignoreTopLevelFunctions`: how many functions aren't inside another function or static block.
    count: usize,
    /// The functions with too many statements, and how many each has.
    exceeding: Vec<(Func<'a>, usize)>,
    /// Caches the nodes that are inside a function or static block.
    enclosed: AncestorMemo<'a, ()>,
}

impl MaxStatements {
    #[cold]
    #[inline(never)]
    fn report<'a>(func: Func<'a>, count: usize, max: usize, cx: &Cx<'a, Self>) {
        // oxlint reports the whole function, and only uses the function's own name.
        let (name, report_span) = match (cx.language().tool(), func.name()) {
            (Tool::Oxlint, Some(name)) => ([&b"function `"[..], name.bytes(), b"`"].concat(), func.estree_span()),
            (Tool::Oxlint, None) => (b"function".to_vec(), func.estree_span()),
            (Tool::Eslint, _) => {
                let name = ast_utils::get_function_name_with_kind(func);
                // Before ESLint 10, the report covers the whole function.
                let report_span = match cx.language().eslint_major < 10 {
                    true => func.estree_span(),
                    false => ast_utils::get_function_head_loc(func),
                };
                (text::upper_case_first(&name).into_owned(), report_span)
            }
        };
        cx.report(report_span, EXCEED)
            .data("name", name)
            .data("count", count)
            .data("max", max);
    }
}

impl Rule for MaxStatements {
    const META: Meta = Meta::eslint("max-statements", Kind::Suggestion).reports_on_exit();
    const ON: On = On::new().stmts(&[StmtTag::Block]).funcs().finish();
    type State<'a> = State<'a>;

    fn new(options: &Options) -> Self {
        let object = options.object(0);
        MaxStatements {
            max: match object.has("maximum") || object.has("max") {
                true => object.usize("maximum").filter(|&max| max != 0).or_else(|| object.usize("max")),
                false => Some(options.number(0).map_or(10, |max| max as usize)),
            },
            ignore_top_level_functions: options.object(1).bool_or("ignoreTopLevelFunctions", false),
        }
    }

    fn narrow<'a>(&self, _: &'a File<'a>) -> On {
        let on = On::new().stmts(&[StmtTag::Block]).funcs();
        if self.ignore_top_level_functions { on.finish() } else { on }
    }

    fn start<'a>(&self, _: &'a File<'a>) -> Option<State<'a>> {
        Some(State::default())
    }

    fn stmt<'a>(&self, block: Stmt<'a>, cx: &mut Cx<'a, Self>) {
        // A `with` statement has the same tag.
        let len = block.as_block().map_or(0, List::len);
        if len > 0
            && let Some(func) = cx.state.enclosing_functions.find(Node::Stmt(block), |_, parent| parent.as_func())
        {
            let at = func.id().idx();
            if at >= cx.state.in_blocks.len() {
                cx.state.in_blocks.resize(at + 1, 0);
            }
            if let Some(sum) = cx.state.in_blocks.get_mut(at) {
                *sum += len as u32;
            }
        }
    }

    fn func<'a>(&self, func: Func<'a>, cx: &mut Cx<'a, Self>) {
        if !ast_utils::is_function_with_body(func) {
            return;
        }
        let tool = cx.language().tool();
        // For oxlint, code inside a class isn't at the top level either.
        let encloses =
            |it: Node<'a>| matches!(it, Node::Func(_)) || tool == Tool::Oxlint && matches!(it, Node::Class(_));
        let is_top_level = self.ignore_top_level_functions
            && cx.state.enclosed.find(Node::Func(func), |_, it| encloses(it).then_some(())).is_none();
        if is_top_level {
            cx.state.count += 1;
        }
        let Some(max) = self.max else {
            return;
        };
        let in_blocks = cx.state.in_blocks.get(func.id().idx()).map_or(0, |it| *it as usize);
        let body = func.body_statements();
        // oxlint doesn't count directives.
        let directives = match tool {
            Tool::Oxlint => body.map_or(0, |it| it.iter().take_while(|it| it.directive().is_some()).count()),
            Tool::Eslint => 0,
        };
        let count = body.map_or(0, List::len) - directives + in_blocks;
        if count <= max {
            return;
        }
        match is_top_level {
            true => cx.state.exceeding.push((func, count)),
            false => Self::report(func, count, max, cx),
        }
    }

    /// A single top-level function is assumed to be a module wrapper.
    fn finish(&self, cx: &mut Cx<'_, Self>) {
        let Some(max) = self.max else {
            return;
        };
        // oxlint counts the functions that have too many statements instead.
        let count = if cx.language().is_oxlint() { cx.state.exceeding.len() } else { cx.state.count };
        if count == 1 {
            return;
        }
        for (func, count) in std::mem::take(&mut cx.state.exceeding) {
            Self::report(func, count, max, cx);
        }
    }
}
