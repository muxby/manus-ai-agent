// Manus adapter: never accepts an origin or a window identity. Mapping::to_global
// from the pinned Freefall core sees only the dimensions of the selected bitmap.
use crate::freefall_mapping::Mapping;

pub(crate) fn sample_grid(source: [u32; 2], output: [u32; 2]) -> Option<(Vec<usize>, Vec<usize>)> {
    let [width, height] = source;
    let [w, h] = output;
    if w == 0 || h == 0 || w > 960 || h > 640 || w > width || h > height
        || width > 8192 || height > 8192 || u64::from(width) * u64::from(height) > 16_000_000 {
        return None;
    }
    let mapping = Mapping { region: [0.0,0.0,f64::from(width),f64::from(height)], frame: output };
    let mut columns = Vec::with_capacity(w as usize);
    let mut rows = Vec::with_capacity(h as usize);
    for x in 0..w {
        let (sx, _) = mapping.to_global(i64::from(x), 0).ok()?;
        if !(0.0..f64::from(width)).contains(&sx) { return None; }
        columns.push(sx.floor() as usize);
    }
    for y in 0..h {
        let (_, sy) = mapping.to_global(0, i64::from(y)).ok()?;
        if !(0.0..f64::from(height)).contains(&sy) { return None; }
        rows.push(sy.floor() as usize);
    }
    Some((columns, rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_and_guide_share_the_preview_pixel_center() {
        assert_eq!(sample_grid([5,3],[2,2]), Some((vec![1,3],vec![0,2])));
        assert_eq!(sample_grid([1,1],[1,1]), Some((vec![0],vec![0])));
        assert_eq!(sample_grid([4,2],[4,2]), Some((vec![0,1,2,3],vec![0,1])));
        assert_eq!(sample_grid([1920,1280],[960,640]).map(|(c,r)| (c[959],r[639])), Some((1919,1279)));
    }
    #[test]
    fn refuses_invalid_or_oversized_grid() {
        for (source,out) in [([0,1],[1,1]),([10,10],[0,10]),([1,1],[1,2]),
            ([961,1],[961,1]),([8192,8192],[1,1]),([8193,1],[2,1])] {
            assert!(sample_grid(source, out).is_none());
        }
    }
    // Original upstream geometry parity including offset and OOB cases;
    // the production adapter never exposes this arbitrary origin.
    #[test]
    fn upstream_pixel_center_vectors() {
        let m=Mapping{region:[100.0,50.0,640.0,400.0],frame:[1280,800]};
        assert_eq!(m.to_global(0,0).unwrap(),(100.25,50.25));
        assert_eq!(m.to_global(1279,799).unwrap(),(739.75,449.75));
        assert!(m.to_global(-1,0).is_err());
        assert!(m.to_global(1280,0).is_err());
    }
}
