//! Proof-of-work challenge (mirrors backend-sdk/captcha-nodejs/src/pow.ts).
//!
//! Find `nonce: u32` such that `sha256(utf8(challenge) || le32(nonce))` has at
//! least `difficulty_bits` leading zero bits.
use crate::crypto::sha256;

/// Count leading zero bits of a byte buffer.
pub fn leading_zero_bits(bytes: &[u8]) -> u32 {
    let mut bits = 0u32;
    for &b in bytes {
        if b == 0 {
            bits += 8;
            continue;
        }
        bits += b.leading_zeros();
        break;
    }
    bits
}

/// sha256(challenge_bytes || le32(nonce)).
pub fn pow_digest(challenge: &str, nonce: u32) -> [u8; 32] {
    let mut buf = Vec::with_capacity(challenge.len() + 4);
    buf.extend_from_slice(challenge.as_bytes());
    buf.extend_from_slice(&nonce.to_le_bytes());
    sha256(&buf)
}

pub fn check_pow(challenge: &str, difficulty_bits: u32, nonce: u32) -> bool {
    leading_zero_bits(&pow_digest(challenge, nonce)) >= difficulty_bits
}

/// Linear solver (tests/CLI; the browser uses a worker).
pub fn solve_pow(challenge: &str, difficulty_bits: u32) -> Option<u32> {
    (0u32..=u32::MAX).find(|&nonce| check_pow(challenge, difficulty_bits, nonce))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn leading_zero_bits_counts_msb_first() {
        assert_eq!(leading_zero_bits(&[0x00, 0x0f, 0xff]), 12);
        assert_eq!(leading_zero_bits(&[0x80]), 0);
        assert_eq!(leading_zero_bits(&[0x00, 0x00, 0x01]), 23);
        assert_eq!(leading_zero_bits(&[]), 0);
    }

    #[test]
    fn check_matches_solver() {
        let challenge = "9f2c9f2c9f2c9f2c9f2c9f2c9f2c9f2c";
        let nonce = solve_pow(challenge, 12).expect("solved");
        assert!(check_pow(challenge, 12, nonce));
    }
}
