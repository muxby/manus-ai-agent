


# Code Signing & Packaging Setup

This document outlines the setup required to distribute Manus across macOS, Windows, and Linux.

## Apple macOS

To distribute Manus on macOS without triggering Gatekeeper warnings, the app must be code-signed and notarized.

1. **Certificates**: Ensure you obtain a "Developer ID Application" certificate from the Apple Developer portal.
2. **Secrets for GitHub Actions**:
   - `APPLE_CERTIFICATE`: Base64 encoded `.p12` certificate.
   - `APPLE_CERTIFICATE_PASSWORD`: Password for the `.p12` file.
   - `APPLE_SIGNING_IDENTITY`: The exact name of the certificate identity (e.g., "Developer ID Application: Company Name (TeamID)").
   - `APPLE_ID`: Your Apple Developer email.
   - `APPLE_PASSWORD`: App-specific password for notarization.
   - `APPLE_TEAM_ID`: Your 10-character team ID.
3. **Current CI packaging**: The hosted Apple Silicon job archives `Manus.app` in `Manus-macos-arm64.zip`. It is an ARM64 build with macOS 11.0 as the declared minimum; package verification checks the Mach-O deployment target and bundle metadata. That check does not prove application launch on macOS 11, Intel compatibility, Developer ID signing, or notarization. A signed and notarized universal `.dmg` is a separate future distribution target.

## Windows

Windows requires Authenticode code signing.

1. **Certificates**: Obtain an EV or Standard Code Signing Certificate (PFX file).
2. **Secrets for GitHub Actions**:
   - `WINDOWS_CERTIFICATE`: Base64 encoded `.pfx` certificate.
   - `WINDOWS_CERTIFICATE_PASSWORD`: Password for the `.pfx` file.
3. **Packaging**: We use the WiX toolset via Tauri to generate an `.msi` and a `.exe` setup. WiX supports a custom UI where we show feature selection and the Manus logo. Change `tauri.conf.json > bundle > windows > wix > template` to customize the installation dialogs.

## Linux

Linux distribution packages (.deb, AppImage) do not use a centralized code signing infrastructure like macOS/Windows, but we can sign them via GPG to provide verifyable downloads.

1. **Packaging**:
   - **AppImage**: Portable, single-file executable. Easy for most users.
   - **.deb**: Integrates closely with Debian/Ubuntu systems. Tauri automatically generates the desktop entry (`/usr/share/applications/manus.desktop`) ensuring the Manus app appears in GNOME/KDE application launchers.
2. **GPG Signing**: We generate a GPG key pair to sign artifacts. Publish the public key on our website.

## Tauri Auto-Updater

The Updater allows over-the-air updates.

1. Generate keys: `tauri signer generate -w updater/manus.key`
2. Add the public key to `tauri.conf.json` -> `plugins.updater.pubkey`
3. Configure the endpoints: `["https://releases.manus.im/update/{{target}}/{{arch}}/{{current_version}}"]`
4. Store the private key and password inside environment secrets `TAURI_PRIVATE_KEY` and `TAURI_KEY_PASSWORD`. Tauri GitHub actions automatically uses these to sign the artifacts.

