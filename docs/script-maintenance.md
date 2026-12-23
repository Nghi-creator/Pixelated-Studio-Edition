# Smoke and artwork utility maintenance

Existing command paths and npm commands remain stable. Large utilities now keep
configuration, transport, domain checks, ownership cleanup and reporting separate:

| Command | Helper location |
| --- | --- |
| `services/api/scripts/stagingSmoke.ts` | `scripts/staging/` beside the API entry point |
| `services/api/scripts/captureCatalogArtwork.ts` | `scripts/artwork/` and catalog artwork infrastructure |
| `scripts/lan/multiplayerSmoke.mjs` | `multiplayerSmokeOptions`, `Telemetry`, `Session`, `Cleanup`, `Run` modules |
| `scripts/hosted/hostedPairingSmoke.mjs` | `hostedPairingConfig`, `Client`, `Runtime`, `Report` modules |

Run `npm run lint`, `npm test` and `npm run build` for full local verification.
`npm run typecheck:tooling` checks both API utilities and their focused regression
helpers/tests; API verification and predeploy also include this check. Imports of
helper modules do not start live smoke or upload work.

## Security maintenance

`node scripts/security/scanTrackedSecrets.mjs` scans tracked text and reports
filenames only. A scan error fails the check; credential contents are never
forwarded from Git into CI logs. Focused tests are included in `npm run test:smoke`.

Keep the root and standalone workspace security overrides synchronized.
`npm run check:lockfiles` checks these overrides alongside direct dependency
resolutions. Audit both the full workspace graph and each standalone lockfile
after changing dependencies, and verify the Electron packaging chain when its
transitive dependencies change.
The root's explicit `typescript-eslint` parent rule keeps transitive overrides
active across npm workspace links; retain it alongside the shared selectors.
Repository Quality also runs `npm ls --all` after installation to reject invalid
transitive resolutions that an advisory audit alone would miss.

Security CI passes a unique `SECURITY_REFRESH` build argument to both runtime
Dockerfiles, forcing the OS upgrade layer to refresh even when other layers are
cached. For a local security rebuild, pass a new value with
`--build-arg SECURITY_REFRESH=YOUR_UNIQUE_BUILD_ID`. Use a separate image tag when
historical experiments depend on an existing image identity.

Artwork downloads are capped at 64 MiB with a 30-second request deadline. Image
files are capped at 8 MiB; PNG dimensions, CRC, scanline/filter shape and inflation
are checked before RGB/RGBA brightness analysis. Palette/interlaced PNG and
JPEG/WebP signature handling does not establish full codec or visual-quality
validation. Capture deadlines must be integers in 1..600000 ms. Timeout sends TERM
then KILL and confirms exit; POSIX groups include descendants, Windows termination
covers the direct child. Workspaces are removed after consumption on success or
failure. An unconfirmed exit retains its private workspace with a cleanup failure.
Dry-run captures are temporary (`imageRetained: false`); supplied local artwork
remains untouched.

LAN smoke retains each connected guest immediately and attempts all owned cleanup
steps even when another fails. Host telemetry shutdown must succeed before a pass
report is written. HTTP bodies and diagnostic logs have explicit limits; hosted
pairing log reports include drop counts and redact credentials/URL parameters,
including URLs embedded in navigation errors and console text. Native catalog
selection returns the same supported build that satisfied its manifest checks.

The reusable Repository Quality workflow tests all workspaces on the pinned
production Node version and Node 26 compatibility, with Linux producer Python 3.13.
Hosted deployment waits for it, then the existing hosted/schema gates. Standalone
and reused quality/API-gate runs use different concurrency groups. The API
production dependency audit also blocks deployment. Security audits and
three-platform desktop validation retain their existing workflows.

Quality check names use stable Node major labels. The Node 24 lane reads the
production patch version from `.nvmrc`; the Node 26 lane checks compatibility.
The legacy `Node 24.18.0 / Linux regression suite` context is an aggregate gate
for existing branch protection, and succeeds only when both lanes succeed. Its
name does not select an older runtime.

See the [live test procedure](research/scenario-harness/live-test-procedure.md) for runtime integration checks.

## TLS and diagnostics

LAN smoke no longer disables Node TLS certificate verification. The legacy
`--allow-self-signed` flag is rejected. For an HTTPS companion, configure the
trusted certificate/CA file before Node starts, then use the normal invite flow:

```sh
NODE_EXTRA_CA_CERTS=/absolute/path/to/companion-cert.pem \
  node scripts/lan/multiplayerSmoke.mjs \
  --engine-url https://companion-host:8090 --invite-code INVITE_CODE
```

The certificate must also match the requested host; browser trust is separate.
Staging smoke IDs now use a fresh 128-bit cryptographic suffix instead of
`Math.random()`.
The reported network-to-file flows save response/error data as smoke evidence.
Hosted report destinations come from local configuration with fixed basenames;
the LAN failure destination is created from the local output directory, sanitized
label and timestamp before network requests. Remote payloads do not select these
paths. These are expected report-content flows, not arbitrary remote file writes.

Hosted pairing uses normal browser certificate verification for hosted services,
with a Chromium SPKI exception limited to the temporary companion's generated
key. Its probe credential is cryptographically random, and certificates are kept
in an atomically allocated private temporary directory. `npm run test:hosted-tls`
checks actual Chromium acceptance/rejection against two different generated keys;
run a desktop build first. The existing hosted contract chain runs this test after
its desktop build. The [safe merge policy](../scripts/security/dependabotMergePolicy.mjs) now requires
both Repository Quality lanes as well as the existing security/contract checks.
