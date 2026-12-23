//! The parsed origin must match the app's internal scheme and exact authority.
pub fn trusted_origin(
    scheme: &str,
    host: Option<&str>,
    port: Option<u16>,
    has_credentials: bool,
    virtual_scheme: Option<&str>,
    debug_dev: bool,
) -> bool {
    if has_credentials {
        return false;
    }
    if debug_dev && (scheme, host, port) == ("http", Some("127.0.0.1"), Some(1420)) {
        // Exact local dev origin from tauri.conf.json, never in a release build.
        return true;
    }
    match virtual_scheme {
        Some(expected @ ("http" | "https")) => {
            (scheme, host, port) == (expected, Some("tauri.localhost"), None)
        }
        None => (scheme, host, port) == ("tauri", Some("localhost"), None),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_platforms_real_packaged_origin_is_trusted() {
        assert!(trusted_origin("tauri", Some("localhost"), None, false, None, false));
        assert!(trusted_origin("https", Some("tauri.localhost"), None, false, Some("https"), false));
        assert!(trusted_origin("http", Some("tauri.localhost"), None, false, Some("http"), false));
        assert!(!trusted_origin("http", Some("tauri.localhost"), None, false, Some("https"), false));
        assert!(!trusted_origin("https", Some("tauri.localhost"), None, false, None, false));
        assert!(!trusted_origin("tauri", Some("localhost"), None, false, Some("https"), false));
    }

    #[test]
    fn authority_is_exact_and_does_not_accept_credentials() {
        assert!(!trusted_origin("tauri", Some("localhost"), None, true, None, false));
        assert!(!trusted_origin("tauri", Some("localhost"), Some(1420), false, None, true));
        assert!(!trusted_origin("file", None, None, false, None, true));
        assert!(!trusted_origin("https", Some("example.test"), None, false, Some("https"), true));
        assert!(!trusted_origin("https", Some("tauri.localhost."), None, false, Some("https"), true));
        assert!(!trusted_origin("https", Some("tauri.localhost"), Some(8443), false, Some("https"), true));
    }

    #[test]
    fn development_loopback_is_available_only_at_the_configured_debug_origin() {
        assert!(trusted_origin("http", Some("127.0.0.1"), Some(1420), false, None, true));
        assert!(trusted_origin("http", Some("127.0.0.1"), Some(1420), false, Some("https"), true));
        assert!(!trusted_origin("http", Some("127.0.0.1"), Some(1420), false, None, false));
        assert!(!trusted_origin("http", Some("127.0.0.1"), Some(3000), false, None, true));
        assert!(!trusted_origin("http", Some("localhost"), Some(1420), false, None, true));
        assert!(!trusted_origin("https", Some("127.0.0.1"), Some(1420), false, None, true));
    }
}
