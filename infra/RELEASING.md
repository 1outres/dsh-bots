# Releasing dsh-bots

A release is the two npm packages `@loutres/dsh-bot-core` and `@loutres/dsh-bots` of one version plus the base image that
`infra/release.env` names. GitHub Actions publishes the packages; the author builds and
uploads the image, which is too large for Actions (about 1.6 GiB).

Users add `@loutres/dsh-bots@<version>` to DSH, which brings `@loutres/dsh-bot-core@<version>` with it; the VM row builds the VM host with the
`host-setup.sh` it ships (a copy of `infra/vm/`, `infra/incus/objects.sh`, `infra/incus/exit-host.sh` and `release.env` made
by `pnpm build`) and imports the image `release.env` names into the VM host's project. Nothing
reads `main`: an Incus administrator takes `infra/incus/create-project.sh` from the source of
the tag `v<version>` of the plugin they pair with (the README's and the settings' command). So
`main` may name an unpublished version at any time.

## Flow

1. **Image** (only when it changes: `provision-base.sh`, the desktop connector's
   `debian-packages.txt` or apt source, the browser connector's MCP shrinkwrap, a new DSH,
   a new `engines.dsh` range: `manifest.txt` names it),
   on a VM host whose project declares its pool and network (`dsh-bots`; `PROJECT` names
   another), with `gh` signed in. Build that VM host with your own DSH's **Build on this
   machine**, or from the checkout with `sudo infra/vm/host-setup.sh all` (infra/vm/README.md,
   Usage). The scripts use the `incus` client, which needs root or the group `incus-admin`; the
   plugin adds nobody to it, so join it yourself (`sudo usermod -aG incus-admin "$USER"`, then log
   in again). `export-image.sh` writes `dist/` and `release.env` in the checkout and
   `publish-image.sh` uses your `gh` sign-in, so run them as yourself; `build-base-image.sh` and
   `check-vm.sh` write nothing there and also run as `sudo -E`:

   ```sh
   infra/vm/build-base-image.sh                 # ~25 min
   infra/vm/export-image.sh image-YYYYMMDD      # dist/image-YYYYMMDD/, sets IMAGE_TAG and IMAGE_MANIFEST_SHA256 in release.env
   infra/vm/publish-image.sh                    # uploads it as the release image-YYYYMMDD (never "latest") and checks it
   ```

   `publish-image.sh` checks every part's sha256 first; run it again if an upload breaks
   off (it finishes the draft). `infra/vm/check-image-release.sh` repeats the check at any time.
   Without an image change, keep `IMAGE_TAG` and `IMAGE_MANIFEST_SHA256` as they are.
   `export-image.sh` also writes them into `packages/dsh-bots/src/vm/host/image/release-env.ts`
   (a test keeps both equal). A DSH that should use the local build instead of the release's
   image turns off `manageImage` of `bot-vm`.
   **Exit image** (optional; the gateways of VPN exits, `docs/specs/bot-exit.md`): the same way with
   `--exit`. It sets `EXIT_IMAGE_TAG` and `EXIT_IMAGE_MANIFEST_SHA256`. While both are empty, the
   plugin uses the image an administrator built on the VM host. Export it again when `engines.dsh`
   changes.

   ```sh
   infra/vm/build-exit-image.sh
   infra/vm/export-image.sh --exit exit-image-YYYYMMDD
   infra/vm/publish-image.sh --exit
   ```

2. **Versions**: give every `packages/*/package.json` the new `version`, the peers on
   bot-core `workspace:^<version>`, `DSH_BOTS_VERSION` in `infra/release.env` and the
   `dsh plugin … add` lines in `README.md` the same value (for a new
   DSH also every `@deepseek-ai/dsh-*` dependency, `UPSTREAM_DSH_VERSION` and `DSH_VERSION`,
   the version the tree is checked against; when the supported versions change, every
   `engines.dsh` and the README's DeepSeek Harness range, which must hold that version;
   `test/release-env.test.ts` checks the README, `packages/dsh-bot-core/test/create-project-command.test.ts` its `create-project.sh` command). `pnpm build && pnpm typecheck && pnpm lint &&
   pnpm test`, then merge to `main`.
3. **Release notes**, in English, before tagging: they are what every dsh-bots Web UI shows
   once it runs the new version (bot-core reads the published `v<version>` releases after the
   version it last showed from the GitHub API and draws their bodies as Markdown; see
   `docs/specs/bot-onboarding.md` §5). Write them as a draft release of the coming tag:

   ```sh
   gh release create v<version> --draft --target main --title "dsh-bots <version>" --notes-file notes.md
   ```

   Write for the people using dsh-bots: what they can do now and what changed for them, as a
   short Markdown list (headings, lists, links, code; no HTML, which is shown as text). The
   Release workflow publishes this draft as it is. Without a draft it creates the release with
   a generated body (the install line and the changelog link), and that is what the Web UI
   shows. A body edited after publishing reaches only the installations that have not
   acknowledged that version yet; a release with an empty body is shown to nobody.
4. **Tag** a commit of `main`: `git tag v<version> && git push origin v<version>`.
5. **Actions** (`.github/workflows/release.yml`) then:
   - checks that the tag, `DSH_BOTS_VERSION` and every package's `version` are one version and
     that the tagged commit is on `main`;
   - runs CI (`ci.yml`: install with the lockfile, build, typecheck, lint, test, shellcheck, actionlint);
   - checks the image release `IMAGE_TAG`: published, `manifest.txt` with the sha256
     `IMAGE_MANIFEST_SHA256`, format 2, `dsh-build` `DSH_VERSION` and `dsh-range` equal to
     `packages/dsh-bots/package.json`'s `engines.dsh`, every part present;
   - packs every package and checks that no `workspace:` range is left and that `@loutres/*`
     dependencies are `<version>` (peers `^<version>`);
   - `pnpm -r publish --access public --provenance` in the environment `npm`, skipping versions
     npm already has and waiting until each is installable before its dependents;
   - publishes the author's draft release `v<version>` with its notes, or creates the release
     (marked latest either way; nothing is done if it is published already).

   Any failed check stops it before npm. If a run fails part-way, fix the cause outside the
   tag (npm, the image, a secret) and use **Re-run failed jobs**: published versions are
   skipped. A fix in the tree needs a new version: npm never takes the same version twice.
6. **Check**: `npm view @loutres/dsh-bots@<version> dependencies peerDependencies`; in a verification DSH,
   `dsh plugin --profile <profile> add @loutres/dsh-bots@<version>` (this one only: it brings bot-core), then dsh-bots settings → VM
   host → **Build on another machine** with a clean throw-away VM (nested KVM) as the VM host,
   through to the base image; and the README's `create-project.sh` command, which reads the
   new tag.

## A version npm is slow to serve

npm can take more than ten minutes to serve a version after it accepted the upload
(0.4.0's and 0.4.1's `@loutres/dsh-bot-connector-desktop`, then the largest package; since 0.6.0 its files are in `@loutres/dsh-bots`). The publish step waits
up to 30 minutes for each package; past that it fails, and the run's summary lists what npm
serves. Until npm serves it, a retry fails with `409 Cannot publish over previously staged
version`.

1. Wait, and check `npm view @loutres/<package>@<version> version` until it answers.
2. Run the failed jobs again: packages on npm are skipped.
3. Only if it is still not served after a few hours: look under **Staged Packages** on npmjs.com
   (npm/cli#9889) and approve it if it is listed. If it is not, release the next patch version
   and deprecate the versions the stuck release did publish (`npm deprecate @loutres/<package>@<version> "use <next>"`).
   Packages are published one at a time in dependency order (bot-core first), so a stuck bot-core
   keeps `@loutres/dsh-bots` of that release unpublished.

## 1Password CLI

`@loutres/dsh-bots/vault-1password` downloads one pinned 1Password CLI (`packages/dsh-bots/src/vault-1password/cli/release.ts`). To raise it:

1. Pick the version from <https://releases.1password.com/developers/cli/> (stable only).
2. Download `https://cache.agilebits.com/dist/1P/op2/pkg/v<version>/op_<os>_<arch>_v<version>.zip` for `linux_amd64`, `linux_arm64`, `darwin_amd64` and `darwin_arm64` into an empty directory.
3. Verify each: unzip into its own directory and check `op.sig` against `op` with 1Password's key (`gpg --keyserver keyserver.ubuntu.com --receive-keys 3FEF9748469ADBE15DA7CA80AC2D62742012EA22`, then `gpg --verify op.sig op`, "Good signature from 1Password"; the fingerprint must be exactly that one).
4. Put the version and, per platform, `sha256sum` of the zip (`sha256`) and of the verified `op` (`binarySha256`) in `release.ts`, and the version in the test "the pinned release".
5. Check with a real service account (docs/1password.md, "本物のアカウントで確かめる"): the JSON of `op whoami`, `op item get` and the errors' wording may change between versions (`src/op/items.ts`, `src/op/failure.ts`).

On the next start each DSH installs the new version under its data directory and removes the old one.

## One-time setup (author)

### Repository

- The repository and its releases must be public: the plugin downloads the image and Incus
  administrators the tag's source (`create-project.sh`) without credentials, and npm provenance
  requires a public repository.
- **Environment** `npm` (Settings → Environments → New environment): under _Deployment
  branches and tags_ choose _Selected branches and tags_ and add the tag pattern `v*`.
  Optionally add yourself as a required reviewer (public repositories) to approve each publish.
- **Tag ruleset** (Settings → Rules → Rulesets → New tag ruleset) targeting `v*` and `image-*`:
  _Restrict creations_, _Restrict updates_ and _Restrict deletions_, with yourself (or the
  admin role) in the bypass list, so nobody else can start a release or move a released tag.
- Optional: enable _Release immutability_ (Settings → General → Releases) so released
  assets and tags cannot change.

### Trusted publishing (OIDC), no token

The workflow publishes only with npm trusted publishing and has no npm token: the publish job
runs in the environment `npm` with `id-token: write`, and pnpm exchanges the job's OIDC token
for a short-lived npm token for each package. Provenance comes with it.

For **each** package the workflow publishes (`packages/*`; npmjs.com → the package →
**Settings** → **Trusted publishing** → GitHub Actions):

- Organization or user: `1outres`; Repository: `dsh-bots`;
- Workflow filename: `release.yml`; Environment name: `npm`;
- Allowed actions: also allow **npm publish** (configurations made after 2026-09-03 allow only
  `npm stage publish` by default; the workflow publishes directly).

A new configuration expires unless a publish uses it within 2 days, so configure it shortly
before the next release. That release is the test: its versions on npmjs.com show
"Published via GitHub Actions" with provenance. A package without a trusted publisher fails to
publish, because there is no token to use instead.

A trusted publisher can only be configured on a package that exists on npm. Publish the first
version of a new package once by hand (`pnpm publish --access public` in its directory, logged
in to npm), then configure its trusted publisher before the release.

The first releases used a token. Once trusted publishing works, remove it:

1. Delete the `NPM_TOKEN` secret of the environment `npm`.
2. Revoke the token on npmjs.com (Access Tokens → the token → Delete).
3. For each package: Settings → **Publishing access** → _Require two-factor authentication
   and disallow tokens_ → Update Package Settings.

## Trying it before anything is public

In DSH, add the checkout instead of the npm package (`pnpm link-profile <profile>`, or packed
tarballs from a local registry such as Verdaccio): the plugin ships the `host-setup.sh` of the
tree it was built from, so a VM host it builds uses the checkout's scripts. The script links
`packages/dsh-bots` and the checkout root. DSH uses its own copies of the peer dependencies
only for files under a linked root, as with an npm install. Without the root, bot VMs get the
repository's ripgrep path and grep/glob fail there. Point `bot-vm`'s `imageBaseUrl` /
`imageManifestSha256` at an export that is not published yet (`dist/image-YYYYMMDD` served over
HTTP).

`node scripts/release/check-versions.mjs v<version>` and `node scripts/release/check-packed.mjs`
run the workflow's version and tarball checks locally.
