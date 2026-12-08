
#[repr(C)]
struct Replay {
    tables: Tables,
    tokens: Tokens,
    litlens: Litlens,
    distances: Distances,
    lap: usize,
    max_distance: usize,
    results: [usize; 16],
    literals: [u8; 256],
    usual: [u8; 3],
    input: [u8; 1024],
    out: [u8; 36_000],
}

#[unsafe(no_mangle)]
extern "C" fn prove_replay(it: &mut Replay) {
    let is_built = it.tables.build((&it.litlens, &it.distances), 0, 5, &mut it.tokens);
    let mut cursors = from_fn(|lane| Cursor::at(1001 * lane));
    let is_found = it.tables.look_up(&it.input, &mut cursors, &mut it.tokens, 0..24);
    let found = it.tokens.seek(24, [40, 90, 140, 190, 240]);
    let start = if it.lap == 0 { REACH } else { 700 };
    let mut sheet = Sheet::slice(&mut it.out, start..start + 2500, REACH, it.max_distance, it.lap);
    let pushed = sheet.push_literals(&it.tokens.lanes()[2], 3..24);
    let segments: [_; 3] = from_fn(|lane| Segment { lane, start: 0, end: 16 });
    let written = it.tokens.write(&segments, &mut sheet);
    let copied = [(3, 70), (20, 50), (1000, 100)].map(|(distance, len)| sheet.copy(distance, len));
    let usual = Usual::new(&it.literals, it.usual[0], it.usual[1], it.usual[2]);
    let (mut bit, mut debt) = (7003, 0);
    let fits = it.tables.write_literals(&usual, &it.input, &mut bit, &mut sheet, &mut debt);
    let ((lane, token), (end, dropped)) = (written.next.unwrap_or_default(), written.end.unwrap_or_default());
    let flags = [is_built.is_some(), is_found, fits, copied[0], copied[1], copied[2]];
    it.results = [
        flags.iter().fold(0, |all, &flag| 2 * all + usize::from(flag)),
        found.as_flattened().iter().fold(0, |all, &word| 31 * all + usize::from(word)),
        cursors[0].bit, cursors[4].bit, cursors[3].index, pushed, lane, token, end.0, end.1, dropped,
        written.stops, bit, debt as usize, sheet.position(), sheet.room(),
    ];
}
