# Security, Privacy & Local-First Architecture

Your desktop companion is engineered around a strict **Local-First, Zero-Snooping** architecture. Because it lives directly on your desktop as a ~6 MB native Tauri v2 (Rust) binary, transparency about what it can and cannot touch is non-negotiable.

## 1. Zero Background Snooping
- **No Screen Recording or Screenshots:** The pet never captures, records, or uploads images of your display. When you explicitly click **Read Screen / ATS Check**, Rust reads plain text via native OS accessibility APIs (`UIAutomation` / `AXUIElement`) or your active clipboard—and only when you trigger it.
- **No Keylogging:** Keyboard hooks are never used to record what you type. Even when you press the global `Alt+Space` shortcut, only the summon hotkey is registered with the OS.
- **Zero Telemetry or Tracking:** No analytics SDKs, ad trackers, or background usage beacons run inside the binary.

## 2. True Offline Execution (Zero-Token Rust Core)
Over 80% of the pet's capabilities run **100% offline** in compiled Rust on your CPU, requiring zero internet connection and zero LLM tokens:
- **File & Content Search (`find`, `grep`):** Parallel local traversal scoped strictly to `~/Desktop`, `~/Downloads`, and `~/Documents`.
- **Panic Clean:** Organizes loose files into dated folders with a full manifest log and **1-click Undo**—nothing is ever permanently deleted.
- **Utilities:** Image compression, screen pixel eyedropper, clipboard tracking-link stripper, Coffee Mode (sleep prevention), quick notes, and extractive 3-bullet page TL;DRs.

## 3. Click-Through Overlay Safety
- **Zero Window Borders:** Rendered on a hardware-accelerated transparent layer where only the 64×64 pixel sprite and active Command Pill receive pointer events.
- **99% Untouched Screen:** Using Tauri's `set_ignore_cursor_events`, all clicks outside the pet pass directly through to your underlying apps, browser, and games.

## 4. Credential & API Key Isolation
- **No Embedded Master Keys:** The compiled binary contains zero hardcoded LLM provider keys.
- **Pro Pass:** Authenticates via an encrypted Lemon Squeezy license token against a stateless proxy that discards prompts immediately after streaming the response.
- **BYOK (Bring Your Own Key):** Optional personal API keys are stored strictly on your local machine and sent directly from your device to Google AI Studio or OpenRouter.
