d=/System/Volumes/Data/System/Library/Caches/com.apple.coresymbolicationd
symbolscache status; df -k /System/Volumes/Data    # before
sudo /bin/sh -c "rm -rf $d/*"                       # a root shell expands the *: only root can read the folder
sudo symbolscache shutdown                          # the daemon ends and lets go of the file. launchd starts it again at the next crash
symbolscache status; df -k /System/Volumes/Data    # after
