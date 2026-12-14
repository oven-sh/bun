//! What the letters in `arm64.txt` mean.
//!
//! A name is `v`, the operation, `q` for 128 bits or else `b`, `h`, `s` or `d` for scalars in place of vectors, further words, and one or two types.
//! With two, an entry ends with a letter for each: `f` for floating point, `b` for `__bf16` and `i` for integers.
//! What `_high`, `_n` and `_lane` do is derived unless there is an entry. For `_lane` the size is that of what is picked, and zero stands for a pair.
//!
//! Types: `v` a vector of the last type, `d` with 64 bits, `q` with 128, `x` with what `_lane` or `_laneq` says, `u` and `i` of integers instead.
//! `w` has lanes of twice the size and 128 bits, `W` the width of `v`. `n` has lanes of half the size and 64 bits, `m` has no signs either.
//! `r` is of the first type, `s` with 64 bits and `R` with 128. `c` is of bytes, `y` without signs and `z` with them, `b` of `__bf16` and `f` of `float`.
//! A digit makes a structure of so many. `e` is a lane, `E` of twice the size, `p` a pointer, `l` an `int`, `L`, `Q` and `o` have 32, 64 and 128 bits,
//! `F` is `float`, `G` is `double` and `_` is `void`.
//!
//! In names, `#` stands for a digit, and a dot for `__`, `__builtin_arm_` and `__builtin_aarch64_`.
//! Marks: `I` integers, `U` unsigned, `P` polynomials, `F` floating point, `W`, `X` and `O` lanes of 32, 64 and 128 bits, `D` and `Q` the width,
//! `A` one lane, `!` scalars, `-` and `^` the first type is the smaller or the larger one.
//!
//! `@` is the word, in which `*` is `s`, `u`, `p` or `f`. An operand gets the arrangement of its type, or with `.B` bytes, with `.H` half of the lanes,
//! with `.T` even one lane, and with `.E` the size alone. Scalars are in vector registers unless `%e`, `%w` or `%x` names them.
use super::*;
use crate::target::Target;

static TABLE: &[u8] = include_bytes!("arm64.txt");

#[derive(Copy, Clone, PartialEq)]
struct Operand {
    /// `s`, `u`, `p`, `f` or `b`, or else `*` for a pointer and `_` for nothing.
    class: u8,
    size: u32,
    /// Zero for a scalar.
    bytes: u32,
    /// Of the vectors in a structure.
    count: u32,
}

fn letter_for(size: u32) -> char {
    b"bhsdq"[size.ilog2() as usize] as char
}

impl Operand {
    fn scalar(class: u8, size: u32) -> Operand {
        Operand {
            class,
            size,
            bytes: 0,
            count: 0,
        }
    }

    fn named(token: &[u8]) -> Option<Operand> {
        let (class, bits) = match token {
            b"bf16" => (b'b', &token[2..]),
            [class @ (b's' | b'u' | b'p' | b'f'), bits @ ..] => (*class, bits),
            _ => return None,
        };
        let sizes: [&[u8]; 5] = [b"8", b"16", b"32", b"64", b"128"];
        let size = 1 << sizes.iter().position(|it| *it == bits)?;
        let exists = (class != b'f' || size > 1) && (class == b'p' || size < 16);
        exists.then(|| Operand::scalar(class, size))
    }

    fn is_integer(self) -> bool {
        !matches!(self.class, b'f' | b'b')
    }

    fn lanes(self) -> u32 {
        (self.bytes / self.size).max(1)
    }

    fn arrangement(self) -> String {
        format!("{}{}", self.lanes(), letter_for(self.size))
    }

    fn in_c(self, target: Target) -> String {
        let (bits, lanes) = (self.size * 8, self.lanes());
        if self.count != 0 {
            let at = bun_highway::narrow::index_of_char(b"supf", self.class).unwrap_or(4);
            let name = ["int", "uint", "poly", "float", "bfloat"][at];
            return format!("{name}{bits}x{lanes}x{}_t", self.count);
        }
        let has_long = target.is_linux();
        let of_64_bits = if has_long { "long" } else { "long long" };
        let integer = ["char", "short", "int", of_64_bits, "__int128"][self.size.ilog2() as usize];
        let element = match (self.class, self.size) {
            (b'*', _) => "void*".into(),
            (b'_', _) => "void".into(),
            (b'b', _) => "__bf16".into(),
            (b'f', 2) => "__fp16".into(),
            (b'f', 4) => "float".into(),
            (b'f', _) => "double".into(),
            (b's', _) => format!("signed {integer}"),
            _ => format!("unsigned {integer}"),
        };
        match self.bytes {
            0 => element,
            bytes => format!("{element} __attribute__((__vector_size__({bytes})))"),
        }
    }

    /// `register` is what follows the percent sign.
    fn in_text(self, register: char, mark: Option<u8>) -> String {
        let letter = letter_for(self.size);
        match mark {
            Some(b'B') => format!("%{register}.{}b", self.bytes.max(8)),
            Some(b'H') => format!("%{register}.{}{letter}", self.lanes() / 2),
            Some(b'E') => format!("%{register}.{letter}"),
            None if self.lanes() == 1 => format!("%{letter}{register}"),
            _ => format!("%{register}.{}", self.arrangement()),
        }
    }
}

struct Shape<'a> {
    first: Operand,
    last: Operand,
    token: &'a [u8],
    width: u32,
    width_for_lane: u32,
    count: u32,
    is_scalar: bool,
}

impl Shape<'_> {
    fn operand(&self, it: &[u8]) -> Option<Operand> {
        let (first, last, width) = (self.first, self.last, self.width);
        let (class, size, bytes) = match it[0] {
            b'v' => (last.class, last.size, width),
            b'd' => (last.class, last.size, 8),
            b'q' => (last.class, last.size, 16),
            b'x' => (last.class, last.size, self.width_for_lane),
            b'u' => (b'u', last.size, width),
            b'i' => (b's', last.size, width),
            b'w' => (last.class, last.size * 2, 16),
            b'W' => (last.class, last.size * 2, width),
            b'n' => (last.class, last.size / 2, 8),
            b'm' => (b'u', last.size / 2, 8),
            b'r' => (first.class, first.size, width),
            b's' => (first.class, first.size, 8),
            b'R' => (first.class, first.size, 16),
            b'c' => (last.class, 1, width),
            b'y' => (b'u', 1, width),
            b'z' => (b's', 1, width),
            b'b' => (b'b', 2, width),
            b'f' => (b'f', 4, width),
            b'e' => (last.class, last.size, 0),
            b'E' => (last.class, last.size * 2, 0),
            b'p' => (b'*', 8, 0),
            b'l' => (b's', 4, 0),
            b'L' => (b'u', 4, 0),
            b'Q' => (b'u', 8, 0),
            b'o' => (b'p', 16, 0),
            b'F' => (b'f', 4, 0),
            b'G' => (b'f', 8, 0),
            _ => (b'_', 1, 0),
        };
        let exists = (1..=16).contains(&size) && (class != b'f' || (2..=8).contains(&size));
        exists.then(|| Operand {
            class,
            size,
            bytes: if self.is_scalar || size == 16 {
                0
            } else {
                bytes
            },
            count: match it[1..] {
                [b'#'] => self.count,
                [digit] => (digit - b'0') as u32,
                _ => 0,
            },
        })
    }

    /// What is between `$<` and `$>` comes once for each vector of a structure, with its number for `?`, and six more for `!`.
    fn expand(&self, text: &[u8], result: Operand, target: Target) -> Option<String> {
        let (mut all, mut rest) = (String::new(), text);
        let (vector, q) = (self.operand(b"v")?, |width| ["", "q"][width as usize / 16]);
        while let (ahead, Some(behind)) = split_at_char(rest, b'$') {
            all += &lossy(ahead);
            rest = behind.get(1..)?;
            all += &match behind[0] {
                b'q' => q(self.width).into(),
                b'L' => q(self.width_for_lane).into(),
                b't' => lossy(self.token),
                b's' => self.last.size.to_string(),
                b'n' => (self.last.size * 8).to_string(),
                b'#' => self.count.to_string(),
                b'A' => vector.arrangement(),
                b'E' => letter_for(vector.size).into(),
                b'T' => result.in_c(target),
                b'V' => vector.in_c(target),
                b'U' => self.operand(b"u")?.in_c(target),
                _ => {
                    let (each, behind) = rest.split_at(bun_highway::narrow::memmem(rest, b"$>")?);
                    rest = &behind[2..];
                    let each = self.expand(each, result, target)?;
                    let numbered = (0..self.count as u8).map(|i| {
                        let it = replaced(each.as_bytes(), b'?', &[b'0' + i]);
                        lossy(&replaced(&it, b'!', &[b'6' + i]))
                    });
                    numbered.collect::<Vec<_>>().join(",")
                }
            };
        }
        Some(all + &lossy(rest))
    }
}

fn without(key: &[u8], word: &[u8]) -> Option<Vec<u8>> {
    let at = bun_highway::narrow::memmem(key, word)?;
    Some([&key[..at], &key[at + word.len()..]].concat())
}

/// What has been taken from the name to find the row.
#[derive(Copy, Clone, PartialEq)]
enum Last {
    AsItIs,
    Scalar,
    Lane,
}

fn find(index: &Index, key: &[u8], holds: &dyn Fn(u8) -> bool) -> Option<(Row, Last, bool)> {
    let shorter = [(&b"_lane"[..], Last::Lane), (b"_n", Last::Scalar)];
    let shorter = (shorter.into_iter()).filter_map(|it| Some((without(key, it.0)?, it.1)));
    (core::iter::once((key.to_vec(), Last::AsItIs)).chain(shorter)).find_map(|(key, last)| {
        let as_it_is = index.find(TABLE, &key, holds).map(|it| (it, last, false));
        as_it_is.or_else(|| {
            Some((
                index.find(TABLE, &without(&key, b"_high")?, holds)?,
                last,
                true,
            ))
        })
    })
}

pub(super) fn make(
    index: &mut Option<Index>,
    full: &[u8],
    has_header: bool,
    target: Target,
) -> Option<Made> {
    let prefixes: [&[u8]; 3] = [b"__builtin_arm_", b"__builtin_aarch64_", b"__"];
    let full: &[u8] = if full == b"__prefetch" {
        b"__pld"
    } else {
        full
    };
    let dotted = prefixes.iter().find_map(|it| full.strip_prefix(*it));
    let dotted = dotted.map(|it| [b".", it].concat());
    let name = full.strip_prefix(b"v").filter(|_| has_header);
    let name = dotted.as_deref().or(name)?;
    let index = index.get_or_insert_with(|| Index::of(TABLE));

    let mut words: Vec<&[u8]> = (name.chunk_by(|&a, &b| a != b'_' && b != b'_'))
        .filter(|it| *it != b"_")
        .collect();
    let mut shape = Shape {
        first: Operand::scalar(b's', 4),
        last: Operand::scalar(b's', 4),
        token: b"",
        width: 8,
        width_for_lane: 8,
        count: 0,
        is_scalar: false,
    };
    let (row, last, is_high, word) = if dotted.is_some() {
        let row = index.find(TABLE, name, &|_| true)?;
        (row, Last::AsItIs, false, name[1..].to_vec())
    } else {
        let mut rest = Vec::new();
        let several = words.pop_if(|it| matches!(it, [b'x', b'2'..=b'4']));
        shape.token = words.pop()?;
        shape.last = Operand::named(shape.token)?;
        let first = Operand::named(words.last()?);
        words.truncate(words.len() - first.is_some() as usize);
        let (&operation, others) = words.split_first()?;
        for &word in others {
            if word == b"laneq" {
                shape.width_for_lane = 16;
            }
            rest.extend([b"_", word.strip_suffix(b"q").unwrap_or(word)].concat());
        }
        if let Some(several) = several {
            shape.count = (several[1] - b'0') as u32;
            rest.extend(b"_x#");
        }
        shape.first = first.unwrap_or(shape.last);
        let (first, last) = (shape.first, shape.last);
        if operation.starts_with(b"cvt") {
            let letter = |it: Operand| if it.is_integer() { b'i' } else { it.class };
            rest.extend([b'_', letter(first), letter(last)]);
        }
        let (&suffix, shorter) = operation.split_last()?;
        let is_size = [first, last]
            .iter()
            .any(|it| letter_for(it.size) == suffix as char);
        let readings = [
            Some((operation, 8, false)),
            (suffix == b'q').then_some((shorter, 16, false)),
            is_size.then_some((shorter, 8, true)),
        ];
        let (found, reading) = readings.into_iter().flatten().find_map(|reading| {
            let (operation, width, is_scalar) = reading;
            let holds = |mark: u8| match mark {
                b'I' => last.is_integer(),
                b'U' | b'P' | b'F' => last.class == mark.to_ascii_lowercase(),
                b'W' => last.size == 4,
                b'X' => last.size == 8,
                b'O' => first.size.max(last.size) == 16,
                b'D' => width == 8,
                b'Q' => width == 16,
                b'A' => is_scalar || last.size == width,
                b'!' => is_scalar,
                b'-' => first.size < last.size,
                _ => first.size > last.size,
            };
            let found = find(index, &[operation, &rest].concat(), &holds).or_else(|| {
                let [stem @ .., b'2'..=b'4'] = operation else {
                    return None;
                };
                find(index, &[stem, b"#", &rest].concat(), &holds)
            });
            Some((found?, reading))
        })?;
        if let ([.., digit @ b'2'..=b'4'], None) = (reading.0, several) {
            shape.count = (digit - b'0') as u32;
        }
        (shape.width, shape.is_scalar) = (reading.1, reading.2);
        (found.0, found.1, found.2, reading.0.to_vec())
    };
    let signed = if shape.first.is_integer() {
        shape.first
    } else {
        shape.last
    };
    let mut word = replaced(row.word.unwrap_or(&word), b'*', &[signed.class]);
    let letters_of_types: Vec<&[u8]> = (row.signature)
        .chunk_by(|_, next| matches!(next, b'#' | b'2'..=b'4'))
        .collect();
    let types = letters_of_types.iter().map(|&it| match it {
        b"d" if is_high => shape.operand(b"q"),
        _ => shape.operand(it),
    });
    let mut types = types.collect::<Option<Vec<_>>>()?;
    let function = |types: &[Operand]| {
        let parameters = types[1..].iter().map(|it| it.in_c(target));
        type_of_function(&types[0].in_c(target), parameters)
    };
    if let [b'>' | b'{', ..] = row.body {
        if last != Last::AsItIs || is_high {
            return None;
        }
        let body = shape.expand(&replaced(row.body, b'@', &word), types[0], target)?;
        let keyword = if types[0].class == b'_' {
            ""
        } else {
            "return "
        };
        let body = match body.strip_prefix('>') {
            Some(value) => format!("{{{keyword}{value};}}"),
            None => body,
        };
        return Some(Made::Function(function(&types), body));
    }

    let Description {
        mut letters,
        flags,
        text,
    } = Description::of(row.body);
    let mut text = replaced(text, b';', b"\n");
    if is_high {
        word.push(b'2');
        if matches!(letters_of_types[0], b"n" | b"m") {
            types.insert(1, types[0]);
            types[0].bytes = 16;
            letters.insert(1, b't');
            text = renumbered(&text, &|it| it + 1);
        }
    }
    while let Some(at) = bun_highway::narrow::memmem(&text, b"$h") {
        text.splice(at..at + 2, b"2"[..is_high as usize].iter().copied());
    }

    // What the text says in place of the last operand, and what has to come first.
    let (at, former) = (types.len() - 1, types[types.len() - 1]);
    let (mut instead, mut ahead) = (None, String::new());
    let size = match row.size {
        Some(0) => former.size * 2,
        size => size.unwrap_or(former.size),
    };
    if size > 16 {
        return None;
    }
    let spread = Operand { size, ..former }.in_text('S', None);
    let picks = size >= 4 && row.size != Some(0) && letters[..] != *b"=rrr";
    if last == Last::Lane {
        types[at].bytes = shape.width_for_lane;
        types.push(Operand::scalar(b's', 4));
        letters.push(b'i');
        let picked = match size / former.size {
            count @ 2.. if picks => format!("{count}{}", letter_for(former.size)),
            _ => letter_for(size).into(),
        };
        let picked = format!("%{at}.{picked}[%c{}]", at + 1);
        match picks {
            true => instead = Some(picked),
            false => ahead = format!("dup {spread},{picked}\n"),
        }
    } else if last == Last::Scalar {
        types[at].bytes = 0;
        if former.lanes() > 1 && picks && former.class == b'f' {
            instead = Some(format!("%{at}.{}[0]", letter_for(size)));
        } else if former.lanes() > 1 {
            ahead = format!("dup {spread},%w{at}\n");
        }
    }
    if types.len() != letters.len() || types.len() > MOST_PARAMETERS + 1 {
        return None;
    }

    let text = shape.expand(&replaced(&text, b'@', &word), types[0], target)?;
    let (mut all, mut rest) = (ahead.clone(), text.as_bytes());
    while let (plain, Some(behind)) = split_at_char(rest, b'%') {
        all += &lossy(plain);
        rest = behind;
        let (i, mark) = match *behind {
            [digit @ b'0'..=b'9', b'.', mark @ b'A'..=b'Z', ..] => (digit, Some(mark)),
            [digit @ b'0'..=b'9', next, ..] if next != b'.' => (digit, None),
            [digit @ b'0'..=b'9'] => (digit, None),
            _ => {
                all.push('%');
                continue;
            }
        };
        rest = &behind[1 + 2 * mark.is_some() as usize..];
        let number = (i - b'0') as usize;
        all += &match (*letters.get(number)?, &instead) {
            (b'i', _) => format!("#%{number}"),
            (b'm' | b'M', _) => format!("%{number}"),
            (_, Some(instead)) if number == at => instead.clone(),
            _ if number == at && !ahead.is_empty() => former.in_text('S', mark),
            _ => types[number].in_text(i as char, mark),
        };
    }
    all += &lossy(rest);

    let is_moved = |i: usize| {
        let names = b"ewx".map(|it| [b'%', it, b'0' + i as u8]);
        types[i].bytes == 0
            && matches!(letters[i], b'=' | b'r' | b'R' | b't')
            && !(names.iter()).any(|it| bun_highway::narrow::memmem(all.as_bytes(), it).is_some())
    };
    let moved = (0..types.len()).fold(0, |all, i| all | (is_moved(i) as u8) << i);
    let flags = replaced(&flags, b'#', &[b"bwdqx"[shape.last.size.ilog2() as usize]]);
    Some(Made::Instruction(
        function(&types),
        [letters, flags, all.into_bytes()],
        moved,
    ))
}
