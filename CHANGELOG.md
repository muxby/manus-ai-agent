


# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.0] - 2026-04-27

### Added

**Agent Core**
- LLM Provider integrations (OpenAI, Anthropic)
- ReAct Agent execution loop with streaming support
- Local vector database (LanceDB) for long-term memory retrieval
- Sandboxed tool execution environment (Network, FileSystem, Shell)

**User Interface**
- Frameless, fluid desktop window using Tailwind CSS and Framer Motion
- Interactive execution graph (React Flow)
- Message Feed with thought generation details
- Full-bleed Onboarding wizard
- Keyboard Shortcuts & Command Palette
- Immutable Audit Log viewer

**Distributions**
- Auto-updating via Tauri updater
- Sentry Crash Reporting Integration
- Universal macOS DMG, Windows MSI, Linux AppImage

**Security**
- Strict network domain allowlist
- Filesystem jailing with permitted roots
- Feature flag system for gating experimental features

