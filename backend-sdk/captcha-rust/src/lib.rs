//! Argus CAPTCHA core (Rust). Mirrors backend-sdk/captcha-nodejs: token/ticket crypto, PoW,
//! behavior scoring, and the deterministic PRNG — everything rust-server needs
//! that must agree with the TypeScript reference and `spec/`.
pub mod crypto;
pub mod pow;
pub mod prng;
pub mod scoring;
pub mod ticket;
pub mod token;

pub use ticket::{AssetTicket, ChallengeTicket};
pub use token::{verify, Claims, SignInput, VerifyError, VerifyOptions};
