#!/usr/bin/env bash
# Builds the Mac app people download from a GitHub release: signed with Developer ID, notarized, zipped, and described
# in a Sparkle appcast so installed copies update themselves. The Deploy workflow runs it for every release and attaches
# the two files it makes (build/release/<version>/SeferBiz-<version>.zip and appcast.xml) to that release.
#
#   scripts/release_mac.sh            (or: make release-mac)
#
# The version is the release this checkout is (scripts/version.sh), or BIZ_VERSION; it must be YYYY.MM.NNN.
#
# Needs:
#   - a "Developer ID Application" certificate for the team, in the keychain;
#   - a Developer ID provisioning profile for com.seferdesign.biz (the associated domains need one). With
#     DEVELOPER_ID_PROFILE set to the name of an installed, manually managed profile, signing is manual, which is how CI
#     signs without an Xcode account. Without it, Xcode signs automatically with the account signed in to it (a Mac);
#   - an App Store Connect API key, to notarize: ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH, from the environment or
#     the git-ignored .env.beta (see .env.beta.sample);
#   - the Sparkle private key: SPARKLE_PRIVATE_KEY in the environment (CI), or the "seferbiz" key in this Mac's keychain
#     (made with Sparkle's generate_keys --account seferbiz).
# SKIP_NOTARIZE=1 skips notarizing, for trying the build out; such a build must not be published. For trying an update
# end to end, FEED_URL and DOWNLOAD_URL (the folder the zip is served from) replace the GitHub addresses.
set -euo pipefail

# Xcode's export step shells out to rsync and fails ("Copy failed") when Homebrew's rsync 3.x shadows the system one.
export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

repo_url="https://github.com/SeferDesign/biz"
# GitHub sends this to the newest release's copy, so the address never changes and nothing else has to be hosted.
feed_url="${FEED_URL:-$repo_url/releases/latest/download/appcast.xml}"
sparkle_account="seferbiz"

# The API key: the environment wins, then .env.beta (read without executing it, like beta.sh).
if [[ -f .env.beta ]]; then
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    if [[ "$line" =~ ^(ASC_KEY_ID|ASC_ISSUER_ID|ASC_KEY_PATH)=([^[:space:]]*)$ && -z "${!BASH_REMATCH[1]:-}" ]]; then
      printf -v "${BASH_REMATCH[1]}" '%s' "${BASH_REMATCH[2]}"
    fi
  done < .env.beta
fi
ASC_KEY_ID="${ASC_KEY_ID:-}" ASC_ISSUER_ID="${ASC_ISSUER_ID:-}" ASC_KEY_PATH="${ASC_KEY_PATH:-}"
ASC_KEY_PATH="${ASC_KEY_PATH/#\~/$HOME}"
if [[ -z "$ASC_KEY_PATH" && -n "$ASC_KEY_ID" ]]; then
  ASC_KEY_PATH="$HOME/.appstoreconnect/private_keys/AuthKey_${ASC_KEY_ID}.p8"
fi
if [[ -z "$ASC_KEY_ID" || -z "$ASC_ISSUER_ID" || ! -f "$ASC_KEY_PATH" ]] && [[ "${SKIP_NOTARIZE:-0}" != "1" ]]; then
  echo "Set ASC_KEY_ID, ASC_ISSUER_ID and ASC_KEY_PATH (or fill in .env.beta) to notarize, or SKIP_NOTARIZE=1 to try a build." >&2
  exit 1
fi
profile="${DEVELOPER_ID_PROFILE:-}"
if [[ -n "$profile" ]]; then
  archive_signing=(CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Developer ID Application" PROVISIONING_PROFILE_SPECIFIER="$profile")
  export_signing="<key>signingStyle</key><string>manual</string>
  <key>signingCertificate</key><string>Developer ID Application</string>
  <key>provisioningProfiles</key><dict><key>com.seferdesign.biz</key><string>$profile</string></dict>"
  provisioning=()
else
  archive_signing=()
  export_signing="<key>signingStyle</key><string>automatic</string>"
  provisioning=(-allowProvisioningUpdates)
fi

# LocalSigning.xcconfig is git-ignored, so on CI it is missing (and sed fails); DEVELOPMENT_TEAM comes from the workflow.
source "$root/scripts/local_signing.sh"
use_local_signing "$root"
team="$(sed -nE 's/^DEVELOPMENT_TEAM[[:space:]]*=[[:space:]]*([A-Z0-9]+).*/\1/p' SeferBiz/LocalSigning.xcconfig Config/Base.xcconfig 2>/dev/null | head -1 || true)"
team="${DEVELOPMENT_TEAM:-$team}"
[[ -n "$team" ]] || { echo "Set DEVELOPMENT_TEAM (environment, or apple/SeferBiz/LocalSigning.xcconfig)." >&2; exit 1; }

source "$root/scripts/version.sh"
release_version_settings
version="${VERSION_SETTINGS[0]#BIZ_VERSION=}"
if [[ ! "$version" =~ ^[0-9]{4}\.(0[1-9]|1[0-2])\.[0-9]{3}$ ]]; then
  echo "This builds releases only, and this checkout is $version. Check out a release tag, or set BIZ_VERSION." >&2
  exit 1
fi
# Sparkle compares build numbers, so every release needs a higher one: a UTC timestamp, like the TestFlight builds.
build_number="${BUILD_NUMBER:-$(date -u +%y%m%d%H%M)}"
work="build/release/$version"
rm -rf "$work"
mkdir -p "$work"

# Sparkle's command line tools come with the package; resolving it into a known folder makes them easy to find.
packages="build/packages"

echo "Archiving Sefer Biz $version (build $build_number)..."
xcodebuild archive -project SeferBiz.xcodeproj -scheme SeferBiz -configuration Release \
  -destination 'generic/platform=macOS' -archivePath "$work/SeferBiz.xcarchive" -clonedSourcePackagesDirPath "$packages" \
  CURRENT_PROJECT_VERSION="$build_number" DEVELOPMENT_TEAM="$team" ${archive_signing[@]+"${archive_signing[@]}"} ${provisioning[@]+"${provisioning[@]}"} \
  CODE_SIGN_ENTITLEMENTS=Config/Direct.entitlements SPARKLE_FEED_URL="$feed_url" \
  "${VERSION_SETTINGS[@]}"

cat > "$work/ExportOptions.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>developer-id</string>
  <key>destination</key><string>export</string>
  <key>teamID</key><string>$team</string>
  $export_signing
</dict>
</plist>
PLIST

echo "Signing with Developer ID..."
xcodebuild -exportArchive -archivePath "$work/SeferBiz.xcarchive" -exportOptionsPlist "$work/ExportOptions.plist" \
  -exportPath "$work/export" ${provisioning[@]+"${provisioning[@]}"}

app="$work/export/Sefer Biz.app"
[[ -d "$app" ]] || { echo "The export did not produce $app" >&2; exit 1; }
[[ -d "$app/Contents/Frameworks/Sparkle.framework" ]] || { echo "Sparkle.framework is missing from the app" >&2; exit 1; }
[[ "$(/usr/libexec/PlistBuddy -c 'Print :SUFeedURL' "$app/Contents/Info.plist")" == "$feed_url" ]] || { echo "The app has no update feed" >&2; exit 1; }
codesign --verify --deep --strict "$app"

zip="$work/SeferBiz-$version.zip"
if [[ "${SKIP_NOTARIZE:-0}" == "1" ]]; then
  echo "Not notarizing (SKIP_NOTARIZE=1): do not publish this build."
else
  echo "Notarizing (this usually takes a few minutes)..."
  ditto -c -k --keepParent "$app" "$work/notarize.zip"
  xcrun notarytool submit "$work/notarize.zip" --key "$ASC_KEY_PATH" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID" --wait
  xcrun stapler staple "$app"
  spctl --assess --type execute -vv "$app"
  rm -f "$work/notarize.zip"
fi
ditto -c -k --keepParent "$app" "$zip"

echo "Signing the update for Sparkle..."
sign_update="$packages/artifacts/sparkle/Sparkle/bin/sign_update"
if [[ -n "${SPARKLE_PRIVATE_KEY:-}" ]]; then
  signature="$(printf '%s' "$SPARKLE_PRIVATE_KEY" | "$sign_update" --ed-key-file - "$zip")"
else
  signature="$("$sign_update" --account "$sparkle_account" "$zip")"
fi
# sign_update prints: sparkle:edSignature="..." length="..."
[[ "$signature" =~ ^sparkle:edSignature=\"[^\"]+\"\ length=\"[0-9]+\"$ ]] || { echo "Unexpected output from sign_update: $signature" >&2; exit 1; }

minimum_system="$(/usr/libexec/PlistBuddy -c 'Print :LSMinimumSystemVersion' "$app/Contents/Info.plist")"
cat > "$work/appcast.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle">
  <channel>
    <title>Sefer Biz</title>
    <link>$repo_url/releases</link>
    <item>
      <title>$version</title>
      <pubDate>$(LC_ALL=C date -u '+%a, %d %b %Y %H:%M:%S +0000')</pubDate>
      <sparkle:version>$build_number</sparkle:version>
      <sparkle:shortVersionString>$version</sparkle:shortVersionString>
      <sparkle:minimumSystemVersion>$minimum_system</sparkle:minimumSystemVersion>
      <sparkle:releaseNotesLink>$repo_url/releases/tag/$version</sparkle:releaseNotesLink>
      <enclosure url="${DOWNLOAD_URL:-$repo_url/releases/download/$version}/SeferBiz-$version.zip" type="application/octet-stream" $signature />
    </item>
  </channel>
</rss>
XML
xmllint --noout "$work/appcast.xml"

echo "Made $zip and $work/appcast.xml"
