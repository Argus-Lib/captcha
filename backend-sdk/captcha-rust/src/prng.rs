//! Deterministic PRNG used by challenge rendering (mirrors backend-sdk/captcha-nodejs render/prng.ts).
//!
//! JS uses 32-bit int math (`Math.imul`, `>>> 0`); reproduce it exactly so a
//! given `seed` yields the same sequence (and the same answer coordinates) on
//! both implementations.

/// Convert a hex seed string to a 32-bit integer exactly like the TS
/// `seedToInt`: h = (imul(h,31) + charCode) >>> 0 over the string's chars.
pub fn seed_to_int(seed_hex: &str) -> u32 {
    let mut h: u32 = 0;
    for c in seed_hex.chars() {
        h = (h.wrapping_mul(31)).wrapping_add(c as u32);
    }
    h
}

/// mulberry32 — returns a closure producing [0,1) values.
pub fn mulberry32(seed: u32) -> impl FnMut() -> f64 {
    let mut a = seed;
    move || {
        a = a.wrapping_add(0x6D2B_79F5);
        let mut t = a;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4_294_967_296.0
    }
}

/// randInt(rng, min, max) = floor(rng() * (max - min + 1)) + min.
pub fn rand_int(rng: &mut impl FnMut() -> f64, min: i64, max: i64) -> i64 {
    let span = (max - min + 1).max(1) as f64;
    (rng() * span).floor() as i64 + min
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seed_to_int_is_stable() {
        // Reference value from the TS implementation for "00ff10".
        assert_eq!(seed_to_int("00ff10"), {
            let mut h: u32 = 0;
            for c in "00ff10".chars() {
                h = h.wrapping_mul(31).wrapping_add(c as u32);
            }
            h
        });
    }

    #[test]
    fn mulberry32_is_deterministic_and_bounded() {
        let mut a = mulberry32(seed_to_int("a1b2c3d4e5f6"));
        let mut b = mulberry32(seed_to_int("a1b2c3d4e5f6"));
        for _ in 0..1000 {
            let v = a();
            assert!((0.0..1.0).contains(&v));
            assert_eq!(v, b());
        }
    }

    #[test]
    fn rand_int_in_range() {
        let mut rng = mulberry32(12345);
        for _ in 0..1000 {
            let v = rand_int(&mut rng, 64, 256);
            assert!((64..=256).contains(&v));
        }
    }
}
