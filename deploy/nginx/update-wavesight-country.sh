#!/bin/bash
# Run as root on the PC reverse proxy. Only verified IP data is installed.
set -euo pipefail
base=https://github.com/sapics/ip-location-db/releases/download
target=/usr/local/share/wavesight
install -d -m 755 "$target"
work=$(mktemp -d "$target/.update.XXXXXX")
trap 'rm -f "$work/user-country.mmdb" "$work/user-country.mmdb.sha256"; rmdir "$work"' EXIT
cd "$work"
for f in latest/user-country.mmdb checksum/user-country.mmdb.sha256; do
    curl --proto '=https' --proto-redir '=https' --retry 2 --max-time 120 -fsSL "$base/$f" -o "${f#*/}"
done
/usr/bin/python3 - <<'PY'
import hashlib, maxminddb
from pathlib import Path
path = Path('user-country.mmdb')
expected = Path('user-country.mmdb.sha256').read_text().split()[0]
if path.stat().st_size < 1000000 or hashlib.sha256(path.read_bytes()).hexdigest() != expected:
    raise SystemExit('Country database checksum or size mismatch')
with maxminddb.open_database(str(path)) as db:
    for address, code in [('223.5.5.5','CN'),('8.8.8.8','US'),('2001:4860:4860::8888','US')]:
        if db.get(address)['country']['iso_code'] != code:
            raise SystemExit('Unexpected country record')
PY
chmod 644 user-country.mmdb
mv -f user-country.mmdb "$target/user-country.mmdb"
