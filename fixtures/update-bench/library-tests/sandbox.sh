#!/bin/bash
# Runs a command of a library where it can't do any harm. It only sees its own folder,
# the tools, the browsers and a build of React, and it has no network, except to install.
# This only works on Linux. library-tests.js calls it with these variables:
#
#   FOLDER        The folder of all libraries.
#   LIBRARY       The name of this one.
#   COMMAND       What to run.
#   NETWORK=1     Allow connections to the network.
#   WRITE=1       Keep what it writes to the folder of the library.
#   RUN           A name for this run. What it writes goes to a folder of its own.
#   REACT         A build. It takes the place of each folder in COPIES.
#   COPIES        The copies of React in the library, one in each line.
#   TOOLS         The folders of node, aube and yarn, one in each line.
#   SHARED        A folder that it can also write to, as /mnt/shared.
#   BROWSERS      The folder where Playwright has its browsers.
set -e
if [ -z "$INSIDE" ]; then
  mkdir -p "$FOLDER/homes/$LIBRARY" "$FOLDER/runs/$RUN"/{library,home,work,work-home,tmp}
  [ -n "$NETWORK" ] || NO_NETWORK=--net
  INSIDE=1 exec unshare --map-root-user --mount --pid --fork --mount-proc $NO_NETWORK "$0"
fi

[ -n "$NETWORK" ] || ip link set lo up
mount -t tmpfs tmpfs /mnt
mkdir /mnt/{library,home,browsers,installed-browsers,react,tools}
lower=$FOLDER/sources/$LIBRARY lower_home=$FOLDER/homes/$LIBRARY run=$FOLDER/runs/$RUN
if [ -n "$WRITE" ]; then
  mount --bind "$lower" /mnt/library
  mount --bind "$lower_home" /mnt/home
else
  mount -t overlay overlay /mnt/library \
    -o "userxattr,lowerdir=$lower,upperdir=$run/library,workdir=$run/work"
  mount -t overlay overlay /mnt/home \
    -o "userxattr,lowerdir=$lower_home,upperdir=$run/home,workdir=$run/work-home"
fi

read_only() {
  mount --bind "$1" "$2"
  mount -o remount,bind,ro "$2"
}
path=
number=0
while read -r tool; do
  mkdir /mnt/tools/$number
  read_only "$tool" /mnt/tools/$number
  path+=/mnt/tools/$number:/mnt/tools/$number/bin:
  number=$((number + 1))
done <<<"$TOOLS"
if [ -d "$BROWSERS" ]; then
  read_only "$BROWSERS" /mnt/installed-browsers
fi
if [ -n "$SHARED" ]; then
  mkdir /mnt/shared
  mount --bind "$SHARED" /mnt/shared
fi
if [ -n "$REACT" ]; then
  read_only "$REACT" /mnt/react
  while read -r copy; do
    mount --bind "/mnt/react/${copy##*/}" "/mnt/library/$copy"
  done <<<"$COPIES"
fi

# Each library asks for another version of the browsers. They all get the newest one
# that's here. Their names in older versions of Playwright are different.
newest() { ls -d /mnt/installed-browsers/$1-* 2>/dev/null | sort -V | tail -1; }
chromium=$(newest chromium) shell=$(newest chromium_headless_shell)
if [ -n "$chromium" ]; then
  find -L /mnt/library/node_modules /mnt/library/*/*/node_modules -maxdepth 5 \
    -path '*playwright-core/browsers.json' 2>/dev/null | xargs -r grep -hA1 \
    '"name": "\(chromium\|chromium-headless-shell\)"' | grep -o '[0-9]\{4,\}' | sort -u |
    while read -r version; do
      mkdir -p /mnt/browsers/chromium-$version \
        /mnt/browsers/chromium_headless_shell-$version/chrome-linux
      ln -s "$chromium"/* /mnt/browsers/chromium-$version/
      ln -s chrome-linux64 /mnt/browsers/chromium-$version/chrome-linux
      ln -s "$shell"/* /mnt/browsers/chromium_headless_shell-$version/
      ln -s "$shell"/chrome-headless-shell-linux64/chrome-headless-shell \
        /mnt/browsers/chromium_headless_shell-$version/chrome-linux/headless_shell
    done
fi

mount --bind "$run/tmp" /tmp
mount -t tmpfs tmpfs "$HOME"
cd /mnt/library
# Not as root, because some tests check permissions, and Chrome doesn't start then.
exec env -i PATH="$path/usr/bin:/bin" HOME=/mnt/home TMPDIR=/tmp LANG=C.UTF-8 TZ=UTC \
  CI=1 DO_NOT_TRACK=1 HUSKY=0 CORES="$CORES" FILES="$FILES" \
  VITEST_MAX_WORKERS="$CORES" PLAYWRIGHT_BROWSERS_PATH=/mnt/browsers \
  npm_config_ignore_scripts=true YARN_ENABLE_SCRIPTS=false YARN_ENABLE_TELEMETRY=0 \
  unshare --user --map-user=1000 --map-group=1000 bash -c "$COMMAND"
