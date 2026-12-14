use argus_captcha::{verify, VerifyError, VerifyOptions};
use serde_json::Value;
use std::collections::HashMap;

#[test]
fn token_vectors() {
    let raw = std::fs::read_to_string("../../spec/vectors/token-v1.json").expect("read vectors");
    let v: Value = serde_json::from_str(&raw).expect("parse");
    let secret = v["secret"].as_str().unwrap();
    let now = v["now"].as_i64().unwrap();

    for tc in v["valid"].as_array().unwrap() {
        let mut opts = VerifyOptions {
            now: Some(now),
            ..Default::default()
        };
        apply_opts(&mut opts, tc.get("opts"));
        let r = verify(tc["token"].as_str().unwrap(), secret, &opts);
        assert!(r.is_ok(), "valid {} failed: {:?}", tc["name"], r.err());
        let c = r.unwrap();
        if let Some(ch) = tc["claims"].get("ch").and_then(|x| x.as_str()) {
            assert_eq!(c.ch, ch);
        }
    }

    for tc in v["invalid"].as_array().unwrap() {
        let mut opts = VerifyOptions {
            now: Some(now),
            ..Default::default()
        };
        apply_opts(&mut opts, tc.get("opts"));
        let r = verify(tc["token"].as_str().unwrap(), secret, &opts);
        let want = tc["code"].as_str().unwrap();
        match r {
            Ok(_) => panic!("invalid {} unexpectedly valid", tc["name"]),
            Err(e) => assert_eq!(e.code(), want, "invalid {} code mismatch", tc["name"]),
        }
    }
}

fn apply_opts(opts: &mut VerifyOptions, o: Option<&Value>) {
    if let Some(o) = o {
        if let Some(sk) = o.get("sitekey").and_then(|x| x.as_str()) {
            opts.sitekey = Some(sk.to_string());
        }
        if let Some(cd) = o.get("cdata").and_then(|x| x.as_str()) {
            opts.cdata = Some(cd.to_string());
        }
        if let Some(keys) = o.get("keys").and_then(|x| x.as_object()) {
            let mut m = HashMap::new();
            for (k, val) in keys {
                m.insert(k.clone(), val.as_str().unwrap().to_string());
            }
            opts.keys = Some(m);
        }
    }
}

#[allow(dead_code)]
fn _unused(_: VerifyError) {}
