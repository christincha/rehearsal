//! #147: a server started on a data folder stored before ingest masked credentials (#129)
//! masks its records once, before it serves: Sources counts them, and outside the raw
//! items in `blobs/` no file of the folder keeps the credential.
//!
//! The credential and every name here are invented.

mod support;

use std::fs;
use std::path::{Path, PathBuf};

use ingest::{Ingest, NoHooks};
use kernel::api::{Cursor, Page, Source, SourceError};
use kernel::nouns::{Event, EventId, SourceId};
use privacy::{Book, Marks, On, Rule};
use serde_json::Value;
use sources::files::envelope::{self, Body, Message, Origin, Recipients, Record, id_of};
use store::Db;
use support::{folder, get, start_with, t};

const SECRET: &str = "spool-of-string-fake";

/// One page of fixed events.
struct Fixed(SourceId, Vec<Event>);

impl Source for Fixed {
    fn read(&self, cursor: &Cursor) -> Result<Page, SourceError> {
        let events = if cursor.position.is_empty() {
            self.1.clone()
        } else {
            Vec::new()
        };
        Ok(Page {
            events,
            next: Cursor {
                source: self.0.clone(),
                position: "1".into(),
                watermark: t("2026-11-28T09:00:00Z"),
            },
        })
    }
}

/// Maya's chat line with the credential, as the reader hands it over.
fn line() -> Event {
    let record = Record {
        source_ts: t("2026-11-28T09:00:00Z"),
        account_id: "me@example.com".into(),
        native_id: "line 4".into(),
        edited_at: None,
        body: Body::Message(Message {
            thread_id: "kites".into(),
            sender_id: "maya@example.org".into(),
            recipients: Recipients {
                to: vec!["me@example.com".into()],
                cc: vec![],
            },
            subject: None,
            body_text: format!("Kite login password: {SECRET} (change it after Saturday)"),
            is_from_self: false,
            channel_id: None,
        }),
    };
    let mut e = envelope::envelope(
        record,
        0,
        &Origin {
            source: "chat".into(),
            fetched_at: t("2026-11-29T12:00:00Z"),
            raw_ref: String::new(),
        },
    );
    e.fields.remove("raw_ref");
    e
}

/// A data folder as a build before #129 left it: the chat line stored with its text and
/// content key as they came.
fn old_folder() -> PathBuf {
    let root = folder("stored-credentials");
    let db = Db::open(&root).unwrap();
    let chat = SourceId::new("chat");
    let at = t("2026-11-20T09:00:00Z");
    let book = Book::open(&db).unwrap();
    book.add(&chat, Marks::default(), at).unwrap();
    book.allow(&chat, &Rule::new(On::All, "")).unwrap();
    let ingest = Ingest::open(&db).unwrap();
    let item = line();
    let mut part = ingest
        .read(&chat, &Fixed(chat.clone(), vec![item.clone()]), at)
        .unwrap();
    let mut old = item;
    old.id = EventId::new(id_of(old.content_key.as_deref().unwrap()));
    part.staged[0].record = old;
    let batch = ingest.batch(vec![part]).unwrap();
    ingest
        .commit(&batch, &NoHooks, t("2026-11-29T12:00:00Z"))
        .unwrap();
    root
}

fn contains(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len()).any(|w| w == needle)
}

fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
            walk(&path, out);
        } else {
            out.push(path);
        }
    }
}

#[test]
fn a_server_started_on_an_old_folder_masks_its_records_before_it_serves() {
    let root = old_folder();
    let db_file = root.join(store::folder::DB_FILE);
    assert!(contains(&fs::read(&db_file).unwrap(), SECRET.as_bytes()));

    let running = start_with(
        &root,
        vec![server::screens::routes::<ingest::Unwired>()],
        vec![],
    );
    let file = running.info().clone();
    let (code, sources) = get(&file, "/view/sources");
    assert_eq!(code, 200, "{sources}");
    let view: Value = serde_json::from_str(&sources).unwrap();
    let row = view["panels"]["sources"]["data"]["rows"]
        .as_array()
        .unwrap()
        .iter()
        .find(|r| r["name"] == "chat")
        .unwrap_or_else(|| panic!("no chat row: {view}"))
        .clone();
    assert_eq!(row["records"], "1", "{row}");
    assert_eq!(row["recordsNote"], "1 with a credential masked", "{row}");
    running.stop();

    let mut files = Vec::new();
    walk(&root, &mut files);
    for path in files {
        let bytes = fs::read(&path).unwrap();
        assert!(
            !contains(&bytes, SECRET.as_bytes()),
            "{} keeps the credential",
            path.display()
        );
    }
}
