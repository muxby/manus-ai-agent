#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunScope {
    pub id: String,
    pub session_id: String,
}

#[derive(Default)]
pub struct RunGate(Option<RunScope>);

impl RunGate {
    pub fn start(&mut self, id: String, session_id: String) -> Result<&RunScope, &'static str> {
        if self.running(None) {
            return Err("Agent is already running");
        }
        if id.is_empty() || id.len() > 128 || session_id.is_empty() {
            return Err("Invalid agent run identity");
        }
        Ok(self.0.insert(RunScope { id, session_id }))
    }

    pub fn lookup(&self, id: &str) -> Option<&RunScope> {
        self.0.as_ref().filter(|active| active.id == id)
    }

    pub fn matches_session(&self, id: &str, session_id: &str) -> bool {
        self.lookup(id).is_some_and(|run| run.session_id == session_id)
    }

    pub fn running(&self, id: Option<&str>) -> bool {
        id.map_or_else(|| self.0.is_some(), |id| self.lookup(id).is_some())
    }

    pub fn finish(&mut self, id: &str) -> Option<RunScope> {
        self.lookup(id)?;
        self.0.take()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_start_and_stale_finish_cannot_change_active_scope() {
        let mut gate = RunGate::default();
        gate.start("one".into(), "first".into()).unwrap();
        assert!(gate.start("two".into(), "second".into()).is_err());
        assert!(gate.finish("two").is_none());
        assert_eq!(gate.lookup("one").unwrap().session_id, "first");
        gate.finish("one").unwrap();
        gate.start("two".into(), "second".into()).unwrap();
        assert!(gate.finish("one").is_none());
        assert!(!gate.running(Some("one")));
        assert!(gate.running(Some("two")));
        assert!(gate.matches_session("two", "second"));
        assert!(!gate.matches_session("two", "first"));
        assert!(!gate.matches_session("one", "second"));
        assert_eq!(gate.finish("two").unwrap().session_id, "second");
        assert!(!gate.running(None));
    }

    #[test]
    fn repeated_stop_is_a_no_op() {
        let mut gate = RunGate::default();
        gate.start("one".into(), "first".into()).unwrap();
        assert!(gate.finish("one").is_some());
        assert!(gate.finish("one").is_none());
    }
}
