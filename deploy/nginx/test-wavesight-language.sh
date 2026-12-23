#!/bin/bash
# Isolated loopback-only checks. The production proxy never trusts the test header.
set -euo pipefail
src=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
chmod 755 "$tmp"
cleanup() {
    if [ -f "$tmp/test.pid" ]; then nginx -p "$tmp" -c "$tmp/test.conf" -s quit; fi
    [ -n "$tmp" ] && [ "${tmp%/*}" = /tmp ] && rm -rf -- "$tmp"
}
trap cleanup EXIT
mkdir -p "$tmp/en/companies" "$tmp/companies" "$tmp/people" "$tmp/data"
for f in index.html companies/index.html people/index.html en/index.html en/companies/index.html data/test.json; do echo ok > "$tmp/$f";done
cat > "$tmp/test.conf" <<EOF
load_module /usr/lib/nginx/modules/ngx_http_geoip2_module.so;
pid $tmp/test.pid;
error_log $tmp/error.log;
events {}
http {
    access_log off;
    include $src/wavesight-country.conf;
    server {
        listen 127.0.0.1:19876;
        server_name www.zkdlj.vip;
        set_real_ip_from 127.0.0.1;
        real_ip_header X-Test-Address;
        root $tmp;
        add_header Cache-Control \$ws_page_cache always;
        add_header Set-Cookie \$ws_language_cookie always;
        location / {
            include $src/wavesight-language.inc;
            try_files \$uri \$uri/ =404;
        }
    }
}
EOF
nginx -p "$tmp" -c "$tmp/test.conf"
/usr/bin/python3 - <<'PY'
import http.client
def check(path='/',ip='8.8.8.8',ua='Mozilla/5.0',status=200,location=None,cookie='',ref='',accept='text/html',expect=''):
    c=http.client.HTTPConnection('127.0.0.1',19876,timeout=5)
    c.request('GET',path,headers={'X-Test-Address':ip,'User-Agent':ua,'Accept':accept,'Cookie':cookie,'Referer':ref})
    r=c.getresponse()
    assert r.status==status,(path,ip,r.status,r.headers)
    if location:
        assert r.getheader('Location').endswith(location) and 'no-store' in r.getheader('Cache-Control'),r.headers
    if expect:
        assert r.getheader('Set-Cookie','').startswith('ws_lang='+expect+';'),r.headers
    c.close()
check(status=302,location='/en/')
check('/companies/?utm_source=google',status=302,location='/en/companies/?utm_source=google')
check('/index.html',status=302,location='/en/index.html')
check(ip='2001:4860:4860::8888',status=302,location='/en/')
for ip in ['223.5.5.5','127.0.0.1','10.0.0.1']:
    check(ip=ip)
check('/en/',ip='223.5.5.5')
check('/companies/',ref='https://www.zkdlj.vip/en/companies/',cookie='ws_lang=en',expect='zh')
check('/en/',ip='223.5.5.5',ref='https://www.zkdlj.vip/',expect='en')
check(cookie='ws_lang=zh')
check(ip='223.5.5.5',cookie='ws_lang=en',status=302,location='/en/')
check('/?lang=zh',expect='zh')
check('/people/')
check('/companies/unknown/',status=404)
check('/data/test.json')
check(ua='Googlebot')
check(ua='ChatGPT-User')
check(accept='application/json')
print('Language routing checks passed')
PY
