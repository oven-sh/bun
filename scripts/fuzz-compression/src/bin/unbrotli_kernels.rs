#![no_main]
//! Whatever safe code passes to `bun_highway::brotli_decoder`, the worst that happens is a panic.

use bun_core::vec::append_with;
use bun_highway::brotli_decoder::*;
use fuzz_compression::allocator::place_new_memory;
use fuzz_compression::brotli::{Program, Random, require};
use fuzz_compression::{Choices, assert_written, dump, exact, fuzz, hash, print_for_mutants, race};
use std::hint::black_box;

fuzz!(run);

fn run(mut choices: Choices<'_>) {
    std::panic::set_hook(Box::new(|it| dump(&[], &it.location())));
    place_new_memory(choices.byte().saturating_sub(128).into());
    let (kind, program) = (choices.byte(), choices.rest());
    _ = std::panic::catch_unwind(|| match kind % 4 {
        0 => symbol_lists(&mut Program(program)),
        _ => machine(&mut Program(program)),
    });
}

fn bytes(program: &mut Program<'_>) -> Box<[u8]> {
    let (len, mask, mut random) = (program.len() % 5000, program.byte(), program.random());
    let given = program
        .0
        .split_off(..program.0.len().min(len % 64 * (mask % 2)))
        .unwrap();
    given
        .iter()
        .copied()
        .chain((given.len()..len).map(|_| random.next() as u8 & !(mask as u8 / 2 % 16)))
        .collect()
}

fn input<'a>(program: &mut Program<'_>, bytes: &'a [u8]) -> Input<'a> {
    let (bit_count, bits) = (program.any() as u32, program.random().next());
    Input {
        bytes,
        bits,
        bit_count,
    }
}

fn symbol_lists(program: &mut Program<'_>) {
    let mut lists = SymbolLists::new().unwrap();
    while !program.0.is_empty() {
        match program.byte() % 8 {
            0 => lists.clear(program.any() as u32, program.byte() as u8),
            1 => lists.clear(704, 8),
            2 => lists.set(
                [(); 4].map(|()| program.byte() as u8),
                [(); 4].map(|()| program.any() as u32),
            ),
            3 => {
                let (at, count) = (program.byte() % 32, program.byte());
                let entry = CodeLength::new(program.byte() as u8 % 18, program.byte() as u8 % 6);
                lists.code_lengths[at..]
                    .iter_mut()
                    .take(count)
                    .for_each(|it| *it = entry);
            }
            4 => {
                let (lowest, mut random) = (program.byte() % 18, program.random());
                let entry = |_| {
                    CodeLength::new(
                        (lowest + random.below(18 - lowest)) as u8,
                        random.below(6) as u8,
                    )
                };
                lists.code_lengths = std::array::from_fn(entry);
            }
            5 => {
                let (count, mut random) = (program.len() % 1024, program.random());
                (0..count).for_each(|_| _ = lists.push_length(random.next()));
            }
            _ => {
                let bytes = bytes(program);
                race::while_changing(&*bytes, || lists.read_lengths(&mut input(program, &bytes)));
            }
        }
        let sum = (0..16)
            .flat_map(|length| lists.of_length(length))
            .sum::<u32>();
        print_for_mutants(|| sum.into());
        // A branch, for MemorySanitizer and Valgrind.
        if sum % 251 == 0 {
            black_box((
                lists.only_symbol(),
                lists.usual_length(),
                lists.percent_beyond(Root::Bits8),
            ));
        }
    }
}

/// A few kinds of entries, each of them many times.
fn table<T: Copy>(
    program: &mut Program<'_>,
    len: usize,
    mut entry: impl FnMut(&mut Random) -> T,
) -> Box<[T]> {
    let (kinds, mut random) = (1 + program.byte(), program.random());
    let kinds: Vec<_> = (0..kinds).map(|_| entry(&mut random)).collect();
    (0..len)
        .map(|_| kinds[random.len(kinds.len()) - 1])
        .collect()
}

fn forever<T: ?Sized>(value: &T) -> &'static T {
    // SAFETY: what refers to it is dropped before it.
    unsafe { &*std::ptr::from_ref(value) }
}

fn machine(program: &mut Program<'_>) {
    let (mut random, wild) = (program.random(), program.byte() % 16);
    let index_bits =
        [(); 32].map(|()| random.below(12).saturating_sub(7 + random.below(2) * wild) as u8);
    let max_skipped = random.len(255);
    let words = vec![0; (4..25).map(|it| it << index_bits[it]).sum::<usize>() + max_skipped + 28];
    let words: Box<[u8]> = words
        .iter()
        .map(|_| random.below(128 + 8 * wild) as u8)
        .collect();
    let transforms = [(); TRANSFORMS].map(|()| Transform {
        prefix: [1; 8],
        suffix: [2; 8],
        prefix_length: random.below(9) as u8,
        suffix_length: random.below(9) as u8,
        skipped: (max_skipped + 1 - random.len(max_skipped + 1)) as u8,
        omitted: random.len(255) as u8 - 1,
        uppercased: random.len(255) as u8 - 1,
    });
    let inserts = [(); 24].map(|()| {
        (
            random.len(40 << (wild % 11)) as u16 - 1,
            random.len(255) as u8 - 1,
        )
    });
    let format = Box::new(Format::new(
        &inserts,
        forever(&words),
        index_bits,
        &transforms,
    ));
    let [last, second_last] = [77, 8].map(|end| [(); 256].map(|()| (end - random.len(end)) as u8));
    let parts = Box::new(ContextParts::new(&last, &second_last));

    let [literal_root, command_root] =
        [(); 2].map(|()| [Root::Bits8, Root::Bits9, Root::Bits10][program.byte() % 3]);
    let [more_commands, more_distances] = [program.len() % 3000, program.len() % 3000];
    let commands = table(
        program,
        command_root as usize + more_commands,
        |random| match random.below(16) {
            0 => Command::link(
                (more_commands + 8).saturating_sub(random.len(3000)),
                random.next() as u32 % (wild as u32 + 1),
            ),
            1 if wild > 8 => Command::link(random.next() as usize, random.next() as u32),
            _ => {
                let bits = [(); 2].map(|()| random.len(2 + wild * 23 / 15) as u8 - 1);
                Command::new(
                    random.len(32) as u8 - 1,
                    bits,
                    1 + random.len(30 << (wild % 12)) as u16,
                    random.below(5) as u8,
                )
                .with_code_length(random.next() as u32)
            }
        },
    );
    let far = 1 + program.any() % (1 << 32);
    let distances = table(program, 255 + more_distances, |random| {
        match random.below(16) {
            0 => Distance::link(
                (more_distances + 8).saturating_sub(random.len(3000)),
                random.next() as u32 % (wild as u32 + 1),
            ),
            1 if wild > 8 => Distance::link(random.next() as usize, random.next() as u32),
            2..6 => Distance::from_recent(random.below(4) as u8, random.below(7) as i8 - 3)
                .with_code_length(random.next() as u32),
            _ => Distance::new(
                random.len(2 + 2 * wild) as u32 - 1,
                random.len(far) as u32 - 1,
            )
            .with_code_length(random.next() as u32),
        }
    });
    let trees = [(); 3].map(|()| {
        let usual = program.byte();
        table(program, Symbol::REACH, |random| match random.below(16) {
            0 if usual % 2 == 0 => Symbol::link(random.below(1024), random.below(16) as u32),
            1 if wild > 4 => Symbol::new(random.below(1 << 26) as u32, random.next() as u32),
            _ if usual >= 128 => {
                Symbol::for_literal(random.next() as u8, usual as u32 / 2, true, &parts)
            }
            _ => Symbol::for_literal(
                random.next() as u8,
                random.next() as u32,
                random.below(4) == 0,
                &parts,
            ),
        })
    });
    let trees = trees.each_ref().map(|it| it.as_array().unwrap());
    let (dictionary, first_position) = (bytes(program), program.any() as isize);
    let meta_block = MetaBlock {
        format: forever(&format),
        context_parts: forever(&parts),
        literal_root,
        command_root,
        commands: &commands,
        distances: &distances,
        distance_step: program.any() as u32,
        max_backward_distance: program.any(),
        padded_dictionary: &dictionary,
        destination: append_with(&mut Vec::with_capacity(300), 300, |mut it| {
            Destination::new(&mut it, first_position)
        }),
        owner: Frame::current(),
    };
    let mut place = Box::new(None);
    Machine::begin(&mut place, &meta_block, trees[0]);
    let Some(machine) = &mut *place else {
        return;
    };
    while !program.0.is_empty() {
        match program.byte() % 8 {
            0 => machine.set_literal_tree(trees[program.byte() % 3]),
            1 => machine
                .set_literal_trees(trees[0])
                .fill_with(|| trees[random.len(3) - 1]),
            2 => _ = machine.set_command_tree(more_commands.wrapping_sub(program.any())),
            3 => _ = machine.set_distance_trees([(); 4].map(|()| program.byte() as u8 % 13)),
            4 => machine.max_insert = !program.any() as u32,
            _ => {
                let (bytes, mut window) = (
                    bytes(program),
                    exact(&vec![wild as u8 * 17; SLACK + program.len() % 40_000]),
                );
                let room = window.len() - SLACK + 1;
                let [limit, lap] = [(); 2].map(|()| room.saturating_sub(program.any()));
                let mut progress = Progress {
                    input: input(program, &bytes),
                    position: [0, limit][program.byte() % 2].abs_diff(program.any()),
                    remaining: [(); 3].map(|()| program.any().min(20_000) as u32 ^ 0x1000),
                    recent: [(); 4].map(|()| program.any() as u32),
                };
                let (limits, rounds) = ([limit, lap, program.any()], program.byte());
                for round in 0..rounds {
                    black_box(machine.can_run(progress.input.bytes.len(), limits[2]));
                    let only_literals = rounds % 4 == 0 && round % 2 == 0;
                    race::while_changing(&*bytes, || {
                        machine.run(&mut progress, &mut window, limits, only_literals)
                    });
                    require(bytes.as_ptr_range().end == progress.input.bytes.as_ptr_range().end);
                    require(progress.input.bytes.len() <= bytes.len());
                    progress.input.bits >>= 1;
                }
                black_box(machine.literal_trees());
                assert_written(&window);
                print_for_mutants(|| hash(&window) ^ progress.position as u64);
            }
        }
    }
}
