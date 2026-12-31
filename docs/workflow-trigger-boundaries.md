# Workflow reminders and local event boundaries

## One-time reminders

From the chat composer's **Workflow reminders**, choose a saved preset and a local time within 31 days. **Review reminder settings** is a preview. Only **Enable this reminder** stores the reminder. At most eight are stored; each contains the name, exact diagram fingerprint, creation/due instants and a random ID. No input, final result, provider, credential, workflow grant, or task is stored.

An upcoming reminder becomes due when the app is open, or is shown as missed/due the next time it opens. Nothing runs when the app is closed, resumed or reaches the appointed time. **Choose due preset for review** rechecks the fingerprint and opens the standard empty-input form. The user must still enter text, prepare, send and approve the task. A changed/deleted preset cannot silently replace the selected one. **Remove reminder** revokes an upcoming or due reminder, including across app restarts. You can still inspect or remove a reminder with a draft present or a different provider selected. Only preparing the due preset requires an empty composer and local Ollama. A draft or readiness change while its fingerprint is being checked cancels the selection; it cannot replace your text. These are not push notifications or unattended scheduled jobs.

Reminder edits in current-version app windows use an exclusive same-origin Web Lock. The exact displayed reminder snapshot is compared again while holding that lock. A busy window or stale confirmation/removal is rejected; refresh and deliberately click again. Nothing waits in a hidden edit queue, and a closed, retired or too-old control cannot commit. Existing v1 reminder data stays readable without migration. If the runtime lacks Web Locks (including some native webviews), reminder edits are disabled rather than using an unsafe cross-window fallback; the existing inert metadata is not overwritten. Close older app versions before editing: this protection only serializes upgraded windows that cooperate on the same lock. Direct storage edits, different browser profiles and legacy windows do not participate.

## Webhook status

No HTTP listener or webhook command is built, registered or automatically started by this workflow-only branch. The separately held native adapter and native consent/lifetime integration are outside this snapshot. Receiving external events is not a user-facing feature here.
