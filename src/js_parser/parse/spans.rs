//! What `bun test --coverage` needs of the parse pass.

use bun_ast::coverage::{AddCounters, Span, Written};
use bun_ast::{Loader, Loc, Stmt, StmtNodeList, StoreRef};
use bun_options_types::tsconfig::TSConfig;

use crate::defines::Define;
use crate::lexer::{Lexer, T};
use crate::p::P;
use crate::parse::parse_entry::Options;
use crate::parser::{ParseStatementOptions, StatementScope};

impl<'a, const TYPESCRIPT: bool> P<'a, '_, TYPESCRIPT> {
    #[cold]
    #[inline(never)]
    fn add_span(spans: &mut Vec<Span>, [loc, start, rest]: [Loc; 3], next: usize) {
        spans.push(Span {
            loc: loc.start as u32,
            start: start.start as u32,
            rest: rest.start as u32,
            next: next as u32,
        });
    }

    #[inline]
    pub(crate) fn save_span_of_operand(&mut self, loc: Loc, start: Loc, rest: Loc) {
        if let Some(spans) = &mut self.spans {
            Self::add_span(&mut spans.operands, [loc, start, rest], self.lexer.start);
        }
    }

    #[inline]
    pub(crate) fn save_span_of_item(&mut self, loc: Loc, start: Loc) {
        if let Some(spans) = &mut self.spans {
            Self::add_span(&mut spans.items, [loc, start, start], self.lexer.start);
        }
    }

    #[inline]
    pub(crate) fn save_span_of_list(&mut self, start: Loc) {
        if let Some(spans) = &mut self.spans {
            Self::add_span(&mut spans.lists, [start; 3], self.lexer.start);
        }
    }

    fn with_written(&mut self, stmts: &mut StmtNodeList, then: &mut dyn FnMut(Written<'_>)) {
        then(Written {
            text: self.lexer.contents,
            stmts: StoreRef::from_bump(stmts),
            spans: *self.spans.take().unwrap_or_default(),
            comments: &self.lexer.all_comments,
            arena: self.arena,
            name_of: &|it| self.load_name_from_ref(it).into(),
        });
    }

    /// Returns `stmts` with their counters.
    #[cold]
    pub(crate) fn add_counters(
        &mut self,
        add: AddCounters,
        directives: &[Stmt],
        stmts: &[Stmt],
    ) -> &'a mut [Stmt] {
        let all = self.arena.alloc_slice_copy(&[directives, stmts].concat());
        let (mut all, mut counters) = (StmtNodeList::new_mut(all), None);
        self.with_written(&mut all, &mut |it| counters = add(it));
        self.coverage_counters = counters;
        let (directives, stmts) = all.slice_mut().split_at_mut(directives.len());
        debug_assert!(directives.iter().all(|it| it.as_count().is_none()));
        stmts
    }

    fn parse_as_written(&mut self, then: &mut dyn FnMut(Written<'_>)) -> crate::CrateResult<()> {
        self.spans = Some(Box::default());
        self.lexer.track_comments = true;
        self.lexer.track_every_comment = true;
        self.lexer.step();
        self.lexer.next()?;
        if self.lexer.token == T::THashbang {
            self.lexer.next()?;
        }
        let mut opts = ParseStatementOptions {
            scope: StatementScope::Module,
            allow_directive_prologue: true,
            ..Default::default()
        };
        let stmts = self.parse_stmts_up_to(T::TEndOfFile, &mut opts)?;
        if self.log().errors.get() == 0 {
            self.with_written(&mut stmts.into(), then);
        }
        Ok(())
    }
}

/// As the module loader parses it. `then` is not called if it has a syntax error.
pub fn parse_as_written(
    loader: Loader,
    ts_config: TSConfig,
    text: &[u8],
    then: &mut dyn FnMut(Written<'_>),
) {
    let arena = bun_alloc::Arena::new();
    let mut ast_memory_allocator = bun_ast::ASTMemoryAllocator::borrowing(&arena);
    let _ast_scope = ast_memory_allocator.enter();
    let source = bun_ast::Source::init_path_string(&b""[..], text);
    let (define, log) = (Define::default(), bun_ast::Log::init());
    let mut options = Options::init(Default::default(), loader);
    options.apply_ts_config(ts_config);
    options.features.top_level_await = true;
    options.suppress_warnings_about_weird_code = true;
    if source.check_parseable_len(&log, "File").is_err() {
        return;
    }
    let lexer = Lexer::init_without_reading(&log, &source, &arena);
    let _ = match options.ts {
        true => P::<true>::init(&arena, &source, &define, lexer, options).parse_as_written(then),
        false => P::<false>::init(&arena, &source, &define, lexer, options).parse_as_written(then),
    };
}
