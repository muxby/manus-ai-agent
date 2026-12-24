# Local session organization

Use **Search sessions** in the sidebar to find matching title or tag words; every search term must occur in title/tag metadata. The sidebar does not search note bodies or chat contents. Favorite, status and actual saved tag filters combine; selecting several tag chips requires all exact tags, independently of text search. Clear filters resets these choices. Sessions are grouped by local calendar day, with anomalous dates separated.

Open a session's options to **Rename** it. A title is a nonempty, single-line Unicode label up to 120 UTF-8 bytes; control and misleading directional formatting characters are rejected. Rename updates the saved local session label and that exact session's existing search-index title without modifying its messages, status, timestamp, tags, files or notes. The workspace header follows the selected local session label; a legacy database row from another session is not displayed.

**New empty copy** creates and opens a new session with the original title plus an empty-copy suffix and a separate copy of its tags. It does not duplicate messages, tasks, tool history, approvals, notes, file selections or favorites. These local organization actions never contact a model or ingest data into model memory.
