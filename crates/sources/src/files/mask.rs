//! Credentials in text, masked before a record is made (issue 135, sentence 5; the shapes
//! issue 129 lists). A coding-agent session is where keys get pasted: in a prompt, in a
//! command, in a connection string. What looks like one is replaced by [`MARKER`]:
//!
//! - private key blocks, `-----BEGIN … PRIVATE KEY-----` to their end;
//! - the password in a connection string, `scheme://user:password@host`;
//! - a bearer token, `Bearer <token>`;
//! - the value of a `password: …`, `secret=…`, `api_key: …` or `token=…` pair;
//! - keys in a provider's shape: Anthropic and OpenAI (`sk-…`), GitHub (`ghp_…`,
//!   `github_pat_…`), GitLab (`glpat-…`), Slack (`xox…-`), AWS access key ids
//!   (`AKIA…`), Google API keys (`AIza…`) and Stripe live keys.
//!
//! Masking text twice gives the same text as masking it once: the marker matches none of
//! the shapes. The rules lean toward masking: a false alarm costs a word, a miss a key.

use std::sync::LazyLock;

use regex::{Captures, Regex};

/// What a credential is replaced with.
pub const MARKER: &str = "[credential masked]";

static PRIVATE_KEY: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"(?s)-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|\z)",
    )
    .expect("a valid pattern")
});

static CONNECTION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"\b([A-Za-z][A-Za-z0-9+.-]*://[^\s:/@]+:)([^\s@/\[]+)@").expect("a valid pattern")
});

static BEARER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)\b(bearer\s+)([A-Za-z0-9._~+/=-]{8,})").expect("a valid pattern")
});

static PAIR: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)\b([A-Za-z0-9_-]*(?:password|passwd|passphrase|pwd|secret|api[_-]?key|token)[A-Za-z0-9_-]*"?\s*[:=]\s*"?)([^\s"'\[,;][^\s"',;]{3,})"#,
    )
    .expect("a valid pattern")
});

static PROVIDER: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r"\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{35}|[rs]k_live_[0-9A-Za-z]{16,})",
    )
    .expect("a valid pattern")
});

/// `text` with every credential it seems to hold replaced by [`MARKER`].
pub fn mask(text: &str) -> String {
    let text = PRIVATE_KEY.replace_all(text, MARKER);
    let text = CONNECTION.replace_all(&text, |c: &Captures<'_>| format!("{}{MARKER}@", &c[1]));
    let text = BEARER.replace_all(&text, |c: &Captures<'_>| format!("{}{MARKER}", &c[1]));
    let text = PAIR.replace_all(&text, |c: &Captures<'_>| format!("{}{MARKER}", &c[1]));
    PROVIDER.replace_all(&text, MARKER).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_marker_is_no_credential() {
        for wrapped in [
            format!("password: {MARKER}"),
            format!("Bearer {MARKER}"),
            format!("postgres://app:{MARKER}@db.example.test"),
            format!("api_key=\"{MARKER}\""),
        ] {
            assert_eq!(mask(&wrapped), wrapped);
        }
    }
}
