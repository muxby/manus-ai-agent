# Reading a selected workspace

In the composer, select **Choose workspace folder** and pick a small folder containing the files you want the agent to use. Ask, for example, “Read notes.txt in the selected workspace and tell me its first sentence.” The prompt identifies the actual provider, model, and endpoint that would receive the text. Approve the read only if you want that recipient to receive it. Remembered approvals are tied to that exact destination; switching from a local model to a cloud provider or changing the endpoint requires a new approval. Tool results can appear in the session transcript; disconnecting a folder does not delete already-shared results.

The normal agent can list eligible **relative** file names with `Workspace.listFiles` and read text with `Workspace.readText`. The folder picker supplies read-only File objects; no operating-system path is constructed or passed to a shell. It is a selection, not a disk index or a live file watcher. Choose the folder again to refresh the selection after files change.

- Only one selected workspace at a time, tied to one conversation. Disconnect, replacing the folder, or reloading the app revokes the grant. File bytes and File objects are not persisted by the workspace selector.
- At most 4,096 input files, 512 eligible text files, 64 KiB per file. Lists paginate at 25 names and reads at 4,096 characters. Binary or non-UTF-8 files are not supported.
- Hidden entries, common credential names, dependency/build directories and unrecognized extensions are excluded. This is **not** a secret scanner. Select only material appropriate for your model.
- A remembered read approval covers that file for that selection only. The tool registry checks for dismissal, cancellation and a changed selection before using it.
- The input workspace folder is read-only and does not grant system-wide access. The separate **Choose output folder** control in the desktop app can create new `.txt` files up to 4 KiB only after an exact in-app preview and native confirmation. It never overwrites, modifies, or deletes an existing file. The browser cannot create files.
- Legacy disk, command, browser-control and plugin APIs are not included in the default agent's tool set.
- Requires a browser/WebView supporting the directory-upload control. Physical Windows WebView behavior has not yet been verified.
