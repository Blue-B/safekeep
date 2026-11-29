# Safekeep Privacy Policy

Last updated: 2026-11-29

Safekeep is a Chrome extension that saves your open tabs as sessions and restores them later. It has no Safekeep server and no Safekeep account. The developer does not receive, collect or sell any of your data.

## What Safekeep stores

- **Sessions**: the title, URL, window and pinned state of the tabs you save. Stored in Chrome extension local storage on your device.
- **Settings**: auto-save interval, language and similar options. Stored locally.
- **GitHub token and sync passphrase** (only if you turn on sync): stored in Chrome extension local storage on your device. The passphrase is never uploaded to GitHub and is not synced by Chrome.

## Optional GitHub Gist sync

If you enable sync, Safekeep sends your sessions to a private GitHub Gist owned by your own GitHub account, using the personal access token you provide. Sessions are encrypted in your browser with AES-GCM 256-bit before upload. The key is derived from your sync passphrase with PBKDF2-SHA-256. GitHub only sees encrypted data. The only network address Safekeep contacts is `https://api.github.com`, and only when sync is enabled.

## What Safekeep does not do

- No analytics, tracking, advertising or remote code.
- No data is shared with or sold to third parties.
- No browsing history is read except the tabs you ask Safekeep to save.

## Permissions

- `tabs`: read the tabs you save and reopen them when you restore.
- `storage`: keep sessions and settings on your device.
- `alarms`: run auto-save at the interval you choose.
- `https://api.github.com/*`: optional Gist sync.

## Deleting your data

Delete sessions in the extension, use "Delete All Data" in settings, or remove the extension. To delete synced data, delete the Gist from your GitHub account.

## Contact

Open an issue at https://github.com/Blue-B/safekeep/issues
