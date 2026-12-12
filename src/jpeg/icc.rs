//! From the inks of a CMYK JPEG to sRGB, through the perceptual (A2B0) table of its ICC profile. The result is what
//! Little CMS gives into its built-in sRGB profile: black point compensation, which it turns on for a v4 destination
//! in the perceptual intent, and white where there is no ink. A profile that this cannot read is not used.

use crate::{Result, filled};

/// The illuminant of the PCS.
const D50: [f32; 3] = [0.9642, 1.0, 0.8249];
/// The black of the perceptual reference medium, which is that of every v4 profile in the perceptual intent.
const PERCEPTUAL_BLACK: [f32; 3] = [0.003_36, 0.003_473_1, 0.002_87];
/// The inverse of the primaries of Little CMS's sRGB profile: adapted to D50 by Bradford and rounded to s15Fixed16.
const XYZ_TO_SRGB: [[f32; 3]; 3] = [
    [3.134_274_3, -1.617_274, -0.490_734_8],
    [-0.978_795_6, 1.916_161_6, 0.033_454_05],
    [0.071_978_55, -0.228_989_9, 1.405_748_4],
];
/// How finely a curve given by a formula is sampled, as Little CMS does for 16-bit transforms.
const CURVE_POINTS: usize = 4096;

fn u16_at(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(*bytes.get(at..)?.first_chunk()?))
}

fn u32_at(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(*bytes.get(at..)?.first_chunk()?))
}

fn usize_at(bytes: &[u8], at: usize) -> Option<usize> {
    u32_at(bytes, at)?.try_into().ok()
}

fn s15_fixed16_at(bytes: &[u8], at: usize) -> Option<f32> {
    Some(i32::from_be_bytes(*bytes.get(at..)?.first_chunk()?) as f32 / 65536.0)
}

/// Samples evenly spaced over 0 to 1. Fewer than 2 make the identity.
struct Curve(Vec<f32>);

impl Curve {
    const IDENTITY: Self = Self(Vec::new());

    fn eval(&self, x: f32) -> f32 {
        let x = x.clamp(0.0, 1.0);
        let last = self.0.len().saturating_sub(1);
        if last == 0 {
            return x;
        }
        let position = x * last as f32;
        let i = (position as usize).min(last - 1);
        match (self.0.get(i), self.0.get(i + 1)) {
            (Some(&a), Some(&b)) => a + (b - a) * (position - i as f32),
            _ => x,
        }
    }

    fn sampled(f: impl Fn(f32) -> f32) -> Result<Self> {
        let mut samples = filled(CURVE_POINTS, 0.0)?;
        for (i, sample) in samples.iter_mut().enumerate() {
            let y = f(i as f32 / (CURVE_POINTS - 1) as f32);
            *sample = if y.is_nan() { 0.0 } else { y.clamp(0.0, 1.0) };
        }
        Ok(Self(samples))
    }

    /// From 16-bit samples.
    fn table(bytes: &[u8], count: usize) -> Result<Option<Self>> {
        let Some(bytes) = count.checked_mul(2).and_then(|len| bytes.get(..len)) else {
            return Ok(None);
        };
        let mut samples = filled(count, 0.0)?;
        for (sample, &[high, low]) in samples.iter_mut().zip(bytes.as_chunks().0) {
            *sample = f32::from(u16::from_be_bytes([high, low])) / 65535.0;
        }
        Ok(Some(Self(samples)))
    }

    /// A `curv` or `para` element at the start of `bytes`, and its length.
    fn read(bytes: &[u8]) -> Result<Option<(Self, usize)>> {
        let parsed = match bytes.first_chunk::<4>() {
            Some(b"curv") => {
                let Some(count) = usize_at(bytes, 8) else {
                    return Ok(None);
                };
                let points = bytes.get(12..).unwrap_or_default();
                let curve = match count {
                    0 => Some(Self::IDENTITY),
                    1 => match u16_at(points, 0) {
                        Some(gamma) => {
                            let gamma = f32::from(gamma) / 256.0;
                            Some(Self::sampled(|x| x.powf(gamma))?)
                        }
                        None => None,
                    },
                    _ => Self::table(points, count)?,
                };
                curve.map(|curve| (curve, 12 + 2 * count))
            }
            Some(b"para") => {
                let Some(kind) = u16_at(bytes, 8) else {
                    return Ok(None);
                };
                let Some(&count) = [1, 3, 4, 5, 7].get(usize::from(kind)) else {
                    return Ok(None);
                };
                let mut p = [0.0f32; 7];
                for (i, param) in p.iter_mut().take(count).enumerate() {
                    let Some(value) = s15_fixed16_at(bytes, 12 + 4 * i) else {
                        return Ok(None);
                    };
                    *param = value;
                }
                let [g, a, b, c, d, e, f] = p;
                let power = |x: f32| (a * x + b).max(0.0).powf(g);
                let curve = Self::sampled(|x| match kind {
                    0 => x.powf(g),
                    1 if x >= -b / a => power(x),
                    1 => 0.0,
                    2 if x >= -b / a => power(x) + c,
                    2 => c,
                    3 if x >= d => power(x),
                    3 => c * x,
                    _ if x >= d => power(x) + e,
                    _ => c * x + f,
                })?;
                Some((curve, 12 + 4 * count))
            }
            _ => None,
        };
        Ok(parsed)
    }

    /// `N` elements, each starting on a multiple of 4 bytes.
    fn read_all<const N: usize>(bytes: &[u8]) -> Result<Option<[Self; N]>> {
        let mut curves = [const { Self::IDENTITY }; N];
        let mut at = 0;
        for curve in &mut curves {
            let Some((read, len)) = Self::read(bytes.get(at..).unwrap_or_default())? else {
                return Ok(None);
            };
            *curve = read;
            at += len.next_multiple_of(4);
        }
        Ok(Some(curves))
    }
}

#[derive(Clone, Copy)]
enum Pcs {
    Xyz,
    Lab,
    /// The encoding of v2 profiles, which lut16Type keeps in v4 profiles too.
    LabV2,
}

/// A table of 3 outputs in 16 bits, on a grid over 4 inputs.
struct Grid {
    points: [usize; 4],
    /// Of the outputs of a node. The first input varies the slowest.
    strides: [usize; 4],
    nodes: Vec<u16>,
}

impl Grid {
    fn new(points: [usize; 4]) -> Option<Self> {
        if points.iter().any(|&n| n < 2) {
            return None;
        }
        let [_, p1, p2, p3] = points;
        Some(Self {
            points,
            strides: [3 * p3 * p2 * p1, 3 * p3 * p2, 3 * p3, 3],
            nodes: Vec::new(),
        })
    }

    fn len(&self) -> Option<usize> {
        self.points.iter().try_fold(3usize, |n, &p| n.checked_mul(p))
    }

    /// From 8-bit samples at the start of `bytes`.
    fn read_8(mut self, bytes: &[u8]) -> Result<Option<Self>> {
        let Some(bytes) = self.len().and_then(|len| bytes.get(..len)) else {
            return Ok(None);
        };
        self.nodes = filled(bytes.len(), 0)?;
        for (node, &byte) in self.nodes.iter_mut().zip(bytes) {
            *node = u16::from(byte) * 257;
        }
        Ok(Some(self))
    }

    fn read_16(mut self, bytes: &[u8]) -> Result<Option<Self>> {
        let Some(len) = self.len() else {
            return Ok(None);
        };
        let Some(bytes) = len.checked_mul(2).and_then(|size| bytes.get(..size)) else {
            return Ok(None);
        };
        self.nodes = filled(len, 0)?;
        for (node, &[high, low]) in self.nodes.iter_mut().zip(bytes.as_chunks().0) {
            *node = u16::from_be_bytes([high, low]);
        }
        Ok(Some(self))
    }

    fn node(&self, at: usize) -> [f32; 3] {
        let node = self.nodes.get(at..).and_then(<[u16]>::first_chunk::<3>);
        node.copied().unwrap_or_default().map(f32::from)
    }

    /// Tetrahedral in the last 3 inputs, from the node `at`.
    fn tetrahedral(&self, at: usize, fractions: [f32; 3]) -> [f32; 3] {
        let [_, s1, s2, s3] = self.strides;
        let [f1, f2, f3] = fractions;
        let [mut a, mut b, mut c] = [(f1, s1), (f2, s2), (f3, s3)];
        if a.0 < b.0 {
            (a, b) = (b, a);
        }
        if b.0 < c.0 {
            (b, c) = (c, b);
        }
        if a.0 < b.0 {
            (a, b) = (b, a);
        }
        let mut out = self.node(at);
        let (mut from, mut previous) = (at, out);
        for (fraction, stride) in [a, b, c] {
            from += stride;
            let next = self.node(from);
            for ((out, &next), &previous) in out.iter_mut().zip(&next).zip(&previous) {
                *out += (next - previous) * fraction;
            }
            previous = next;
        }
        out
    }

    /// From 0 to 1, at positions from 0 to `points - 1` on each axis. As Little CMS's Eval4Inputs(): tetrahedral in the
    /// last 3 inputs, for the two nodes of the first around it, then linear between them.
    fn interpolate(&self, positions: [f32; 4]) -> [f32; 3] {
        let mut at = 0;
        let mut fractions = [0.0; 4];
        for (((&position, &points), &stride), fraction) in positions
            .iter()
            .zip(&self.points)
            .zip(&self.strides)
            .zip(&mut fractions)
        {
            let node = (position.max(0.0) as usize).min(points - 2);
            *fraction = position - node as f32;
            at += node * stride;
        }
        let [f0, f1, f2, f3] = fractions;
        let [s0, ..] = self.strides;
        let near = self.tetrahedral(at, [f1, f2, f3]);
        let far = self.tetrahedral(at + s0, [f1, f2, f3]);
        core::array::from_fn(|i| {
            let (near, far) = (near.get(i).copied(), far.get(i).copied());
            let (near, far) = (near.unwrap_or(0.0), far.unwrap_or(0.0));
            (near + (far - near) * f0) / 65535.0
        })
    }
}

/// The A2B0 table of a CMYK profile, which reads 4 inks and gives 3 values of the PCS.
struct Lut {
    a_curves: [Curve; 4],
    grid: Grid,
    m_curves: [Curve; 3],
    matrix: Option<[f32; 12]>,
    b_curves: [Curve; 3],
    pcs: Pcs,
}

impl Lut {
    fn read(tag: &[u8], pcs: Pcs) -> Result<Option<Self>> {
        let (Some(&4), Some(&3)) = (tag.get(8), tag.get(9)) else {
            return Ok(None);
        };
        match tag.first_chunk::<4>() {
            Some(b"mft1") => Self::read_lut8(tag, pcs),
            Some(b"mft2") => Self::read_lut16(tag, pcs),
            Some(b"mAB ") => Self::read_lut_a_to_b(tag, pcs),
            _ => Ok(None),
        }
    }

    fn new(grid: Grid, pcs: Pcs) -> Self {
        Self {
            a_curves: [const { Curve::IDENTITY }; 4],
            grid,
            m_curves: [const { Curve::IDENTITY }; 3],
            matrix: None,
            b_curves: [const { Curve::IDENTITY }; 3],
            pcs,
        }
    }

    /// lut8Type: 256 entries for each input curve and output curve. Its matrix only applies to an XYZ input.
    fn read_lut8(tag: &[u8], pcs: Pcs) -> Result<Option<Self>> {
        let Some(grid) = tag.get(10).and_then(|&points| Grid::new([points.into(); 4])) else {
            return Ok(None);
        };
        let curve = |at: usize| -> Result<Option<Curve>> {
            let Some(bytes) = tag.get(at..at + 256) else {
                return Ok(None);
            };
            let mut samples = filled(256, 0.0)?;
            for (sample, &byte) in samples.iter_mut().zip(bytes) {
                *sample = f32::from(byte) / 255.0;
            }
            Ok(Some(Curve(samples)))
        };
        let grid_at = 48 + 256 * 4;
        let Some(grid) = grid.read_8(tag.get(grid_at..).unwrap_or_default())? else {
            return Ok(None);
        };
        let outputs_at = grid_at + grid.nodes.len();
        let mut lut = Self::new(grid, pcs);
        for (i, input) in lut.a_curves.iter_mut().enumerate() {
            let Some(read) = curve(48 + 256 * i)? else {
                return Ok(None);
            };
            *input = read;
        }
        for (i, output) in lut.m_curves.iter_mut().enumerate() {
            let Some(read) = curve(outputs_at + 256 * i)? else {
                return Ok(None);
            };
            *output = read;
        }
        Ok(Some(lut))
    }

    /// lut16Type: as lut8Type, with 16-bit samples and as many for the curves as it says.
    fn read_lut16(tag: &[u8], pcs: Pcs) -> Result<Option<Self>> {
        let (Some(&points), Some(inputs_len), Some(outputs_len)) =
            (tag.get(10), u16_at(tag, 48), u16_at(tag, 50))
        else {
            return Ok(None);
        };
        let (inputs_len, outputs_len) = (usize::from(inputs_len), usize::from(outputs_len));
        let Some(grid) = Grid::new([points.into(); 4]) else {
            return Ok(None);
        };
        if inputs_len < 2 || outputs_len < 2 {
            return Ok(None);
        }
        let mut a_curves = [const { Curve::IDENTITY }; 4];
        let mut at = 52;
        for input in &mut a_curves {
            let Some(read) = Curve::table(tag.get(at..).unwrap_or_default(), inputs_len)? else {
                return Ok(None);
            };
            *input = read;
            at += 2 * inputs_len;
        }
        let Some(grid) = grid.read_16(tag.get(at..).unwrap_or_default())? else {
            return Ok(None);
        };
        at += 2 * grid.nodes.len();
        let mut lut = Self::new(grid, pcs);
        lut.a_curves = a_curves;
        for output in &mut lut.m_curves {
            let Some(read) = Curve::table(tag.get(at..).unwrap_or_default(), outputs_len)? else {
                return Ok(None);
            };
            *output = read;
            at += 2 * outputs_len;
        }
        Ok(Some(lut))
    }

    /// lutAtoBType: A curves, grid, M curves, matrix and B curves, in that order. Offsets of 0 leave one out.
    fn read_lut_a_to_b(tag: &[u8], pcs: Pcs) -> Result<Option<Self>> {
        let offsets = [12, 16, 20, 24, 28].map(|at| usize_at(tag, at));
        let [Some(b), Some(matrix), Some(m), Some(grid), Some(a)] = offsets else {
            return Ok(None);
        };
        // From 4 inputs to 3 outputs takes a grid, and the A curves come with it.
        if grid == 0 || a == 0 || b == 0 {
            return Ok(None);
        }
        let grid_bytes = tag.get(grid..).unwrap_or_default();
        let (Some(&points), Some(&precision)) = (grid_bytes.first_chunk::<4>(), grid_bytes.get(16))
        else {
            return Ok(None);
        };
        let Some(grid) = Grid::new(points.map(usize::from)) else {
            return Ok(None);
        };
        let samples = grid_bytes.get(20..).unwrap_or_default();
        let grid = match precision {
            1 => grid.read_8(samples)?,
            2 => grid.read_16(samples)?,
            _ => None,
        };
        let Some(grid) = grid else {
            return Ok(None);
        };
        let mut lut = Self::new(grid, pcs);
        let Some(a_curves) = Curve::read_all::<4>(tag.get(a..).unwrap_or_default())? else {
            return Ok(None);
        };
        lut.a_curves = a_curves;
        if m != 0 {
            let Some(m_curves) = Curve::read_all::<3>(tag.get(m..).unwrap_or_default())? else {
                return Ok(None);
            };
            lut.m_curves = m_curves;
        }
        if matrix != 0 {
            let mut values = [0.0; 12];
            for (i, value) in values.iter_mut().enumerate() {
                let Some(read) = s15_fixed16_at(tag, matrix + 4 * i) else {
                    return Ok(None);
                };
                *value = read;
            }
            lut.matrix = Some(values);
        }
        let Some(b_curves) = Curve::read_all::<3>(tag.get(b..).unwrap_or_default())? else {
            return Ok(None);
        };
        lut.b_curves = b_curves;
        Ok(Some(lut))
    }

    /// For amounts of ink from 0 to 1.
    fn to_xyz(&self, inks: [f32; 4]) -> [f32; 3] {
        let mut positions = [0.0; 4];
        for (((position, &ink), curve), &points) in positions
            .iter_mut()
            .zip(&inks)
            .zip(&self.a_curves)
            .zip(&self.grid.points)
        {
            *position = curve.eval(ink) * (points - 1) as f32;
        }
        let grid = self.grid.interpolate(positions);
        let mut v: [f32; 3] = core::array::from_fn(|i| match self.m_curves.get(i) {
            Some(curve) => curve.eval(grid.get(i).copied().unwrap_or(0.0)),
            None => 0.0,
        });
        if let Some([m0, m1, m2, m3, m4, m5, m6, m7, m8, o0, o1, o2]) = self.matrix {
            let [x, y, z] = v;
            v = [
                m0 * x + m1 * y + m2 * z + o0,
                m3 * x + m4 * y + m5 * z + o1,
                m6 * x + m7 * y + m8 * z + o2,
            ];
        }
        let [a, b, c] = v;
        let [ca, cb, cc] = &self.b_curves;
        let [a, b, c] = [ca.eval(a), cb.eval(b), cc.eval(c)];
        match self.pcs {
            Pcs::Xyz => [a, b, c].map(|v| v * 65535.0 / 32768.0),
            Pcs::Lab => lab_to_xyz([a * 100.0, a_or_b(b, 255.0), a_or_b(c, 255.0)]),
            Pcs::LabV2 => {
                let scale = 65535.0 / 65280.0;
                lab_to_xyz([
                    a * scale * 100.0,
                    a_or_b(b, scale * 255.0),
                    a_or_b(c, scale * 255.0),
                ])
            }
        }
    }
}

/// The A2B0 table of a profile, and the black point compensation that goes with it.
struct Conversion {
    lut: Lut,
    /// Scale and offset of X, Y and Z, which take the black of the profile to 0 (ComputeBlackPointCompensation()).
    compensation: [[f32; 2]; 3],
}

impl Conversion {
    /// None if the profile does not describe CMYK, or has no A2B0 table that this reads.
    fn read(profile: &[u8]) -> Result<Option<Self>> {
        let header = (
            profile.get(36..40),
            profile.get(12..16),
            profile.get(16..20),
            profile.get(20..24),
        );
        let (Some(b"acsp"), Some(class), Some(b"CMYK"), Some(pcs)) = header else {
            return Ok(None);
        };
        // A device link's table does not end in the PCS, and the others have none for a CMYK device.
        if !matches!(class, b"scnr" | b"mntr" | b"prtr" | b"spac") {
            return Ok(None);
        }
        let (Some(&version), Some(tag)) = (profile.get(8), find_tag(profile, *b"A2B0")) else {
            return Ok(None);
        };
        let pcs = match (pcs, tag.first_chunk::<4>()) {
            (b"XYZ ", _) => Pcs::Xyz,
            (b"Lab ", Some(b"mft2")) => Pcs::LabV2,
            (b"Lab ", _) => Pcs::Lab,
            _ => return Ok(None),
        };
        let Some(lut) = Lut::read(tag, pcs)? else {
            return Ok(None);
        };
        let black = match version {
            4.. => PERCEPTUAL_BLACK,
            // As Little CMS finds it for v2 (cmsDetectBlackPoint()): the inks at their darkest, made neutral.
            _ => {
                let [l, ..] = xyz_to_lab(lut.to_xyz([1.0; 4]));
                let l = if (0.0..=50.0).contains(&l) { l } else { 0.0 };
                lab_to_xyz([l, 0.0, 0.0])
            }
        };
        let compensation = core::array::from_fn(|i| {
            let (white, black) = (D50.get(i).copied(), black.get(i).copied());
            let (white, black) = (white.unwrap_or(1.0), black.unwrap_or(0.0));
            let scale = white / (white - black);
            [scale, -scale * black]
        });
        Ok(Some(Self { lut, compensation }))
    }

    /// For amounts of ink from 0 to 1, to sRGB in 16 bits.
    fn to_srgb(&self, inks: [f32; 4]) -> [u16; 3] {
        let mut xyz = self.lut.to_xyz(inks);
        for (v, [scale, offset]) in xyz.iter_mut().zip(self.compensation) {
            *v = *v * scale + offset;
        }
        let [x, y, z] = xyz;
        XYZ_TO_SRGB.map(|[mx, my, mz]| encode(mx * x + my * y + mz * z))
    }
}

/// The conversion, sampled on a grid as Little CMS does for 8-bit pixels (OptimizeByResampling()), so that a pixel
/// costs one interpolation.
pub(crate) struct CmykProfile {
    srgb: Grid,
    /// What was converted last, since areas of one color are common.
    last: ([u8; 4], [u8; 4]),
}

impl CmykProfile {
    /// Points on each axis of the grid, as `_cmsReasonableGridpointsByColorspace()` picks for 4 channels.
    const POINTS: usize = 17;

    /// None if the profile does not describe CMYK, or has no A2B0 table that this reads.
    pub(crate) fn read(profile: &[u8]) -> Result<Option<Self>> {
        let Some(conversion) = Conversion::read(profile)? else {
            return Ok(None);
        };
        let Some(mut srgb) = Grid::new([Self::POINTS; 4]) else {
            return Ok(None);
        };
        let Some(len) = srgb.len() else {
            return Ok(None);
        };
        srgb.nodes = filled(len, 0)?;
        let step = 1.0 / (Self::POINTS - 1) as f32;
        let all = (0..Self::POINTS).flat_map(|c| (0..Self::POINTS).map(move |m| [c, m]));
        let all = all.flat_map(|[c, m]| (0..Self::POINTS).map(move |y| [c, m, y]));
        let all = all.flat_map(|[c, m, y]| (0..Self::POINTS).map(move |k| [c, m, y, k]));
        for (node, inks) in srgb.nodes.as_chunks_mut::<3>().0.iter_mut().zip(all) {
            *node = conversion.to_srgb(inks.map(|ink| ink as f32 * step));
        }
        // No ink is white, as FixWhiteMisalignment() makes it.
        if let Some(white) = srgb.nodes.first_chunk_mut::<3>() {
            *white = [u16::MAX; 3];
        }
        Ok(Some(Self {
            srgb,
            last: ([255; 4], [255; 4]),
        }))
    }

    /// From the bytes of a CMYK JPEG, which store 255 minus the ink, to opaque sRGB. In 16-bit fixed point, as
    /// Eval4Inputs() interpolates: tetrahedral in M, Y and K for the two nodes of C around the pixel, then linear in C.
    pub(crate) fn to_srgb(&mut self, stored: [u8; 4]) -> [u8; 4] {
        if stored == self.last.0 {
            return self.last.1;
        }
        let [c, m, y, k] = stored;
        let [c_stride, m_stride, y_stride, k_stride] = self.srgb.strides;
        let (c_at, c_step, c_rest) = Self::place(c, c_stride);
        let (m_at, m_step, m_rest) = Self::place(m, m_stride);
        let (y_at, y_step, y_rest) = Self::place(y, y_stride);
        let (k_at, k_step, k_rest) = Self::place(k, k_stride);
        let at = c_at + m_at + y_at + k_at;
        let steps = [(m_rest, m_step), (y_rest, y_step), (k_rest, k_step)];
        let near = self.tetrahedral(at, steps);
        let far = self.tetrahedral(at + c_step, steps);
        let mut rgba = [255; 4];
        for ((out, near), far) in rgba.iter_mut().zip(near).zip(far) {
            let v = (((far - near) * c_rest + 0x8000) >> 16) + near;
            *out = ((v.clamp(0, 0xFFFF) * 65281 + 0x80_0000) >> 24) as u8;
        }
        self.last = (stored, rgba);
        rgba
    }

    /// Where the ink of a stored byte falls on an axis: the offset of the node below it, the step to the next node, and
    /// how far past the node it is, in 16 bits.
    fn place(stored: u8, stride: usize) -> (usize, usize, i64) {
        let fixed = to_fixed_domain(i64::from(!stored) * 257 * (Self::POINTS as i64 - 1));
        let node = (fixed >> 16) as usize;
        let step = if node + 1 < Self::POINTS { stride } else { 0 };
        (node * stride, step, fixed & 0xFFFF)
    }

    /// In 64 bits: a profile can put nodes 0 and 65535 side by side, whose products do not fit in 32.
    fn tetrahedral(&self, at: usize, steps: [(i64, usize); 3]) -> [i64; 3] {
        let node = |at: usize| {
            let node = self.srgb.nodes.get(at..).and_then(<[u16]>::first_chunk::<3>);
            node.copied().unwrap_or_default().map(i64::from)
        };
        let [mut a, mut b, mut c] = steps;
        if a.0 < b.0 {
            (a, b) = (b, a);
        }
        if b.0 < c.0 {
            (b, c) = (c, b);
        }
        if a.0 < b.0 {
            (a, b) = (b, a);
        }
        let first = node(at);
        let mut rest = [0; 3];
        let (mut from, mut previous) = (at, first);
        for (fraction, step) in [a, b, c] {
            from += step;
            let next = node(from);
            for ((rest, &next), &previous) in rest.iter_mut().zip(&next).zip(&previous) {
                *rest += (next - previous) * fraction;
            }
            previous = next;
        }
        let mut out = first;
        for (out, rest) in out.iter_mut().zip(rest) {
            *out += (to_fixed_domain(rest) + 0x8000) >> 16;
        }
        out
    }
}

/// From 16 bits to 16.16 fixed point, as Little CMS's _cmsToFixedDomain().
fn to_fixed_domain(a: i64) -> i64 {
    a + (a + 0x7FFF) / 0xFFFF
}

/// Linear light to the sRGB curve, in 16 bits.
fn encode(linear: f32) -> u16 {
    let linear = linear.clamp(0.0, 1.0);
    let encoded = match linear {
        ..=0.003_130_8 => 12.92 * linear,
        _ => 1.055 * linear.powf(1.0 / 2.4) - 0.055,
    };
    (encoded * 65535.0 + 0.5) as u16
}

fn a_or_b(encoded: f32, scale: f32) -> f32 {
    encoded * scale - 128.0
}

fn lab_to_xyz([l, a, b]: [f32; 3]) -> [f32; 3] {
    let f_inverse = |t: f32| match t {
        ..=0.206_896_55 => 108.0 / 841.0 * (t - 16.0 / 116.0),
        _ => t * t * t,
    };
    let fy = (l + 16.0) / 116.0;
    let [xn, yn, zn] = D50;
    [
        xn * f_inverse(fy + a / 500.0),
        yn * f_inverse(fy),
        zn * f_inverse(fy - b / 200.0),
    ]
}

fn xyz_to_lab([x, y, z]: [f32; 3]) -> [f32; 3] {
    let f = |t: f32| match t {
        ..=0.008_856_452 => 841.0 / 108.0 * t + 16.0 / 116.0,
        _ => t.cbrt(),
    };
    let [xn, yn, zn] = D50;
    let (fx, fy, fz) = (f(x / xn), f(y / yn), f(z / zn));
    [116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz)]
}

/// The bytes of a tag, which have to lie inside the profile.
fn find_tag<'a>(profile: &'a [u8], signature: [u8; 4]) -> Option<&'a [u8]> {
    let count = usize_at(profile, 128)?;
    let table = profile.get(132..)?.as_chunks::<12>().0;
    let entry = table.iter().take(count).find(|entry| entry.starts_with(&signature))?;
    let (offset, size) = (usize_at(entry, 4)?, usize_at(entry, 8)?);
    profile.get(offset..offset.checked_add(size)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A lut8Type profile on a grid of 2 points, from the inks to Lab: a and b are 0, and L falls by 25 for each ink
    /// but the last, which takes it to `black`.
    fn profile(version: u8, black: f32, edit: impl FnOnce(&mut Vec<u8>)) -> Vec<u8> {
        let mut tag = Vec::new();
        tag.extend(b"mft1\0\0\0\0");
        tag.extend([4, 3, 2, 0]);
        tag.extend([0; 36]);
        tag.extend((0..4).flat_map(|_| 0..=255u8));
        for node in 0..16u32 {
            let l = match node.count_ones() {
                4 => black,
                inks => 100.0 - 25.0 * inks as f32,
            };
            tag.extend([(l * 2.55 + 0.5) as u8, 128, 128]);
        }
        tag.extend((0..3).flat_map(|_| 0..=255u8));
        let mut profile = Vec::new();
        profile.extend([0; 128]);
        profile[8] = version;
        profile[12..16].copy_from_slice(b"prtr");
        profile[16..20].copy_from_slice(b"CMYK");
        profile[20..24].copy_from_slice(b"Lab ");
        profile[36..40].copy_from_slice(b"acsp");
        profile.extend(1u32.to_be_bytes());
        profile.extend(b"A2B0");
        profile.extend(144u32.to_be_bytes());
        profile.extend((tag.len() as u32).to_be_bytes());
        profile.extend(tag);
        let size = profile.len() as u32;
        profile[0..4].copy_from_slice(&size.to_be_bytes());
        edit(&mut profile);
        profile
    }

    fn read(profile: &[u8]) -> Result<Conversion> {
        Conversion::read(profile)?.ok_or(crate::Error::Internal)
    }

    /// 8 bits, rounded.
    fn srgb(conversion: &Conversion, inks: [f32; 4]) -> [u16; 3] {
        conversion.to_srgb(inks).map(|v| ((u32::from(v) * 255 + 32767) / 65535) as u16)
    }

    #[test]
    fn no_ink_is_white_and_all_ink_is_black() -> Result<()> {
        let conversion = read(&profile(4, 0.0, |_| {}))?;
        assert_eq!(srgb(&conversion, [0.0; 4]), [255; 3]);
        assert_eq!(srgb(&conversion, [1.0; 4]), [0; 3]);
        // Half of the black ink: L* 87.5, which is 219 in sRGB.
        assert_eq!(srgb(&conversion, [0.0, 0.0, 0.0, 0.5]), [219; 3]);
        Ok(())
    }

    #[test]
    fn the_black_of_a_v2_profile_becomes_black() -> Result<()> {
        assert_eq!(srgb(&read(&profile(2, 20.0, |_| {}))?, [1.0; 4]), [0; 3]);
        // That of a v4 profile is the perceptual black, so that a lighter one stays lighter.
        let [r, g, b] = srgb(&read(&profile(4, 20.0, |_| {}))?, [1.0; 4]);
        assert!(r == g && g == b && r > 40, "{r} {g} {b}");
        Ok(())
    }

    #[test]
    fn nodes_far_apart_do_not_overflow() -> Result<()> {
        let mut srgb = Grid::new([CmykProfile::POINTS; 4]).ok_or(crate::Error::Internal)?;
        srgb.nodes = filled(srgb.len().ok_or(crate::Error::Internal)?, 0)?;
        // The 16 nodes around the pixels below, as a checkerboard of 0 and 65535.
        let [c, m, y, k] = srgb.strides;
        for corner in 0..16_usize {
            let [ci, mi, yi, ki] = [8, 4, 2, 1].map(|bit| usize::from(corner & bit != 0));
            if (ci + mi + yi + ki).is_multiple_of(2) {
                let at = ci * c + mi * m + yi * y + ki * k;
                if let Some(node) = srgb.nodes.get_mut(at..).and_then(<[u16]>::first_chunk_mut::<3>) {
                    *node = [u16::MAX; 3];
                }
            }
        }
        let mut profile = CmykProfile {
            srgb,
            last: ([255; 4], [255; 4]),
        };
        // Inks of up to 15, all between the first two nodes of each axis and far from both.
        for stored in [[240, 241, 242, 243], [243, 240, 245, 248], [250, 241, 247, 240]] {
            let [r, g, b, a] = profile.to_srgb(stored);
            assert!(r == g && g == b && a == 255, "{stored:?}: {r} {g} {b} {a}");
        }
        Ok(())
    }

    #[test]
    fn what_is_not_a_cmyk_input_profile_is_not_read() -> Result<()> {
        let edits: [fn(&mut Vec<u8>); 7] = [
            |p| p[12..16].copy_from_slice(b"link"),
            |p| p[12..16].copy_from_slice(b"abst"),
            |p| p[16..20].copy_from_slice(b"RGB "),
            |p| p[36] = 0,
            |p| p[140..144].copy_from_slice(&u32::MAX.to_be_bytes()),
            |p| p.truncate(p.len() - 1),
            |p| p.truncate(100),
        ];
        for edit in edits {
            assert!(CmykProfile::read(&profile(4, 0.0, edit))?.is_none());
        }
        assert!(CmykProfile::read(b"not an ICC profile")?.is_none());
        Ok(())
    }
}
