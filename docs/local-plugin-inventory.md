# Local plugin manifest inventory

**Plugins → Choose manifest** opens a single-file picker. Choose a UTF-8 JSON file of up to 64 KiB. Review the three fields, then choose **Save metadata** or **Discard preview**.

```json
{"name":"Research Notes","version":"1.0.0","description":"Organizes notes."}
```

The inventory stores only the name, semantic version, and single-line description in this app profile. Extra fields are ignored. No source file, path or file handle is retained, and a provider never receives these entries. You may keep up to 50 entries. To replace a saved name/version, remove its metadata first. Removing metadata does not modify the original file.

This is not an installer or a trust review. The app does not load plugin code, follow links, grant permissions, add tools to agents, or connect to any marketplace.
