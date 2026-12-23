#!/bin/sh
# Builds macext/ (the Shortcuts, Siri and widget extension) to target/macext/HoffleIntents.appex,
# unsigned: bundle-macos.sh embeds and signs it. Needs Xcode and xcodegen.
# usage: scripts/build-macext.sh [host bundle id]
set -eu
cd "$(dirname "$0")/.."
host=${1:-online.hoffle.gpui}
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
dir=target/macext
rm -rf "$dir"
mkdir -p "$dir/src"
cp macext/Intents.swift "$dir/src/"
cat > "$dir/project.yml" <<YML
name: HoffleIntents
options: { deploymentTarget: { macOS: "14.0" } }
targets:
  HoffleIntents:
    type: app-extension
    platform: macOS
    sources: [src/Intents.swift]
    info:
      path: Info.plist
      properties:
        CFBundleDisplayName: Hoffle
        CFBundleShortVersionString: "$version"
        CFBundleVersion: "$version"
        NSExtension: { NSExtensionPointIdentifier: com.apple.widgetkit-extension }
    settings: { PRODUCT_BUNDLE_IDENTIFIER: $host.intents }
YML
cd "$dir"
xcodegen generate -q
xcodebuild -project HoffleIntents.xcodeproj -target HoffleIntents -configuration Release CODE_SIGNING_ALLOWED=NO SYMROOT="$PWD/build" build > build.log 2>&1 || { grep -m10 "error:" build.log; exit 1; }
cp -R build/Release/HoffleIntents.appex .
