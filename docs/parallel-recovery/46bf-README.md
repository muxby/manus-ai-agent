# Exact 46bf source delta archive — review/recovery only

This is an additive **source-only recovery archive** based on the already archived exact 22a source. It is not the runnable integration branch, a product activation, a CI/merge window, or a release. The archive branch's own Git tree is **not** the recovered target. Do not apply this patch to main, automatically enable native features, or treat the archive as merge-ready. Existing `README.md` and `22a-source.patch.part01`–`part08` remain byte-identical.

## Exact source identity

- Expected base source tree **`c2002d5fc5381a2c18cc16354a031f782184c35a`** (recovered source commit `bc4204e33623b04683aef108d6f0279615503780`, matching original local 22a candidate `22a4506db2725031a68f6833f2a4233533f1025f`). Restore the old 22a archive using the existing README if this exact tree is unavailable; the original base main tree is `49ef6d9640bd7d071a18956b187580d23ffcd625`, old full patch SHA-256 `c789de3a586f17316d4675c1d3ff3d58e816dad077e6d6f2b49c5e53f04d00ca`.
- Exact target local source commit **`46bf07456fae5fa51071bc17922ed982e6921835`**, target source tree **`f60af146217a85c3cf5b976737f156ad06174a99`**. A reconstructed commit may have a different commit ID; the tree must match exactly. Delta = 54 paths (19 added, 35 modified), 2,257 inserted and 191 deleted lines, 362,737 bytes, strict UTF-8 full-index text patch SHA-256 **`918d8c0a03ef592884f529a499e83a8e0237d81d4775a12dffea35d476c2fbf8`**. `46bf-manifest.json` lists exact source path/old/new Git blob IDs and ordered part checksums.

To recover in a separate clean disposable checkout of the exact 22a base, verify `git write-tree` (or `git rev-parse HEAD^{tree}`) is `c2002d5fc5381a2c18cc16354a031f782184c35a`, not old main or archival branch. Concatenate only these 46bf parts in numeric order, verify every part and full patch SHA-256 before applying; verify resulting `git write-tree` equals `f60af146217a85c3cf5b976737f156ad06174a99`. Use an alternate index for no worktree mutation (set `GIT_INDEX_FILE` to a fresh nonexistent file; `git read-tree c2002d5fc5381a2c18cc16354a031f782184c35a`, `git apply --cached --binary <verified-patch>`, `git write-tree`), or `git apply --index` only in a dedicated recovery checkout, never main. Do not build/merge/activate simply because hashes match. The complete patch is split only on whole file-diff boundaries, not altered or regenerated.

| Part | Bytes | File diffs | SHA-256 | Git blob |
|---|---:|---:|---|---|
| `46bf-source.patch.part01` | 89701 | 15 | `f33ed885d9066db4af04a9134397cad920560e63400f1800da6f0b834e39c607` | `9116e727912db8053e1dce64ff359c3542500b48` |
| `46bf-source.patch.part02` | 84628 | 14 | `8b78e0946d00e31c430e3019326a1182bee5dd570855e3bd20db260219e5a8cf` | `9d5ccc5d2e522edacd8751fa9c13e5d310b2d20b` |
| `46bf-source.patch.part03` | 90319 | 14 | `a05a5ccce295e81bf4de020d26f83e0b123d05e2150b0db346c398a25d0d72cd` | `2f06295b3b5e63c4852f9f25efb2ea5b2c5bb575` |
| `46bf-source.patch.part04` | 98089 | 11 | `14a6a42fb0b50af0332c832d45a08ab04d1db898c33cfe2520b0d234f9c48edc` | `edadedb3884d200f2293832390676ec4a66cc36c` |

## Honest QA state at archive preparation

Exact source had lint/build pass, both actual local Qwen acceptance checks pass, 41 socket checks pass, and 98/100 added browser cases pass with 2 guarded live-only skips. **Full extended units NONPASS: 2,231/2,232; the unchanged protected voice case did not pass.** The original unchanged 446-case browser gate was still pending at this archive preparation; do not infer its result from prior 22a or current added feature tests. A source recovery snapshot protects these exact bytes; it is not approval to merge, ship, alter protected functionality or claim a complete integrated product. Actual supported native user consent, owned physical model lifecycle/durable store and autonomous independent-team execution remain separate held prerequisites. No raw logs, credentials, model assets, binary release, private file IDs or native/CI activation in this archive.
