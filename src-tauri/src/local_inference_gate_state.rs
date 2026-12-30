//! Held pure native-state prerequisite, not registered in the desktop app.
//! No I/O, networking, IPC, process control, or provider termination proof.
//! Future reviewed native persistence/transport code alone must mint the
//! private proof types below. There is intentionally no production factory
//! for them or unchecked reset/default state.
use std::{collections::BTreeSet, net::{Ipv4Addr, Ipv6Addr}, sync::Arc};
use url::{Host, Url};

const MAX_OWNERS: usize = 8;
const MAX_QUARANTINES: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Recipient {
    origin: String,
    port: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum GateError {
    InvalidRecipient,
    InvalidStartup,
    StaleDocument,
    StaleOwner,
    OwnerLimit,
    Busy,
    Quarantined,
    Sealed,
    StaleTicket,
    WrongPhase,
    WrongNamespace,
}

impl Recipient {
    // Exact canonical first-hop local origin, not a DNS/network probe.
    // Aliases and schemes at the same effective port share a conservative
    // recipient group. Distinct ports can still proxy to the same server.
    pub(crate) fn parse(raw: &str) -> Result<Self, GateError> {
        let invalid = || GateError::InvalidRecipient;
        if raw.is_empty() || raw.len() > 128 {
            return Err(invalid());
        }
        let url = Url::parse(raw).map_err(|_| invalid())?;
        let local = match url.host() {
            Some(Host::Domain(name)) => name == "localhost",
            Some(Host::Ipv4(ip)) => ip == Ipv4Addr::LOCALHOST,
            Some(Host::Ipv6(ip)) => ip == Ipv6Addr::LOCALHOST,
            None => false,
        };
        if !local || !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty() || url.password().is_some()
            || url.path() != "/" || url.query().is_some() || url.fragment().is_some()
            || url.origin().ascii_serialization() != raw
        {
            return Err(invalid());
        }
        let port = url.port_or_known_default().filter(|&p| p != 0).ok_or_else(invalid)?;
        Ok(Self { origin: raw.to_owned(), port })
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum OwnerKind {
    AgentRoot,
    McpArgumentReview,
    McpResultReview,
    FreefallGuideReview,
}

pub(crate) struct DocumentToken(Arc<()>);
struct OwnerIdentity {
    document: Arc<()>,
    kind: OwnerKind,
}
pub(crate) struct OwnerToken(Arc<OwnerIdentity>);
struct GenerationIdentity {
    owner: Arc<OwnerIdentity>,
    recipient: Recipient,
    #[cfg(target_os = "linux")]
    storage_identity: Arc<()>,
    #[cfg(target_os = "linux")]
    linux_namespace: Option<Arc<()>>,
}
pub(crate) struct GenerationTicket(Arc<GenerationIdentity>);

// These capabilities are issued only at exact one-shot state transitions.
// They DO NOT execute anything. The actual reviewed native caller must own
// each operation and not hand any permit or private proof to a renderer/model.
// In particular DispatchPermit marks a possible dispatch, NOT permission to
// send later. The future actual native transport must serialize exact current
// owner/phase and one-shot permit consumption at its actual POST boundary
// against Stop/reload, with no stale check-and-await gap.
pub(crate) struct MarkerWritePermit(Arc<GenerationIdentity>);
pub(crate) struct DispatchPermit(Arc<GenerationIdentity>);
pub(crate) struct MarkerClearPermit(Arc<GenerationIdentity>);

// Read-only exact permit association for the real Linux store. Its stamp is
// minted at actual reserve, shared across write/clear, and never conveys
// marker or provider-terminal proof. Both permits remain move-only.
#[cfg(target_os = "linux")]
fn exact_linux_storage_binding(generation: &GenerationIdentity, namespace: &Arc<()>) -> Option<(Arc<()>, u16)> {
    generation.linux_namespace.as_ref().filter(|current| Arc::ptr_eq(current, namespace))?;
    Some((Arc::clone(&generation.storage_identity), generation.recipient.port))
}
#[cfg(target_os = "linux")]
impl GenerationTicket {
    pub(crate) fn linux_store_binding(&self, namespace: &Arc<()>) -> Option<(Arc<()>, u16)> {
        exact_linux_storage_binding(&self.0, namespace)
    }
}
#[cfg(target_os = "linux")]
impl MarkerWritePermit {
    pub(crate) fn linux_store_binding(&self, namespace: &Arc<()>) -> Option<(Arc<()>, u16)> {
        exact_linux_storage_binding(&self.0, namespace)
    }
}
#[cfg(target_os = "linux")]
impl MarkerClearPermit {
    pub(crate) fn linux_store_binding(&self, namespace: &Arc<()>) -> Option<(Arc<()>, u16)> {
        exact_linux_storage_binding(&self.0, namespace)
    }
}

// Private fields, no public "verified: true" or ticket -> proof conversion.
// Linux startup/write/clear bridges below require opaque receipts from the
// real retained-handle store. Provider TERMINAL/never-issued and durable
// absence-after-failed-write proof still have only cfg(test) fixtures.
// Actual product native dispatch/termination remain separate prerequisites.
pub(crate) struct VerifiedStartupInventory {
    unresolved_ports: Vec<u16>,
}
pub(crate) struct VerifiedMarkerPersisted(Arc<GenerationIdentity>);
pub(crate) struct VerifiedMarkerAbsent(Arc<GenerationIdentity>);
pub(crate) struct VerifiedGenerationTerminal(Arc<GenerationIdentity>);
pub(crate) struct VerifiedDispatchNeverIssued(Arc<GenerationIdentity>);
pub(crate) struct VerifiedMarkerCleared(Arc<GenerationIdentity>);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Phase {
    Reserved,
    MarkerWriting,
    Armed,
    Dispatched,
    AwaitingClear,
    Clearing,
}
struct Active {
    ticket: Arc<GenerationIdentity>,
    phase: Phase,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Availability {
    Available,
    Busy,
    Quarantined,
    Sealed,
}

// This gate deliberately allows at most one active local generation/marker
// lifecycle in the entire broker. It is INDEPENDENT of native Agent RunGate.
// Document reload/root stop revokes authority and output ownership; it does
// not prove server termination or remove any dispatched/unresolved reservation.
pub(crate) struct InferenceGate {
    document: Arc<()>,
    owners: Vec<Arc<OwnerIdentity>>,
    active: Option<Active>,
    quarantined: BTreeSet<u16>,
    sealed: bool,
    #[cfg(target_os = "linux")]
    linux_namespace: Option<Arc<()>>,
}

impl InferenceGate {
    // No Default/new without an exact verified startup inventory; Linux
    // uses the real locked store bridge below. No unchecked reset.
    pub(crate) fn from_startup(receipt: VerifiedStartupInventory) -> Result<(Self, DocumentToken), GateError> {
        if receipt.unresolved_ports.len() > MAX_QUARANTINES {
            return Err(GateError::InvalidStartup);
        }
        let mut quarantined = BTreeSet::new();
        for port in receipt.unresolved_ports {
            if port == 0 || !quarantined.insert(port) {
                return Err(GateError::InvalidStartup);
            }
        }
        let document = Arc::new(());
        // A recovered unresolved marker may represent outstanding generation
        // or durable I/O on this service or a differently addressed proxy.
        // Keep every new local admission closed; no recovery exists here.
        let sealed = !quarantined.is_empty();
        Ok((Self {
            document: Arc::clone(&document),
            owners: Vec::new(),
            active: None,
            quarantined,
            sealed,
            #[cfg(target_os = "linux")]
            linux_namespace: None,
        }, DocumentToken(document)))
    }

    // The only new production bootstrap path is an opaque receipt from the
    // real locked Linux fixed namespace, held by its owning LinuxBroker.
    // No caller-supplied startup observation or bool substitutes for this.
    #[cfg(target_os = "linux")]
    pub(crate) fn from_linux_startup(proof: crate::local_inference_store_protocol::linux_native::LinuxStartupReceipt)
        -> Result<(Self, DocumentToken), GateError> {
        let (namespace, unresolved_ports) = proof.into_parts();
        let (mut gate, doc) = Self::from_startup(VerifiedStartupInventory { unresolved_ports })?;
        gate.linux_namespace = Some(namespace);
        Ok((gate, doc))
    }

    #[cfg(target_os = "linux")]
    fn exact_linux_namespace(&self, candidate: &Arc<()>) -> bool {
        self.linux_namespace.as_ref().is_some_and(|namespace| Arc::ptr_eq(namespace, candidate))
    }

    // Read-only exact actual platform boundary: the same native gate must
    // still own this move-only permit in its exact phase and locked
    // namespace before the synchronous store operation can touch bytes.
    #[cfg(target_os = "linux")]
    pub(crate) fn linux_write_permit_current(&self, permit: &MarkerWritePermit, namespace: &Arc<()>) -> bool {
        !self.sealed && self.exact_linux_namespace(namespace) && permit.linux_store_binding(namespace).is_some() &&
            self.current_owner(&permit.0.owner) && self.exact(&permit.0, Phase::MarkerWriting).is_ok()
    }
    #[cfg(target_os = "linux")]
    pub(crate) fn linux_clear_permit_current(&self, permit: &MarkerClearPermit, namespace: &Arc<()>) -> bool {
        !self.sealed && self.exact_linux_namespace(namespace) && permit.linux_store_binding(namespace).is_some() &&
            self.exact(&permit.0, Phase::Clearing).is_ok()
    }

    // A real namespace fault seals all local admissions; no timer/reset,
    // provider conclusion or inferred marker clear. Retain any current
    // unknown active state and revoke logical owner authority.
    #[cfg(target_os = "linux")]
    pub(crate) fn seal_linux_namespace(&mut self, fault: crate::local_inference_store_protocol::linux_native::LinuxNamespaceFault)
        -> Result<(), GateError> {
        let namespace = fault.into_identity();
        if !self.exact_linux_namespace(&namespace) { return Err(GateError::WrongNamespace); }
        self.sealed = true;
        self.owners.clear();
        Ok(())
    }

    // Only an actual native main-document boundary may call this in future.
    // Any active durable-marker write or dispatched generation remains held.
    pub(crate) fn replace_document(&mut self) -> DocumentToken {
        self.document = Arc::new(());
        self.owners.clear();
        self.retire_active_if_stale();
        DocumentToken(Arc::clone(&self.document))
    }

    pub(crate) fn register_owner(&mut self, document: &DocumentToken, kind: OwnerKind) -> Result<OwnerToken, GateError> {
        if !Arc::ptr_eq(&self.document, &document.0) {
            return Err(GateError::StaleDocument);
        }
        if self.owners.len() >= MAX_OWNERS {
            return Err(GateError::OwnerLimit);
        }
        let owner = Arc::new(OwnerIdentity { document: Arc::clone(&self.document), kind });
        self.owners.push(Arc::clone(&owner));
        Ok(OwnerToken(owner))
    }

    fn current_owner(&self, owner: &Arc<OwnerIdentity>) -> bool {
        Arc::ptr_eq(&self.document, &owner.document)
            && self.owners.iter().any(|candidate| Arc::ptr_eq(candidate, owner))
    }

    pub(crate) fn owner_current(&self, owner: &OwnerToken, kind: OwnerKind) -> bool {
        self.current_owner(&owner.0) && owner.0.kind == kind
    }

    pub(crate) fn retire_owner(&mut self, owner: &OwnerToken) -> bool {
        let was_current = self.current_owner(&owner.0);
        if was_current {
            self.owners.retain(|candidate| !Arc::ptr_eq(candidate, &owner.0));
            self.retire_active_if_stale();
        }
        was_current
    }

    fn retire_active_if_stale(&mut self) {
        if self.active.as_ref().is_some_and(|active| !self.current_owner(&active.ticket.owner)) {
            match self.active.as_ref().map(|a| a.phase) {
                // No marker-write permit ever issued, no possible dispatch.
                Some(Phase::Reserved) => self.active = None,
                // Marker known durable, but no dispatch permit ever issued.
                Some(Phase::Armed) => self.active.as_mut().unwrap().phase = Phase::AwaitingClear,
                // Marker I/O or generation may be active; no inferred proof.
                _ => {}
            }
        }
    }

    pub(crate) fn availability(&self, recipient: &Recipient) -> Availability {
        if self.quarantined.contains(&recipient.port) { Availability::Quarantined }
        else if self.sealed { Availability::Sealed }
        else if self.active.is_some() { Availability::Busy }
        else { Availability::Available }
    }

    pub(crate) fn reserve(&mut self, owner: &OwnerToken, recipient: Recipient) -> Result<GenerationTicket, GateError> {
        if !self.current_owner(&owner.0) { return Err(GateError::StaleOwner); }
        match self.availability(&recipient) {
            Availability::Sealed => return Err(GateError::Sealed),
            Availability::Quarantined => return Err(GateError::Quarantined),
            Availability::Busy => return Err(GateError::Busy),
            Availability::Available => {}
        }
        let ticket = Arc::new(GenerationIdentity {
            owner: Arc::clone(&owner.0), recipient,
            #[cfg(target_os = "linux")]
            storage_identity: Arc::new(()),
            #[cfg(target_os = "linux")]
            linux_namespace: self.linux_namespace.clone(),
        });
        self.active = Some(Active { ticket: Arc::clone(&ticket), phase: Phase::Reserved });
        Ok(GenerationTicket(ticket))
    }

    fn exact(&self, ticket: &Arc<GenerationIdentity>, expected: Phase) -> Result<(), GateError> {
        match &self.active {
            Some(active) if Arc::ptr_eq(&active.ticket, ticket) => {
                if active.phase == expected { Ok(()) } else { Err(GateError::WrongPhase) }
            }
            _ => Err(GateError::StaleTicket),
        }
    }

    // Inert exact native transport preflight. The real adapter must repeat
    // owner, root, recipient and ticket phase at its actual synchronized
    // permit-consuming request boundary; this observation is not a grant.
    pub(crate) fn owned_ticket_phase(&self, owner: &OwnerToken, ticket: &GenerationTicket,
        recipient: &Recipient, phase: Phase) -> bool {
        Arc::ptr_eq(&owner.0, &ticket.0.owner) &&
            self.current_owner(&owner.0) && &ticket.0.recipient == recipient &&
            self.exact(&ticket.0, phase).is_ok()
    }

    pub(crate) fn begin_marker_write(&mut self, ticket: &GenerationTicket) -> Result<MarkerWritePermit, GateError> {
        if self.sealed { return Err(GateError::Sealed); }
        self.exact(&ticket.0, Phase::Reserved)?;
        if !self.current_owner(&ticket.0.owner) { return Err(GateError::StaleOwner); }
        self.active.as_mut().unwrap().phase = Phase::MarkerWriting;
        Ok(MarkerWritePermit(Arc::clone(&ticket.0)))
    }

    // Receipt can be constructed only by the actual Linux retained-handle
    // store after checked create/write/sync/readback. It consumes the exact
    // native write permit; a generic success result cannot mint this proof.
    #[cfg(target_os = "linux")]
    pub(crate) fn record_linux_marker_persisted(&mut self,
        receipt: crate::local_inference_store_protocol::linux_native::LinuxMarkerPersisted) -> Result<(), GateError> {
        let (namespace, permit) = receipt.into_parts();
        if !self.exact_linux_namespace(&namespace) || permit.linux_store_binding(&namespace).is_none() { return Err(GateError::WrongNamespace); }
        if self.sealed { return Err(GateError::Sealed); }
        self.record_marker_persisted(VerifiedMarkerPersisted(permit.0))
    }

    pub(crate) fn record_marker_persisted(&mut self, receipt: VerifiedMarkerPersisted) -> Result<(), GateError> {
        self.exact(&receipt.0, Phase::MarkerWriting)?;
        let current = self.current_owner(&receipt.0.owner);
        self.active.as_mut().unwrap().phase = if current { Phase::Armed } else { Phase::AwaitingClear };
        Ok(())
    }

    // Only actual durable absence proof before any possible dispatch can
    // settle a failed marker write. Generic I/O error is not this proof.
    pub(crate) fn record_marker_absent(&mut self, receipt: VerifiedMarkerAbsent) -> Result<(), GateError> {
        self.exact(&receipt.0, Phase::MarkerWriting)?;
        self.owners.retain(|owner| !Arc::ptr_eq(owner, &receipt.0.owner));
        self.active = None;
        Ok(())
    }

    pub(crate) fn begin_dispatch(&mut self, ticket: &GenerationTicket) -> Result<DispatchPermit, GateError> {
        if self.sealed { return Err(GateError::Sealed); }
        self.exact(&ticket.0, Phase::Armed)?;
        if !self.current_owner(&ticket.0.owner) { return Err(GateError::StaleOwner); }
        // From here actual dispatch is POSSIBLE, not newly authorized after
        // this transition. Future transport must consume once under an exact
        // synchronized current-owner/phase check at its real POST boundary;
        // a returned permit or check before an await is not sufficient.
        // Never infer "not sent" or generation termination from stop/reload.
        self.active.as_mut().unwrap().phase = Phase::Dispatched;
        Ok(DispatchPermit(Arc::clone(&ticket.0)))
    }

    // An opaque, independently verified EXACT generation-terminal receipt;
    // never construct from AbortSignal, renderer final, HTTP error, a clean
    // protocol EOF fact by itself, or provider/proxy timeout. Actual native
    // terminal-evidence criteria are still a prerequisite, not implemented.
    // A valid stale-document completion can settle the generation without
    // reviving the owner or publishing any old result.
    pub(crate) fn record_verified_terminal(&mut self, receipt: VerifiedGenerationTerminal) -> Result<(), GateError> {
        self.exact(&receipt.0, Phase::Dispatched)?;
        self.active.as_mut().unwrap().phase = Phase::AwaitingClear;
        Ok(())
    }

    // The actual native transport may separately establish that an issued
    // permit never resulted in a POST. This is NOT a terminal-generation
    // receipt or something inferred from a transport error/abort.
    pub(crate) fn record_verified_never_issued(&mut self, receipt: VerifiedDispatchNeverIssued) -> Result<(), GateError> {
        self.exact(&receipt.0, Phase::Dispatched)?;
        self.owners.retain(|owner| !Arc::ptr_eq(owner, &receipt.0.owner));
        self.active.as_mut().unwrap().phase = Phase::AwaitingClear;
        Ok(())
    }

    // Durable marker clear must also be exact and separately acknowledged.
    // A verified terminal fact alone does not allow the next generation.
    pub(crate) fn begin_marker_clear(&mut self, ticket: &GenerationTicket) -> Result<MarkerClearPermit, GateError> {
        if self.sealed { return Err(GateError::Sealed); }
        self.exact(&ticket.0, Phase::AwaitingClear)?;
        self.active.as_mut().unwrap().phase = Phase::Clearing;
        Ok(MarkerClearPermit(Arc::clone(&ticket.0)))
    }

    // Actual Linux clear receipt carries the exact already-authorized
    // clear permit after original-file unlink, parent sync and absence.
    // This bridge creates NO generation-terminal or never-issued receipt.
    #[cfg(target_os = "linux")]
    pub(crate) fn record_linux_marker_cleared(&mut self,
        receipt: crate::local_inference_store_protocol::linux_native::LinuxMarkerCleared) -> Result<(), GateError> {
        let (namespace, permit) = receipt.into_parts();
        if !self.exact_linux_namespace(&namespace) || permit.linux_store_binding(&namespace).is_none() { return Err(GateError::WrongNamespace); }
        if self.sealed { return Err(GateError::Sealed); }
        self.record_marker_cleared(VerifiedMarkerCleared(permit.0))
    }

    pub(crate) fn record_marker_cleared(&mut self, receipt: VerifiedMarkerCleared) -> Result<(), GateError> {
        self.exact(&receipt.0, Phase::Clearing)?;
        self.active = None;
        Ok(())
    }

    // Unknown marker operation or possible generation/clear remains
    // conservatively quarantined, retires the exact initiating owner, and
    // cannot be reset by any old document, ticket, timer or setting change.
    // Actual persistence layer must retain the unresolved marker. The
    // unknown operation might survive at this or a different local port that
    // proxies to the same service. Seal ALL new local admissions, regardless
    // of recipient; no resume/reset or guessed terminal proof in this core.
    pub(crate) fn record_unknown(&mut self, ticket: &GenerationTicket) -> Result<(), GateError> {
        let active = self.active.as_ref().ok_or(GateError::StaleTicket)?;
        if !Arc::ptr_eq(&active.ticket, &ticket.0) { return Err(GateError::StaleTicket); }
        if active.phase == Phase::Reserved { return Err(GateError::WrongPhase); }
        let port = ticket.0.recipient.port;
        self.sealed = true;
        if self.quarantined.len() < MAX_QUARANTINES || self.quarantined.contains(&port) {
            self.quarantined.insert(port);
        }
        self.owners.retain(|owner| !Arc::ptr_eq(owner, &ticket.0.owner));
        self.active = None;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // These are synthetic proof fixtures only, NOT actual persistence, native
    // transport completion or real request evidence. No production constructor.
    fn boot(ports: Vec<u16>) -> (InferenceGate, DocumentToken) {
        InferenceGate::from_startup(VerifiedStartupInventory { unresolved_ports: ports }).unwrap()
    }
    fn setup() -> (InferenceGate, DocumentToken, OwnerToken, Recipient) {
        let (mut gate, doc) = boot(vec![]);
        let owner = gate.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        (gate, doc, owner, Recipient::parse("http://localhost:11434").unwrap())
    }
    fn arm(g: &mut InferenceGate, ticket: &GenerationTicket) {
        let marker = g.begin_marker_write(ticket).unwrap();
        g.record_marker_persisted(VerifiedMarkerPersisted(marker.0)).unwrap();
    }
    fn clear(g: &mut InferenceGate, ticket: &GenerationTicket) {
        let marker = g.begin_marker_clear(ticket).unwrap();
        g.record_marker_cleared(VerifiedMarkerCleared(marker.0)).unwrap();
    }

    #[test]
    fn strict_explicit_local_origin_only_and_conservative_aliases() {
        for invalid in ["", "https://example.org", "http://127.1:11434", "http://localhost:11434/",
            "http://localhost:11434/api/chat", "http://user@localhost:11434", "http://localhost:11434?q=x",
            "http://localhost:11434#x", "ftp://localhost:11434", "http://localhost:0",
            "http://localhost:80", "http://127.0.0.2:11434", " http://localhost:11434"] {
            assert_eq!(Recipient::parse(invalid), Err(GateError::InvalidRecipient));
        }
        let a = Recipient::parse("http://localhost:11434").unwrap();
        let b = Recipient::parse("https://127.0.0.1:11434").unwrap();
        let c = Recipient::parse("http://[::1]:11434").unwrap();
        assert_ne!(a.origin, b.origin);
        assert_eq!(a.port, b.port);
        assert_eq!(a.port, c.port);
        assert_eq!(Recipient::parse("http://localhost").unwrap().port, 80);
        assert_eq!(Recipient::parse("https://localhost").unwrap().port, 443);
    }

    #[test]
    fn startup_requires_bounded_unique_unresolved_marker_inventory() {
        for ports in [vec![0], vec![1,1], (1..=65).collect()] {
            assert!(matches!(InferenceGate::from_startup(VerifiedStartupInventory { unresolved_ports: ports }),
                Err(GateError::InvalidStartup)));
        }
        let (mut g, doc) = boot(vec![11434]);
        let owner = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert_eq!(g.availability(&Recipient::parse("http://127.0.0.1:11434").unwrap()), Availability::Quarantined);
        assert!(matches!(g.reserve(&owner, Recipient::parse("http://[::1]:11434").unwrap()), Err(GateError::Quarantined)));
        assert!(matches!(g.reserve(&owner, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Sealed)));
    }

    #[test]
    fn any_restored_unresolved_group_blocks_default_and_other_ports_across_document_reload() {
        for stored in [80,443,9090,11434,65535] {
            let (mut gate, doc) = boot(vec![stored]);
            let owner = gate.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
            for recipient in ["http://localhost:11434", "http://localhost:33000"] {
                let recipient = Recipient::parse(recipient).unwrap();
                let blocked = if recipient.port == stored { GateError::Quarantined } else { GateError::Sealed };
                assert!(matches!(gate.reserve(&owner, recipient), Err(error) if error == blocked));
            }
            let next_doc = gate.replace_document();
            let next = gate.register_owner(&next_doc, OwnerKind::McpResultReview).unwrap();
            assert!(matches!(gate.reserve(&next, Recipient::parse("http://localhost:33000").unwrap()), Err(GateError::Sealed)));
        }
    }

    // This test-only bridge synthesizes independently verified native lock
    // and startup proof for a fixture. No production parser -> private proof
    // conversion exists. A supplied observation alone is not that proof.
    struct SyntheticLockedStartup;
    fn fixture_boot_assessment(
        _fixture: SyntheticLockedStartup,
        assessment: crate::local_inference_marker_format::StartupAssessment,
    ) -> Result<(InferenceGate,DocumentToken), GateError> {
        use crate::local_inference_marker_format::StartupAssessment::*;
        match assessment {
            NoMarkerObserved => InferenceGate::from_startup(VerifiedStartupInventory { unresolved_ports: vec![] }),
            Unresolved(record) => InferenceGate::from_startup(VerifiedStartupInventory { unresolved_ports: vec![record.port()] }),
            Blocked(_) => Err(GateError::InvalidStartup),
        }
    }

    #[test]
    fn synthetic_valid_durable_marker_boot_is_globally_sealed_not_only_its_port() {
        use crate::local_inference_marker_format::{assess_startup,MarkerRecord,StartupObservation,MARKER_BASENAME};
        let mut nonce = [0u8;16]; nonce[6]=0x40; nonce[8]=0x80;
        for port in [80,9090,11434,65535] {
            let marker = MarkerRecord::new(port, nonce).unwrap().encode();
            let observed = assess_startup(StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&marker });
            let (mut gate,doc) = fixture_boot_assessment(SyntheticLockedStartup, observed).unwrap();
            let owner=gate.register_owner(&doc,OwnerKind::AgentRoot).unwrap();
            for endpoint in ["http://localhost:11434","http://127.0.0.1:33000"] {
                let selected=Recipient::parse(endpoint).unwrap();
                let expected=if selected.port==port { GateError::Quarantined } else { GateError::Sealed };
                assert!(matches!(gate.reserve(&owner,selected),Err(error) if error==expected));
            }
        }
    }

    #[test]
    fn synthetic_uncertain_or_malformed_startup_never_constructs_an_available_gate() {
        use crate::local_inference_marker_format::{assess_startup,MarkerRecord,StartupObservation,MARKER_BASENAME};
        let mut nonce=[0u8;16];nonce[6]=0x40;nonce[8]=0x80;
        let raw=MarkerRecord::new(11434,nonce).unwrap().encode();
        let mut corrupt=raw;corrupt[66]^=1;
        for input in [
            StartupObservation::LockOrDirectoryUnverified, StartupObservation::UnexpectedObject,
            StartupObservation::AmbiguousEntries, StartupObservation::ReadOrScanUncertain,
            StartupObservation::ClaimedAbsent { leaf:"local-inference-v1.pending.tmp" },
            StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&[] },
            StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&raw[..66] },
            StartupObservation::ClaimedRegularBytes { leaf:MARKER_BASENAME, bytes:&corrupt },
        ] {
            assert!(matches!(fixture_boot_assessment(SyntheticLockedStartup,assess_startup(input)),Err(GateError::InvalidStartup)));
        }
    }

    #[test]
    fn synthetic_independently_locked_exact_absence_is_the_only_clear_candidate() {
        use crate::local_inference_marker_format::{assess_startup,StartupObservation,MARKER_BASENAME};
        let observed=assess_startup(StartupObservation::ClaimedAbsent { leaf:MARKER_BASENAME });
        let (mut gate,doc)=fixture_boot_assessment(SyntheticLockedStartup,observed).unwrap();
        let owner=gate.register_owner(&doc,OwnerKind::AgentRoot).unwrap();
        assert!(gate.reserve(&owner,Recipient::parse("http://localhost:11434").unwrap()).is_ok());
    }

    #[test]
    fn dispatch_requires_exact_durable_marker_proof_and_is_one_shot() {
        let (mut g, _, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        let permit = g.begin_marker_write(&t).unwrap();
        assert!(matches!(g.begin_marker_write(&t), Err(GateError::WrongPhase)));
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        g.record_marker_persisted(VerifiedMarkerPersisted(permit.0)).unwrap();
        let _ = g.begin_dispatch(&t).unwrap();
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        assert_eq!(g.availability(&recipient), Availability::Busy);
    }

    #[test]
    fn one_active_globally_across_manual_and_agent_owners_even_different_ports() {
        let (mut g, doc, agent, recipient) = setup();
        let manual = g.register_owner(&doc, OwnerKind::McpArgumentReview).unwrap();
        assert!(g.owner_current(&manual, OwnerKind::McpArgumentReview));
        assert!(!g.owner_current(&manual, OwnerKind::AgentRoot));
        let _ = g.reserve(&agent, recipient).unwrap();
        assert!(matches!(g.reserve(&manual, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Busy)));
    }

    #[test]
    fn root_stop_before_marker_write_releases_known_never_dispatched_reservation_only() {
        let (mut g, doc, owner, recipient) = setup();
        let old = g.reserve(&owner, recipient.clone()).unwrap();
        assert!(g.retire_owner(&owner));
        assert_eq!(g.availability(&recipient), Availability::Available);
        assert!(matches!(g.begin_marker_write(&old), Err(GateError::StaleTicket)));
        assert!(matches!(g.reserve(&owner, recipient.clone()), Err(GateError::StaleOwner)));
        let new = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert!(g.reserve(&new, recipient).is_ok());
    }

    #[test]
    fn root_stop_during_marker_write_holds_until_exact_persisted_then_clear() {
        let (mut g, _, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        let permit = g.begin_marker_write(&t).unwrap();
        assert!(g.retire_owner(&owner));
        assert_eq!(g.availability(&recipient), Availability::Busy);
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        g.record_marker_persisted(VerifiedMarkerPersisted(permit.0)).unwrap();
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        clear(&mut g, &t);
        assert_eq!(g.availability(&recipient), Availability::Available);
        assert!(!g.owner_current(&owner, OwnerKind::AgentRoot));
    }

    #[test]
    fn known_absent_marker_settles_before_dispatch_and_retires_owner() {
        let (mut g, _, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        let permit = g.begin_marker_write(&t).unwrap();
        g.record_marker_absent(VerifiedMarkerAbsent(permit.0)).unwrap();
        assert_eq!(g.availability(&recipient), Availability::Available);
        assert!(matches!(g.reserve(&owner, recipient), Err(GateError::StaleOwner)));
    }

    #[test]
    fn stop_at_armed_state_requires_durable_clear_not_a_new_dispatch() {
        let (mut g, _, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &t);
        assert!(g.retire_owner(&owner));
        assert!(matches!(g.begin_dispatch(&t), Err(GateError::WrongPhase)));
        assert_eq!(g.availability(&recipient), Availability::Busy);
        clear(&mut g, &t);
        assert_eq!(g.availability(&recipient), Availability::Available);
    }

    #[test]
    fn root_stop_after_dispatch_does_not_claim_terminal_or_release_marker() {
        let (mut g, doc, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &t);
        let dispatch = g.begin_dispatch(&t).unwrap();
        assert!(g.retire_owner(&owner));
        assert!(matches!(g.begin_marker_clear(&t), Err(GateError::WrongPhase)));
        let new = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert!(matches!(g.reserve(&new, recipient.clone()), Err(GateError::Busy)));
        g.record_verified_terminal(VerifiedGenerationTerminal(dispatch.0)).unwrap();
        assert!(matches!(g.reserve(&new, recipient.clone()), Err(GateError::Busy)));
        clear(&mut g, &t);
        assert!(g.reserve(&new, recipient).is_ok());
        assert!(!g.owner_current(&owner, OwnerKind::AgentRoot));
    }

    #[test]
    fn separately_verified_never_issued_permit_requires_durable_clear_and_retires_owner() {
        let (mut g, _, owner, recipient) = setup();
        let ticket = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &ticket);
        let dispatch_permit = g.begin_dispatch(&ticket).unwrap();
        g.record_verified_never_issued(VerifiedDispatchNeverIssued(dispatch_permit.0)).unwrap();
        assert_eq!(g.availability(&recipient), Availability::Busy);
        assert!(!g.owner_current(&owner, OwnerKind::AgentRoot));
        clear(&mut g, &ticket);
        assert_eq!(g.availability(&recipient), Availability::Available);
    }

    #[test]
    fn no_verified_receipt_can_skip_its_exact_preceding_state() {
        let (mut g, _, owner, recipient) = setup();
        let ticket = g.reserve(&owner, recipient.clone()).unwrap();
        assert_eq!(g.record_unknown(&ticket), Err(GateError::WrongPhase));
        assert_eq!(g.record_marker_persisted(VerifiedMarkerPersisted(Arc::clone(&ticket.0))), Err(GateError::WrongPhase));
        assert_eq!(g.record_verified_terminal(VerifiedGenerationTerminal(Arc::clone(&ticket.0))), Err(GateError::WrongPhase));
        assert_eq!(g.record_verified_never_issued(VerifiedDispatchNeverIssued(Arc::clone(&ticket.0))), Err(GateError::WrongPhase));
        assert_eq!(g.record_marker_cleared(VerifiedMarkerCleared(Arc::clone(&ticket.0))), Err(GateError::WrongPhase));
        assert_eq!(g.availability(&recipient), Availability::Busy);
        assert!(g.retire_owner(&owner));
        assert_eq!(g.availability(&recipient), Availability::Available);
    }

    #[test]
    fn document_reload_retires_exact_old_owner_but_keeps_active_native_generation() {
        let (mut g, previous, owner, recipient) = setup();
        let ticket = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &ticket);
        let dispatch = g.begin_dispatch(&ticket).unwrap();
        let new_doc = g.replace_document();
        assert!(matches!(g.register_owner(&previous, OwnerKind::AgentRoot), Err(GateError::StaleDocument)));
        let new = g.register_owner(&new_doc, OwnerKind::FreefallGuideReview).unwrap();
        assert!(matches!(g.reserve(&new, recipient.clone()), Err(GateError::Busy)));
        g.record_verified_terminal(VerifiedGenerationTerminal(dispatch.0)).unwrap();
        clear(&mut g, &ticket);
        assert!(!g.owner_current(&owner, OwnerKind::AgentRoot));
        assert!(g.reserve(&new, recipient).is_ok());
    }

    #[test]
    fn unknown_dispatched_generation_quarantines_alias_and_seals_all_other_ports_despite_late_proof() {
        let (mut g, _, owner, recipient) = setup();
        let ticket = g.reserve(&owner, recipient).unwrap();
        arm(&mut g, &ticket);
        let dispatch = g.begin_dispatch(&ticket).unwrap();
        g.record_unknown(&ticket).unwrap();
        assert_eq!(g.record_verified_terminal(VerifiedGenerationTerminal(dispatch.0)), Err(GateError::StaleTicket));
        let doc = g.replace_document();
        let new = g.register_owner(&doc, OwnerKind::McpResultReview).unwrap();
        assert!(matches!(g.reserve(&new, Recipient::parse("http://[::1]:11434").unwrap()), Err(GateError::Quarantined)));
        assert!(matches!(g.reserve(&new, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Sealed)));
    }

    #[test]
    fn unknown_marker_write_seals_all_admission_and_late_marker_receipt_cannot_unlock() {
        let (mut g, doc, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        let marker = g.begin_marker_write(&t).unwrap();
        g.record_unknown(&t).unwrap();
        let new = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert!(matches!(g.reserve(&new, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Sealed)));
        assert_eq!(g.record_marker_persisted(VerifiedMarkerPersisted(marker.0)), Err(GateError::StaleTicket));
        assert_eq!(g.availability(&recipient), Availability::Quarantined);
        assert!(matches!(g.reserve(&new, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Sealed)));
    }

    #[test]
    fn terminal_never_releases_until_clear_ack_and_unknown_clear_quarantines() {
        let (mut g, doc, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &t);
        let dispatch = g.begin_dispatch(&t).unwrap();
        g.record_verified_terminal(VerifiedGenerationTerminal(dispatch.0)).unwrap();
        let clear = g.begin_marker_clear(&t).unwrap();
        assert_eq!(g.availability(&recipient), Availability::Busy);
        assert!(matches!(g.begin_marker_clear(&t), Err(GateError::WrongPhase)));
        g.record_unknown(&t).unwrap();
        assert_eq!(g.record_marker_cleared(VerifiedMarkerCleared(clear.0)), Err(GateError::StaleTicket));
        assert_eq!(g.availability(&recipient), Availability::Quarantined);
        let new = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert!(matches!(g.reserve(&new, Recipient::parse("http://localhost:9090").unwrap()), Err(GateError::Sealed)));
    }

    #[test]
    fn proof_and_owner_identity_cannot_cross_gate_instances() {
        let (mut a, _, own_a, rec_a) = setup();
        let (mut b, _, own_b, rec_b) = setup();
        assert!(matches!(b.reserve(&own_a, rec_b.clone()), Err(GateError::StaleOwner)));
        let ta = a.reserve(&own_a, rec_a).unwrap();
        let tb = b.reserve(&own_b, rec_b).unwrap();
        let pa = a.begin_marker_write(&ta).unwrap();
        let pb = b.begin_marker_write(&tb).unwrap();
        assert_eq!(b.record_marker_persisted(VerifiedMarkerPersisted(pa.0)), Err(GateError::StaleTicket));
        b.record_marker_persisted(VerifiedMarkerPersisted(pb.0)).unwrap();
        assert!(b.begin_dispatch(&tb).is_ok());
    }

    #[test]
    fn stale_duplicate_terminal_or_clear_cannot_release_a_new_exact_ticket() {
        let (mut g, _, owner, recipient) = setup();
        let t = g.reserve(&owner, recipient.clone()).unwrap();
        arm(&mut g, &t);
        let dispatch = g.begin_dispatch(&t).unwrap();
        let duplicate = Arc::clone(&dispatch.0);
        g.record_verified_terminal(VerifiedGenerationTerminal(dispatch.0)).unwrap();
        let clear = g.begin_marker_clear(&t).unwrap();
        let duplicate_clear = Arc::clone(&clear.0);
        g.record_marker_cleared(VerifiedMarkerCleared(clear.0)).unwrap();
        let new = g.reserve(&owner, recipient.clone()).unwrap();
        assert_eq!(g.record_verified_terminal(VerifiedGenerationTerminal(duplicate)), Err(GateError::StaleTicket));
        assert_eq!(g.record_marker_cleared(VerifiedMarkerCleared(duplicate_clear)), Err(GateError::StaleTicket));
        assert_eq!(g.availability(&recipient), Availability::Busy);
        assert!(g.begin_marker_write(&new).is_ok());
    }

    #[test]
    fn full_restored_quarantine_inventory_seals_every_admission_and_survives_reload() {
        let (mut g, doc) = boot((1..=MAX_QUARANTINES as u16).collect());
        let owner = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        let recipient = Recipient::parse("http://localhost:11434").unwrap();
        assert_eq!(g.quarantined.len(), MAX_QUARANTINES);
        assert_eq!(g.availability(&recipient), Availability::Sealed);
        assert!(matches!(g.reserve(&owner, recipient.clone()), Err(GateError::Sealed)));
        let new_doc = g.replace_document();
        let new = g.register_owner(&new_doc, OwnerKind::AgentRoot).unwrap();
        assert!(matches!(g.reserve(&new, recipient), Err(GateError::Sealed)));
        assert_eq!(g.quarantined.len(), MAX_QUARANTINES);
    }

    #[test]
    fn owner_capacity_and_retirement_are_bounded_and_no_aba() {
        let (mut g, doc) = boot(vec![]);
        let mut owners = Vec::new();
        for _ in 0..MAX_OWNERS {
            owners.push(g.register_owner(&doc, OwnerKind::AgentRoot).unwrap());
        }
        assert!(matches!(g.register_owner(&doc, OwnerKind::AgentRoot), Err(GateError::OwnerLimit)));
        let old = owners.pop().unwrap();
        assert!(g.retire_owner(&old));
        assert!(!g.retire_owner(&old));
        let replacement = g.register_owner(&doc, OwnerKind::AgentRoot).unwrap();
        assert!(!g.owner_current(&old, OwnerKind::AgentRoot));
        assert!(g.owner_current(&replacement, OwnerKind::AgentRoot));
    }
}


// Test-only composition adapter hooks. These simulate independently
// established native evidence in fixtures; NEVER enable in a product build.
#[cfg(test)]
pub(crate) mod composition_fixture {
    use super::*;
    use crate::local_inference_marker_format::StartupAssessment;

    pub(crate) fn startup(assessment:StartupAssessment)->Result<(InferenceGate,DocumentToken),GateError>{
        let ports=match assessment {
            StartupAssessment::NoMarkerObserved=>vec![],
            StartupAssessment::Unresolved(record)=>vec![record.port()],
            StartupAssessment::Blocked(_)=>return Err(GateError::InvalidStartup),
        };
        InferenceGate::from_startup(VerifiedStartupInventory{unresolved_ports:ports})
    }
    pub(crate) fn recipient_port(recipient:&Recipient)->u16{recipient.port}
    pub(crate) fn simulated_marker_persisted(gate:&mut InferenceGate,permit:MarkerWritePermit)->Result<(),GateError>{
        gate.record_marker_persisted(VerifiedMarkerPersisted(permit.0))
    }
    pub(crate) fn simulated_terminal(gate:&mut InferenceGate,permit:DispatchPermit)->Result<(),GateError>{
        gate.record_verified_terminal(VerifiedGenerationTerminal(permit.0))
    }
    pub(crate) fn simulated_never_issued(gate:&mut InferenceGate,permit:DispatchPermit)->Result<(),GateError>{
        gate.record_verified_never_issued(VerifiedDispatchNeverIssued(permit.0))
    }
    pub(crate) fn simulated_marker_cleared(gate:&mut InferenceGate,permit:MarkerClearPermit)->Result<(),GateError>{
        gate.record_marker_cleared(VerifiedMarkerCleared(permit.0))
    }
}
