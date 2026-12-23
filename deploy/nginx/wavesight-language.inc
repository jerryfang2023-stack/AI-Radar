# Include inside the PC site's location / before try_files.
set $ws_english $ws_redirect;
if (!-f $document_root$ws_counterpart) { set $ws_english 0; }
if ($ws_english = 1) { return 302 /en$request_uri; }
