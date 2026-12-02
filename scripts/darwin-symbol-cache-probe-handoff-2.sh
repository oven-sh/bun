plist=/Library/LaunchDaemons/com.buildkite.cleanup.plist
shasum -a 256 $plist    # 85b3934b68caf7d927d709f219cdca014f3fefa59631c66459ee2df619579c95 is the nightly of main
sudo cp -p $plist /var/root/com.buildkite.cleanup.plist.main
sudo sed -i '' -e 's#echo "/usr/local"); { rm -rf \$BASE_PREFIX#echo "/usr/local"); { rm -rf /System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd/* || true; } \&\& { rm -rf $BASE_PREFIX#' $plist
shasum -a 256 $plist    # a7bf0c1116f4ee08d2f17da1604e0a31af8cbb91f834daee2db827ead861b0d6 is the nightly of this PR
plutil -lint $plist
sudo launchctl bootout system/com.buildkite.cleanup
sudo launchctl bootstrap system $plist
