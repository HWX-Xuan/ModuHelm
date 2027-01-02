# Offline signing and updates

[中文](PUBLISHING.md) · [Bundle schema](../schema/bundle.v2.json) · [Manifest](../schema/plugin.v2.json)

Use Node.js 22+ in an offline, access-controlled, encrypted workspace outside the repository. Keep the SDK, plugin source and output separate. Output files must be new. The CLI requires no downloads and never executes the plugin.

```sh
node SDK/publisher.cjs keygen private.pem public.pem
node SDK/publisher.cjs pack my-plugin plain.json
node SDK/publisher.cjs validate plain.json
node SDK/publisher.cjs sign plain.json private.pem plugin.bundle.json
node SDK/publisher.cjs verify plugin.bundle.json
```

Generate keys once. Store and back up the unencrypted PKCS#8 private key on protected offline media. Keep it out of source trees, packages, logs and chats. Share the SPKI public key and distribute its fingerprint through an independent trusted channel. Pass that lowercase fingerprint as the final argument to verify to check identity. Without it, verification checks consistency with the embedded key only.

For signed development folders, append my-plugin/plugin.signature.json to the sign command. Both this sidecar and plugin.json are excluded from assets. Repack and sign after changes. Review the files and run plugin-dev/validate and an installation preview on an isolated Core. The CLI checks basic schema and assets. Core also checks host-specific rules. Publish only the signed bundle, public key, documentation and catalog metadata. Hash the final download bytes for the catalog SHA-256. Obtain separate consent for distribution, external downloads, runtime installation and execution. Signatures cover packaged content only.

## Ed25519 v1 wire format

A bundle contains manifest, files and optionally signature. The signature has exactly format (ed25519-v1), publicKey (32 raw bytes) and value (64 bytes), with standard padded Base64 for binary fields. The fingerprint is the lowercase hex SHA-256 of the raw public key. Sign ASCII `ModuHelm/plugin/Ed25519/v1`, a zero byte, then the canonical value below.

```text
[fingerprint, manifest, [[path, encoding, decodedLength, sha256], ...]]
```

Plugin versions require three nonempty ASCII decimal components (A.B.C), at most 32 characters including dots. Compare numerically by component. Leading zeros do not increase precedence. Prerelease and build suffixes fail with INVALID_PLUGIN_VERSION. Sign parsed JSON values. Finite fractions and exponents use binary64 rounding including underflow to zero. Out-of-range numbers fail. Decimal spelling is not preserved. Use strings for exact identifiers where the schema allows.

Include the full manifest with ID, version, permissions, contributions and data declaration. Sort paths and object keys by UTF-8 bytes without Unicode normalization. Preserve array order. Encoding is utf8 or base64. File sizes and lowercase SHA-256 values refer to decoded bytes. Each type has a one-byte ASCII tag. Use n, t and f for null, true and false. Use d followed by a big-endian IEEE 754 binary64 for regular JSON integers and fractional floats, and use the distinct tag r followed by the exact big-endian IEEE 754 binary64 for explicit integral floats (such as `1.0` or `-0.0`, preserving `-0.0` bits) so `1` and `1.0` remain distinct; all numbers are limited to magnitude 9007199254740991 (`SDK/publisher.cjs` writes standard `JSON.stringify` output containing only integers and non-integral floats, matching tag d byte-for-byte). Follow s with the UTF-8 byte length and bytes, a with the element count and encoded elements, o with the key count and encoded string keys and values. All counts and lengths are big-endian u32. Duplicate keys, unknown envelope fields and broken signatures are rejected. Echo Core's separate snapshot digest unchanged.

## Manager workflow

1. Preview via preview for bundles and directories or remote.preview for URLs and catalog IDs. After installation independently check the full fingerprint under Sources and updates. Send publisher.trust with id, digest, fingerprint, trusted=true and confirm=true. The pin is scoped to this installation. Revoke it with trusted=false. Manage execution separately with trust, grant, workspace.grant and enable. Catalog names and mirror labels carry no authority.
2. Use update.check for a feed or development folder. Review requested, granted (including active workspace permission types), added, removed, data and publisher. Query workspace.permissions for scope details. Echo id, currentDigest, digest and the feed's downloadSha256 to update.apply. For local update include the bundle. For a catalog replacement use remote.install with the one-shot previewId, digest and confirm=true. Changed inputs require another preview.
3. A pinned signer with unchanged data format and no new permissions permits direct application. Otherwise require confirm=true. Declining leaves the old record intact. Missing, changed or untrusted signers require manual replacement with execution disabled and grants cleared. Carry forward only still-requested active grants for a pinned signer. Signed releases must exceed both the current and highest applied signed version, including after rollback. Uninstall ends that history and removes trust.
4. Declare format changes with `"dataSchema":{"version":"2","rollbackSafe":true}`. Use a one to nine digit version string. Changes require confirmation and declared safe rollback. Authors own compatibility. Core runs no migrations.
5. A single atomic SQLite row stores both snapshots. Complete pendingActivation on first run. Managers can report activation.result with id, digest and ok. Failure, manual rollback and restart before acknowledgement restore the prior version disabled without execution grants, preserving independent data, settings and artifacts. Read get and inspect updateState for active, rolledBack or recovered. Startup checks cannot guarantee later business behavior or undo external side effects.
