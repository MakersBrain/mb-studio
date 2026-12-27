#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# More of what Drive API v3 answers a browser origin without a valid token, after the review of the S7 record: the
# preflight for a ranged GET that also sends X-Goog-Drive-Resource-Keys, and the preflight and answer of a resumable
# upload's first request and of a chunk PUT to a session URI that does not exist. Run in the web shell (curl):
#   tools/web.sh sh tools/drive-cors-probe-more.sh > evidence/drive-cors-probe-more.txt
set -eu
origin=${ORIGIN:-http://localhost:47100}
agent="s7-spike-client"
media="https://www.googleapis.com/drive/v3/files/s7-spike-no-such-file?alt=media"
upload="https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable"
date -u '+probed %Y-%m-%dT%H:%M:%SZ'
curl --version | head -n 1
echo
echo "== OPTIONS (preflight for GET with authorization, range and x-goog-drive-resource-keys)"
curl -sS -o /dev/null -D - -A "$agent" -X OPTIONS "$media" -H "Origin: $origin" \
  -H "Access-Control-Request-Method: GET" -H "Access-Control-Request-Headers: authorization,range,x-goog-drive-resource-keys"
echo "== OPTIONS (preflight for the resumable upload's POST)"
curl -sS -o /dev/null -D - -A "$agent" -X OPTIONS "$upload" -H "Origin: $origin" \
  -H "Access-Control-Request-Method: POST" \
  -H "Access-Control-Request-Headers: authorization,content-type,x-upload-content-length,x-upload-content-type"
echo "== POST resumable upload, invalid token"
curl -sS -o /dev/null -D - -A "$agent" -X POST "$upload" -H "Origin: $origin" -H "Authorization: Bearer invalid" \
  -H "Content-Type: application/json; charset=UTF-8" -H "X-Upload-Content-Length: 1000" --data '{"name":"s7"}'
echo "== OPTIONS (preflight for a chunk PUT with content-range)"
curl -sS -o /dev/null -D - -A "$agent" -X OPTIONS "$upload&upload_id=s7-spike-no-such-session" -H "Origin: $origin" \
  -H "Access-Control-Request-Method: PUT" -H "Access-Control-Request-Headers: authorization,content-range"
echo "== PUT a chunk to a session URI that does not exist, no token"
curl -sS -o /dev/null -D - -A "$agent" -X PUT "$upload&upload_id=s7-spike-no-such-session" -H "Origin: $origin" \
  -H "Content-Range: bytes 0-9/1000" --data-binary '0123456789'
