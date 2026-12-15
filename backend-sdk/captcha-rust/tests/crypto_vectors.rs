//! Validate the Rust core against the TS-generated spec vectors (crypto parity).
use argus_captcha::pow::{check_pow, pow_digest};
use argus_captcha::ticket::{derive_ticket_key, open_ticket};
use serde_json::Value;

fn read(name: &str) -> Value {
    let raw = std::fs::read_to_string(format!("../../spec/vectors/{name}")).expect("read vector");
    serde_json::from_str(&raw).expect("parse vector")
}

#[test]
fn ticket_key_derivation_and_open_match_ts() {
    let v = read("ticket-v1.json");
    let master: Vec<u8> = hex::decode(v["masterKeyHex"].as_str().unwrap()).unwrap();
    let want_key = v["ticketKeyHex"].as_str().unwrap();
    // HKDF(master, info="argus/ticket/v1") must equal the reference key exactly.
    assert_eq!(hex::encode(derive_ticket_key(&master)), want_key);

    // Opening the TS-sealed ticket with the documented AAD yields the plaintext.
    let sitekey = v["sitekey"].as_str().unwrap();
    let ty = v["type"].as_str().unwrap();
    let ticket = v["ticket"].as_str().unwrap();
    let t = open_ticket(&master, ticket, sitekey, ty).expect("ticket opens");
    let got = serde_json::to_value(&t).unwrap();
    let want: Value = serde_json::from_str(v["plaintextJson"].as_str().unwrap()).unwrap();
    assert_eq!(got["sk"], want["sk"]);
    assert_eq!(got["ans"], want["ans"]);
    assert_eq!(got["seed"], want["seed"]);

    // Wrong AAD must fail to open.
    assert!(open_ticket(&master, ticket, sitekey, "pow").is_none());
}

#[test]
fn pow_digest_and_check_match_ts() {
    let v = read("pow-v1.json");
    let challenge = v["challenge"].as_str().unwrap();
    let bits = v["difficultyBits"].as_u64().unwrap() as u32;
    let nonce = v["nonce"].as_u64().unwrap() as u32;
    let reject = v["rejectNonce"].as_u64().unwrap() as u32;

    // sha256(challenge || le32(nonce)) must equal the reference digest hex.
    assert_eq!(
        hex::encode(pow_digest(challenge, nonce)),
        v["digestHex"].as_str().unwrap()
    );
    assert!(check_pow(challenge, bits, nonce));
    assert!(!check_pow(challenge, bits, reject));
}
