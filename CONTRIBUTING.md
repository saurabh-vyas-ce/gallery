# Contributing to Gallery

Thank you for considering contributing to **Gallery**!

---

## Development Setup

1. **Fork & Clone**
   ```bash
   git clone https://github.com/saurabh-vyas-ce/gallery.git
   cd gallery
   ```
2. **Install Dependencies**
   - Requires **Node.js 20+** and **npm**.
   ```bash
   npm ci
   ```
3. **Run in Development**
   ```bash
   npm run dev
   ```

---

## Verification Checklist Before Opening a PR

Please ensure all checks pass locally with zero warnings or skipped tests:

```bash
# 1. Strict TypeScript check
npx tsc --noEmit

# 2. Full Vitest suite
npm test

# 3. Production build (renderer + main + preload)
npm run build
```

---

## Pull Request Guidelines

- Keep changes focused and modular; preserve existing comments/docstrings unless modifying that behavior.
- Add or update unit/UI tests in `tests/` for bug fixes and new capabilities.
- Never commit local test databases (`*.db`, `*.sqlite`), build artifacts (`dist/`, `dist-electron/`, `release/`), or personal paths/credentials.
- Follow the [Code of Conduct](CODE_OF_CONDUCT.md) in all discussions and reviews.
