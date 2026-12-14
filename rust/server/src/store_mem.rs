//! In-memory runtime store: rate/failure counters, set-if-absent consume,
//! key/value (one-time tokens, opaque token claims, sessions). Mirrors the
//! node MemoryStore's contract; central/Redis mode is a later addition.
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Default)]
pub struct MemoryStore {
    counters: Mutex<HashMap<String, (i64, Instant)>>,
    flags: Mutex<HashMap<String, Instant>>,
    kv: Mutex<HashMap<String, (String, Instant)>>,
    risks: Mutex<HashMap<String, (i64, Instant)>>,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }

    fn fresh(&self, exp: Instant) -> bool {
        exp > Instant::now()
    }

    pub fn incr(&self, key: &str, ttl_secs: u64) -> i64 {
        let mut c = self.counters.lock().unwrap();
        let now = Instant::now();
        if let Some((v, exp)) = c.get_mut(key) {
            if self.fresh(*exp) {
                *v += 1;
                return *v;
            }
        }
        let v = 1;
        c.insert(key.to_string(), (v, now + Duration::from_secs(ttl_secs)));
        v
    }

    pub fn consume(&self, key: &str, ttl_secs: u64) -> bool {
        let mut f = self.flags.lock().unwrap();
        if let Some(exp) = f.get(key) {
            if self.fresh(*exp) {
                return false;
            }
        }
        f.insert(
            key.to_string(),
            Instant::now() + Duration::from_secs(ttl_secs),
        );
        true
    }

    pub fn get(&self, key: &str) -> Option<String> {
        let mut kv = self.kv.lock().unwrap();
        if let Some((v, exp)) = kv.get(key) {
            if self.fresh(*exp) {
                return Some(v.clone());
            }
            kv.remove(key);
            return None;
        }
        let c = self.counters.lock().unwrap();
        c.get(key)
            .filter(|(_, exp)| self.fresh(*exp))
            .map(|(v, _)| v.to_string())
    }

    pub fn set(&self, key: &str, value: &str, ttl_secs: u64) {
        self.kv.lock().unwrap().insert(
            key.to_string(),
            (
                value.to_string(),
                Instant::now() + Duration::from_secs(ttl_secs),
            ),
        );
    }

    /// Atomic take (read-and-delete) — for one-time opaque tokens and sessions.
    pub fn take(&self, key: &str) -> Option<String> {
        let mut kv = self.kv.lock().unwrap();
        let (v, exp) = kv.remove(key)?;
        if self.fresh(exp) {
            Some(v)
        } else {
            None
        }
    }

    pub fn del(&self, key: &str) {
        self.counters.lock().unwrap().remove(key);
        self.flags.lock().unwrap().remove(key);
        self.kv.lock().unwrap().remove(key);
    }

    pub fn set_risk(&self, client_id: &str, score: i64, ttl_secs: u64) {
        self.risks.lock().unwrap().insert(
            client_id.to_string(),
            (score, Instant::now() + Duration::from_secs(ttl_secs)),
        );
    }

    pub fn ready(&self) -> bool {
        true
    }
}
