//! Gives back the memory of a checked file's `PrivateBodies`. Every node keeps its id.

use super::{BindTime, FileId, Files, ModuleTrees, rename_private_names, retire};
use crate::bind::{Bound, FlowId};
use crate::hir::{self, ExprId, Fixed, FnId, LazyCellsRef, Run, StmtId};
use crate::resolve::Host;
use crate::session::Arena;
use crate::types::PrivateBodies;
use crate::util::SharedSort;
use bun_threading::Guarded;
use std::borrow::Cow;
use std::mem::MaybeUninit;
use std::ops::Range;
use std::sync::OnceLock;

/// What a trimmed file needs to be parsed again.
#[derive(Copy, Clone)]
pub struct Reparser<'s> {
    pub host: &'s dyn Host,
    /// Runs its second argument on another thread. The checker may have next to no stack left.
    pub with_more_stack: fn(&dyn Host, &(dyn Fn() + Sync)),
}

/// Calls `$each` with each field of `Kept` and the lists that it's about.
macro_rules! trimmed_lists {
    ($each:ident) => {
        $each!(exprs: hir.exprs, hir.expr_flags, bound.expr_parent);
        $each!(exprs: bound.expr_symbol.short, bound.expr_flow.short);
        $each!(stmts: hir.stmts, bound.stmt_parent);
        $each!(stmts: bound.stmt_scope.short, bound.stmt_flow.short);
        $each!(props: hir.props);
        $each!(calls: hir.calls);
        $each!(flow: bound.flow);
    };
}

struct Kept<'s> {
    exprs: &'s [Run],
    stmts: &'s [Run],
    props: &'s [Run],
    calls: &'s [Run],
    flow: &'s [Run],
}

/// Empty but for the `trimmed_lists`.
struct Parsed<'s> {
    hir: hir::File<'s>,
    bound: Bound<'s>,
}

struct Whole<'s> {
    files: &'s Files<'s>,
    file: FileId,
    reparser: Reparser<'s>,
    parsed: OnceLock<&'s Parsed<'s>>,
}

impl<'s> Whole<'s> {
    fn get(&self) -> &'s Parsed<'s> {
        self.parsed.get_or_init(|| {
            let parsed = Guarded::new(self.parse());
            if parsed.lock().is_none() {
                let parse = || *parsed.lock() = self.parse();
                (self.reparser.with_more_stack)(self.reparser.host, &parse);
            }
            let parsed = *parsed.lock();
            // There was no memory for a stack.
            parsed.unwrap_or_else(|| bun_core::out_of_memory())
        })
    }

    /// `None`: the stack ran out.
    #[inline(never)]
    fn parse(&self) -> Option<&'s Parsed<'s>> {
        let (files, module) = (self.files, self.files.module(self.file));
        let arena = files.thread_arena();
        // As `Files::load_one` parsed it.
        let (language_name, is_lib, specifies_esm) = match module.content_mapped {
            Some(info) => (&info.virtual_file_name[..], false, false),
            None => (module.file_name(), module.is_lib(), module.specifies_esm),
        };
        let (mut hir, bound) = Files::parse_and_bind(
            arena,
            self.reparser.host,
            files.options.for_parsing(),
            &files.atoms,
            language_name,
            is_lib,
            specifies_esm,
            Cow::Borrowed(&files.hir(self.file).text),
            BindTime::Now,
        );
        if hir.has_errors {
            return None;
        }
        rename_private_names(&mut hir, &bound, &files.atoms, module.file_name());
        let all = Parsed { hir, bound };
        let lists = arena.alloc(Parsed {
            hir: hir::File::empty_in(arena),
            bound: Bound::empty_in(arena),
        });
        macro_rules! copy {
            ($runs:ident: $($($list:ident).+),*) => {
                $(lists$(.$list)+ = Fixed::copied_in(arena, &all$(.$list)+).into();)*
            };
        }
        trimmed_lists!(copy);
        Some(lists)
    }
}

/// For each flow node: whether control flow analysis can get there from one of `starts`.
fn reachable_flow(bound: &Bound<'_>, starts: impl Iterator<Item = FlowId>) -> Vec<bool> {
    let mut pending: Vec<FlowId> = starts.collect();
    let mut is_reached = vec![false; bound.flow.len()];
    while let Some(flow) = pending.pop() {
        if let Some(is_reached @ false) = is_reached.get_mut(flow.idx()) {
            *is_reached = true;
            pending.extend(bound.flow[flow.idx()].antecedents(&bound.flow_edges));
        }
    }
    is_reached
}

impl<'s> Kept<'s> {
    fn outside(bodies: &PrivateBodies<'s>, trees: &ModuleTrees<'s>, arena: &'s Arena) -> Kept<'s> {
        let ModuleTrees { hir, bound, .. } = trees;
        let exprs = Run::all_in(bodies.are_outside(hir.exprs.iter().map(|it| it.pos)), arena);
        let stmts = bodies.are_outside(hir.stmts.iter().map(|it| it.start));
        let stmts = Run::all_in(stmts, arena);
        let props = Run::all_in(bodies.are_outside(hir.props.iter().map(|it| it.pos)), arena);
        let calls = (hir.calls.iter()).map(|it| Run::find(exprs, it.callee.idx()).is_some());
        let calls = Run::all_in(calls, arena);
        let kept = |runs: &'s [Run]| runs.iter().flat_map(Run::indexes).map(|it| it as u32);
        let fns = (bound.fns.iter().zip(0u32..))
            .zip(bodies.are_outside(hir.fns.iter().map(|it| it.start)));
        let fns = fns.zip(hir.fns.iter());
        let inferred = fns.filter(|((_, is_outside), it)| *is_outside && it.ret.is_none());
        let starts = (kept(exprs).map(|e| bound.flow_of_expr(ExprId(e))))
            .chain(kept(stmts).map(|s| bound.flow_of_stmt(StmtId(s))))
            .chain(inferred.flat_map(|(((info, f), _), _)| [info.end, bound.exit_of(FnId(f))]));
        let flow = Run::all_in(reachable_flow(bound, starts).into_iter(), arena);
        Kept {
            exprs,
            stmts,
            props,
            calls,
            flow,
        }
    }
}

impl<'s> Files<'s> {
    /// Call when the task that checked `file` has ended. The memory goes back when the tasks that run now have ended.
    ///
    /// # Safety
    /// Every reference into the trees of `file` that's alive now belongs to a `ReadingTask` that doesn't `repin`. Nothing
    /// changes or frees those trees before the last task has ended.
    pub unsafe fn trim_bodies(&'s self, file: FileId, reparser: Reparser<'s>, is_any_size: bool) {
        let cell = &self.modules[file.idx()];
        let trees = cell.trees();
        let hir = &trees.hir;
        // The lists take about twice as much as their text, and nothing smaller goes back.
        let min_bytes = match is_any_size {
            true => 0,
            false if bun_alloc::CAN_DISCARD_PAGES => {
                bun_alloc::mimalloc::mi_os_minimal_purge_size() as u32
            }
            false => return,
        };
        if !cell.adds_no_globals || !hir.owns_its_lists() || hir.source_len < min_bytes {
            return;
        }
        let Some(bodies) = PrivateBodies::of(trees).filter(|it| it.bytes() >= min_bytes) else {
            return;
        };

        let arena = self.thread_arena();
        let kept = Kept::outside(&bodies, trees, arena);
        let whole: &'s Whole<'s> = arena.alloc(Whole {
            files: self,
            file,
            reparser,
            parsed: OnceLock::new(),
        });
        let copy = arena
            .alloc(MaybeUninit::<ModuleTrees<'s>>::uninit())
            .as_mut_ptr();
        // SAFETY: an arena drops nothing, so `trees` remains the only owner, and its one `&mut` is replaced. Nothing is
        // written through the copy's pointers, and by the caller's contract they stay valid.
        let copy = unsafe {
            copy.copy_from_nonoverlapping(trees, 1);
            (&raw mut (*copy).hir.lazy.cells).write(LazyCellsRef::Shared(&hir.lazy.cells));
            &mut *copy
        };
        let mut unused: Vec<Range<usize>> = Vec::new();
        macro_rules! trim {
            ($runs:ident: $($($list:ident).+),*) => {$(
                unused.extend(copy$(.$list)+.room_in_block());
                copy$(.$list)+.trim(kept.$runs, || &whole.get()$(.$list)+, arena);
            )*};
        }
        trimmed_lists!(trim);
        cell.read_from_now_on(copy);

        unused.shared_sort_unstable_by_key(|room| room.start);
        unused.dedup_by(|next, room| {
            let is_adjacent = room.end == next.start;
            if is_adjacent {
                room.end = next.end;
            }
            is_adjacent
        });
        // SAFETY: only `trees` leads to them, and only the running tasks have that (caller contract).
        unsafe { retire::discard_after_tasks(self.session, unused) };
    }
}
