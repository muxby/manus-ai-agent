# Assigned workers: renderer integration contract

The coordination pane distinguishes **assigned workers** from ordinary read-only reviewers. The assigned list is empty until a genuine selected composer root has a reviewed plan in a bound team run. It does not reconstruct workers from chat text, transcripts, audit logs or names in the review graph. A visible row never includes the submitted literal or the tool result.

The first candidate handles one local word-count or slug helper. For instance, a history-isolated normal Auto/Review composer message can contain `Count the words in "red fox".` The explicit `/review Use Utility.slugify with arguments: {"text":"Sun & Sea"}` form is also recognized. Recognizing the literal does not call a provider or run a tool.

**This standalone branch does not activate the candidate in default chat.** The actual runner must have a native accepted root/child owner, exclusive generation admission, and a way to observe termination of that exact provider job. A network response, abort signal or click alone is not that observation. Registry and private-selection observers must be installed; absence refuses the attempted root. A claimed scalar or a copied permission receipt cannot become a tool observation.

Once those pieces are composed, the runner can call `createVisibleHeldTeamRun` with its exact live selected root, lifetime and actual adapters. Each child proposes the fixed utility, requests one-use approval for the exact arguments, then receives only the verified registry observation in a separate answer turn. The renderer projection says **Request stop**: this cancels the child's local work but does not claim the provider has terminated. Dispose the run and its root on cleanup.

## Checking the components

- The `genuine-team-*`, `owned-run-stop` and `composer-brief` unit tests cover selection, scoped state, receipt validation, denial and retirement. Synthetic model callbacks test the contract, not model execution.
- `tests/e2e/genuine-team-dashboard.spec.ts` checks the ordinary workspace's empty assigned list.
- `tests/held-composition/assigned-workers-panel.spec.ts` requires the real shared permission, registry and UI integration. With that app running locally, set `MANUS_TEST_BASE_URL` to its loopback URL and run `npx playwright test -c tests/held-composition --workers=1`. This fixture exercises actual browser clicks and the registry. Its native root and model are synthetic, so even a pass is not a live-provider or default-chat certification.
