# Security Policy

## Supported Versions

Security fixes apply to the latest commit on the `main` branch and the most recent tagged release.

| Version | Supported |
| ------- | --------- |
| `main` / latest release | Yes |
| Older snapshots | No |

---

## Reporting a Vulnerability

**Please do not open public GitHub issues for security vulnerabilities.**

If you discover a security vulnerability—particularly involving:
- The embedded **Local Network (LAN) HTTP Share Server**, QR/PIN authentication, session cookies, or upload path sanitization
- UDP peer discovery & share-offer handling
- Electron `contextIsolation`, IPC validation, or custom protocol handlers (`media://`, `thumb://`, `face-crop://`, `map-tile://`)
- Local file actions or OS Trash handling

Please report it privately via **GitHub Security Advisories**:
- https://github.com/saurabh-vyas-ce/gallery/security/advisories/new

Include reproduction steps, affected version/commit, and potential impact. You will receive an acknowledgement as soon as possible, and we will coordinate disclosure once a fix is verified.
