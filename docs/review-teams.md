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
helper counts, not total model calls: every successful reviewed task also has
a final synthesis call. Ordinary tasks incur no review calls.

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

Cancellation applies to the primary, active review, and synthesis. Reviewers
cannot read additional files, run commands, call tools, or create more agents.

For a text-only task, begin with `/text` or add a separate sentence such as
“No tools.” Only the task text goes to the chosen model; workspace context,
attachments, and tool access are excluded. A text-only request can still use
one or more text reviewers (for example `/text /review`).
