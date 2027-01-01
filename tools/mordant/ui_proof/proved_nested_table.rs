// A table of slices and variants.

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    Prefix,
    Suffix,
}

static AFFIXES: [(&[u8], Kind); 3] = [
    (b"un", Kind::Prefix),
    (b"pre", Kind::Prefix),
    (b"ing", Kind::Suffix),
];

#[mordant::ensures(2 <= result.len() && result.len() <= 3)]
pub fn affix(at: u8) -> &'static [u8] {
    AFFIXES[at as usize % 3].0
}

#[mordant::ensures(forall(0, 3, |at| {
    let (text, kind) = AFFIXES.view()[at];
    (kind == Kind::Suffix) == text.view().skip(1).same(&b"ng".view())
}))]
pub fn one_suffix() {}

#[mordant::ensures(Seq::from_fn(int(3), |at| AFFIXES.view()[at].0.len()).same(&[2, 3, 3].view()))]
pub fn lengths() {}
//~ note: `proved_nested_table`: proved 3 function(s), and checked 0 caller(s)
