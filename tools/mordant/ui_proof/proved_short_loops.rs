#[mordant::ensures(result == u32::from(a[0]) + u32::from(a[1]) + u32::from(a[2]))]
pub fn sum(a: &[u8; 3]) -> u32 {
    a.iter().map(|&it| u32::from(it)).sum()
}

#[mordant::ensures(result == (x == 1 || x == 5))]
pub fn is_listed(x: u8) -> bool {
    for it in [1, 5] {
        if it == x {
            return true;
        }
    }
    false
}

#[mordant::ensures(rows[1][0] == 2 && rows[1][1] == 3)]
pub fn number(rows: &mut [[u8; 2]; 2]) {
    let mut next = 0;
    for row in rows {
        for cell in row {
            *cell = next;
            next += 1;
        }
    }
}

#[mordant::ensures(result == if a[0] == 9 { 9 } else if a[2] == 0 { 1 } else { 2 })]
pub fn leaves(a: [u8; 4]) -> u8 {
    let mut seen = 0;
    for at in 0..4 {
        if at % 2 == 1 {
            continue;
        }
        if a[0] == 9 {
            return 9;
        }
        if at > 0 && a[at] == 0 {
            break;
        }
        seen += 1;
    }
    seen
}

#[mordant::requires(all.len() >= 2)]
#[mordant::ensures(all[0] == 0 && all[1] == 1)]
fn advances(all: &mut [u8]) {
    let mut rest = all;
    for at in 0..2 {
        rest[0] = at;
        rest = &mut rest[1..];
    }
}
//~ note: `proved_short_loops`: proved 5 function(s), and checked 0 caller(s)
//~ assumed: the built-in model of mordant_model::arrays::array_into_iter
//~ assumed: the built-in model of mordant_model::arrays::array_next
//~ assumed: the built-in model of mordant_model::arrays::require_no_drop_code
//~ assumed: the built-in model of mordant_model::arrays::take
//~ assumed: the built-in model of mordant_model::for_longer
//~ assumed: the built-in model of mordant_model::iter_fold
//~ assumed: the built-in model of mordant_model::iter_mut_new
//~ assumed: the built-in model of mordant_model::iter_mut_next
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
