//! Held standalone synthetic SQLite operation-ledger study only.
//! No native user consent, RunGate/ED4 ticket, registered utility, actual
//! application audit/receipt, app-data, arbitrary input/path/query or IPC.
#![forbid(unsafe_code)]

#[cfg(all(test, not(target_os = "linux")))]
compile_error!("This held fixture requires a private Linux synthetic test directory; other platforms are unverified.");

#[cfg(all(test, target_os = "linux"))]
mod qa {
    use rusqlite::{params, Connection, OpenFlags, TransactionBehavior};
    use std::{collections::BTreeMap, fs::{self, DirBuilder, OpenOptions},
        os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt}, path::PathBuf,
        sync::{Arc, Barrier, atomic::{AtomicUsize, Ordering}}, thread, time::Duration};

    const APP_ID: i64 = 0x4d484f50;
    const SQLITE_VERSION: i32 = 3_045_000; // exact bundled libsqlite3-sys 0.28.0
    const DB_LEAF: &str = "operation-ledger.sqlite3";
    static NEXT_FIXTURE: AtomicUsize = AtomicUsize::new(1);

    // Fixed schema. Store only a synthetic opaque ID, named utility code
    // and its result TYPE, never actual literal/result, arbitrary metadata,
    // user path, URL, credentials or caller-supplied SQL. Intent and audit
    // rows are separate immutable records; no UPDATE to mark completion.
    const SCHEMA: [(&str, &str, &str); 6] = [
        ("operation_intents", "table", "CREATE TABLE operation_intents (\n    id BLOB NOT NULL PRIMARY KEY CHECK(typeof(id)='blob' AND length(id)=16 AND id<>zeroblob(16)),\n    tool INTEGER NOT NULL CHECK(tool IN (1,2)),\n    UNIQUE(id, tool)\n) STRICT"),
        ("operation_audit", "table", "CREATE TABLE operation_audit (\n    id BLOB NOT NULL PRIMARY KEY CHECK(typeof(id)='blob' AND length(id)=16 AND id<>zeroblob(16)),\n    tool INTEGER NOT NULL CHECK(tool IN (1,2)),\n    result_kind INTEGER NOT NULL CHECK((tool=1 AND result_kind=1) OR (tool=2 AND result_kind=2)),\n    FOREIGN KEY(id, tool) REFERENCES operation_intents(id, tool)\n) STRICT"),
        ("intent_no_update", "trigger", "CREATE TRIGGER intent_no_update BEFORE UPDATE ON operation_intents BEGIN SELECT RAISE(ABORT,'immutable intent'); END"),
        ("intent_no_delete", "trigger", "CREATE TRIGGER intent_no_delete BEFORE DELETE ON operation_intents BEGIN SELECT RAISE(ABORT,'immutable intent'); END"),
        ("audit_no_update", "trigger", "CREATE TRIGGER audit_no_update BEFORE UPDATE ON operation_audit BEGIN SELECT RAISE(ABORT,'immutable audit'); END"),
        ("audit_no_delete", "trigger", "CREATE TRIGGER audit_no_delete BEFORE DELETE ON operation_audit BEGIN SELECT RAISE(ABORT,'immutable audit'); END"),
    ];
    const INSERT_INTENT: &str = "INSERT INTO operation_intents(id, tool) VALUES (?1, ?2)";
    const INSERT_AUDIT: &str = "INSERT INTO operation_audit(id, tool, result_kind) VALUES (?1, ?2, ?3)";

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Refusal { RetentionDisabled, Path, UnsupportedSqlite, UnknownSchema, Store, AlreadyAttempted, PersistentIntentRefused, SyntheticInputRefused, AuditRefused, AcknowledgementWithheld }

    // Synthetic explicit QA opt-in only. It is not an application setting,
    // native approval event or trusted user retention consent.
    #[derive(Clone, Copy)]
    enum QaRetention { NotEnabled, EnabledForSyntheticFixture }
    fn check_retention(retention: QaRetention) -> Result<(), Refusal> {
        match retention { QaRetention::NotEnabled => Err(Refusal::RetentionDisabled), QaRetention::EnabledForSyntheticFixture => Ok(()) }
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    struct Identity { device: u64, inode: u64, uid: u32 }
    fn identity(m: &fs::Metadata) -> Identity { Identity { device: m.dev(), inode: m.ino(), uid: m.uid() } }
    // Actual fresh owned test directory beneath the explicitly private QA
    // TMPDIR. No arbitrary path parameter, no access to user app data. Not a
    // product-safe SQLite VFS namespace or supported durable-store proof.
    struct FixtureLocation { dir: PathBuf, path: PathBuf, dir_id: Identity, db_id: Option<Identity> }
    impl FixtureLocation {
        fn new() -> Result<Self, Refusal> {
            let temp = std::env::temp_dir();
            let parent = fs::symlink_metadata(&temp).map_err(|_| Refusal::Path)?;
            if !parent.is_dir() || parent.file_type().is_symlink() || parent.mode() & 0o077 != 0 { return Err(Refusal::Path); }
            let n = NEXT_FIXTURE.fetch_add(1, Ordering::SeqCst);
            let dir = temp.join(format!("manus-held-operation-ledger-{}-{n}", std::process::id()));
            let mut create = DirBuilder::new(); create.mode(0o700);
            create.create(&dir).map_err(|_| Refusal::Path)?; // no existing-directory adoption
            let m = fs::symlink_metadata(&dir).map_err(|_| Refusal::Path)?;
            if !m.is_dir() || m.file_type().is_symlink() || m.mode() & 0o777 != 0o700 || m.uid() != parent.uid() { return Err(Refusal::Path); }
            let path = dir.join(DB_LEAF);
            Ok(Self { dir, path, dir_id: identity(&m), db_id: None })
        }
        fn verify_dir(&self) -> Result<(), Refusal> {
            let m = fs::symlink_metadata(&self.dir).map_err(|_| Refusal::Path)?;
            if !m.is_dir() || m.file_type().is_symlink() || identity(&m) != self.dir_id || m.mode() & 0o777 != 0o700 { return Err(Refusal::Path); }
            Ok(())
        }
        fn create_file(&mut self) -> Result<(), Refusal> {
            self.verify_dir()?;
            if self.db_id.is_some() { return Err(Refusal::Path); }
            let file = OpenOptions::new().read(true).write(true).create_new(true).mode(0o600).open(&self.path).map_err(|_| Refusal::Path)?;
            let m = file.metadata().map_err(|_| Refusal::Path)?;
            if !m.is_file() || m.uid() != self.dir_id.uid || m.mode() & 0o777 != 0o600 || m.nlink() != 1 { return Err(Refusal::Path); }
            self.db_id = Some(identity(&m));
            drop(file);
            self.verify_file()
        }
        fn verify_file(&self) -> Result<(), Refusal> {
            self.verify_dir()?;
            let m = fs::symlink_metadata(&self.path).map_err(|_| Refusal::Path)?;
            if !m.is_file() || m.file_type().is_symlink() || self.db_id != Some(identity(&m)) || m.mode() & 0o777 != 0o600 || m.nlink() != 1 { return Err(Refusal::Path); }
            Ok(())
        }
    }

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum Tool { Count, Slug }
    impl Tool { fn code(self) -> i64 { match self { Self::Count => 1, Self::Slug => 2 } } }
    #[derive(Clone, Copy, PartialEq, Eq)]
    struct SyntheticId([u8;16]);
    fn id(byte: u8) -> SyntheticId { assert_ne!(byte, 0); SyntheticId([byte;16]) }
    #[derive(Clone, Copy)]
    enum FixedSyntheticTask { CountRedFox, SlugSummerCup, SlugDigit, SlugEmpty }
    impl FixedSyntheticTask {
        fn tool(self) -> Tool { match self { Self::CountRedFox => Tool::Count, _ => Tool::Slug } }
        fn compute_once(self) -> Result<FixtureData,Refusal> {
            // Use the exact prior independently reviewed pure parity library
            // source ONCE, on fixed private synthetic text; no second check
            // of a caller-supplied result, no registered native/renderer tool.
            match self {
                Self::CountRedFox => manus_held_count_parity::check_assigned_utf8(b"red fox").map(FixtureData::Count).map_err(|_| Refusal::SyntheticInputRefused),
                Self::SlugSummerCup => manus_held_slug_parity::check_assigned_utf8(b"Summer Cup 2027!").map(FixtureData::Slug).map_err(|_| Refusal::SyntheticInputRefused),
                Self::SlugDigit => manus_held_slug_parity::check_assigned_utf8(b"2").map(FixtureData::Slug).map_err(|_| Refusal::SyntheticInputRefused),
                Self::SlugEmpty => manus_held_slug_parity::check_assigned_utf8("東京".as_bytes()).map(FixtureData::Slug).map_err(|_| Refusal::SyntheticInputRefused),
            }
        }
    }
    #[derive(Debug, PartialEq, Eq)]
    enum FixtureData { Count(u16), Slug(String) }
    impl FixtureData { fn result_kind(&self) -> i64 { match self { Self::Count(_) => 1, Self::Slug(_) => 2 } } }

    // These move-only objects belong to the exact original Ledger connection
    // instance, not just the same ID/tool or DB filename. The intent can be
    // minted only after actual intent commit; the sole fixed computation
    // consumes the immutable stored task, producing the actual data in the
    // same record. No caller-supplied scalar/tool, public factory, Clone,
    // serde, reconstruction from an existing DB row or transferable ACK.
    // QA transaction mechanics only, not native consent or app receipt.
    struct CommittedIntent { ledger: Arc<()>, id: SyntheticId, task: FixedSyntheticTask }
    struct ExecutedIntent { intent: CommittedIntent, data: FixtureData }
    impl CommittedIntent {
        fn compute_once(self, executions: &AtomicUsize) -> Result<ExecutedIntent, Refusal> {
            executions.fetch_add(1, Ordering::SeqCst);
            let data = self.task.compute_once()?;
            Ok(ExecutedIntent { intent: self, data })
        }
    }
    struct Ledger { conn: Connection, identity: Arc<()> }
    impl Ledger {
        fn connect(location: &FixtureLocation) -> Result<Connection, Refusal> {
            location.verify_file()?;
            if rusqlite::version_number() != SQLITE_VERSION || rusqlite::version() != "3.45.0" { return Err(Refusal::UnsupportedSqlite); }
            // Existing fixed file; never CREATE during reopen, never follow
            // final symlink. Fixture parent/file identities rechecked. This
            // is not a general adversarial filesystem/VFS confinement proof.
            let conn = Connection::open_with_flags(&location.path,
                OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_NOFOLLOW | OpenFlags::SQLITE_OPEN_NO_MUTEX)
                .map_err(|_| Refusal::Path)?;
            location.verify_file()?;
            conn.busy_timeout(Duration::from_secs(3)).map_err(|_| Refusal::Store)?;
            // Require the actual private fixture's normal DELETE mode;
            // do not mutate/reconfigure an unknown existing DB's journal
            // mode in order to make it acceptable on reopen.
            let mode: String = conn.query_row("PRAGMA journal_mode", [], |r| r.get(0)).map_err(|_| Refusal::Store)?;
            if mode != "delete" { return Err(Refusal::UnsupportedSqlite); }
            conn.execute_batch("PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON; PRAGMA trusted_schema=OFF; PRAGMA writable_schema=OFF;").map_err(|_| Refusal::Store)?;
            for (pragma, expected) in [("PRAGMA synchronous", 2_i64), ("PRAGMA foreign_keys", 1), ("PRAGMA recursive_triggers", 1), ("PRAGMA trusted_schema", 0), ("PRAGMA writable_schema", 0)] {
                let actual: i64 = conn.query_row(pragma, [], |r| r.get(0)).map_err(|_| Refusal::Store)?;
                if actual != expected { return Err(Refusal::UnsupportedSqlite); }
            }
            Ok(conn)
        }
        fn create(location: &mut FixtureLocation, retention: QaRetention) -> Result<Self, Refusal> {
            check_retention(retention)?;
            location.create_file()?;
            let mut conn = Self::connect(location)?;
            let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| Refusal::Store)?;
            for (_,_,sql) in SCHEMA { tx.execute_batch(&format!("{sql};")).map_err(|_| Refusal::Store)?; }
            tx.execute_batch("PRAGMA application_id=1296584528; PRAGMA user_version=1;").map_err(|_| Refusal::Store)?;
            tx.commit().map_err(|_| Refusal::Store)?;
            let ledger = Self { conn, identity: Arc::new(()) };
            ledger.verify_schema()?;
            Ok(ledger)
        }
        fn reopen(location: &FixtureLocation, retention: QaRetention) -> Result<Self, Refusal> {
            check_retention(retention)?;
            let ledger = Self { conn: Self::connect(location)?, identity: Arc::new(()) };
            // Never auto-adopt/reinitialize a different/unknown DB. No
            // operation result is reconstructed from existing metadata.
            ledger.verify_schema()?;
            Ok(ledger)
        }
        fn verify_schema(&self) -> Result<(), Refusal> {
            let app: i64 = self.conn.query_row("PRAGMA application_id", [], |r| r.get(0)).map_err(|_| Refusal::UnknownSchema)?;
            let version: i64 = self.conn.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(|_| Refusal::UnknownSchema)?;
            if app != APP_ID || version != 1 { return Err(Refusal::UnknownSchema); }
            let mut stmt = self.conn.prepare("SELECT name,type,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name").map_err(|_| Refusal::UnknownSchema)?;
            let rows = stmt.query_map([], |r| Ok((r.get::<_,String>(0)?, r.get::<_,String>(1)?, r.get::<_,String>(2)?))).map_err(|_| Refusal::UnknownSchema)?;
            let mut got = BTreeMap::new();
            for row in rows {
                let (name, kind, sql) = row.map_err(|_| Refusal::UnknownSchema)?;
                if got.insert(name, (kind, sql)).is_some() { return Err(Refusal::UnknownSchema); }
            }
            if got.len() != SCHEMA.len() { return Err(Refusal::UnknownSchema); }
            for (name, kind, sql) in SCHEMA {
                let Some((actual_kind, actual_sql)) = got.get(name) else { return Err(Refusal::UnknownSchema); };
                if actual_kind.as_str() != kind || actual_sql.trim().trim_end_matches(';') != sql { return Err(Refusal::UnknownSchema); }
            }
            Ok(())
        }
        fn claim_intent(&mut self, id: SyntheticId, task: FixedSyntheticTask) -> Result<CommittedIntent, Refusal> {
            let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| Refusal::PersistentIntentRefused)?;
            if tx.execute(INSERT_INTENT, params![&id.0[..], task.tool().code()]).map_err(|_| Refusal::PersistentIntentRefused)? != 1 {
                return Err(Refusal::PersistentIntentRefused);
            }
            // Only known actual SQLite commit acknowledgement permits this
            // fixture's fixed pure invocation; denied/duplicate/unknown ->
            // no compute. Persistent intent remains immutable after commit.
            tx.commit().map_err(|_| Refusal::PersistentIntentRefused)?;
            Ok(CommittedIntent { ledger: Arc::clone(&self.identity), id, task })
        }
        fn ack_completion(&mut self, executed: ExecutedIntent) -> Result<FixtureData, Refusal> {
            // Compare the exact original private connection identity and
            // immutable task/result type BEFORE any SQL. A copied row, same
            // ID/tool, other database or reopened connection cannot receive
            // another operation's completion. On refusal data is consumed
            // and withheld; no retry/reconstruction/rebinding.
            if !Arc::ptr_eq(&self.identity, &executed.intent.ledger) ||
                executed.intent.task.tool().code() != executed.data.result_kind() {
                return Err(Refusal::AuditRefused);
            }
            let ExecutedIntent { intent, data } = executed;
            let tx = self.conn.transaction_with_behavior(TransactionBehavior::Immediate).map_err(|_| Refusal::AuditRefused)?;
            if tx.execute(INSERT_AUDIT, params![&intent.id.0[..], intent.task.tool().code(), data.result_kind()]).map_err(|_| Refusal::AuditRefused)? != 1 {
                return Err(Refusal::AuditRefused);
            }
            // Actual transaction acknowledgement before the result can be
            // returned from the one fixed QA invocation. No scalar or raw
            // text is sent to SQLite and no result receipt is persisted.
            tx.commit().map_err(|_| Refusal::AuditRefused)?;
            Ok(data)
        }
        fn counts(&self) -> (i64,i64) {
            (self.conn.query_row("SELECT count(*) FROM operation_intents", [], |r| r.get(0)).unwrap(),
             self.conn.query_row("SELECT count(*) FROM operation_audit", [], |r| r.get(0)).unwrap())
        }
    }

    // Fault hooks ONLY in the synthetic test fixture. Read-only refusal
    // invokes actual SQLite failure, not a fabricated commit result. The
    // withheld-after-commit case models observer loss AFTER a real observed
    // transaction ACK, not disk failure, crash durability or unknown native
    // provider/consent. It never returns the computed value.
    #[derive(Clone, Copy)]
    enum FixtureFault { None, WithholdAfterIntentCommit, ReadOnlyBeforeAudit, WithholdAfterActualCommit }
    struct SyntheticSlot { id: SyntheticId, task: FixedSyntheticTask, burned: bool }
    impl SyntheticSlot {
        fn new(id: SyntheticId, task: FixedSyntheticTask) -> Self { Self { id, task, burned: false } }
        fn run(&mut self, ledger: &mut Ledger, executions: &AtomicUsize, fault: FixtureFault) -> Result<FixtureData, Refusal> {
            // Irreversible local one-use intent before any fallible DB work.
            // No synthetic result/ACK supplied by caller; fixed task bytes.
            if std::mem::replace(&mut self.burned, true) { return Err(Refusal::AlreadyAttempted); }
            let intent = ledger.claim_intent(self.id, self.task)?;
            if matches!(fault, FixtureFault::WithholdAfterIntentCommit) { return Err(Refusal::AcknowledgementWithheld); }
            let executed = intent.compute_once(executions)?;
            if matches!(fault, FixtureFault::ReadOnlyBeforeAudit) {
                ledger.conn.execute_batch("PRAGMA query_only=ON;").map_err(|_| Refusal::AuditRefused)?;
            }
            let data = ledger.ack_completion(executed)?;
            if matches!(fault, FixtureFault::WithholdAfterActualCommit) { return Err(Refusal::AcknowledgementWithheld); }
            Ok(data) // test scalar only, after actual commit ACK
        }
    }

    const ENABLED: QaRetention = QaRetention::EnabledForSyntheticFixture;
    const NO_FAULT: FixtureFault = FixtureFault::None;

    #[test]
    fn retention_disabled_creates_no_database_or_invocation() {
        let mut where_ = FixtureLocation::new().unwrap();
        assert!(matches!(Ledger::create(&mut where_, QaRetention::NotEnabled), Err(Refusal::RetentionDisabled)));
        assert!(!where_.path.exists());
        assert!(where_.db_id.is_none());
    }

    #[test]
    fn exact_fixed_data_returned_after_real_ack_and_reopen_metadata_only() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let cases = [(1, FixedSyntheticTask::CountRedFox, FixtureData::Count(2)),
            (2, FixedSyntheticTask::SlugSummerCup, FixtureData::Slug("summer-cup-2027".into())),
            (3, FixedSyntheticTask::SlugDigit, FixtureData::Slug("2".into())),
            (4, FixedSyntheticTask::SlugEmpty, FixtureData::Slug(String::new()))];
        for (i, task, expected) in cases {
            let mut slot = SyntheticSlot::new(id(i), task);
            assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Ok(expected));
            assert_eq!(ledger.counts(), (i64::from(i), i64::from(i)));
            assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::AlreadyAttempted));
        }
        assert_eq!(executions.load(Ordering::SeqCst), 4);
        drop(ledger);
        let ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        assert_eq!(ledger.counts(), (4,4));
        let mut stmt = ledger.conn.prepare("SELECT tool,result_kind FROM operation_audit ORDER BY id").unwrap();
        let kinds: Vec<(i64,i64)> = stmt.query_map([], |r| Ok((r.get(0)?,r.get(1)?))).unwrap().collect::<Result<_,_>>().unwrap();
        assert_eq!(kinds, [(1,1),(2,2),(2,2),(2,2)]); // same printed 2 and legitimate empty slug remain typed
        drop(stmt); drop(ledger);
        let raw = fs::read(&where_.path).unwrap();
        // Schema/bindings never contain literal or result; additionally check
        // synthetic strings absent from the actual closed fixture DB bytes.
        for needle in [b"red fox".as_slice(), b"Summer Cup 2027!", b"summer-cup-2027", "東京".as_bytes()] {
            assert!(!raw.windows(needle.len()).any(|w| w == needle));
        }
    }

    #[test]
    fn persistent_duplicate_id_refuses_before_compute_even_different_tool_and_reopen() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut first = SyntheticSlot::new(id(5), FixedSyntheticTask::CountRedFox);
        assert_eq!(first.run(&mut ledger, &executions, NO_FAULT), Ok(FixtureData::Count(2)));
        drop(ledger);
        let mut ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        let mut duplicate = SyntheticSlot::new(id(5), FixedSyntheticTask::SlugDigit);
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::AlreadyAttempted));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,1));
    }

    #[test]
    fn actual_intent_write_error_burns_local_slot_before_compute_without_database_row() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut slot = SyntheticSlot::new(id(11), FixedSyntheticTask::CountRedFox);
        ledger.conn.execute_batch("PRAGMA query_only=ON;").unwrap();
        assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        ledger.conn.execute_batch("PRAGMA query_only=OFF;").unwrap();
        assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::AlreadyAttempted));
        assert_eq!(executions.load(Ordering::SeqCst), 0);
        assert_eq!(ledger.counts(), (0,0));
        // No persistent claim was known. An actual restarter may not use a
        // stale UI/ID to reconstruct the previously burned native slot.
    }

    #[test]
    fn actual_intent_commit_then_withheld_observation_never_computes_or_reopens() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut slot = SyntheticSlot::new(id(12), FixedSyntheticTask::CountRedFox);
        assert_eq!(slot.run(&mut ledger, &executions, FixtureFault::WithholdAfterIntentCommit), Err(Refusal::AcknowledgementWithheld));
        assert_eq!(executions.load(Ordering::SeqCst), 0);
        assert_eq!(ledger.counts(), (1,0)); // real intent commit; no operation
        drop(ledger);
        let mut ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        let mut duplicate = SyntheticSlot::new(id(12), FixedSyntheticTask::CountRedFox);
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 0);
        assert_eq!(ledger.counts(), (1,0));
    }

    #[test]
    fn actual_sqlite_read_only_audit_failure_after_compute_withholds_and_intent_blocks_rerun() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut one = SyntheticSlot::new(id(6), FixedSyntheticTask::CountRedFox);
        assert_eq!(one.run(&mut ledger, &executions, FixtureFault::ReadOnlyBeforeAudit), Err(Refusal::AuditRefused));
        let setting: i64 = ledger.conn.query_row("PRAGMA query_only", [], |r| r.get(0)).unwrap();
        assert_eq!(setting, 1); // genuine SQLite refusing write, not fake audit return
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,0));
        drop(ledger);
        let mut ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        let mut duplicate = SyntheticSlot::new(id(6), FixedSyntheticTask::CountRedFox);
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,0));
    }

    #[test]
    fn actual_sqlite_abort_trigger_refuses_audit_insert_after_compute_and_rolls_back() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        // Fixed test-only fault, not an accepted schema/production query.
        // Trigger fires at actual audit INSERT; preceding intent already
        // committed, actual calculation is not repaired/retried.
        ledger.conn.execute_batch("CREATE TRIGGER qa_refuse_audit BEFORE INSERT ON operation_audit BEGIN SELECT RAISE(ABORT,'fixed synthetic audit fault'); END;").unwrap();
        let mut slot = SyntheticSlot::new(id(13), FixedSyntheticTask::SlugDigit);
        assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::AuditRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,0));
        // Only this test's own fixed injection is removed before strict
        // reopen. Unknown schema otherwise refuses, never repaired by run.
        ledger.conn.execute_batch("DROP TRIGGER qa_refuse_audit;").unwrap();
        drop(ledger);
        let mut ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        let mut duplicate = SyntheticSlot::new(id(13), FixedSyntheticTask::SlugDigit);
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,0));
    }

    #[test]
    fn actual_commit_followed_by_withheld_observation_cannot_reconstruct_result_or_rerun() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut slot = SyntheticSlot::new(id(7), FixedSyntheticTask::SlugSummerCup);
        assert_eq!(slot.run(&mut ledger, &executions, FixtureFault::WithholdAfterActualCommit), Err(Refusal::AcknowledgementWithheld));
        assert_eq!(ledger.counts(), (1,1)); // actual audit committed; no observed data returned
        drop(ledger);
        let mut ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        let mut duplicate = SyntheticSlot::new(id(7), FixedSyntheticTask::SlugSummerCup);
        assert_eq!(duplicate.run(&mut ledger, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(ledger.counts(), (1,1));
    }

    #[test]
    fn independent_database_same_id_and_tool_cannot_ack_another_ledger_execution() {
        let mut left_location = FixtureLocation::new().unwrap();
        let mut right_location = FixtureLocation::new().unwrap();
        let mut left = Ledger::create(&mut left_location, ENABLED).unwrap();
        let mut right = Ledger::create(&mut right_location, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let task = FixedSyntheticTask::CountRedFox;
        let left_intent = left.claim_intent(id(14), task).unwrap();
        let right_intent = right.claim_intent(id(14), task).unwrap();
        let left_executed = left_intent.compute_once(&executions).unwrap();
        // Same opaque synthetic ID and tool actually exist in both DBs,
        // but only the original exact connection can acknowledge its own
        // actual executed record. Rejected execution data is consumed.
        assert_eq!(right.ack_completion(left_executed), Err(Refusal::AuditRefused));
        drop(right_intent); // no calculation for right
        assert_eq!(left.counts(), (1,0));
        assert_eq!(right.counts(), (1,0));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        let mut left_duplicate = SyntheticSlot::new(id(14), task);
        let mut right_duplicate = SyntheticSlot::new(id(14), task);
        assert_eq!(left_duplicate.run(&mut left, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(right_duplicate.run(&mut right, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(left.counts(), (1,0));
        assert_eq!(right.counts(), (1,0));
    }

    #[test]
    fn same_database_reopened_connection_cannot_ack_original_executed_intent() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut original = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let task = FixedSyntheticTask::SlugDigit;
        let intent = original.claim_intent(id(15), task).unwrap();
        let executed = intent.compute_once(&executions).unwrap();
        assert_eq!(original.counts(), (1,0));
        drop(original);
        let mut reopened = Ledger::reopen(&where_, ENABLED).unwrap();
        assert_eq!(reopened.counts(), (1,0)); // matching actual persistent row
        assert_eq!(reopened.ack_completion(executed), Err(Refusal::AuditRefused));
        let mut duplicate = SyntheticSlot::new(id(15), task);
        assert_eq!(duplicate.run(&mut reopened, &executions, NO_FAULT), Err(Refusal::PersistentIntentRefused));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        assert_eq!(reopened.counts(), (1,0));
    }

    #[test]
    fn actual_independent_sqlite_writer_race_duplicate_id_only_one_compute_and_ack() {
        let mut where_ = FixtureLocation::new().unwrap();
        drop(Ledger::create(&mut where_, ENABLED).unwrap());
        let left = Ledger::reopen(&where_, ENABLED).unwrap();
        let right = Ledger::reopen(&where_, ENABLED).unwrap();
        let barrier = Arc::new(Barrier::new(3));
        let executions = Arc::new(AtomicUsize::new(0));
        let spawn = |mut ledger: Ledger, task| { let (barrier, executions) = (Arc::clone(&barrier), Arc::clone(&executions));
            thread::spawn(move || { let mut slot = SyntheticSlot::new(id(8), task); barrier.wait(); slot.run(&mut ledger, &executions, NO_FAULT) }) };
        let a = spawn(left, FixedSyntheticTask::CountRedFox);
        let b = spawn(right, FixedSyntheticTask::SlugDigit);
        barrier.wait();
        let a = a.join().unwrap(); let b = b.join().unwrap();
        assert_ne!(a.is_ok(), b.is_ok());
        if a.is_err() { assert_eq!(a, Err(Refusal::PersistentIntentRefused)); assert_eq!(b, Ok(FixtureData::Slug("2".into()))); }
        else { assert_eq!(a, Ok(FixtureData::Count(2))); assert_eq!(b, Err(Refusal::PersistentIntentRefused)); }
        assert_eq!(executions.load(Ordering::SeqCst), 1);
        let ledger = Ledger::reopen(&where_, ENABLED).unwrap();
        assert_eq!(ledger.counts(), (1,1));
    }

    #[test]
    fn actual_sqlite_append_only_triggers_unique_and_foreign_descriptor_refuse() {
        let mut where_ = FixtureLocation::new().unwrap();
        let mut ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        let executions = AtomicUsize::new(0);
        let mut slot = SyntheticSlot::new(id(9), FixedSyntheticTask::CountRedFox);
        assert_eq!(slot.run(&mut ledger, &executions, NO_FAULT), Ok(FixtureData::Count(2)));
        let key = id(9);
        // Fixed synthetic negative SQL only; there is no query API.
        for sql in ["UPDATE operation_intents SET tool=2 WHERE id=?1", "DELETE FROM operation_intents WHERE id=?1", "UPDATE operation_audit SET result_kind=2 WHERE id=?1", "DELETE FROM operation_audit WHERE id=?1", "INSERT OR REPLACE INTO operation_intents(id,tool) VALUES (?1,2)", "INSERT OR REPLACE INTO operation_audit(id,tool,result_kind) VALUES (?1,1,1)", "INSERT INTO operation_audit(id,tool,result_kind) VALUES (?1,1,1)"] {
            assert!(ledger.conn.execute(sql, params![&key.0[..]]).is_err(), "must refuse fixed mutation: {sql}");
        }
        let another = id(10);
        // Actual intent committed, no calculation, drop private fixture
        // association. Wrong tool completion can't substitute via FK.
        let claim = ledger.claim_intent(another, FixedSyntheticTask::CountRedFox).unwrap(); drop(claim);
        assert!(ledger.conn.execute("INSERT INTO operation_audit(id,tool,result_kind) VALUES (?1,2,2)", params![&another.0[..]]).is_err());
        assert!(ledger.conn.execute("INSERT INTO operation_audit(id,tool,result_kind) VALUES (?1,1,2)", params![&another.0[..]]).is_err());
        assert_eq!(ledger.counts(), (2,1));
        assert_eq!(executions.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn unknown_schema_refuses_reopen_without_adopting_or_reinitializing() {
        let mut where_ = FixtureLocation::new().unwrap();
        let ledger = Ledger::create(&mut where_, ENABLED).unwrap();
        ledger.conn.execute_batch("CREATE TABLE unexpected (id INTEGER) STRICT;").unwrap();
        drop(ledger);
        assert!(matches!(Ledger::reopen(&where_, ENABLED), Err(Refusal::UnknownSchema)));
        // Refusal doesn't repair/delete the original file.
        assert!(where_.verify_file().is_ok());
    }

    #[test]
    fn swapped_symlink_leaf_inside_private_synthetic_fixture_is_refused() {
        let mut original = FixtureLocation::new().unwrap();
        let mut other = FixtureLocation::new().unwrap();
        drop(Ledger::create(&mut original, ENABLED).unwrap());
        drop(Ledger::create(&mut other, ENABLED).unwrap());
        let target_before = fs::read(&other.path).unwrap();
        fs::remove_file(&original.path).unwrap();
        std::os::unix::fs::symlink(&other.path, &original.path).unwrap(); // benign private synthetic target only
        assert!(matches!(Ledger::reopen(&original, ENABLED), Err(Refusal::Path)));
        assert_eq!(fs::read(&other.path).unwrap(), target_before);
        assert_eq!(Ledger::reopen(&other, ENABLED).unwrap().counts(), (0,0));
    }
}
