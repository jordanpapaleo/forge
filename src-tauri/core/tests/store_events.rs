use forge_core::events::ForgeEvent;
use forge_core::store::{NewFolder, NewWorkspace, Store};

fn chat_store() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("forge.db")).unwrap();
    let w = store
        .create_workspace(NewWorkspace {
            name: "w".into(),
            folders: vec![NewFolder {
                path: dir.path().to_path_buf(),
                read_only: false,
            }],
            model_override: None,
            dev_command: None,
            require_signed: false,
            notes: None,
        })
        .unwrap();
    let chat = store.create_chat(&w.id, "c").unwrap();
    (dir, store, chat.id)
}

fn text(t: &str) -> ForgeEvent {
    ForgeEvent::TextDone { text: t.into() }
}

#[test]
fn append_events_skips_deltas() {
    let (_d, store, chat) = chat_store();
    store
        .append_events(
            &chat,
            &[ForgeEvent::TextDelta { text: "par".into() }, text("full")],
        )
        .unwrap();
    let events = store.list_events(&chat, None).unwrap();
    assert_eq!(events.len(), 1);
    assert_eq!(events[0].event, text("full"));
}

#[test]
fn seq_is_monotonic_per_chat() {
    let (_d, store, chat) = chat_store();
    assert_eq!(
        store.append_events(&chat, &[text("a"), text("b")]).unwrap(),
        2
    );
    assert_eq!(store.append_events(&chat, &[text("c")]).unwrap(), 3);
    let seqs: Vec<u64> = store
        .list_events(&chat, None)
        .unwrap()
        .iter()
        .map(|e| e.seq)
        .collect();
    assert_eq!(seqs, vec![1, 2, 3]);
}

#[test]
fn list_events_after_seq() {
    let (_d, store, chat) = chat_store();
    store
        .append_events(&chat, &[text("a"), text("b"), text("c")])
        .unwrap();
    let later = store.list_events(&chat, Some(2)).unwrap();
    assert_eq!(later.len(), 1);
    assert_eq!(later[0].event, text("c"));
}

#[test]
fn schema_includes_chat_events_migration() {
    let (_d, store, _chat) = chat_store();
    assert!(store.schema_version().unwrap() >= 2);
}
