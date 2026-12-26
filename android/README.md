# The Android app (Google Play)

A **Trusted Web Activity**: a small Android app that opens the musalli web app in the phone's own browser, without an
address bar (PHASE_09 T9.7, DECISIONS #237). It holds no code of ours. An update of the web app needs no new upload.

| File                                | What it is                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `packages/shared/src/android.ts`    | **The only place for settings:** package name, fingerprints, version, addresses  |
| `twa-manifest.json`                 | Bubblewrap's project file, generated: `pnpm android:project`. Never edit by hand |
| `container/`                        | What runs inside the build container                                             |
| `store/listing/`, `store/graphics/` | Texts, icon and feature graphics for the Google Play listing                     |
| `out/` (git-ignored)                | Built apps and screenshots                                                       |

## Commands

```
pnpm android:project           # after a change in android.ts; a unit test fails while the file is old
pnpm android:apk --staging     # debug app of the staging site, plus a text file with its manifest
pnpm android:bundle            # file for Google Play, NOT signed
pnpm android:bundle --staging  # the same for the internal test track while production does not exist yet
pnpm store:graphics            # icon and feature graphics
pnpm store:shots               # screenshots in four languages (the stack must run)
```

The build needs only Docker. It runs in Google's Bubblewrap image, pinned by digest in `scripts/android/build.ts`
(about 1 GB to download, once). The first build also downloads the Android SDK platform and Gradle into the volumes
`mc-android-sdk` and `mc-android-gradle`; it accepts Google's Android SDK licence, as Bubblewrap does.

## Keys

**No key belongs in this folder or in this repository.** The upload key is made and kept on the owner's PC, outside the
repository. The build never sees it: the owner signs the finished file ([owner/GOOGLE_PLAY.md](../owner/GOOGLE_PLAY.md)).
Google holds the key that signs what people install (Play App Signing).

## Rules

- `versionCode` in `android.ts` grows with **every** upload.
- The package name is `com.almasjids.app`, decided by the owner (DECISIONS #238). After the first upload it can never
  change.
- Fingerprints come from the Play Console ("App signing key", **all** of them; Google's hybrid signing has three), not
  from the upload key. Setting them creates `https://app.<domain>/.well-known/assetlinks.json` with the next deploy.
- Google asks for a newer Android version (target SDK) each August. New Bubblewrap releases bring it: take the new image
  digest, build, compare the text file next to the debug app, raise `versionCode`, upload.
- If the address bar shows: open the link statement in a browser (JSON, not 404), compare the package name and
  fingerprints, then clear the browser's data or install again. Phones keep an old answer for a while.
