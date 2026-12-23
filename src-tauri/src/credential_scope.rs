// Only the packaged local Manus window can use the OS credential store.
// Development servers, browser panels and user-supplied origins cannot use it.
pub(crate) const SERVICE: &str = "ai-agent-platform";

pub(crate) fn allow_window(label: &str, scheme: &str, host: Option<&str>, port: Option<u16>, user_info: bool) -> bool {
    label == "main" && !user_info && port.is_none() && matches!((scheme, host),
        ("tauri", Some("localhost")) | ("https" | "http", Some("tauri.localhost")))
}

pub(crate) fn account(provider: &str) -> Option<&'static str> {
    match provider {
        "anthropic" => Some("ANTHROPIC_API_KEY"),
        "openai" => Some("OPENAI_API_KEY"),
        "google" => Some("GEMINI_API_KEY"),
        "groq" => Some("GROQ_API_KEY"),
        "cohere" => Some("COHERE_API_KEY"),
        "mistral" => Some("MISTRAL_API_KEY"),
        _ => None,
    }
}

pub(crate) fn acceptable(value: &str) -> bool {
    !value.trim().is_empty() && value.len() <= 8192 && !value.chars().any(char::is_control)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_the_local_main_window_is_eligible() {
        for (scheme, host) in [("tauri", "localhost"), ("http", "tauri.localhost"), ("https", "tauri.localhost")] {
            assert!(allow_window("main", scheme, Some(host), None, false));
            assert!(!allow_window("preview", scheme, Some(host), None, false));
            assert!(!allow_window("main", scheme, Some(host), Some(1420), false));
            assert!(!allow_window("main", scheme, Some(host), None, true));
        }
        assert!(!allow_window("main", "https", Some("example.test"), None, false));
        assert!(!allow_window("main", "http", Some("127.0.0.1"), Some(1420), false));
        assert!(!allow_window("main", "file", None, None, false));
    }
    #[test]
    fn credentials_have_fixed_app_owned_slots_and_sane_values() {
        assert_eq!(SERVICE, "ai-agent-platform");
        assert_eq!(account("google"), Some("GEMINI_API_KEY"));
        assert_eq!(account("ollama"), None);
        assert_eq!(account("OTHER_ACCOUNT"), None);
        assert!(acceptable("synthetic-example"));
        assert!(!acceptable("  "));
        assert!(!acceptable("two\nlines"));
        assert!(!acceptable(&"a".repeat(8193)));
    }
}
