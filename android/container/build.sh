#!/usr/bin/env bash
# Runs inside the Bubblewrap image (scripts/android/build.ts): <apk|bundle> <output name>.
set -euo pipefail
kind=$1
name=$2

export ANDROID_HOME=/sdk
sdkmanager=/root/.bubblewrap/android_sdk/tools/bin/sdkmanager
if [ ! -d /sdk/platforms/android-36 ] || [ ! -d /sdk/build-tools/35.0.0 ]; then
  echo "android: downloading the Android SDK parts (first run only)"
  # `yes` ends with SIGPIPE once sdkmanager has its answers.
  (yes || true) | "$sdkmanager" --sdk_root=/sdk 'platforms;android-36' 'build-tools;35.0.0' >/dev/null
fi

# Gradle by curl instead of the project's own wrapper: the wrapper tries only one of the download server's addresses
# (some are refused by Indian providers) and checks no checksum (https://gradle.org/release-checksums/).
export GRADLE_VERSION=8.11.1
gradle_sha256=f397b287023acdba1e9f6fc5ea72d22dd63669d59ed4a289a29b1a76eee151c6
gradle_home=/root/.gradle/mc/gradle-$GRADLE_VERSION
if [ ! -x "$gradle_home/bin/gradle" ]; then
  echo "android: downloading Gradle $GRADLE_VERSION (first run only)"
  curl -fsSL --retry 3 -o /tmp/gradle.zip "https://services.gradle.org/distributions/gradle-$GRADLE_VERSION-bin.zip"
  echo "$gradle_sha256  /tmp/gradle.zip" | sha256sum -c --quiet -
  mkdir -p /root/.gradle/mc
  (cd /root/.gradle/mc && python3 -m zipfile -e /tmp/gradle.zip . && chmod +x "$gradle_home/bin/gradle")
fi

node /scripts/generate.cjs
cd /work
if [ "$kind" = bundle ]; then
  "$gradle_home/bin/gradle" --no-daemon --console=plain bundleRelease
  cp app/build/outputs/bundle/release/app-release.aab "/out/$name-unsigned.aab"
  echo "android: wrote android/out/$name-unsigned.aab (not signed yet)"
else
  "$gradle_home/bin/gradle" --no-daemon --console=plain assembleDebug
  cp app/build/outputs/apk/debug/app-debug.apk "/out/$name-debug.apk"
  /sdk/build-tools/35.0.0/aapt2 dump badging "/out/$name-debug.apk" >"/out/$name-debug.txt"
  /sdk/build-tools/35.0.0/aapt2 dump xmltree --file AndroidManifest.xml "/out/$name-debug.apk" >>"/out/$name-debug.txt"
  echo "android: wrote android/out/$name-debug.apk and what is in it ($name-debug.txt)"
fi
