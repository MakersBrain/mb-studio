// SPDX-License-Identifier: AGPL-3.0-or-later
//! Spike S2: lay out v6 text frames with three candidate engines and return line breaks and
//! glyph positions in micrometres, so one result can drive the canvas, a PDF and a thermal raster.
//!
//! Input is a JSON array of frames shaped like the v6 draft (a story plus the frame's box and
//! overflow). Output is a flat `f32` array, see [`write_element`].
//!
//! Spike E4-40 keeps the parley engine only and adds what an editor drawing the caret and the
//! selection needs: every line's box and every cluster's x, advance and flags in UTF-16 offsets
//! of the story text ([`EditLine`], [`EditCluster`], [`write_edit`]), and E4-10's shrink-to-fit
//! search on wrapped text ([`Element::shrink_wrap`], [`Element::fixed_scale`]).

use serde::Deserialize;

pub mod parley_impl;

#[cfg(target_arch = "wasm32")]
mod ffi;

/// Registered faces: index 0 is DejaVu Sans 400, index 1 DejaVu Sans 700 in every harness.
pub const FAMILY: &str = "DejaVu Sans";

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "kebab-case")]
pub enum Overflow {
    NoWrap,
    #[default]
    WordWrap,
    Clip,
    ShrinkToFit,
    AutoHeight,
}

#[derive(Deserialize, Clone, Copy, Debug, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

/// Character and paragraph settings, every field optional as in v6 `charStyle` + `paragraphStyle`.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct StyleIn {
    /// Index of a registered face.
    pub font: Option<u32>,
    /// Micrometres.
    pub size: Option<f32>,
    pub italic: Option<bool>,
    pub underline: Option<bool>,
    /// Micrometres.
    pub letter_spacing: Option<f32>,
    pub align: Option<Align>,
    /// Permille of the font size.
    pub line_height: Option<u32>,
}

#[derive(Deserialize, Clone, Debug)]
pub struct RunIn {
    pub text: String,
    #[serde(flatten)]
    pub style: StyleIn,
}

/// One text frame and its story.
#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Element {
    /// Box width and height in micrometres (inset already removed).
    pub width: f32,
    pub height: f32,
    #[serde(default)]
    pub overflow: Overflow,
    pub defaults: StyleIn,
    pub text: String,
    #[serde(default)]
    pub runs: Vec<RunIn>,
    #[serde(default)]
    pub paragraphs: Vec<StyleIn>,
    /// E4-40: `shrink-to-fit` wraps and searches the largest scale in permille, at most 1000, at
    /// which the story's height fits the box, by bisection in at most 11 layouts (story E4-10).
    /// Without it, `shrink-to-fit` is S2's: one line per paragraph, one factor from an unwrapped
    /// layout, as today's canvas shrinks.
    #[serde(default)]
    pub shrink_wrap: bool,
    /// E4-40: lay `shrink-to-fit` out at this factor, without searching: the fallback that keeps
    /// the frame's current scale while the user types and searches again when typing pauses.
    #[serde(default)]
    pub fixed_scale: Option<f32>,
}

/// A run resolved against the story defaults, with its byte range in the story text.
#[derive(Clone, Debug, PartialEq)]
pub struct Run {
    pub start: usize,
    pub end: usize,
    pub font: u32,
    pub size: f32,
    pub italic: bool,
    pub underline: bool,
    pub letter_spacing: f32,
}

#[derive(Clone, Debug)]
pub struct Para {
    pub start: usize,
    pub end: usize,
    pub align: Align,
    /// Line height as a factor of the font size.
    pub line_height: f32,
}

/// The default line height when neither the story nor the paragraph sets one (the editor's 1.2).
pub const DEFAULT_LINE_HEIGHT: u32 = 1200;

impl Element {
    pub fn wraps(&self) -> bool {
        matches!(self.overflow, Overflow::WordWrap | Overflow::AutoHeight)
    }
    /// Runs resolved against the defaults; `scale` multiplies sizes (shrink-to-fit).
    pub fn resolved_runs(&self, scale: f32) -> Vec<Run> {
        let d = &self.defaults;
        let resolve = |start: usize, end: usize, s: &StyleIn| Run {
            start,
            end,
            font: s.font.or(d.font).unwrap_or(0),
            size: s.size.or(d.size).unwrap_or(4000.0) * scale,
            italic: s.italic.or(d.italic).unwrap_or(false),
            underline: s.underline.or(d.underline).unwrap_or(false),
            letter_spacing: s.letter_spacing.or(d.letter_spacing).unwrap_or(0.0),
        };
        if self.runs.is_empty() {
            return vec![resolve(0, self.text.len(), &StyleIn::default())];
        }
        let mut at = 0;
        self.runs
            .iter()
            .map(|r| {
                let run = resolve(at, at + r.text.len(), &r.style);
                at += r.text.len();
                run
            })
            .collect()
    }
    pub fn paragraphs(&self) -> Vec<Para> {
        let mut out = Vec::new();
        let mut start = 0;
        for (i, part) in self.text.split('\n').enumerate() {
            let p = self.paragraphs.get(i);
            out.push(Para {
                start,
                end: start + part.len(),
                align: p.and_then(|p| p.align).or(self.defaults.align).unwrap_or_default(),
                line_height: p
                    .and_then(|p| p.line_height)
                    .or(self.defaults.line_height)
                    .unwrap_or(DEFAULT_LINE_HEIGHT) as f32
                    / 1000.0,
            });
            start += part.len() + 1;
        }
        out
    }
}

/// One laid-out line. Character offsets count Unicode scalar values in the story text.
#[derive(Clone, Debug, Default)]
pub struct Line {
    pub start: u32,
    pub end: u32,
    /// Left edge of the line's first glyph, after alignment, micrometres from the box's left.
    pub x: f32,
    /// Baseline, micrometres from the top of the text block.
    pub baseline: f32,
    /// Advance without hanging trailing spaces.
    pub width: f32,
    /// Line box height.
    pub height: f32,
    pub first_glyph: u32,
    pub glyph_count: u32,
}

#[derive(Clone, Copy, Debug, Default)]
pub struct Glyph {
    pub id: u32,
    /// Pen position of the glyph origin, micrometres from the box's left and the block's top.
    pub x: f32,
    pub y: f32,
    /// Index of the resolved run that styles it.
    pub run: u32,
    /// First character of its cluster.
    pub cluster: u32,
    pub font: u32,
    pub size: f32,
}

/// E4-40: one line as an editor needs it, offsets in UTF-16 code units of the story text (what
/// `EditContext`, a `textarea`'s selection and `TextMetrics` count).
#[derive(Clone, Copy, Debug, Default)]
pub struct EditLine {
    pub start: u32,
    /// End of the line's text, its trailing spaces included, the paragraph's line feed not.
    pub end: u32,
    /// Top and height of the line box, micrometres from the top of the text block.
    pub top: f32,
    pub height: f32,
    pub baseline: f32,
    /// Where a caret on an empty line stands: the alignment offset, micrometres from the box's left.
    pub x: f32,
    /// Visual width of the line, hanging spaces and justification included.
    pub width: f32,
    /// Index of the paragraph (text between line feeds).
    pub paragraph: u32,
}

/// The cluster's text runs right to left.
pub const CLUSTER_RTL: u32 = 1;
/// The cluster is a space or a no-break space.
pub const CLUSTER_SPACE: u32 = 2;
/// Parley's word boundary: a word starts at this cluster.
pub const CLUSTER_WORD: u32 = 4;
/// The line breaks after this cluster (soft wrap).
pub const CLUSTER_SOFT_BREAK: u32 = 8;
/// The cluster continues a ligature that the cluster before it starts.
pub const CLUSTER_LIGATURE_CONTINUATION: u32 = 16;

/// E4-40: one grapheme cluster as laid out, in visual order on its line. A caret stands at its
/// left edge `x` or its right edge `x + advance`; which one is "before" depends on `CLUSTER_RTL`.
#[derive(Clone, Copy, Debug, Default)]
pub struct EditCluster {
    pub start: u32,
    pub end: u32,
    pub line: u32,
    /// Left edge, micrometres from the box's left, after alignment and justification.
    pub x: f32,
    /// Advance, justification and letter spacing included (parley's `Cluster::advance`).
    pub advance: f32,
    pub flags: u32,
}

#[derive(Clone, Debug, Default)]
pub struct Laid {
    pub lines: Vec<Line>,
    pub glyphs: Vec<Glyph>,
    pub height: f32,
    /// Shrink-to-fit factor applied to the sizes (1 otherwise).
    pub scale: f32,
    /// E4-40: the editor's view of the same layout.
    pub edit_lines: Vec<EditLine>,
    pub clusters: Vec<EditCluster>,
    /// E4-40: how many layouts the call made (a shrink-to-fit search makes several).
    pub layouts: u32,
}

pub trait Engine {
    fn name(&self) -> &'static str;
    fn add_font(&mut self, bytes: Vec<u8>) -> u32;
    /// Lays out with sizes multiplied by `scale`, wrapping at `width` when `wrap`.
    fn lay_out_scaled(&mut self, element: &Element, scale: f32, wrap: bool) -> Laid;

    /// The frame's overflow rule on top of the engine: shrink-to-fit lays out once unwrapped,
    /// then again at the factor that fits, as the SDK shrinks every run alike.
    fn lay_out(&mut self, element: &Element) -> Laid {
        let mut laid = self.lay_out_fitted(element);
        if laid.layouts == 0 {
            laid.layouts = 1;
        }
        laid
    }

    /// [`Engine::lay_out`] before the layout count is filled in.
    fn lay_out_fitted(&mut self, element: &Element) -> Laid {
        if element.overflow != Overflow::ShrinkToFit {
            return self.lay_out_scaled(element, 1.0, element.wraps());
        }
        if let Some(scale) = element.fixed_scale {
            let mut laid = self.lay_out_scaled(element, scale, element.shrink_wrap);
            laid.scale = scale;
            return laid;
        }
        if element.shrink_wrap {
            return self.shrink_wrapped(element);
        }
        let first = self.lay_out_scaled(element, 1.0, false);
        let widest = first.lines.iter().map(|l| l.width).fold(0.0f32, f32::max);
        let mut scale = 1.0f32;
        if widest > element.width {
            scale = scale.min(element.width / widest);
        }
        if first.height > element.height {
            scale = scale.min(element.height / first.height);
        }
        if scale >= 1.0 {
            return first;
        }
        let mut laid = self.lay_out_scaled(element, scale, false);
        laid.scale = scale;
        laid.layouts = 2;
        laid
    }

    /// E4-10's search: the largest scale in permille, at most 1000, at which the wrapped story's
    /// height fits the box, by bisection: one layout at 1000, then at most ten more.
    fn shrink_wrapped(&mut self, element: &Element) -> Laid {
        let fits = |laid: &Laid| {
            laid.height <= element.height + 0.5 && laid.lines.iter().all(|l| l.width <= element.width + 0.5)
        };
        let full = self.lay_out_scaled(element, 1.0, true);
        if fits(&full) {
            return Laid { layouts: 1, ..full };
        }
        let (mut lo, mut hi) = (0u32, 1000u32);
        let mut best: Option<Laid> = None;
        let mut layouts = 1;
        while hi - lo > 1 {
            let mid = (lo + hi) / 2;
            let laid = self.lay_out_scaled(element, mid as f32 / 1000.0, true);
            layouts += 1;
            if fits(&laid) {
                lo = mid;
                best = Some(laid);
            } else {
                hi = mid;
            }
        }
        let scale = lo.max(1) as f32 / 1000.0;
        let mut laid = match best {
            Some(laid) => laid,
            None => {
                layouts += 1;
                self.lay_out_scaled(element, scale, true)
            }
        };
        laid.scale = scale;
        laid.layouts = layouts;
        laid
    }
}

/// Byte offset to UTF-16 offset for a story text.
pub struct Utf16Index(Vec<u32>);
impl Utf16Index {
    pub fn new(text: &str) -> Self {
        let mut map = vec![0u32; text.len() + 1];
        let mut units = 0u32;
        for (b, c) in text.char_indices() {
            for k in 0..c.len_utf8() {
                map[b + k] = units;
            }
            units += c.len_utf16() as u32;
        }
        map[text.len()] = units;
        Self(map)
    }
    pub fn at(&self, byte: usize) -> u32 {
        self.0[byte.min(self.0.len() - 1)]
    }
}

/// Byte offset to character offset for a story text.
pub struct CharIndex(Vec<u32>);
impl CharIndex {
    pub fn new(text: &str) -> Self {
        let mut map = vec![0u32; text.len() + 1];
        let mut chars = 0u32;
        for (b, c) in text.char_indices() {
            for k in 0..c.len_utf8() {
                map[b + k] = chars;
            }
            chars += 1;
        }
        map[text.len()] = chars;
        Self(map)
    }
    pub fn at(&self, byte: usize) -> u32 {
        self.0[byte.min(self.0.len() - 1)]
    }
}

pub const LINE_FIELDS: usize = 8;
pub const GLYPH_FIELDS: usize = 7;

/// Flat output: `[lines, glyphs, height, scale]`, then 8 numbers per line, then 7 per glyph.
pub fn write_element(laid: &Laid, out: &mut Vec<f32>) {
    out.extend_from_slice(&[laid.lines.len() as f32, laid.glyphs.len() as f32, laid.height, laid.scale]);
    for l in &laid.lines {
        out.extend_from_slice(&[
            l.start as f32,
            l.end as f32,
            l.x,
            l.baseline,
            l.width,
            l.height,
            l.first_glyph as f32,
            l.glyph_count as f32,
        ]);
    }
    for g in &laid.glyphs {
        out.extend_from_slice(&[
            g.id as f32,
            g.x,
            g.y,
            g.run as f32,
            g.cluster as f32,
            g.font as f32,
            g.size,
        ]);
    }
}

pub const EDIT_LINE_FIELDS: usize = 8;
pub const CLUSTER_FIELDS: usize = 6;

/// E4-40's flat output after [`write_element`]: `[edit lines, clusters, layouts]`, then 8 numbers
/// per edit line, then 6 per cluster.
pub fn write_edit(laid: &Laid, out: &mut Vec<f32>) {
    out.extend_from_slice(&[laid.edit_lines.len() as f32, laid.clusters.len() as f32, laid.layouts as f32]);
    for l in &laid.edit_lines {
        out.extend_from_slice(&[
            l.start as f32,
            l.end as f32,
            l.top,
            l.height,
            l.baseline,
            l.x,
            l.width,
            l.paragraph as f32,
        ]);
    }
    for c in &laid.clusters {
        out.extend_from_slice(&[c.start as f32, c.end as f32, c.line as f32, c.x, c.advance, c.flags as f32]);
    }
}

/// E4-40: parses one element (a JSON object), lays it out and writes S2's block for it, then the
/// editor's block.
pub fn lay_out_edit_json(engine: &mut dyn Engine, json: &[u8], out: &mut Vec<f32>) -> Result<(), String> {
    let element: Element = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    out.clear();
    let laid = engine.lay_out(&element);
    write_element(&laid, out);
    write_edit(&laid, out);
    Ok(())
}

/// Parses a JSON array of elements and lays each out.
pub fn lay_out_json(engine: &mut dyn Engine, json: &[u8], out: &mut Vec<f32>) -> Result<(), String> {
    let elements: Vec<Element> = serde_json::from_slice(json).map_err(|e| e.to_string())?;
    out.clear();
    out.push(elements.len() as f32);
    for element in &elements {
        let laid = engine.lay_out(element);
        write_element(&laid, out);
    }
    Ok(())
}

/// Builds the engine (E4-40 builds parley only).
pub fn new_engine(name: &str) -> Option<Box<dyn Engine>> {
    match name {
        "parley" => Some(Box::new(parley_impl::ParleyEngine::new())),
        _ => None,
    }
}

/// Glyph runs grouped by line and style for drawing: (line index, run index, glyph range).
pub fn pieces(laid: &Laid) -> Vec<(usize, u32, std::ops::Range<usize>)> {
    let mut out = Vec::new();
    for (li, line) in laid.lines.iter().enumerate() {
        let start = line.first_glyph as usize;
        let end = start + line.glyph_count as usize;
        let mut i = start;
        while i < end {
            let run = laid.glyphs[i].run;
            let mut j = i + 1;
            while j < end && laid.glyphs[j].run == run {
                j += 1;
            }
            out.push((li, run, i..j));
            i = j;
        }
    }
    out
}
