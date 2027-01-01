# Slimo

Makes images and PDFs smaller without visibly changing them. It detects the file type from the file's contents, checks each compressed photo against the original, and runs entirely on the device.

- **Android:** download `Slimo.apk` from Releases (Android 10 or newer). From 1.6 on, the app tells you when a new version is out and installs it when you tap Update.
- **Desktop:** open `Slimo.html` in a browser.

Supports JPEG, PNG, WebP, BMP and PDF.

## Folders

- `compressor/`: the app itself (page, styles, compression engine)
- `android/`: the Android version and its build script
- `codecs-src/`: source for `compressor/vendor/codecs.js`. Rebuild with `npm ci`, then `node bundle.mjs ../compressor/vendor/codecs.js`

## Publishing an update

1. For a new app version, raise `versionCode` and `versionName` in `android/AndroidManifest.xml`.
2. Run `python publish.py "What changed"`. It rebuilds everything, uploads the code, and creates a release with the APK when the version is new. Installed apps then offer it as an update.

The signing key (`android/release.jks` and `android/key.properties`) is not in this repository. Keep a backup: updates must be signed with the same key.

## Libraries

mozjpeg, libwebp and oxipng through [jSquash](https://github.com/jamsinclair/jSquash) (Apache-2.0), [pdf-lib](https://github.com/Hopding/pdf-lib) (MIT), [pako](https://github.com/nodeca/pako) (MIT).
