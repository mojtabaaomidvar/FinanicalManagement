# KY-037 — Android 1.3 candidate

The approved SMS amount and automatic processing change is the immutable PWA
`0.28.0`, source `1aa1d6b3eaaabdeb3447f49073039e3eeb56bb7a`. The published
PWA assets and its release tag remain unchanged. Android has its own version:
`1.3`, versionCode `4`, following the installed package `1.2`/`3`.

The debug candidate is a separate app, `ir.khaneyar.app.preview`, with version
`1.3-preview` and the launcher label from
`src/shared/config/androidPreview.ts`. That label is registered in Copy Studio;
the preparation script generates the Android resource and Capacitor config from
it, including after changing the text to English or empty.

## Reproduce the test candidate

Use `npm ci`, then build the production web assets with the existing production
API/app environment variables and run the project's existing `cap sync android`.
The production web assets are separate from the debug fixture. Run:

```powershell
node scripts/prepare-android-preview.mjs EXACT_028_HTML EXACT_028_BUILD_JSON
```

The script pins the already reviewed, synthetic, network-disabled preview
`KY037-dev-2f2c6b712149`, original HTML SHA-256
`ceb48fa8c5ff3df674237f8cbee199fe537be2e80a42c1c9970b7c5ab6b799d2`.
It changes only the single native development API constant to a relative path,
so the existing in-memory fixture adapter also receives native-mode requests.
The packaged HTML SHA-256 is
`a055286b77a212a1f22eb77be1cf0be9e4d47f82c87b1b651abc12a3ec241276`.
Production code and the published preview are not rewritten by this adaptation.

With the local JDK 21 and Android SDK selected, build using:

```powershell
android/gradlew.bat --no-daemon --offline -p android :app:assembleDebug :app:lintDebug
```

`verifyPreviewFixture` refuses debug builds without the pinned fixture and a
separate app ID, or if the debug config has a remote `server.url`. The debug
manifest removes both real SMS permissions. The release variant retains its
production app ID and existing online PWA address. No release keystore is used
for the test package; it is signed with the existing Android debug certificate.

During validation, lint found the existing `java.time.Instant` call requires
Android API 26, above the advertised minimum 24. SMS receipt timestamps now use
a per-event `SimpleDateFormat` with `Locale.ROOT`, explicit UTC and millisecond
precision; they remain ISO timestamps. Telephony is declared optional because
manual SMS paste and the rest of the app do not require that hardware.

## PWA installation diagnosis

The owner's first `0.28.0` VNC attempt passed both checksums and stopped before
activation. The exact `0.27.0` lifecycle writes the PWA inventory to `new_pwa`
and the preserved management inventory to `protected.management_web`.
The `0.28.0` preflight instead reads `pwa_sha256` and
`management_web_sha256` from that receipt. A local synthetic installation using
the actual preceding lifecycle reproduces this contract mismatch. Earlier
installer tests supplied a synthetic receipt with the names the next installer
expected, so they did not catch the real producer/consumer mismatch.

The production receipt has not been read: the bounded, read-only SSH attempt
timed out. A whitelisted VNC diagnostic is required to confirm the actual
receipt fields before selecting recovery. Do not edit receipts, weaken exact
hash checks, rerun the failed installer, or overwrite the published PWA assets.
Any recovery must validate the canonical receipt fields and unchanged protected
state, and be distributed as a separate immutable correction.

## Delivery and installation states

The test app has disposable fixture data, no remote server URL and no real SMS
permissions. It can be installed alongside the production app. No phone or
emulator was connected during preparation, so physical-device behavior must be
confirmed by the owner. Production Android signing/publication, website download
replacement, PWA activation and server installation remain pending. KY-024
requires the actual desktop/phone test handoff and owner feedback first.

The shared feature bank review records exact candidate hashes, source commit,
successful and failed checks, test URLs and the remaining owner actions.
