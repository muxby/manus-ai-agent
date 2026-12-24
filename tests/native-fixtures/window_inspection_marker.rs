//! Test-only bounded marker oracle for a future owned-WGC component acceptance.
//! It consumes generated RGBA in the tests below, not native windows, model
//! output, desktop coordinates, real captures, input, network or production IPC.
//! A future Windows test must first prove owned-fixture identity and genuine
//! native consent using the existing WGC boundary, then decode its exact still.
//! The borrowed tokens below are local test-run identities, not OS attestations.

const MAX_WIDTH: usize = 960;
const MAX_HEIGHT: usize = 640;
const ANCHOR: [u8; 4] = [37, 127, 211, 255];
const TARGET: [u8; 4] = [29, 193, 91, 255];
const THIRD: [u8; 4] = [146, 65, 203, 255];
const GEN_A: [u8; 4] = [246, 182, 29, 255];
const GEN_B: [u8; 4] = [26, 213, 191, 255];
const DECOY: [u8; 4] = [231, 61, 43, 255];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum MarkerGeneration { A, B }

// A generation value can recur (e.g. another target A); distinct live epoch
// objects are still distinct. Nonzero-sized objects are deliberately borrowed.
#[derive(Debug)]
pub(crate) struct FixtureEpoch { pub(crate) generation: MarkerGeneration }
#[derive(Debug)]
pub(crate) struct CaptureEpoch<'a> { pub(crate) fixture: &'a FixtureEpoch }

pub(crate) struct DecodedFixtureFrame<'a> {
    pub(crate) fixture: &'a FixtureEpoch,
    pub(crate) capture: &'a CaptureEpoch<'a>,
    pub(crate) width: usize,
    pub(crate) height: usize,
    // Immutable borrow of the one exact decoded test still; never a file path.
    pub(crate) rgba: &'a [u8],
}

/// Half-open integer bounds **inside decoded preview image only**. No HWND,
/// screen/client-coordinate transform, cursor position or action recipient.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct FrameRect {
    pub(crate) left: usize, pub(crate) top: usize,
    pub(crate) right: usize, pub(crate) bottom: usize,
}
impl FrameRect {
    fn w(self) -> usize { self.right - self.left }
    fn h(self) -> usize { self.bottom - self.top }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct InspectedMarker { pub(crate) target: FrameRect, pub(crate) generation: MarkerGeneration }

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Refusal {
    StaleFixtureOrCapture, InvalidFrame, DecoyOrWrongGeneration,
    MissingOrAmbiguousMarker, InconsistentMarkerGeometry,
}

#[derive(Default)]
struct Bounds { rect: Option<FrameRect>, count: usize }
impl Bounds {
    fn include(&mut self, x: usize, y: usize) {
        self.count += 1;
        self.rect = Some(match self.rect {
            None => FrameRect { left: x, top: y, right: x+1, bottom: y+1 },
            Some(r) => FrameRect { left: r.left.min(x), top: r.top.min(y), right: r.right.max(x+1), bottom: r.bottom.max(y+1) },
        });
    }
    fn solid(self) -> Result<FrameRect, Refusal> {
        let r = self.rect.ok_or(Refusal::MissingOrAmbiguousMarker)?;
        if r.w() < 8 || r.h() < 8 || r.w() * r.h() != self.count {
            return Err(Refusal::MissingOrAmbiguousMarker);
        }
        Ok(r)
    }
}

fn near(a: usize, b: usize, tolerance: usize) -> bool { a.abs_diff(b) <= tolerance }

/// The fixture paints four equal opaque 80x64 rectangles in a 2x2 pattern,
/// with 120x104 origin spacing. Relative ratios tolerate up to a small number
/// of raster rounding pixels, not desktop/DPI coordinate guesses. Unknown or
/// color-transformed content fails closed; no broad color tolerance or retry.
fn geometry(anchor: FrameRect, target: FrameRect, third: FrameRect, generation: FrameRect) -> bool {
    let refs = [target, third, generation];
    if !refs.into_iter().all(|r| near(r.w(), anchor.w(), 2) && near(r.h(), anchor.h(), 2)) { return false; }
    // The horizontal pair must be separated and aligned; likewise vertical.
    if target.left <= anchor.right || generation.left <= third.right
        || third.top <= anchor.bottom || generation.top <= target.bottom { return false; }
    if !near(anchor.left, third.left, 2) || !near(target.left, generation.left, 2)
        || !near(anchor.top, target.top, 2) || !near(third.top, generation.top, 2) { return false; }
    // 120 / 80 = 3/2 and 104 / 64 = 13/8 in the fixture's own client area.
    let dx = target.left - anchor.left;
    let dy = third.top - anchor.top;
    near(2 * dx, 3 * anchor.w(), 6) && near(8 * dy, 13 * anchor.h(), 34)
}

pub(crate) fn inspect_owned_still<'a>(
    expected_fixture: &'a FixtureEpoch,
    expected_capture: &'a CaptureEpoch<'a>,
    frame: &DecodedFixtureFrame<'a>,
) -> Result<InspectedMarker, Refusal> {
    // Exact in-memory test-run identity must match, not label/size/color alone.
    if !std::ptr::eq(expected_fixture, frame.fixture)
        || !std::ptr::eq(expected_capture, frame.capture)
        || !std::ptr::eq(expected_capture.fixture, expected_fixture)
        || !std::ptr::eq(frame.capture.fixture, frame.fixture) {
        return Err(Refusal::StaleFixtureOrCapture);
    }
    if !(1..=MAX_WIDTH).contains(&frame.width) || !(1..=MAX_HEIGHT).contains(&frame.height)
        || frame.width.checked_mul(frame.height).and_then(|n| n.checked_mul(4)) != Some(frame.rgba.len()) {
        return Err(Refusal::InvalidFrame);
    }
    let (expected_color, wrong_color) = match expected_fixture.generation {
        MarkerGeneration::A => (GEN_A, GEN_B),
        MarkerGeneration::B => (GEN_B, GEN_A),
    };
    let mut found: [Bounds; 4] = Default::default();
    for (i, px) in frame.rgba.chunks_exact(4).enumerate() {
        if px == DECOY || px == wrong_color { return Err(Refusal::DecoyOrWrongGeneration); }
        let role = if px == ANCHOR { Some(0) } else if px == TARGET { Some(1) }
            else if px == THIRD { Some(2) } else if px == expected_color { Some(3) } else { None };
        if let Some(role) = role { found[role].include(i % frame.width, i / frame.width); }
    }
    let [a,b,c,g] = found;
    let (a,b,c,g) = (a.solid()?, b.solid()?, c.solid()?, g.solid()?);
    if !geometry(a,b,c,g) { return Err(Refusal::InconsistentMarkerGeometry); }
    Ok(InspectedMarker { target: b, generation: expected_fixture.generation })
}

#[cfg(test)]
mod tests {
    use super::*;
    const W: usize = 480;
    const H: usize = 300;
    fn paint(image: &mut [u8], x: usize, y: usize, w: usize, h: usize, rgba: [u8;4]) {
        for yy in y..y+h { for xx in x..x+w { image[(yy*W+xx)*4..(yy*W+xx)*4+4].copy_from_slice(&rgba); } }
    }
    fn marker(g: MarkerGeneration, divisor: usize, ox: usize, oy: usize) -> Vec<u8> {
        let mut rgba = vec![255; W*H*4];
        let (w,h,dx,dy) = (80/divisor,64/divisor,120/divisor,104/divisor);
        paint(&mut rgba,ox,oy,w,h,ANCHOR);
        paint(&mut rgba,ox+dx,oy,w,h,TARGET);
        paint(&mut rgba,ox,oy+dy,w,h,THIRD);
        paint(&mut rgba,ox+dx,oy+dy,w,h,match g { MarkerGeneration::A => GEN_A, MarkerGeneration::B => GEN_B });
        rgba
    }
    fn inspect(g: MarkerGeneration, rgba: &[u8]) -> Result<InspectedMarker,Refusal> {
        let fixture = FixtureEpoch { generation:g };
        let capture = CaptureEpoch { fixture: &fixture };
        inspect_owned_still(&fixture, &capture, &DecodedFixtureFrame { fixture:&fixture,capture:&capture,width:W,height:H,rgba })
    }
    #[test]
    fn full_and_scaled_preview_target_bounds_are_frame_local() {
        for g in [MarkerGeneration::A,MarkerGeneration::B] { for div in [1,2,4] {
            let (ox,oy) = (27,41);
            let proof = inspect(g,&marker(g,div,ox,oy)).unwrap();
            assert_eq!(proof,InspectedMarker { generation:g,target:FrameRect { left:ox+120/div,top:oy,right:ox+200/div,bottom:oy+64/div } });
        }}
    }
    #[test]
    fn limited_fractional_raster_rounding_is_frame_local() {
        let g=MarkerGeneration::A; let mut rgba=vec![255;W*H*4];
        paint(&mut rgba,31,43,53,43,ANCHOR);
        paint(&mut rgba,111,44,54,42,TARGET);
        paint(&mut rgba,32,112,52,43,THIRD);
        paint(&mut rgba,111,113,53,42,GEN_A);
        assert_eq!(inspect(g,&rgba).unwrap().target, FrameRect { left:111,top:44,right:165,bottom:86 });
    }
    #[test]
    fn standalone_paint_fixture_matches_oracle_schema_and_has_no_input_or_capture_adapter() {
        // Source-level fixture contract only, not a C# compile/runtime check.
        let fixture = include_str!("windows-inspection-marker.ps1");
        for (name,p) in [("Anchor",ANCHOR),("Target",TARGET),("Third",THIRD),("GenA",GEN_A),("GenB",GEN_B),("Decoy",DECOY)] {
            assert!(fixture.contains(&format!("{name} = Color.FromArgb({},{},{});",p[0],p[1],p[2])));
        }
        for expected in ["PaintBlock(e.Graphics,64,80,", "PaintBlock(e.Graphics,184,80,",
            "PaintBlock(e.Graphics,64,184,", "PaintBlock(e.Graphics,184,184,", "g.FillRectangle(b,x,y,80,64)",
            "MANUS_NATIVE_INSPECTION_FIXTURE -ne '1'", "RUNNER_ENVIRONMENT -ne 'github-hosted'", "Build -lt 26100"] {
            assert!(fixture.contains(expected));
        }
        for forbidden in ["SendInput(","SetCursorPos(","mouse_event(","keybd_event(","DllImport", "InvokePattern", "CopyFromScreen(", "GetDisplayMedia(", "WindowFromPoint(", "SetForegroundWindow("] {
            assert!(!fixture.contains(forbidden));
        }
    }
    #[test]
    fn unknown_frame_offset_is_not_a_desktop_position() {
        let g=MarkerGeneration::A;
        let a=inspect(g,&marker(g,2,10,15)).unwrap();
        let b=inspect(g,&marker(g,2,100,75)).unwrap();
        assert_eq!(a.target.w(),b.target.w()); assert_eq!(a.target.h(),b.target.h());
        assert_eq!(b.target.left-a.target.left,90); assert_eq!(b.target.top-a.target.top,60);
    }
    #[test]
    fn prior_visual_generation_refused_even_with_exact_geometry() {
        assert_eq!(inspect(MarkerGeneration::B,&marker(MarkerGeneration::A,1,20,20)),Err(Refusal::DecoyOrWrongGeneration));
        assert_eq!(inspect(MarkerGeneration::A,&marker(MarkerGeneration::B,1,20,20)),Err(Refusal::DecoyOrWrongGeneration));
    }
    #[test]
    fn any_decoy_marker_even_away_from_target_refuses() {
        let g=MarkerGeneration::A;let mut rgba=marker(g,1,20,20);
        paint(&mut rgba,350,240,2,2,DECOY);
        assert_eq!(inspect(g,&rgba),Err(Refusal::DecoyOrWrongGeneration));
        let mut decoy=vec![255;W*H*4];paint(&mut decoy,20,20,80,64,DECOY);
        assert_eq!(inspect(g,&decoy),Err(Refusal::DecoyOrWrongGeneration));
    }
    #[test]
    fn distinct_duplicate_marker_refused() {
        let g=MarkerGeneration::A;let mut rgba=marker(g,1,20,20);
        paint(&mut rgba,350,220,80,64,TARGET);
        assert_eq!(inspect(g,&rgba),Err(Refusal::MissingOrAmbiguousMarker));
    }
    #[test]
    fn partial_hole_and_missing_marker_refused() {
        let g=MarkerGeneration::A;
        let mut rgba=marker(g,1,20,20);paint(&mut rgba,150,30,1,1,[255;4]);
        assert_eq!(inspect(g,&rgba),Err(Refusal::MissingOrAmbiguousMarker));
        let mut rgba=marker(g,1,20,20);paint(&mut rgba,140,20,80,64,[255;4]);
        assert_eq!(inspect(g,&rgba),Err(Refusal::MissingOrAmbiguousMarker));
    }
    #[test]
    fn mismatched_geometry_refused() {
        let g=MarkerGeneration::A;let mut rgba=marker(g,1,20,20);
        paint(&mut rgba,140,20,80,64,[255;4]);paint(&mut rgba,155,20,80,64,TARGET);
        assert_eq!(inspect(g,&rgba),Err(Refusal::InconsistentMarkerGeometry));
    }
    #[test]
    fn altered_color_or_unknown_empty_frame_refused() {
        let g=MarkerGeneration::A;let mut rgba=marker(g,1,20,20);
        paint(&mut rgba,140,20,80,64,[30,193,91,255]);
        assert_eq!(inspect(g,&rgba),Err(Refusal::MissingOrAmbiguousMarker));
        assert_eq!(inspect(g,&vec![255;W*H*4]),Err(Refusal::MissingOrAmbiguousMarker));
    }
    #[test]
    fn invalid_dimensions_and_buffer_length_refused_without_scanning() {
        let fixture=FixtureEpoch { generation:MarkerGeneration::A };let capture=CaptureEpoch { fixture:&fixture };
        let rgba=marker(fixture.generation,1,20,20);
        for (width,height,bytes) in [(0,H,rgba.as_slice()),(W,0,rgba.as_slice()),(961,H,rgba.as_slice()),(W,641,rgba.as_slice()),(usize::MAX,H,&[][..]),(W,H,&rgba[..rgba.len()-1]),(W,H,&[][..])] {
            let f=DecodedFixtureFrame { fixture:&fixture,capture:&capture,width,height,rgba:bytes };
            assert_eq!(inspect_owned_still(&fixture,&capture,&f),Err(Refusal::InvalidFrame));
        }
        let mut oversized=rgba.clone();oversized.push(0);
        assert_eq!(inspect(fixture.generation,&oversized),Err(Refusal::InvalidFrame));
    }
    #[test]
    fn equal_generation_label_and_identical_pixels_do_not_authorize_replacement_fixture() {
        let a=FixtureEpoch { generation:MarkerGeneration::A };let b=FixtureEpoch { generation:MarkerGeneration::A };
        let first=CaptureEpoch { fixture:&a };let replacement=CaptureEpoch { fixture:&b };
        let rgba=marker(a.generation,1,20,20);
        let stale=DecodedFixtureFrame { fixture:&a,capture:&first,width:W,height:H,rgba:&rgba };
        assert_eq!(inspect_owned_still(&b,&replacement,&stale),Err(Refusal::StaleFixtureOrCapture));
        let fresh=DecodedFixtureFrame { fixture:&b,capture:&replacement,width:W,height:H,rgba:&rgba };
        assert!(inspect_owned_still(&b,&replacement,&fresh).is_ok());
    }
    #[test]
    fn new_capture_of_same_fixture_rejects_old_capture_even_with_identical_bytes() {
        let a=FixtureEpoch { generation:MarkerGeneration::A };
        let first=CaptureEpoch { fixture:&a };let second=CaptureEpoch { fixture:&a };
        let rgba=marker(a.generation,1,20,20);
        let stale=DecodedFixtureFrame { fixture:&a,capture:&first,width:W,height:H,rgba:&rgba };
        assert_eq!(inspect_owned_still(&a,&second,&stale),Err(Refusal::StaleFixtureOrCapture));
        let fresh=DecodedFixtureFrame { fixture:&a,capture:&second,width:W,height:H,rgba:&rgba };
        assert!(inspect_owned_still(&a,&second,&fresh).is_ok());
    }
    #[test]
    fn inconsistent_capture_ownership_refused() {
        let a=FixtureEpoch { generation:MarkerGeneration::A };let b=FixtureEpoch { generation:MarkerGeneration::B };
        let capture=CaptureEpoch { fixture:&b };let rgba=marker(a.generation,1,20,20);
        let spoof=DecodedFixtureFrame { fixture:&a,capture:&capture,width:W,height:H,rgba:&rgba };
        assert_eq!(inspect_owned_still(&a,&capture,&spoof),Err(Refusal::StaleFixtureOrCapture));
    }
}
