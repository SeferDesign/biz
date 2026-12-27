#!/usr/bin/env bash
# Weekly OS patching (biz-patch.timer). Upgrades to the latest Amazon Linux release and reboots only if it has to;
# containers come back through their restart policy.
set -euo pipefail

# Held until the reboot, so it cannot cut a deploy or a backup in half (same order as a deploy that takes a backup).
exec 9>/var/lock/biz-deploy.lock
flock 9
exec 8>/var/lock/biz-backup.lock
flock 8

dnf upgrade -y --releasever=latest

# Exit status 1 means a reboot is needed.
if needs-restarting -r; then exit 0; fi
systemctl reboot
# Keep the locks until the shutdown stops this unit. Still running after ten minutes means the reboot never happened.
sleep 600
exit 1
