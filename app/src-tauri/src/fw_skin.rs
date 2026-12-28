//! The skins the pedal draws its effects with (`fxskin`, firmware build 206), kept on disk, as the web Manager's
//! fw/fwSkin.ts: the app asks for each as it shows it ([`crate::fw::Job::Skin`]), gets the kept one at once, and the
//! pedal is asked once per connection (it answers "same" when the kept one is still right).

use std::collections::BTreeMap;
use std::path::Path;

use serde::{Deserialize, Serialize};

const FILE: &str = "skins.json";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Skin {
    pub sum: String,
    /// The bytes in hex, "" none.
    pub skin: String,
    pub art: String,
}

impl Skin {
    /// Whether the bytes are the ones the sum says (FNV-1a, commands.h fx_skin): a reply that lost or gained some on
    /// the way isn't drawn or kept.
    pub fn good(&self) -> bool {
        if ![0, 152].contains(&self.skin.len()) || ![0, 4480].contains(&self.art.len()) {
            return false;
        }
        let mut h = 2166136261u32;
        for pair in format!("{}{}", self.skin, self.art).as_bytes().chunks(2) {
            let Some(b) = std::str::from_utf8(pair).ok().and_then(|s| u8::from_str_radix(s, 16).ok()) else { return false };
            h = (h ^ u32::from(b)).wrapping_mul(16777619);
        }
        h.to_string() == self.sum
    }
}

/// `fxskin <arg> sum=<n> same` or `… skin=<hex|-> art=<hex|->`: the skin it says, if it is whole.
pub fn parse(line: &str, arg: &str, kept: Option<&Skin>) -> Option<Skin> {
    let mut words = line.split_whitespace();
    if words.next()? != "fxskin" || words.next()? != arg {
        return None;
    }
    let rest: Vec<&str> = words.collect();
    let value = |k: &str| rest.iter().find_map(|w| w.strip_prefix(k)).map(|v| if v == "-" { String::new() } else { v.to_string() });
    let sum = value("sum=")?;
    if rest.contains(&"same") {
        return kept.filter(|k| k.sum == sum).cloned();
    }
    Some(Skin { sum, skin: value("skin=")?, art: value("art=")? }).filter(Skin::good)
}

pub fn load(dir: &Path) -> BTreeMap<String, Skin> {
    let all: BTreeMap<String, Skin> = std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    all.into_iter().filter(|(_, s)| s.good()).collect()
}

/// Best effort: a skin not written is read from the pedal again.
pub fn save(dir: &Path, all: &BTreeMap<String, Skin>) {
    if let Ok(b) = serde_json::to_vec(all) {
        let _ = std::fs::create_dir_all(dir).and_then(|()| std::fs::write(dir.join(FILE), b));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_whole_skin_is_taken() {
        let art = "0a".repeat(2240);
        let mut h = 2166136261u32;
        for _ in 0..2240 {
            h = (h ^ 10).wrapping_mul(16777619);
        }
        let got = parse(&format!("fxskin 3 sum={h} skin=- art={art}"), "3", None).expect("a skin");
        assert_eq!(parse(&format!("fxskin 3 sum={h} same"), "3", Some(&got)), Some(got.clone()));
        assert_eq!(parse(&format!("fxskin 3 sum={h} skin=- art={}", &art[2..]), "3", None), None);
        assert_eq!(parse(&format!("fxskin 4 sum={h} same"), "3", Some(&got)), None);
    }
}
