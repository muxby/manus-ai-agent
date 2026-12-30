//! Inert, test-only owned Marker A local PNG acceptance prerequisite.
//! No product command, OS/GUI capture, frame export, file/path, OCR,
//! model/service, input, cursor, or external image source. The later exact
//! owned-window diagnostic must establish genuine selected identity and
//! capture/stop before constructing this in-memory evidence. These pure
//! checks do not establish OS ownership or consent and grant no authority.
//! No module registration, compile or execution in this draft.
#![cfg(test)]

use std::io::Cursor;
use png::{BitDepth, ColorType, Decoder, Limits, Transformations};

#[path = "../../../tests/native-fixtures/window_inspection_marker.rs"]
mod marker_oracle;
pub(super) use marker_oracle::{CaptureEpoch, FixtureEpoch, MarkerGeneration};
use marker_oracle::{inspect_owned_still, DecodedFixtureFrame};
use super::owned_capture_receipt::VerifiedCapturedStill;

const MAX_ENCODED: usize = 3 * 1024 * 1024;
const MAX_DECODED: usize = 960 * 640 * 4;
const DECODER_BUDGET: usize = 8 * 1024 * 1024;
const MAX_CHUNKS: usize = 256;
const CLIENT_W: usize = 640;
const CLIENT_H: usize = 360;
const A: [u8;4] = [37,127,211,255];
const T: [u8;4] = [29,193,91,255];
const C: [u8;4] = [146,65,203,255];
const G: [u8;4] = [246,182,29,255];
const WHITE: [u8;4] = [255,255,255,255];
const SIGNATURE: [u8;8] = [137,80,78,71,13,10,26,10];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Refusal {
    StaleOrWrongFixture, Dimensions, Envelope, Checksum,
    Allocation, Decode, Marker, ExactClient,
}

// Only these owned local buffers are overwritten on every ordinary return
// and unwind. This is best effort, not forensic erasure of OS, library,
// allocator or other copies.
struct Wipe(Vec<u8>);
impl Drop for Wipe {
    fn drop(&mut self) { self.0.fill(0); }
}

// Move-only local evidence. The future test-only creator must receive the
// actual returned PNG and actual source/output dimensions from the same
// selected-frame receipt. It must *first* prove the existing real consent,
// exact held owned target, capture and confirmed stop. No such OS proof is
// implemented here. This type's construction is not authorization.
struct OwnedAEncoded<'a> {
    fixture: &'a FixtureEpoch,
    capture: &'a CaptureEpoch<'a>,
    source: [u32;2],
    output: [u32;2],
    png: Wipe,
}

impl<'a> OwnedAEncoded<'a> {
    // Private synthetic unit-test construction only. The actual parent
    // diagnostic has no constructor for arbitrary bytes/dimensions.
    fn synthetic(
        fixture: &'a FixtureEpoch,
        capture: &'a CaptureEpoch<'a>,
        source: [u32;2],
        output: [u32;2],
        png: Vec<u8>,
    ) -> Self {
        Self { fixture, capture, source, output, png: Wipe(png) }
    }
}

fn be32(bytes: &[u8]) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.try_into().ok()?))
}

// Standard PNG chunk CRC32 over the four chunk-type bytes and payload.
// This bounded implementation avoids a new dependency, filename, or
// arbitrary decoder. All chunk payload lengths were checked before access.
fn chunk_crc(kind: &[u8], data: &[u8]) -> u32 {
    let mut crc = 0xffff_ffffu32;
    for &byte in kind.iter().chain(data.iter()) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let low = crc & 1;
            crc >>= 1;
            if low != 0 { crc ^= 0xedb8_8320; }
        }
    }
    !crc
}

// This fixed first fixture must fit the complete 640x360 client at native
// size. No scaling, guessed borders, DPI tolerance, repeated capture or
// alternate dimensions. The actual expected dimensions are separate
// source/output scalar evidence from the later selected-frame receipt;
// they are not inferred from this PNG's self-reported dimensions.
fn fixed_shape(source: [u32;2], output: [u32;2]) -> Result<(usize,usize,usize),Refusal> {
    if source != output || !(640..=960).contains(&source[0]) || !(360..=640).contains(&source[1]) {
        return Err(Refusal::Dimensions);
    }
    let width = source[0] as usize;
    let height = source[1] as usize;
    let bytes = width.checked_mul(height).and_then(|n|n.checked_mul(4)).ok_or(Refusal::Dimensions)?;
    if bytes == 0 || bytes > MAX_DECODED { return Err(Refusal::Dimensions); }
    Ok((width,height,bytes))
}

// Only the exact shape emitted by the existing local RGBA8 PNG encoder:
// signature, one first IHDR, nonempty contiguous IDAT, one terminal IEND.
// No ancillary chunks/APNG, alternate formats, metadata, or trailing file
// bytes. The independently bounded pinned decoder still validates content.
fn envelope(encoded: &[u8], expected: [u32;2]) -> Result<(),Refusal> {
    if encoded.len() > MAX_ENCODED || encoded.get(..8) != Some(SIGNATURE.as_slice()) {
        return Err(Refusal::Envelope);
    }
    let mut at = SIGNATURE.len();
    let mut chunks = 0usize;
    let mut header = false;
    let mut image_bytes = 0usize;
    while at < encoded.len() {
        chunks += 1;
        if chunks > MAX_CHUNKS { return Err(Refusal::Envelope); }
        let head_end = at.checked_add(8).ok_or(Refusal::Envelope)?;
        let head = encoded.get(at..head_end).ok_or(Refusal::Envelope)?;
        let length = usize::try_from(be32(&head[..4]).ok_or(Refusal::Envelope)?)
            .map_err(|_|Refusal::Envelope)?;
        let kind = &head[4..8];
        let data_end = head_end.checked_add(length).ok_or(Refusal::Envelope)?;
        let end = data_end.checked_add(4).ok_or(Refusal::Envelope)?;
        let data = encoded.get(head_end..data_end).ok_or(Refusal::Envelope)?;
        let stored_crc = be32(encoded.get(data_end..end).ok_or(Refusal::Envelope)?)
            .ok_or(Refusal::Envelope)?;
        if kind == b"IHDR" {
            if header || chunks != 1 || length != 13 { return Err(Refusal::Envelope); }
            if chunk_crc(kind,data) != stored_crc { return Err(Refusal::Checksum); }
            let width = be32(&data[..4]).ok_or(Refusal::Envelope)?;
            let height = be32(&data[4..8]).ok_or(Refusal::Envelope)?;
            if [width,height] != expected { return Err(Refusal::Dimensions); }
            // bit depth 8, color type 6 (RGBA), compression/filter/interlace 0.
            if data[8..13] != [8,6,0,0,0] { return Err(Refusal::Envelope); }
            header = true;
        } else if kind == b"IDAT" {
            if !header || length == 0 { return Err(Refusal::Envelope); }
            image_bytes = image_bytes.checked_add(length).filter(|&n|n <= MAX_ENCODED)
                .ok_or(Refusal::Envelope)?;
            if chunk_crc(kind,data) != stored_crc { return Err(Refusal::Checksum); }
        } else if kind == b"IEND" {
            if !header || image_bytes == 0 || length != 0 || end != encoded.len() {
                return Err(Refusal::Envelope);
            }
            if chunk_crc(kind,data) != stored_crc { return Err(Refusal::Checksum); }
            return Ok(());
        } else {
            return Err(Refusal::Envelope);
        }
        at = end;
    }
    Err(Refusal::Envelope)
}

fn decode_rgba(encoded: &[u8], expected: [u32;2], width: usize, height: usize, bytes: usize)
    -> Result<Wipe,Refusal>
{
    envelope(encoded,expected)?;
    // Pinned png 0.17.16: internal best-effort allocation limit plus
    // our independently exact, capped caller-owned output allocation.
    let mut decoder = Decoder::new_with_limits(Cursor::new(encoded), Limits { bytes: DECODER_BUDGET });
    decoder.set_transformations(Transformations::IDENTITY);
    decoder.ignore_checksums(false);
    let mut reader = decoder.read_info().map_err(|_|Refusal::Decode)?;
    let info = reader.info();
    if [info.width,info.height] != expected || info.color_type != ColorType::Rgba
        || info.bit_depth != BitDepth::Eight || info.interlaced
        || info.animation_control.is_some() || info.frame_control.is_some()
        || reader.output_color_type() != (ColorType::Rgba, BitDepth::Eight)
        || reader.output_buffer_size() != bytes
    { return Err(Refusal::Decode); }
    let mut decoded = Wipe(Vec::new());
    decoded.0.try_reserve_exact(bytes).map_err(|_|Refusal::Allocation)?;
    decoded.0.resize(bytes,0);
    let out = reader.next_frame(&mut decoded.0).map_err(|_|Refusal::Decode)?;
    if out.width as usize != width || out.height as usize != height
        || out.color_type != ColorType::Rgba || out.bit_depth != BitDepth::Eight
        || out.line_size != width.checked_mul(4).ok_or(Refusal::Dimensions)?
        || out.buffer_size() != bytes || decoded.0.len() != bytes
    { return Err(Refusal::Decode); }
    // Exactly one static frame. Envelope already forbids APNG and other
    // chunks/trailing bytes. Finish the pinned decoder on the actual IEND.
    // No independent reconstruction of the deflate stream or its internals.
    reader.finish().map_err(|_|Refusal::Decode)?;
    Ok(decoded)
}

fn expected_client_pixel(x: usize, y: usize) -> [u8;4] {
    for (left,top,color) in [(64,80,A),(184,80,T),(64,184,C),(184,184,G)] {
        if (left..left+80).contains(&x) && (top..top+64).contains(&y) { return color; }
    }
    WHITE
}

// Target rectangle comes from the existing strict bounded marker oracle.
// Infer only a frame-local fixed-client origin from the 80x64 green marker
// at client (184,80); this is not a screen coordinate or click target.
// Demand a complete unscaled 640x360 client, with every fixed opaque
// Marker A color/position and all other client pixels exactly white.
fn exact_client(
    proof: &marker_oracle::InspectedMarker,
    width: usize,
    height: usize,
    rgba: &[u8],
) -> Result<(),Refusal> {
    let t = proof.target;
    if proof.generation != MarkerGeneration::A
        || t.right.checked_sub(t.left) != Some(80) || t.bottom.checked_sub(t.top) != Some(64)
    { return Err(Refusal::ExactClient); }
    let ox = t.left.checked_sub(184).ok_or(Refusal::ExactClient)?;
    let oy = t.top.checked_sub(80).ok_or(Refusal::ExactClient)?;
    if ox.checked_add(CLIENT_W).filter(|&right|right <= width).is_none()
        || oy.checked_add(CLIENT_H).filter(|&bottom|bottom <= height).is_none()
        || width.checked_mul(height).and_then(|n|n.checked_mul(4)) != Some(rgba.len())
    { return Err(Refusal::ExactClient); }
    for y in 0..CLIENT_H {
        for x in 0..CLIENT_W {
            // Bounds and exact total length validated above.
            let at = ((oy+y)*width + (ox+x))*4;
            if rgba.get(at..at+4) != Some(expected_client_pixel(x,y).as_slice()) {
                return Err(Refusal::ExactClient);
            }
        }
    }
    Ok(())
}

// The sole actual diagnostic entry consumes the one move-only minted
// selected-frame receipt, not a raw Vec or freely repeatable borrowed-token
// constructor. That issuer separately requires actual consent, original
// target identity, observed encode/send/confirmed stop/return and ready gate.
// This function still checks exact fixture/capture epoch binding before any
// decoding, and it grants no native authority.
pub(super) fn verify_selected_a<'a>(
    expected_fixture: &'a FixtureEpoch,
    expected_capture: &'a CaptureEpoch<'a>,
    still: VerifiedCapturedStill<'a>,
) -> Result<(),Refusal> {
    let (fixture,capture,source,output,png) = still.consume().ok_or(Refusal::StaleOrWrongFixture)?;
    verify_bound(expected_fixture,expected_capture,OwnedAEncoded {
        fixture,capture,source,output,png:Wipe(png),
    })
}

// Private pure verifier, also used by synthetic unit tests. No pixel data,
// coordinate, HWND, filename or raw decoder error escapes.
fn verify_bound<'a>(
    expected_fixture: &'a FixtureEpoch,
    expected_capture: &'a CaptureEpoch<'a>,
    still: OwnedAEncoded<'a>,
) -> Result<(),Refusal> {
    if expected_fixture.generation != MarkerGeneration::A
        || !std::ptr::eq(expected_fixture,still.fixture)
        || !std::ptr::eq(expected_capture,still.capture)
        || !std::ptr::eq(expected_capture.fixture,expected_fixture)
        || !std::ptr::eq(still.capture.fixture,still.fixture)
    { return Err(Refusal::StaleOrWrongFixture); }
    let (width,height,bytes) = fixed_shape(still.source,still.output)?;
    let decoded = decode_rgba(&still.png.0,still.output,width,height,bytes)?;
    let proof = inspect_owned_still(expected_fixture,expected_capture,&DecodedFixtureFrame {
        fixture:still.fixture,capture:still.capture,width,height,rgba:&decoded.0,
    }).map_err(|_|Refusal::Marker)?;
    exact_client(&proof,width,height,&decoded.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    const W:u32=660;
    const H:u32=400;
    const OX:usize=8;
    const OY:usize=30;
    const DECOY:[u8;4]=[231,61,43,255];
    const GEN_B:[u8;4]=[26,213,191,255];
    fn index(x:usize,y:usize)->usize { (y*W as usize+x)*4 }
    fn put(rgba:&mut [u8],x:usize,y:usize,color:[u8;4]) {
        let p=index(x,y); rgba[p..p+4].copy_from_slice(&color);
    }
    fn rect(rgba:&mut [u8],left:usize,top:usize,width:usize,height:usize,color:[u8;4]) {
        for y in top..top+height { for x in left..left+width { put(rgba,x,y,color); } }
    }
    fn pixels()->Vec<u8> {
        // Synthetic memory only. Non-client area is deliberately not white,
        // so client-relative ROI is verified rather than full-frame guesses.
        let mut v=vec![0;W as usize*H as usize*4];
        for y in 0..CLIENT_H { for x in 0..CLIENT_W { put(&mut v,OX+x,OY+y,expected_client_pixel(x,y)); } }
        v
    }
    fn encode(rgba:&[u8])->Vec<u8> {
        let mut out=Vec::new();
        {
            // Same exact pinned encoding settings as production encode_frame.
            let mut enc=png::Encoder::new(&mut out,W,H);
            enc.set_color(ColorType::Rgba);
            let mut writer=enc.write_header().unwrap();
            writer.write_image_data(rgba).unwrap();
        }
        out
    }
    fn verify(png:Vec<u8>)->Result<(),Refusal> {
        let fixture=FixtureEpoch{generation:MarkerGeneration::A};
        let capture=CaptureEpoch{fixture:&fixture};
        verify_bound(&fixture,&capture,OwnedAEncoded::synthetic(
            &fixture,&capture,[W,H],[W,H],png))
    }
    fn make_chunk(kind:[u8;4],data:&[u8])->Vec<u8> {
        let mut v=Vec::new();v.extend_from_slice(&(data.len() as u32).to_be_bytes());
        v.extend_from_slice(&kind);v.extend_from_slice(data);
        v.extend_from_slice(&chunk_crc(&kind,data).to_be_bytes());v
    }

    #[test]
    fn exact_unscaled_a_from_pinned_encoder_and_crc_canary() {
        assert_eq!(chunk_crc(b"IEND",b""),0xae426082);
        assert_eq!(verify(encode(&pixels())),Ok(()));
    }

    #[test]
    fn wrong_dimensions_or_scaled_source_refuse_before_decode() {
        let f=FixtureEpoch{generation:MarkerGeneration::A};let c=CaptureEpoch{fixture:&f};
        for (source,output) in [([W+1,H],[W,H]),([W,H],[W+1,H]),([W-1,H],[W-1,H]),
            ([639,H],[639,H]),([W,641],[W,641]),([0,H],[0,H])] {
            assert_eq!(verify_bound(&f,&c,OwnedAEncoded::synthetic(
                &f,&c,source,output,encode(&pixels()))),Err(Refusal::Dimensions));
        }
    }

    #[test]
    fn stale_equal_fixture_or_capture_and_wrong_generation_refuse() {
        let a=FixtureEpoch{generation:MarkerGeneration::A};
        let b=FixtureEpoch{generation:MarkerGeneration::A};
        let other=FixtureEpoch{generation:MarkerGeneration::B};
        let ca=CaptureEpoch{fixture:&a};let cb=CaptureEpoch{fixture:&b};
        let new_ca=CaptureEpoch{fixture:&a};let co=CaptureEpoch{fixture:&other};
        assert_eq!(verify_bound(&b,&cb,OwnedAEncoded::synthetic(
            &a,&ca,[W,H],[W,H],encode(&pixels()))),Err(Refusal::StaleOrWrongFixture));
        assert_eq!(verify_bound(&a,&new_ca,OwnedAEncoded::synthetic(
            &a,&ca,[W,H],[W,H],encode(&pixels()))),Err(Refusal::StaleOrWrongFixture));
        assert_eq!(verify_bound(&other,&co,OwnedAEncoded::synthetic(
            &other,&co,[W,H],[W,H],encode(&pixels()))),Err(Refusal::StaleOrWrongFixture));
    }

    #[test]
    fn corrupted_crc_or_trailing_bytes_refuse() {
        let mut crc=encode(&pixels());crc[29]^=1;
        assert_eq!(verify(crc),Err(Refusal::Checksum));
        let mut trailing=encode(&pixels());trailing.push(0);
        assert_eq!(verify(trailing),Err(Refusal::Envelope));
        let mut sig=encode(&pixels());sig[0]^=1;
        assert_eq!(verify(sig),Err(Refusal::Envelope));
        let mut huge_len=encode(&pixels());huge_len[8..12].copy_from_slice(&u32::MAX.to_be_bytes());
        assert_eq!(verify(huge_len),Err(Refusal::Envelope));
    }

    #[test]
    fn ancillary_apng_duplicate_header_and_empty_idat_refuse() {
        let original=encode(&pixels());
        for chunk in [make_chunk(*b"tEXt",b"x\0y"),make_chunk(*b"acTL",&[0,0,0,1,0,0,0,0]),
            original[8..33].to_vec(),make_chunk(*b"IDAT",b"")] {
            let mut altered=original[..33].to_vec();
            altered.extend_from_slice(&chunk);altered.extend_from_slice(&original[33..]);
            assert_eq!(verify(altered),Err(Refusal::Envelope));
        }
    }

    #[test]
    fn wrong_rgba_format_or_interlace_refuses_with_valid_crc() {
        let original=encode(&pixels());
        for (at,value) in [(8,16),(9,2),(10,1),(11,1),(12,1)] {
            let mut data=original[16..29].to_vec();data[at]=value;
            let mut altered=original[..8].to_vec();
            altered.extend_from_slice(&make_chunk(*b"IHDR",&data));
            altered.extend_from_slice(&original[33..]);
            assert_eq!(verify(altered),Err(Refusal::Envelope));
        }
    }

    #[test]
    fn malformed_deflate_with_valid_envelope_refuses_in_decoder() {
        let original=encode(&pixels());
        let mut altered=original[..33].to_vec();
        altered.extend_from_slice(&make_chunk(*b"IDAT",&[0,0]));
        altered.extend_from_slice(&make_chunk(*b"IEND",b""));
        assert!(envelope(&altered,[W,H]).is_ok());
        assert_eq!(verify(altered),Err(Refusal::Decode));
    }

    #[test]
    fn decoy_wrong_generation_and_duplicate_color_anywhere_refuse() {
        let mut decoy=pixels();put(&mut decoy,0,0,DECOY);
        assert_eq!(verify(encode(&decoy)),Err(Refusal::Marker));
        let mut wrong=pixels();rect(&mut wrong,OX+184,OY+184,80,64,GEN_B);
        assert_eq!(verify(encode(&wrong)),Err(Refusal::Marker));
        let mut duplicate=pixels();put(&mut duplicate,0,0,T);
        assert_eq!(verify(encode(&duplicate)),Err(Refusal::Marker));
    }

    #[test]
    fn exact_client_rejects_geometry_translation_of_one_marker_and_background_change() {
        let mut shifted=pixels();
        rect(&mut shifted,OX+184,OY+80,80,64,WHITE);
        rect(&mut shifted,OX+185,OY+80,80,64,T);
        assert!(verify(encode(&shifted)).is_err());
        let mut background=pixels();put(&mut background,OX,OY,[254,255,255,255]);
        assert_eq!(verify(encode(&background)),Err(Refusal::ExactClient));
    }

    #[test]
    fn bounded_encoded_cap_and_chunk_cap_refuse() {
        let too_long=vec![0;MAX_ENCODED+1];
        assert_eq!(verify(too_long),Err(Refusal::Envelope));
        let original=encode(&pixels());
        let mut many=original[..33].to_vec();
        for _ in 0..MAX_CHUNKS { many.extend_from_slice(&make_chunk(*b"IDAT",&[1])); }
        many.extend_from_slice(&make_chunk(*b"IEND",b""));
        assert_eq!(envelope(&many,[W,H]),Err(Refusal::Envelope));
    }
}
