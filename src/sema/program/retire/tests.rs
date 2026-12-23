#![cfg(not(miri))]

use super::*;
use crate::hir::StmtId;
use crate::program::code_test_host::{StatementsHost, TestBuild, load_files};
use crate::program::few_in;
use crate::util::memory::Newest;
use bun_alloc::{BlockChunk, MimallocArena};
use std::sync::Barrier;

static ONE_TEST_AT_A_TIME: Guarded<()> = Guarded::new(());

const SOURCES: &[(&str, &str)] = &[
    (
        "/main.ts",
        "import \"./a\"\n\
         import \"./first\"\n\
         import \"./second\"\n\
         import \"./late\"\n\
         import \"./one\"\n\
         import \"./barrel\"\n\
         import \"./rest\"",
    ),
    ("/a.ts", "import \"./b\""),
    ("/b.ts", "import \"./a\""),
    ("/first.ts", "import \"./a\""),
    ("/second.ts", "import \"./a\""),
    ("/late.ts", "import \"./mid\""),
    ("/mid.ts", "import type far from \"./far\""),
    ("/far.ts", "import \"./a\""),
    ("/one.ts", "import \"./two\""),
    ("/two.ts", "import \"./one\""),
    ("/barrel.ts", "import \"./x\""),
    ("/x.ts", "import \"./a\""),
    ("/rest.ts", "import \"./a\""),
];

fn free_block_of(session: &Session) {
    let slices = Newest::<AtomicU64, _>::new_in(session);
    for _ in 0..2 {
        slices.replace_and_free(0, 32, free_after_tasks, |_| {});
    }
}

fn count_unread_blocks() -> usize {
    TASKS.lock().unread.len()
}

#[test]
fn block_is_freed_after_readers() {
    let _alone = ONE_TEST_AT_A_TIME.lock();
    let session = Session::new();
    // SAFETY: `free_block_of` reads no slice that it has replaced.
    unsafe { session.set_readers_are_tasks() };
    let early = ReadingTask::begin();
    free_block_of(&session);
    let late = ReadingTask::begin();
    free_block_of(&session);
    drop(late);
    assert_eq!(count_unread_blocks(), 2);
    drop(early);
    assert_eq!(count_unread_blocks(), 0);
}

#[test]
fn ended_session_drops_blocks() {
    let _alone = ONE_TEST_AT_A_TIME.lock();
    let session = Session::new();
    // SAFETY: `free_block_of` reads no slice that it has replaced.
    unsafe { session.set_readers_are_tasks() };
    let reading = ReadingTask::begin();
    free_block_of(&session);
    drop(session);
    assert_eq!(count_unread_blocks(), 0);
    drop(reading);
}

/// A thread is stopped in the middle of `free_block`, and the arena fills the rest of the chunk meanwhile.
#[test]
fn late_free_keeps_page_in_use() {
    let page_size = bun_alloc::page_size();
    let arena = MimallocArena::new();
    let (first, _) = arena.alloc_block(16).expect("it shares a chunk");
    // The block ends in the middle of a page.
    let size = 8 * page_size + page_size / 2 - (first.addr().get() + 16) % page_size;
    let (block, chunk) = arena.alloc_block(size).expect("it shares a chunk");
    let pointers = (
        AtomicPtr::new(block.as_ptr()),
        AtomicPtr::new(chunk.as_ptr()),
    );
    let (has_begun, is_full) = (Barrier::new(2), Barrier::new(2));
    let laid = std::thread::scope(|scope| {
        scope.spawn(|| {
            let block = NonNull::new(pointers.0.load(Relaxed)).expect("it is not null");
            let chunk = NonNull::new(pointers.1.load(Relaxed)).expect("it is not null");
            // SAFETY: nothing uses the block, and it is freed once.
            let free = unsafe { BlockChunk::begin_free(chunk, block, size) };
            has_begun.wait();
            is_full.wait();
            free.finish();
        });
        has_begun.wait();
        let laid = arena.alloc_block(64);
        if let Some((block, _)) = laid {
            // SAFETY: it is 64 bytes long, and nothing else uses it.
            unsafe { block.write_bytes(0xab, 64) };
        }
        while arena
            .alloc_block(MimallocArena::MAX_SHARED_BLOCK)
            .is_some_and(|(_, filled)| filled == chunk)
        {}
        is_full.wait();
        laid
    });
    let (block, its_chunk) = laid.expect("it shares a chunk");
    assert_eq!(its_chunk, chunk);
    // SAFETY: it is 64 bytes long, and it lives as long as the arena.
    let bytes = unsafe { std::slice::from_raw_parts(block.as_ptr(), 64) };
    assert!(bytes.iter().all(|&byte| byte == 0xab));
}

#[test]
#[cfg(target_os = "linux")]
fn small_frees_give_back_the_granule_that_they_empty() {
    use bun_alloc::mimalloc::Opt;
    unsafe extern "C" {
        safe fn mi_option_get(option: u32) -> core::ffi::c_long;
    }
    const GRANULE: usize = 512 << 10;
    const SIZE: usize = 100 << 10;
    let _alone = ONE_TEST_AT_A_TIME.lock();
    let arena = MimallocArena::new();
    let laid = std::iter::from_fn(|| arena.alloc_block(SIZE));
    let mut laid = laid.peekable();
    let chunk = laid.peek().expect("it shares a chunk").1;
    let blocks: Vec<_> = laid.take_while(|it| it.1 == chunk).map(|it| it.0).collect();
    let kept = blocks[blocks.len() / 2];
    let before = mi_option_get(Opt::MinimalPurgeSize as u32);
    Opt::MinimalPurgeSize.set((GRANULE >> 10) as isize);
    for &block in &blocks {
        // SAFETY: it is that long, nothing else uses it, and it is freed once.
        unsafe {
            block.write_bytes(0xab, SIZE);
            if block != kept {
                BlockChunk::free_block(chunk, block, SIZE);
            }
        }
    }
    Opt::MinimalPurgeSize.set(before as isize);
    let granules_of =
        |it: NonNull<u8>| it.addr().get() / GRANULE..=(it.addr().get() + SIZE - 1) / GRANULE;
    let (first, last) = (
        granules_of(blocks[0]),
        granules_of(blocks[blocks.len() - 1]),
    );
    let mut discarded = 0;
    for &block in &blocks {
        let granule = granules_of(block).start().to_owned();
        let stays = granules_of(kept).contains(&granule) || granule == *first.start();
        // SAFETY: `kept` keeps the chunk alive, and the byte was written.
        let byte = unsafe { block.read_volatile() };
        // The chunk may end inside its last granule.
        if stays || granule != *last.end() {
            assert_eq!(byte, if stays { 0xab } else { 0 });
        }
        discarded += usize::from(byte == 0);
    }
    assert!(discarded * SIZE >= 3 * GRANULE);
}

struct Program<'a, 's> {
    files: &'a Files<'s>,
}

impl Drop for Program<'_, '_> {
    fn drop(&mut self) {
        self.files.watch_no_more();
    }
}

impl Program<'_, '_> {
    fn file(&self, path: &str) -> FileId {
        let file = self.files.by_path.get(path.as_bytes());
        file.expect("it is loaded")
    }

    fn let_trees_go_behind(&self, paths: &[&str]) {
        let listed: Vec<FileId> = paths.iter().map(|path| self.file(path)).collect();
        self.files.let_trees_go_behind(&listed);
    }

    fn commit_in_a_task(&self, paths: &[&str]) {
        let _task = ReadingTask::begin();
        for path in paths {
            self.files.note_commit(self.file(path));
        }
    }

    fn states_of<const N: usize>(&self, paths: [&str; N]) -> [u8; N] {
        paths.map(|path| self.files.modules[self.file(path).idx()].state.load(SeqCst))
    }

    fn has_statements(&self, path: &str) -> bool {
        !self.files.hir(self.file(path)).stmts.is_empty()
    }
}

fn with_program(test: impl FnOnce(&Program<'_, '_>)) {
    with_export_stars_in(&[], test);
}

fn note_export_star(files: &mut Files<'_>, path: &str) {
    let file = files.by_path.get(path.as_bytes()).expect("it is loaded");
    let arena = files.arena;
    let bound = &mut files.modules[file.idx()].trees_mut().bound;
    bound.export_stars = few_in(vec![(bound.file_symbol, StmtId(0))], arena);
}

fn with_export_stars_in(paths: &[&str], test: impl FnOnce(&Program<'_, '_>)) {
    let _alone = ONE_TEST_AT_A_TIME.lock();
    let host = StatementsHost {
        files: SOURCES,
        ..StatementsHost::default()
    };
    let session = Session::new();
    let mut files = load_files(&session, &TestBuild::new(&host, &["/main.ts"]));
    for path in paths {
        note_export_star(&mut files, path);
    }
    test(&Program { files: &files });
}

#[test]
fn trees_go_while_a_file_is_left_to_lower_and_none_behind_the_last() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/second.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/main.ts", "/first.ts"]);
        assert_eq!(program.states_of(["/first.ts"]), [GONE]);

        let spans_the_rest = ReadingTask::begin();
        program.commit_in_a_task(&["/second.ts"]);
        assert_eq!(program.states_of(["/second.ts"]), [HERE]);
        program.files.note_commit(program.file("/rest.ts"));
        drop(spans_the_rest);
        assert_eq!(program.states_of(["/second.ts", "/rest.ts"]), [HERE, HERE]);

        program.files.watch_no_more();
        assert_eq!(AWAITED_COMMITS.load(SeqCst), 0);
    });
}

#[test]
fn a_tree_stays_until_every_file_that_can_reach_it_is_committed() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/late.ts", "/mid.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/main.ts", "/mid.ts"]);
        assert_eq!(
            program.states_of(["/main.ts", "/mid.ts", "/far.ts"]),
            [GONE, HERE, HERE]
        );
        {
            let _task = ReadingTask::begin();
            assert!(program.has_statements("/far.ts"));
            program.files.note_commit(program.file("/late.ts"));
        }
        assert_eq!(
            program.states_of(["/late.ts", "/mid.ts", "/far.ts"]),
            [GONE, GONE, GONE]
        );
    });
}

#[test]
fn files_that_import_each_other_go_together() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/one.ts", "/two.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/main.ts", "/one.ts"]);
        assert_eq!(program.states_of(["/one.ts", "/two.ts"]), [HERE, HERE]);
        program.commit_in_a_task(&["/two.ts"]);
        assert_eq!(program.states_of(["/one.ts", "/two.ts"]), [GONE, GONE]);
    });
}

fn states_once_barrel_and_x_are_committed(program: &Program<'_, '_>) -> [u8; 3] {
    program.let_trees_go_behind(&["/main.ts", "/barrel.ts", "/x.ts", "/rest.ts"]);
    program.commit_in_a_task(&["/main.ts", "/barrel.ts", "/x.ts"]);
    program.states_of(["/main.ts", "/barrel.ts", "/x.ts"])
}

#[test]
fn a_file_with_an_export_star_stays_with_what_it_refers_to() {
    with_program(|program| {
        assert_eq!(
            states_once_barrel_and_x_are_committed(program),
            [GONE, GONE, GONE]
        );
    });
    with_export_stars_in(&["/barrel.ts"], |program| {
        assert_eq!(
            states_once_barrel_and_x_are_committed(program),
            [GONE, HERE, HERE]
        );
    });
}

fn with_trees_of_first_gone(test: impl FnOnce(&Program<'_, '_>)) {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/main.ts", "/first.ts"]);
        assert_eq!(program.states_of(["/first.ts"]), [GONE]);
        test(program);
    });
}

#[test]
#[should_panic(expected = "the trees of /first.ts are read after they were freed")]
fn a_task_that_reads_trees_that_are_gone_panics() {
    with_trees_of_first_gone(|program| {
        let _task = ReadingTask::begin();
        program.has_statements("/first.ts");
    });
}

#[test]
#[should_panic(expected = "the trees of /first.ts are read after they were freed")]
fn trees_that_are_gone_do_not_come_back_when_the_watch_ends() {
    with_trees_of_first_gone(|program| {
        program.files.watch_no_more();
        assert_eq!(program.states_of(["/first.ts"]), [GONE]);
        program.has_statements("/first.ts");
    });
}

#[test]
#[should_panic(expected = "the trees of /first.ts are read after they were freed")]
fn keeping_trees_that_are_gone_panics() {
    with_trees_of_first_gone(|program| program.files.keep_tree(program.file("/first.ts")));
}

#[test]
fn what_stays_of_a_file_is_read_when_its_trees_are_gone() {
    with_trees_of_first_gone(|program| {
        let first = &program.files.modules[program.file("/first.ts").idx()];
        assert_eq!(first.file_name(), b"/first.ts");
    });
}

fn assert_first_is_kept_behind_all_commits(program: &Program<'_, '_>) {
    program.commit_in_a_task(&["/rest.ts"]);
    assert_eq!(program.states_of(["/first.ts", "/second.ts"]), [KEPT, GONE]);
    assert!(program.has_statements("/first.ts"));
}

#[test]
fn a_tree_kept_before_the_watch_stays_behind_all_commits() {
    with_program(|program| {
        program.files.keep_tree(program.file("/first.ts"));
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/second.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/main.ts", "/first.ts", "/second.ts"]);
        assert_first_is_kept_behind_all_commits(program);
    });
}

#[test]
fn a_tree_kept_by_a_task_that_can_reach_it_stays_behind_all_commits() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/second.ts", "/rest.ts"]);
        program.commit_in_a_task(&["/first.ts", "/second.ts"]);
        {
            let _task = ReadingTask::begin();
            program.files.keep_tree(program.file("/first.ts"));
            program.files.note_commit(program.file("/main.ts"));
        }
        assert_first_is_kept_behind_all_commits(program);
    });
}

#[test]
fn a_watch_that_ends_between_two_commits_awaits_no_commit() {
    with_program(|program| {
        let before = AWAITED_COMMITS.load(SeqCst);
        program.let_trees_go_behind(&["/first.ts", "/main.ts"]);
        program.commit_in_a_task(&["/first.ts"]);
        program.files.watch_no_more();
        assert_eq!(AWAITED_COMMITS.load(SeqCst), before);
    });
}

#[test]
fn trees_go_while_a_task_that_outlasts_the_others_runs() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/rest.ts"]);
        let long_task = ReadingTask::begin();
        // SAFETY: it has read nothing.
        unsafe { ReadingTask::repin() };
        program.commit_in_a_task(&["/main.ts", "/first.ts"]);
        assert_eq!(program.states_of(["/first.ts"]), [HERE]);

        // SAFETY: as above.
        unsafe { ReadingTask::repin() };
        drop(ReadingTask::begin());
        assert_eq!(program.states_of(["/first.ts"]), [GONE]);

        drop(long_task);
        program.files.watch_no_more();
        assert_eq!(AWAITED_COMMITS.load(SeqCst), 0);
    });
}

#[test]
fn trees_stay_until_the_task_that_committed_them_ends() {
    with_program(|program| {
        program.let_trees_go_behind(&["/main.ts", "/first.ts", "/rest.ts"]);
        let long_task = ReadingTask::begin();
        // The watch of `first.ts` begins with the commit of its importer.
        program.files.note_commit(program.file("/first.ts"));
        program.files.note_commit(program.file("/main.ts"));
        drop(ReadingTask::begin());
        // SAFETY: it has read nothing.
        unsafe { ReadingTask::repin() };
        drop(ReadingTask::begin());
        assert_eq!(program.states_of(["/main.ts", "/first.ts"]), [HERE, HERE]);

        drop(long_task);
        assert_eq!(program.states_of(["/main.ts", "/first.ts"]), [GONE, GONE]);
    });
}

#[test]
fn a_watch_that_ends_early_awaits_no_commit() {
    with_program(|program| {
        let before = AWAITED_COMMITS.load(SeqCst);
        program.let_trees_go_behind(&["/main.ts"]);
        program.files.watch_no_more();
        assert_eq!(AWAITED_COMMITS.load(SeqCst), before);
    });
}
