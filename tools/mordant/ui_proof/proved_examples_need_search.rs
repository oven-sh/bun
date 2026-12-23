// Each `requires` needs an example input, and each trusted `ensures` an example result.

#[cfg(proof)]
mod proof {
    use mordant_ghost::*;

    #[mordant::decreases(count)]
    pub fn sum(bytes: Seq<u8>, count: Int) -> Int {
        if count <= 0 { int(0) } else { sum(bytes, count - 1) + int(bytes[count - 1]) }
    }
}

#[mordant::requires(i < 2)]
fn nested(v: &[[[u8; 2]; 2]; 2], i: usize) -> u8 {
    v[i][i][i]
}

#[mordant::trusted("a test")]
#[mordant::requires(bytes.len() == 6)]
#[mordant::ensures(int(result) == proof::sum(bytes.view(), int(6)))]
fn computed(bytes: &[u8]) -> u32 {
    bytes.iter().map(|&it| u32::from(it)).sum()
}

#[mordant::trusted("a test")]
#[mordant::ensures(result == exists(0, bytes.view().len(), |at| bytes.view()[at] == byte))]
fn contains_byte(bytes: &[u8], byte: u8) -> bool {
    bytes.contains(&byte)
}

pub struct One<T>(T);

#[mordant::requires(deep.0.0.0.0.0.0.0.0 > 0)]
fn deep(deep: &One<One<One<One<One<One<One<One<u8>>>>>>>>) -> u8 {
    deep.0.0.0.0.0.0.0.0 - 1
}
//~ note: `proved_examples_need_search`: proved 3 function(s), and checked 0 caller(s)
//~ trusted: `computed`
//~ trusted: `contains_byte`
//~ assumed: the attributes of proved_examples_need_search::computed, and that it writes only to cells and through the `&mut` passed to it
//~ assumed: the attributes of proved_examples_need_search::contains_byte, and that it writes only to cells and through the `&mut` passed to it
