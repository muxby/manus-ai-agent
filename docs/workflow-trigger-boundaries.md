# Workflow reminders and local event boundaries

## One-time reminders

From the chat composer's **Workflow reminders**, choose a saved preset and a local time within 31 days. **Review reminder settings** is a preview. Only **Enable this reminder** stores the reminder. At most eight are stored; each contains the name, exact diagram fingerprint, creation/due instants and a random ID. No input, final result, provider, credential, workflow grant, or task is stored.

An upcoming reminder becomes due when the app is open, or is shown as missed/due the next time it opens. Nothing runs when the app is closed, resumed or reaches the appointed time. **Choose due preset for review** rechecks the fingerprint and opens the standard empty-input form. The user must still enter text, prepare, send and approve the task. A changed/deleted preset cannot silently replace the selected one. **Remove reminder** revokes an upcoming or due reminder, including across app restarts. These are not push notifications or unattended scheduled jobs.

## Webhook status

No HTTP listener or webhook command is built, registered or automatically started by this workflow-only branch. The separately held native adapter and native consent/lifetime integration are outside this snapshot. Receiving external events is not a user-facing feature here.
