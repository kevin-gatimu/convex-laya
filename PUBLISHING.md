# Publishing

Publish from a clean, committed `main` checkout using an npm account authorized
to publish `convex-laya`. Use Node.js 24 (matching CI) and npm.

## Releasing a version

All changes—including version bumps—land on `main` via pull requests.

1. On a branch, bump the version without creating a git tag yet:

   ```sh
   npm version patch --no-git-tag-version
   npm version minor --no-git-tag-version
   npm version prerelease --preid alpha --no-git-tag-version
   ```

   Move notes from `## [Unreleased]` in `CHANGELOG.md` into the new version
   heading. If `src/component/schema.ts` or component functions changed, run
   `npm run build:codegen` and commit the generated files.

2. Open a pull request against `main` and merge once CI passes.

3. Release from an up-to-date, clean `main`:

   ```sh
   git switch main && git pull --ff-only
   npm run build:clean
   npm run typecheck && npm test && npm run lint && npm run lint:pkg && npm run test:package
   npm pack --dry-run
   npm login   # once per machine
   npm publish
   ```

   For prereleases (`0.1.0-alpha.x`), publish with `--tag alpha` so users opt in
   explicitly (`npm install convex-laya@alpha`).

4. **Automated GitHub Release & GitHub Packages
   (`.github/workflows/release.yml`):**

   Whenever a PR that bumps `package.json` merges to `main` (or when triggered
   manually via **Actions → Release → Run workflow**), GitHub Actions
   automatically:
   - Verifies `build`, `test`, `typecheck`, `lint`, and `lint:pkg`.
   - Creates the `v<version>` tag and GitHub Release using the matching
     `## [<version>]` section from `CHANGELOG.md`.
   - Publishes a `@kevin-gatimu/convex-laya` mirror to GitHub Packages so the
     repository's **Releases** and **Packages** sidebars stay up to date.

   _(If you ever need to create a release manually:)_

   ```sh
   git tag -a v<version> -m "v<version>"
   git push origin v<version>
   gh release create v<version> --verify-tag --notes-file <notes>
   ```

Before publishing, always inspect `npm pack --dry-run` to confirm no
`.env.local` or test files are included, and never bypass `prepublishOnly` with
`--ignore-scripts`.

## Package verification scripts

- `build:codegen`: runs `convex codegen --component-dir ./src/component` and
  compiles TypeScript to `dist/`.
- `build:clean`: removes `dist/` and `*.tsbuildinfo` cleanly, then rebuilds.
- `lint:pkg`: verifies `npm pkg fix` produces no manifest changes, packs a
  tarball, and runs `publint --strict` plus `attw --profile esm-only`.
- `test:package`: installs the packed tarball into a temporary consumer pinned
  to minimum supported peers (`convex@1.49.0`), compiles under both `NodeNext`
  and `Bundler` TypeScript settings, verifies server-only usage without `react`,
  and runs `laya.decide()` via `convex-test`.
- `prepublishOnly`: enforces `build`, `typecheck`, `test`, `lint`, and
  `lint:pkg` before every `npm publish`.
