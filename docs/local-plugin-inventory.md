# Local plugin manifest inventory

**Plugins → Choose manifest** opens a single-file picker. Choose a UTF-8 JSON file of up to 64 KiB. Review the three fields, then choose **Save metadata** or **Discard preview**.

Only one selected-manifest read may be outstanding at a time. **Cancel read** discards the unsaved review locally; it does not modify the file or save metadata. The host may still finish the bounded file read, so choosing another file stays disabled until that read settles. Other inventory actions are available after cancellation. Leaving Plugin Manager, changing the current session, or hiding the document retires the exact file choice/read and unsaved preview; a late result cannot return into a reopened review. A fresh **Choose manifest** always opens a new single-file picker. If a host never finishes its old file read, close and reopen Manus before choosing another file. Existing saved metadata remains unchanged.

```json
{"name":"Research Notes","version":"1.0.0","description":"Organizes notes."}
```

The inventory stores only the name, semantic version, and single-line description in this app profile. Extra fields are ignored. No source file, path or file handle is retained, and a provider never receives these entries. You may keep up to 50 entries. To replace a saved name/version, remove its metadata first. Removing metadata does not modify the original file. Choose **Refresh saved manifests** to retry reading the saved inventory after a local storage error or stale edit without reopening the app; this does not change any records.

This descriptive inventory is not an installer or a trust review. It does not load plugin code, follow links, grant permissions, or register tools with agents. The separate [temporary and installed local data-only recipes](integrations/selected-tools.md#installed-local-data-only-recipes) can run only their fixed reviewed text operations after fresh per-visit enable and per-run consent; a selected recipe task is not a permanent tool grant. Manus does not load native or JavaScript extensions or connect to a marketplace.

## Back up and merge metadata

Choose **Transfer inventory** in Saved manifests. **Export inventory JSON** previews a version 1 backup containing only the three visible fields of each saved reference. Select the text to copy it or request a download; check your downloads to confirm the file was actually saved. Review visible descriptions before sharing.

To import, choose **Import inventory JSON**, then select the backup file (UTF-8 JSON, at most 128 KiB). The app validates the format, every metadata field, the 50-entry cap and duplicates before showing an exact unsaved preview. **Add new metadata** adds only the displayed new entries; already identical metadata is skipped. Conflicting name/version records reject the entire merge. A storage change invalidates the preview, and a failed write changes no entries. Discard the preview or close the dialog without saving to cancel. Neither the backup nor any original manifest is modified. No plugin code, source paths, grants, configuration, or executable entry points are imported, and the model receives no inventory data.

A saved manifest must still be the exact visible name, version and description from the current unsaved review when the local storage write begins. If the review changes while saved inventory is being read or the write is being prepared, choose the file again; no retired review is saved. This is an in-app ownership check, not an inter-window storage transaction.
