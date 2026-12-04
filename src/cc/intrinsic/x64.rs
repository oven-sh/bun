//! What the letters in `x64.txt` mean.
//!
//! Types: `i` a vector of integers, `s` of `float`, `d` of `double`, `h` of `_Float16`, `b` of `__bf16`, `v` what the name ends with.
//! They are as wide as the name says, unless `x` or `y` follows. After `~` they have the same number of lanes instead, and `i` comes with their size.
//! `m` is `__m64`, `k` a mask, `e` a lane, `u` the same without a sign, `E` all lanes from the highest on, `F` from the lowest on, `p` a pointer.
//! `c`, `w`, `l` and `q` are integers, in capitals without a sign. `f` is `float`, `g` is `double`, `B` is `__bf16` and `_` is `void`.
//!
//! In names, `#` stands for a number of bits, `*` for `ps` and the like, `+` for the width, and a dot for `__builtin_ia32_`.
//! Marks ahead of them: `X`, `Y` and `Z` for one width only, `-` without mask and rounding, `!` without AVX, `^` without AVX-512, `W` on Windows.
//!
//! `@` is the word, in which `#` and `*` are suffixes of instructions. `^` is the suffix of `kmov`, `?` the place of the mask if not the end,
//! and `%.1` a register with the width of the result. What follows `$` is explained at `Shape::expand`.
use super::*;
use crate::features::{AVX, AVX512VL};
use crate::target::Target;

static TABLE: &[u8] = include_bytes!("x64.txt");
const NAMES: &[u8] = b"abcdefg";

#[derive(Copy, Clone, PartialEq)]
enum Mask {
    None,
    Merges,
    Clears,
}

struct Shape<'a> {
    prefix: &'a [u8],
    /// Without the prefix and the mask.
    name: &'a [u8],
    /// The part of the name that tells the type.
    token: &'a [u8],
    width: u32,
    kind: u8,
    size: u32,
    is_unsigned: bool,
    lanes: u32,
    result: String,
    has_vex: bool,
}

/// Where the part of the name lies that tells the type.
fn place_of_token(name: &[u8]) -> (usize, usize) {
    let end = match name {
        [ahead @ .., b'_', b'm', b'a', b's', b'k'] => ahead.len(),
        [b'_', b'k', ..] => name.strip_suffix(b"_u8").unwrap_or(name).len(),
        _ => name.len(),
    };
    let letters = name[..end].iter().rev().take_while(|&&c| c != b'_');
    (end - letters.count(), end)
}

/// The kind of vector, the size of a lane, and how much of the token says so.
fn meaning_of_token(token: &[u8]) -> (u8, u32, usize) {
    const ALL: [(&[u8], u8, u32); 18] = [
        (b"ps", b's', 4),
        (b"pd", b'd', 8),
        (b"ph", b'h', 2),
        (b"pbh", b'b', 2),
        (b"pch", b'h', 4),
        (b"ss", b's', 4),
        (b"sd", b'd', 8),
        (b"sh", b'h', 2),
        (b"sbh", b'b', 2),
        (b"sch", b'h', 4),
        (b"bf16", b'b', 2),
        (b"v4sf", b's', 4),
        (b"v2df", b'd', 8),
        (b"f32", b's', 4),
        (b"f64", b'd', 8),
        (b"m128d", b'd', 8),
        (b"m128i", b'i', 8),
        (b"m128", b's', 4),
    ];
    if let Some(it) = ALL.iter().find(|it| token.starts_with(it.0)) {
        return (it.1, it.2, it.0.len());
    } else if let [.., kind, b'3' | b'6', digit, b'x', b'2' | b'4' | b'8'] = *token {
        let (float, size) = if digit == b'2' { (b's', 4) } else { (b'd', 8) };
        return (if kind == b'f' { float } else { b'i' }, size, token.len());
    }
    let size = match token.strip_suffix(b"x").unwrap_or(token) {
        b"h" => return (b'h', 2, 1),
        [.., b'a'..=b'z', b'8'] => 1,
        [.., b'a'..=b'z', b'1', b'6'] => 2,
        [.., b'a'..=b'z', b'3', b'2'] => 4,
        _ => 8,
    };
    (b'i', size, token.len())
}

fn find(index: &Index, name: &[u8], holds: &dyn Fn(u8) -> bool) -> Option<Row> {
    let (start, end) = place_of_token(name);
    let token = &name[start..end];
    let letters = token.iter().take_while(|c| c.is_ascii_lowercase()).count();
    let with = |kept: usize, wildcard: &[u8]| {
        let name = [&name[..start + kept], wildcard, &name[end..]].concat();
        index.find(TABLE, &name, holds)
    };
    index.find(TABLE, name, holds).or_else(|| match token {
        [b'p' | b's', b's' | b'd' | b'h'] | b"pbh" | b"sbh" => {
            with(1, b"*").or_else(|| with(0, b"*"))
        }
        b"si128" | b"si256" | b"si512" => with(2, b"+"),
        _ => match token[letters..] {
            [b'8'] | [b'1', b'6'] | [b'3', b'2'] | [b'6', b'4'] | [b'6', b'4', b'x'] => {
                with(letters, b"#")
            }
            _ => None,
        },
    })
}

fn vector(element: &str, bytes: u32) -> String {
    format!("{element} __attribute__((__vector_size__({bytes}),__needs_avx__))")
}

fn integer(size: u32, is_unsigned: bool) -> String {
    let name = ["char", "short", "int", "long long"][size.ilog2() as usize];
    format!("{}signed {name}", if is_unsigned { "un" } else { "" })
}

/// The name and the size.
fn element_of(kind: u8) -> (&'static str, u32) {
    match kind {
        b's' => ("float", 4),
        b'd' => ("double", 8),
        b'h' => ("_Float16", 2),
        b'b' => ("__bf16", 2),
        _ => ("long long", 8),
    }
}

impl Shape<'_> {
    fn lane(&self) -> String {
        match self.kind {
            b'i' => integer(self.size, self.is_unsigned),
            kind => element_of(kind).0.into(),
        }
    }

    fn size_of_mask(&self) -> u32 {
        self.lanes.div_ceil(8)
    }

    /// Of a letter for a vector and what follows it.
    fn size_of_lanes(&self, it: &[u8]) -> Option<u32> {
        match *it {
            [b'v', ..] => Some(self.size),
            [b'i', digit @ b'1'..=b'8'] => Some((digit - b'0') as u32),
            [kind @ (b'i' | b's' | b'd' | b'h' | b'b'), ..] => Some(element_of(kind).1),
            _ => None,
        }
    }

    fn bytes_of(&self, it: &[u8], converts: bool) -> Option<u32> {
        let size = self.size_of_lanes(it)?;
        Some(match it[1..] {
            [b'x'] => 16,
            [b'y'] => 32,
            _ if converts => (self.lanes * size).max(16),
            _ => self.width.max(16),
        })
    }

    fn type_of(&self, it: &[u8], converts: bool) -> String {
        if let Some(bytes) = self.bytes_of(it, converts) {
            let kind = if it[0] == b'v' { self.kind } else { it[0] };
            return vector(element_of(kind).0, bytes);
        }
        match it[0] {
            b'm' => vector("long long", 8),
            b'k' => integer(self.size_of_mask(), true),
            b'e' => self.lane(),
            b'u' => integer(self.size, true),
            b'E' | b'F' => vector(&self.lane(), self.width),
            b'p' => "void*".into(),
            b'f' => "float".into(),
            b'g' => "double".into(),
            b'B' => "__bf16".into(),
            b'_' => "void".into(),
            letter => {
                let size = bun_highway::index_of_char(b"cwlq", letter.to_ascii_lowercase());
                integer(1 << size.unwrap_or(2), letter.is_ascii_uppercase())
            }
        }
    }

    fn expand(&self, text: &[u8]) -> String {
        let (mut all, mut rest) = (String::new(), text);
        while let (ahead, Some(behind)) = split_at_char(rest, b'$') {
            all += &lossy(ahead);
            rest = behind.get(1..).unwrap_or_default();
            all += &match behind.first() {
                Some(b'_') => lossy(self.prefix),
                Some(b'o') => lossy(self.name),
                Some(b's') => lossy(self.token),
                Some(b'n') => (self.size * 8).to_string(),
                Some(b'N') => self.lanes.to_string(),
                Some(b'v') => (if self.has_vex { "v" } else { "" }).into(),
                Some(b'T') => self.result.clone(),
                Some(b'e') => self.lane(),
                Some(b'u') => integer(self.size, true),
                Some(b'V') => vector(element_of(self.kind).0, self.width),
                Some(b'E') => vector(&self.lane(), self.width),
                Some(b'D') => vector(&integer(self.size, true), self.width),
                Some(b'X') => format!(
                    "{} __attribute__((__ext_vector_type__({}),__needs_avx__))",
                    self.lane(),
                    self.width / self.size
                ),
                _ => {
                    rest = behind;
                    "$".into()
                }
            };
        }
        all + &lossy(rest)
    }
}

/// What `__builtin_ia32_` and the name of an instruction come to.
fn other_name_for(builtin: &[u8], index: &Index) -> Option<Vec<u8>> {
    let letters = builtin.len() - 3 * matches!(builtin, [.., b'8' | b'6' | b'2']) as usize;
    let (word, width) = builtin.split_at_checked(letters)?;
    let of_mmx = [b"_m_", word].concat();
    if width.is_empty() && index.find(TABLE, &of_mmx, &|_| true).is_some() {
        return Some(of_mmx);
    }
    let (word, number): (_, &[u8]) = match word {
        [b'p', b's', _, _, _, b'i'] => (&word[..5], b"i"),
        _ => (word, b""),
    };
    let (ahead, last) = word.split_at_checked(word.len().checked_sub(2)?)?;
    let bits = bun_highway::index_of_char(b"bwdq", last[1]).map(|it| (8 << it).to_string());
    let with_size = bits.is_some().then(|| [ahead, &last[..1], b"#"].concat());
    let name = [Some(word.to_vec()), with_size, Some([ahead, b"*"].concat())]
        .into_iter()
        .flatten()
        .find_map(|it| {
            name_with_word(TABLE, &it).or_else(|| name_with_word(TABLE, &[b"v", &it[..]].concat()))
        })?;
    let (stem, rest) = split_at_char(name, b'_');
    let rest = match rest? {
        [.., b'*'] => last.to_vec(),
        rest => replaced(rest, b'#', bits.unwrap_or_default().as_bytes()),
    };
    let (of_prefix, of_name): (&[u8], &[u8]) = match width {
        b"" | b"128" => (b"", b"128"),
        _ => (width, width),
    };
    let rest = replaced(&rest, b'+', of_name);
    Some([b"_mm", of_prefix, b"_", stem, number, b"_", &rest].concat())
}

pub(super) fn make(
    index: &mut Option<Index>,
    full: &[u8],
    features: Features,
    target: Target,
) -> Option<Made> {
    if !full.starts_with(b"_") {
        return None;
    }
    let index = index.get_or_insert_with(|| Index::of(TABLE));
    let builtin = full.strip_prefix(b"__builtin_ia32_");
    let dotted = builtin.map(|it| [b".", it].concat());
    let dotted = dotted.filter(|it| find(index, it, &|_| true).is_some());
    let other = match (builtin, &dotted) {
        (Some(builtin), None) => Some(other_name_for(builtin, index)?),
        _ => None,
    };
    let full = other.as_deref().unwrap_or(full);
    let prefixes: [&[u8]; 3] = [b"_mm_", b"_mm256_", b"_mm512_"];
    let (width, prefix) = ([16, 32, 64].into_iter().zip(prefixes))
        .find(|it| full.starts_with(it.1))
        .unwrap_or((16, b""));
    let whole = dotted.as_deref().unwrap_or_else(|| &full[prefix.len()..]);
    let (mask, ahead) = match whole {
        _ if whole.starts_with(b"mask_") => (Mask::Merges, 5),
        _ if whole.starts_with(b"maskz_") => (Mask::Clears, 6),
        _ => (Mask::None, 0),
    };
    let round = bun_highway::memrmem(whole, b"_round");
    let round = round.filter(|&at| !whole[at + 6..].starts_with(b"scale"));
    let is_plain = mask == Mask::None && round.is_none();
    let holds = |mark: u8| match mark {
        b'-' => is_plain,
        b'!' => features & AVX == 0,
        b'^' => is_plain && width != 64 && features & AVX512VL == 0,
        b'W' => target.follows_microsoft(),
        _ => width == 16 << (mark - b'X'),
    };
    let without_round = |at: usize, gap: &[u8]| [&whole[..at], gap, &whole[at + 6..]].concat();
    let spellings =
        (round.iter()).flat_map(|&at| [without_round(at, b""), without_round(at, b"_")]);
    let (spelling, row, mask) =
        core::iter::once(whole.to_vec())
            .chain(spellings)
            .find_map(|it| {
                let as_it_is = find(index, &it, &holds).map(|row| (row, Mask::None));
                let (row, mask) =
                    as_it_is.or_else(|| Some((find(index, &it[ahead..], &holds)?, mask)))?;
                Some((it, row, mask))
            })?;
    let (rounds, name) = (spelling != whole, &spelling[ahead..]);
    let (start, end) = place_of_token(name);
    let (kind, size, used) = meaning_of_token(&name[start..end]);
    let token = &name[start..start + used];
    let mut shape = Shape {
        prefix,
        name,
        token,
        width: match token {
            [b'p', b'i' | b'u', b'1'..=b'8', ..] => 8,
            _ => width,
        },
        kind,
        size: row.size.unwrap_or(size),
        is_unsigned: row.size.is_none()
            && matches!(
                token,
                [b'e', b'p', b'u', ..] | [b'p', b'u', ..] | [b'u', ..]
            ),
        lanes: 0,
        result: String::new(),
        has_vex: features & AVX != 0,
    };
    let signature = row.signature.strip_prefix(b"~");
    let converts = signature.is_some();
    let mut types: Vec<&[u8]> = (signature.unwrap_or(row.signature))
        .chunk_by(|_, next| matches!(next, b'x' | b'y' | b'1'..=b'8'))
        .collect();
    shape.lanes = match converts {
        true => {
            width
                / types
                    .iter()
                    .filter_map(|it| shape.size_of_lanes(it))
                    .max()?
        }
        false if shape.width == 8 => 8 / shape.size,
        false => shape.bytes_of(types[0], false).unwrap_or(width) / shape.size,
    };
    shape.result = shape.type_of(types[0], converts);
    if other.is_some() && kind == b'i' && matches!(types[0], b"v" | b"m") {
        let lane = match (prefix, name) {
            (b"", [.., last]) => bun_highway::index_of_char(b"bwdq", *last).unwrap_or(3),
            _ => shape.size.ilog2() as usize,
        };
        let bytes = shape.bytes_of(types[0], converts).unwrap_or(8);
        shape.result = vector(["char", "short", "int", "long long"][lane], bytes);
    }
    let function = |types: &[&[u8]]| {
        let parameters: Vec<String> = (types[1..].iter().zip(NAMES))
            .map(|(it, &name)| format!("{} {}", shape.type_of(it, converts), name as char))
            .collect();
        let none = if parameters.is_empty() { "void" } else { "" };
        format!("{}({none}{})", shape.result, parameters.join(","))
    };

    let letter = [b"bwdq"[shape.size.ilog2() as usize]];
    let word = match row.word {
        Some(word) => replaced(word, b'#', &letter),
        None => {
            let name = name.strip_prefix(b"_m_").unwrap_or(name);
            name.iter()
                .copied()
                .skip_while(|c| !c.is_ascii_alphabetic())
                .collect()
        }
    };
    let suffix: &[u8] = match token {
        b"pbh" => b"bf16",
        b"sbh" => b"sbf16",
        _ => token,
    };
    let word = replaced(&word, b'*', suffix);
    let bytes_of_result = shape.bytes_of(types[0], converts);
    match row.body {
        [] if !is_plain => return None,
        [] if types[1] == b"E" => return Some(Made::List(function(&types), Order::HighestFirst)),
        [] => return Some(Made::List(function(&types), Order::LowestFirst)),
        [b'>' | b'{', ..] if rounds => return None,
        [b'>' | b'{', ..] if mask != Mask::None => {
            let (clears, result) = (mask == Mask::Clears, types[0]);
            types.splice(1..1, [result, b"k"][clears as usize..].iter().copied());
            let (ahead, rest) = NAMES[..types.len() - 1].split_at(2 - clears as usize);
            let list = |names: &[u8]| {
                let names: Vec<String> = names.iter().map(|&it| (it as char).into()).collect();
                names.join(",")
            };
            let body = format!(
                "{{return {}{}mov_epi{}({},$_$o({}));}}",
                lossy(prefixes[bytes_of_result?.ilog2() as usize - 4]),
                lossy(&whole[..6 - !clears as usize]),
                shape.size * 8,
                list(ahead),
                list(rest)
            );
            return Some(Made::Function(
                function(&types),
                shape.expand(body.as_bytes()),
            ));
        }
        [b'>', value @ ..] => {
            let value = shape.expand(&replaced(value, b'@', &word));
            let keyword = if types[0] == b"_" { "" } else { "return " };
            return Some(Made::Function(
                function(&types),
                format!("{{{keyword}{value};}}"),
            ));
        }
        [b'{', ..] => {
            // Not the one in `"=@ccc"`.
            let body = replaced(&replaced(row.body, b'@', &word), b'`', b"@");
            return Some(Made::Function(function(&types), shape.expand(&body)));
        }
        _ => {}
    }

    let (letters, text) = split_at_char(row.body, b' ');
    let is_for_operand = |c: &&u8| bun_highway::index_of_char(b"=&_rRo0tmMin", **c).is_some();
    let (mut letters, mut flags): (Vec<u8>, Vec<u8>) = (
        letters.iter().filter(is_for_operand).copied().collect(),
        letters
            .iter()
            .filter(|c| !is_for_operand(c))
            .copied()
            .collect(),
    );
    let mut text = text.unwrap_or_default().to_vec();
    if width > 16 || mask != Mask::None || rounds || word[0] == b'v' || matches!(kind, b'h' | b'b')
    {
        let prefix: &[u8] = if word[0] == b'v' { b"" } else { b"v" };
        let each = text.chunk_by(|&c, &next| c == b'~' && next == b'@');
        text = (each.flat_map(|it| match it {
            b"~@" => [prefix, b"@"].concat(),
            b"~" => b"v".to_vec(),
            b"[" | b"]" => Vec::new(),
            _ => it.to_vec(),
        }))
        .collect();
        letters = replaced(&letters, b'0', b"r");
    }
    let mut masking = String::new();
    if mask != Mask::None {
        let keeps_first =
            mask == Mask::Merges && (types[0] == b"_" || letters.get(1) == Some(&b't'));
        let has_source = mask == Mask::Merges && !keeps_first && bytes_of_result.is_some();
        if has_source && letters[0] == b'&' {
            letters = replaced(&replaced(&letters, b'r', b"R"), b'&', b"=");
        }
        let (at, added) = (1 + keeps_first as usize, !has_source as usize);
        if at > letters.len() {
            return None;
        }
        types.splice(at..at, [types[0], b"k"][added..].iter().copied());
        letters.splice(at..at, b"tr"[added..].iter().copied());
        text = renumbered(&text, &|it| {
            it + (it as usize >= at) as u8 * (2 - added as u8)
        });
        flags.retain(|c| matches!(c, b'v' | b'l'));
        masking = format!("{{%%k1}}{}", if mask == Mask::Clears { "{z}" } else { "" });
        let (load, mut rest) = (format!("kmov^ %{},%%k1;", at + 1 - added), Some(&text[..]));
        let mut all = Vec::new();
        while let Some((one, others)) = rest.map(|it| split_at_char(it, b'|')) {
            let is_at_end = bun_highway::index_of_char(one, b'?').is_none();
            all.push([load.as_bytes(), one, &b"?"[..is_at_end as usize]].concat());
            rest = others;
        }
        text = all.join(&b'|');
    }
    if rounds {
        let at = bun_highway::memmem(&text, b"@ ")? + 2;
        text.splice(at..at, format!("%r{}", types.len()).bytes());
        types.push(b"l");
        letters = [&replaced(&letters, b'o', b"r")[..], b"i"].concat();
    }
    if types.len() != letters.len() || types.len() > MOST_PARAMETERS + 1 {
        return None;
    }
    let of_mask = [b"wwdq"[shape.size_of_mask().ilog2() as usize]];
    let of_result = [b"xtg"[width.ilog2() as usize - 4]];
    for (c, with) in [
        (b'?', masking.as_bytes()),
        (b'^', &of_mask),
        (b'#', &letter),
        (b'@', &word),
    ] {
        text = replaced(&text, c, with);
    }
    while let Some(at) = bun_highway::memmem(&text, b"%.") {
        text[at + 1] = of_result[0];
    }
    let (flags, text) = (
        replaced(&flags, b'#', &letter),
        shape.expand(&text).into_bytes(),
    );
    Some(Made::Instruction(function(&types), [letters, flags, text]))
}
