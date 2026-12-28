# Task-sized review teams

Submit a task normally. Most tasks run in the primary agent alone. The Home
composer can also trigger a bounded review after the primary has a draft:

| Request or setting | Extra reviewers |
| --- | --- |
| Ordinary task in Auto, e.g. “Count the words in …” | 0 |
| “Review …”, “Critique …”, “Proofread …”, or Review mode | 1 |
| “Compare …”, “Contrast …”, or Research mode | 2 |

These are deterministic English routing rules, not a model guessing how many
workers to launch. For any language or task, begin the objective with
`/solo`, `/review`, or `/panel` to override automatic routing. These are
helper counts, not total model calls: post-answer reviews also have a final
synthesis call. Ordinary tasks incur no review calls.

Reviewers read a bounded excerpt of the objective and the primary answer in
independent conversations with the same provider/model. The second reviewer
looks for alternatives rather than copying the first. They run in sequence so
they also work with a single local inference slot. Their outputs are combined
in a final text-only pass; the transcript records each review and synthesis.
Only the primary can use the app's registered tools and its normal approval
flow. When it used a tool, its answer is preserved verbatim and any additional
review is labeled separately. A failed tool attempt skips review. A failed
review never fabricates a success; if synthesis is unavailable, the app
returns the primary answer instead.

## Review the input to a named local utility

For explicitly requested `Utility.wordCount` or `Utility.slugify`, begin with
`/review Use Utility.wordCount on ...` (or `/panel`) while using the checked
local Ollama model, without selecting an attachment or memory note. The
first helper suggests only the named utility's arguments before the primary
step. It sees the current objective and one schema, not earlier messages,
file contents or tool results. The local request asks for a generic closed
JSON object containing one text string, not a schema constrained to the exact
input value. This can help output formatting but does not guarantee model
agreement or bypass input validation. If the endpoint cannot use that format,
the task stops without a second provider or unstructured retry. The primary
produces its own proposal; the
application compares the validated arguments before showing the ordinary
one-time input approval. Agreement is not permission or proof the input is
correct: inspect it before allowing the tool. A missing or differently cased
utility name, malformed (including duplicate JSON keys) or disagreeing
proposal stops without execution; this handoff runs at most that single
approved utility. Clarify the task or use `/solo` to try again. The input
reviewer counts as the first helper. Only the second panel reviewer (if
requested) reviews the completed answer afterward. The objective must be no
longer than 2,048 UTF-16 code units. This does not enable tools for reviewers
or change automatic Review/Research routing.

For a complete literal request such as
`/review Use Utility.wordCount with {"text":"one two three"}`, the primary
and helper must agree on the exact arguments and you must still choose
**Allow once**. Manus displays the actual successful local result, explicitly
labeled as not model-generated (including a zero count or an empty slug).
It does not ask the model to copy the result. A panel may add a separately
labeled, unverified AI review; it cannot replace the observed answer.
Natural-language requests and requests with additional instructions keep
their ordinary reporting behavior.

The right workspace **Coordination** panel presents the current observed run's
primary and helper statuses. A roomy pane retains the coordination graph; a
narrow or short pane uses a single locally scrollable status roster so helper
cards do not overlap. The roster is read-only and can be focused for keyboard
scrolling. Both views use the same already-scoped live events; they do not
create workers, recover missed event history, infer results, or expose new
tool or model permissions.

Cancellation applies to the primary, active review, and synthesis. Reviewers
cannot read additional files, run commands, call tools, or create more agents.

For a text-only task, begin with `/text` or add a separate sentence such as
“No tools.” Only the task text goes to the chosen model; workspace context,
attachments, and tool access are excluded. A text-only request can still use
one or more text reviewers (for example `/text /review`).
