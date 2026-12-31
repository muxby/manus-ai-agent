# Exact source archive — review only (not a runnable integration branch)

This archive is a durable source-only recovery snapshot. It is not product activation, a CI/merge window, or a release. Do not apply it to main.

Base commit `29ee415be3427d57f9bd9b1c5dfcc2130559e805`, base tree `49ef6d9640bd7d071a18956b187580d23ffcd625`. Target recovered source tree `c2002d5fc5381a2c18cc16354a031f782184c35a` (original local candidate `22a4506db2725031a68f6833f2a4233533f1025f`). 107 changed paths (77 additions, 30 modifications); 894 target source blobs. Full-index patch SHA256 `c789de3a586f17316d4675c1d3ff3d58e816dad077e6d6f2b49c5e53f04d00ca`.

To recover: in a separate clean checkout of the exact base, concatenate the following parts in numeric order, verify the full patch hash, apply with `git apply --index`, and verify `git write-tree` returns the target tree. Do not treat the archival branch's own tree as the target.

| Part | Bytes | SHA256 | Git blob |
|---|---:|---|---|
| `22a-source.patch.part01` | 78926 | `25278e7d4dd79dc07e70eec52915da1eb3d0d0f84c7a5811d4682d3c2f6747fa` | `b4489edb7f17cd41cb88f44297f9fe6d4b57f2e1` |
| `22a-source.patch.part02` | 95950 | `3ddb384692ac40c998486335d6a5c1f06b6a59836ae3e13189828d9b519c82d0` | `a9812f742db04343684bd6cac92cb4a306897e7d` |
| `22a-source.patch.part03` | 99015 | `02eecb1eec97dd8d339aeed18da3ae86a8e0589a3720e8df5c0230160351b8fc` | `c958ce13732edad475305f80a4dbb8bc9ec5b1b1` |
| `22a-source.patch.part04` | 79403 | `ce3f69ba3cb9c59f9ba7ebbf70fbc57eb80794f912183f30d63e73510020164d` | `2d8e978fe0ec49244653496553e156329c0a69c1` |
| `22a-source.patch.part05` | 78673 | `4aa2c952a6d471cd65f56701aed3fc4c74c9aa737262371b8ba14063cae59a72` | `44fe5ecb552b247b559316bdfa769c217727c8c9` |
| `22a-source.patch.part06` | 90778 | `b4afcb58bcd641ce2190aa58f3813d13f748b9a48aa610a1ddc246ff29de0b25` | `02d37ea3c6c315bcddb0c3021f5c4568e68f1fef` |
| `22a-source.patch.part07` | 96657 | `b18029d32732b6c5c512acef5eee115412b33b1a03e6dbd6ec705b0f59ff6978` | `dc38cc38ec3660ecc182034dd876fb7a9914e9c2` |
| `22a-source.patch.part08` | 62273 | `b49d212c2daec781e6dd6e9ac3c7923d7c9504ac62fe9f0abda32b0b3dfb26a5` | `1118d221b7e4f7fc3b55c4db9c6a32cb4278301b` |

Previously observed on the exact target: Linux lint/build, 2,213/2,213 extended units, 445 ordinary Chromium passes (one existing guarded skip), 70 added Chromium passes (two guarded real-only skips), and two actual local Qwen acceptance scenarios. After workspace interruption, exact source was recovered and production build reproduced byte-for-byte; raw pre-interruption full QA logs not recovered. The newer candidate, native autonomous-team authority, installed-app acceptance and final integration remain incomplete. No credentials, logs, binaries, or model files in archive.
