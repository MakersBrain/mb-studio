// SPDX-License-Identifier: AGPL-3.0-or-later
//! E4-40: the editor's view of a layout agrees with the glyphs the canvas draws, covers the text,
//! (to 0.1 µm, f32 sums), and the shrink-to-fit search finds the largest fitting scale within 11 layouts.

use e40_textlayout::{CLUSTER_RTL, Element, Engine, Laid, Overflow, parley_impl::ParleyEngine};
use std::path::PathBuf;

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn engine() -> ParleyEngine {
    let mut e = ParleyEngine::new();
    for w in ["400", "700"] {
        let path = root().join(format!("packages/studio-editor/assets/fonts/dejavu-sans-{w}.ttf"));
        e.add_font(std::fs::read(path).expect("DejaVu Sans"));
    }
    e
}

fn frames() -> Vec<Element> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../data/frames.json");
    let v: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    serde_json::from_value(v["frames"].clone()).unwrap()
}

fn check(name: &str, element: &Element, laid: &Laid) {
    // Clusters tile each line from its left edge, in visual order.
    for (li, line) in laid.edit_lines.iter().enumerate() {
        let on: Vec<_> = laid.clusters.iter().filter(|c| c.line as usize == li).collect();
        let mut x = line.x;
        for c in &on {
            assert!((c.x - x).abs() < 0.1, "{name} line {li}: cluster at {} not at {x}", c.x);
            x += c.advance;
        }
        assert!((x - line.x - line.width).abs() < 0.1, "{name} line {li}: width");
        assert!(line.height > 0.0, "{name} line {li}: empty box");
    }
    // Every character but a line feed is in exactly one cluster.
    let mut covered: Vec<u32> = laid.clusters.iter().flat_map(|c| c.start..c.end).collect();
    covered.sort_unstable();
    let mut want: Vec<u32> = Vec::new();
    let mut at = 0u32;
    for c in element.text.chars() {
        let n = c.len_utf16() as u32;
        if c != '\n' {
            want.extend(at..at + n);
        }
        at += n;
    }
    assert_eq!(covered, want, "{name}: clusters do not cover the text once");
    // A cluster that has glyphs starts where its first glyph is drawn (LTR text).
    let chars: Vec<u32> = {
        let mut map = Vec::new();
        let mut at = 0u32;
        for c in element.text.chars() {
            map.push(at);
            at += c.len_utf16() as u32;
        }
        map
    };
    for g in &laid.glyphs {
        let unit = chars[g.cluster as usize];
        let Some(c) = laid.clusters.iter().find(|c| c.start <= unit && unit < c.end) else {
            continue;
        };
        if c.flags & CLUSTER_RTL != 0 || c.start != unit {
            continue;
        }
        // The spike's own soft hyphen glyph sits after the line's last cluster, mapped to the soft hyphen.
        if element.text[..].chars().nth(g.cluster as usize) == Some('\u{00AD}') {
            continue;
        }
        let first = laid.glyphs.iter().find(|h| chars[h.cluster as usize] == c.start).unwrap();
        assert!(
            (first.x - c.x).abs() < 0.1,
            "{name}: cluster {}..{} at {} but glyph at {}",
            c.start,
            c.end,
            c.x,
            first.x
        );
    }
}

#[test]
fn clusters_agree_with_glyphs_and_cover_the_text() {
    let mut e = engine();
    for element in frames() {
        let laid = e.lay_out(&element);
        check(&element.text.chars().take(20).collect::<String>(), &element, &laid);
    }
}

#[test]
fn an_empty_paragraph_has_a_line_box() {
    let mut e = engine();
    let element = frames().into_iter().find(|f| f.text.contains("\n\n")).unwrap();
    let laid = e.lay_out(&element);
    let paragraphs = element.text.split('\n').count() as u32;
    for p in 0..paragraphs {
        assert!(laid.edit_lines.iter().any(|l| l.paragraph == p), "paragraph {p} has no line");
    }
}

#[test]
fn shrink_search_finds_the_largest_fitting_scale_in_eleven_layouts() {
    let mut e = engine();
    let element = frames().into_iter().find(|f| f.shrink_wrap).unwrap();
    assert_eq!(element.overflow, Overflow::ShrinkToFit);
    let laid = e.lay_out(&element);
    assert!(laid.layouts <= 11, "{} layouts", laid.layouts);
    assert!(laid.scale < 1.0);
    assert!(laid.height <= element.height + 0.5);
    let permille = (laid.scale * 1000.0).round();
    let above = Element { fixed_scale: Some((permille + 1.0) / 1000.0), ..element.clone() };
    let over = e.lay_out(&above);
    assert!(over.height > element.height + 0.5, "{} permille fits too", permille + 1.0);
    // The fallback lays out once at the scale it is given.
    let fixed = Element { fixed_scale: Some(laid.scale), ..element };
    let again = e.lay_out(&fixed);
    assert_eq!(again.layouts, 1);
    assert_eq!(again.lines.len(), laid.lines.len());
}
