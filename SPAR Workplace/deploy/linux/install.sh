#!/usr/bin/env bash
# SPAR Workplace – install or update on a Linux server (Ubuntu 22.04/24.04 or Debian 12) without Docker.
# Run as root from the unpacked package folder that contains the "app" folder (Publish.ps1 output):
#   sudo ./deploy/linux/install.sh            # first install: also creates the PostgreSQL user and database
#   sudo ./deploy/linux/install.sh --update   # later updates: replaces the program, keeps settings, keys and data
# Needs: the .NET 9 ASP.NET Core runtime (aspnetcore-runtime-9.0) and PostgreSQL 17 (packages from apt.postgresql.org).
set -euo pipefail

APP_DIR=/opt/spar-workplace
ETC_DIR=/etc/spar-workplace
BACKUP_DIR=/var/backups/spar-workplace
SVC=spar-workplace
SRC_DIR="$(cd "$(dirname "$0")/../.." && pwd)/app"
UPDATE=0; [[ "${1:-}" == "--update" ]] && UPDATE=1

[[ $EUID -eq 0 ]] || { echo "Run as root (sudo)." >&2; exit 1; }
[[ -f "$SRC_DIR/Spar.Workplace.dll" ]] || { echo "Spar.Workplace.dll not found in $SRC_DIR" >&2; exit 1; }
command -v dotnet >/dev/null || { echo "Install the .NET 9 ASP.NET Core runtime first (aspnetcore-runtime-9.0)." >&2; exit 1; }

id -u spar-workplace >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin spar-workplace
install -d -o spar-workplace -g spar-workplace -m 750 "$APP_DIR" "$APP_DIR/App_Data" "$BACKUP_DIR"
install -d -m 750 "$ETC_DIR"

if [[ $UPDATE -eq 0 && ! -f "$ETC_DIR/spar-workplace.env" ]]; then
  command -v psql >/dev/null || { echo "Install PostgreSQL 17 first (postgresql-17)." >&2; exit 1; }
  PW="$(head -c 32 /dev/urandom | base64 | tr -d '/+=' | head -c 32)"
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'spar_workplace') THEN CREATE ROLE spar_workplace LOGIN PASSWORD '$PW';
  ELSE ALTER ROLE spar_workplace PASSWORD '$PW'; END IF;
END \$\$;
SQL
  sudo -u postgres psql -tAc "SELECT 1 FROM pg_database WHERE datname='SPARWorkplaceDB'" | grep -q 1 \
    || sudo -u postgres createdb --owner=spar_workplace --encoding=UTF8 --template=template0 SPARWorkplaceDB
  umask 077
  cat > "$ETC_DIR/spar-workplace.env" <<ENV
ConnectionStrings__Workplace=Host=localhost;Port=5432;Database=SPARWorkplaceDB;Username=spar_workplace;Password=$PW;Maximum Pool Size=50
ASPNETCORE_URLS=http://0.0.0.0:8080
Site__Mode=Live
Backups__DumpFolder=$BACKUP_DIR
ENV
  chgrp spar-workplace "$ETC_DIR/spar-workplace.env"; chmod 640 "$ETC_DIR/spar-workplace.env"
  echo "Database SPARWorkplaceDB and user spar_workplace are ready; settings in $ETC_DIR/spar-workplace.env"
fi

systemctl stop "$SVC" 2>/dev/null || true
# replace the program, keep App_Data (keys, setup key) and settings
find "$APP_DIR" -mindepth 1 -maxdepth 1 ! -name App_Data -exec rm -rf {} +
cp -a "$SRC_DIR/." "$APP_DIR/"
rm -f "$APP_DIR/appsettings.Production.json"
chown -R spar-workplace:spar-workplace "$APP_DIR"
install -m 644 "$(dirname "$0")/spar-workplace.service" /etc/systemd/system/$SVC.service
systemctl daemon-reload
systemctl enable --now "$SVC"
sleep 3
systemctl --no-pager --lines=5 status "$SVC" || true
echo
echo "SPAR Workplace is running on port 8080. Put a reverse proxy with HTTPS in front of it."
[[ $UPDATE -eq 0 ]] && echo "First start: the setup key is in $APP_DIR/App_Data/setup-key.txt (or: journalctl -u $SVC | grep -i 'setup key')."
