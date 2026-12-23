#!/bin/bash
# Exercise the deployed directives against throwaway files on loopback only.
set -euo pipefail
cd "$(dirname "$0")"
t=$(mktemp -d)
chmod 755 "$t"
cleanup() {
    if [ -s "$t/nginx.pid" ]; then nginx -p "$t/" -c test.conf -s quit; fi
    rm -rf -- "$t"
}
trap cleanup EXIT
cd_root="$PWD"
cp wavesight-collection.conf "$t/limits.conf"
cd "$t"
mkdir -p logs data companies/profile/demo en/people/profile/demo investors/profile/demo funding/FI-test account
for p in companies/profile/demo en/people/profile/demo investors/profile/demo funding/FI-test account; do echo ok > "$p/index.html"; done
for p in index.html robots.txt sitemap.xml data/funding-public.json data/other.json file.css; do echo ok > "$p"; done
cat > site <<'EOF'
server {
    listen 127.0.0.1:19877;
    server_name www.zkdlj.vip;
    root ROOT;
    location / {
        include /etc/nginx/snippets/wavesight-language.inc;
        try_files $uri $uri/ =404;
    }
    location ~* \.(css|js|json|png|jpg|jpeg|webp|svg)$ {
        try_files $uri =404;
        add_header Cache-Control "public, must-revalidate";
    }
    add_header Cache-Control $ws_page_cache always;
    location ^~ /api/ { return 404; }
}
EOF
python3 "$cd_root/install-wavesight-collection.py" site
sed -i -e "s@root ROOT@root $t@" -e '/wavesight-language.inc/d' site
cat >test.conf <<'EOF'
pid nginx.pid;
error_log logs/errors crit;
events {}
http {
    access_log off;
    map $uri $ws_page_cache { default ""; }
    include limits.conf;
    include site;
}
EOF
nginx -p "$t/" -c test.conf
python3 - <<'PY'
import http.client, time
client = http.client.HTTPConnection('127.0.0.1',19877,timeout=3)
def check(url, ua='Browser', expected=200):
    client.request('GET',url,headers={'Host':'www.zkdlj.vip','User-Agent':ua})
    result=client.getresponse()
    result.read()
    if result.status==429:
        assert result.getheader('Retry-After')=='2'
        assert 'no-store' in result.getheader('Cache-Control')
        assert 'public' not in result.getheader('Cache-Control')
    else:
        assert not result.getheader('Retry-After')
    if expected:
        assert result.status==expected,(result.status,url,ua)
    return result.status
profiles=['/companies/profile/demo/', '/en/people/profile/demo/', '/investors/profile/demo/index.html','/funding/FI-test/']
payload='/data/funding-public.json'
for pool,burst in ((profiles,120),([payload],40)):
    for i in range(burst):
        check(pool[i%len(pool)])
    assert 429 in [check(pool[i%len(pool)],expected=None) for i in range(12)]
    for ua in ('Googlebot','Baiduspider','bingbot','OAI-SearchBot','GPTBot','ChatGPT-User','ClaudeBot','PerplexityBot'):
        for url in pool:
            check(url,ua)
        check('/api/v1/content/private',ua,404)
    for url in ('/','/robots.txt','/sitemap.xml','/file.css','/account/','/data/other.json'):
        check(url)
time.sleep(2)
check(profiles[0])
check(payload)
print('PASS public profiles, bulk data, indexers, unaffected routes, retry and recovery')
PY
