"""Wire the public PC limits into the existing language-enabled site config."""
from pathlib import Path
import sys

site = Path(sys.argv[1])
source = site.read_text()
if 'zone=ws_public_profiles' in source:
    if 'zone=ws_public_payloads' not in source:
        raise SystemExit('Partial installation')
    raise SystemExit(0)


def insert(anchor, settings):
    global source
    if source.count(anchor) != 1:
        raise SystemExit(f'Unexpected nginx site layout: {anchor}')
    source = source.replace(anchor, anchor + '\n' + settings)


insert('        include /etc/nginx/snippets/wavesight-language.inc;', '''        limit_req zone=ws_public_profiles burst=120 nodelay;
        limit_req_status 429;''')
# Keep inherited site security headers and asset caching on successful responses.
insert('    add_header Cache-Control $ws_page_cache always;', '''    add_header Retry-After $ws_public_retry always;
    add_header Cache-Control $ws_public_no_store always;''')
insert('        add_header Cache-Control "public, must-revalidate";', '''        limit_req zone=ws_public_payloads burst=40 nodelay;
        limit_req_status 429;
        add_header Retry-After $ws_public_retry always;
        add_header Cache-Control $ws_public_no_store always;''')
site.write_text(source)
