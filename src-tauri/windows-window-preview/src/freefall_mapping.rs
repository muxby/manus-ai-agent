// Exact Freefall clients/core/src/plan.rs lines 8–30, commit 9c899c04a16f013cac4e5ec325580dcf4c4253e4.
// MIT, Copyright (c) 2026 Freefall contributors. See public/licenses/freefall-mit.txt.
// Manus supplies region [0, 0, source-image width, source-image height], never a desktop origin.
/// How the pixels of one frame map to global points.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Mapping {
    /// Area the frame shows, `[x, y, w, h]` in global points.
    pub region: [f64; 4],
    /// `[width, height]` of the frame in pixels.
    pub frame: [u32; 2],
}

impl Mapping {
    pub fn to_global(&self, px: i64, py: i64) -> Result<(f64, f64), String> {
        let [w, h] = self.frame;
        if px < 0 || py < 0 || px >= w as i64 || py >= h as i64 {
            return Err("bad_command: point outside the frame".into());
        }
        let sx = self.region[2] / w as f64;
        let sy = self.region[3] / h as f64;
        Ok((
            self.region[0] + (px as f64 + 0.5) * sx,
            self.region[1] + (py as f64 + 0.5) * sy,
        ))
    }
}
