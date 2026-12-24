// The existing opener accepts only an explicitly supplied, bounded HTTP(S)
// address from the focused packaged main app. No file/custom scheme handlers.
use url::Url;
use crate::workspace_origin::trusted_origin;

const INVALID: &str = "Enter a complete HTTP(S) address without credentials, spaces, or control characters.";

pub(crate) fn canonical_http_address(value: &str) -> Result<String, String> {
    if value.is_empty() || value.len() > 2048 || value.chars().any(|c|
        c.is_whitespace() || c.is_control() || c == '\\' || matches!(c,
            '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
    {
        return Err(INVALID.into());
    }
    let (scheme, after_scheme) = value.split_once("://").ok_or(INVALID)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(INVALID.into());
    }
    let authority = after_scheme.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(INVALID.into());
    }
    let url = Url::parse(value).map_err(|_| INVALID)?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none()
        || !url.username().is_empty() || url.password().is_some() || url.as_str().len() > 2048
    {
        return Err(INVALID.into());
    }
    Ok(url.to_string())
}

pub(crate) fn allow_invocation(label: &str, focused: bool, scheme: &str, host: Option<&str>,
    port: Option<u16>, credentials: bool, virtual_scheme: Option<&str>) -> bool {
    label == "main" && focused && trusted_origin(scheme,host,port,credentials,virtual_scheme,false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_explicit_credential_free_http_addresses() {
        assert_eq!(canonical_http_address("https://example.test").unwrap(),"https://example.test/");
        assert_eq!(canonical_http_address("HTTP://localhost:8080/path?q=1#part").unwrap(),"http://localhost:8080/path?q=1#part");
        for invalid in [
            "", "example.test", "C:\\Windows\\file.txt", "/tmp/file", "file:///etc/passwd",
            "javascript:alert(1)", "data:text/html,hello", "mailto:person@example.test",
            "https:example.test", "https:///example.test", "https://", "https://@example.test",
            "https://user:secret@example.test", "https://example.test\\evil.test",
            "https://example.test/with space", "https://example.test/\n", " https://example.test",
            "https://example.test/\u{202e}hidden", "https://example.test:99999"
        ] { assert!(canonical_http_address(invalid).is_err(), "{invalid}"); }
        assert!(canonical_http_address(&format!("https://example.test/{}", "x".repeat(2048))).is_err());
    }
    #[test]
    fn requires_focused_packaged_exact_main_origin() {
        assert!(allow_invocation("main",true,"tauri",Some("localhost"),None,false,None));
        assert!(allow_invocation("main",true,"https",Some("tauri.localhost"),None,false,Some("https")));
        assert!(!allow_invocation("other",true,"tauri",Some("localhost"),None,false,None));
        assert!(!allow_invocation("main",false,"tauri",Some("localhost"),None,false,None));
        assert!(!allow_invocation("main",true,"https",Some("example.test"),None,false,Some("https")));
        assert!(!allow_invocation("main",true,"https",Some("tauri.localhost"),None,false,Some("http")));
        assert!(!allow_invocation("main",true,"http",Some("127.0.0.1"),Some(1420),false,None));
        assert!(!allow_invocation("main",true,"tauri",Some("localhost"),None,true,None));
    }
}
