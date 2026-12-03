#!/bin/bash
# Browser build into build-web/web/, then the packs (tools/web/pack.py: files/*.pack and version.json).
# Needs the Emscripten SDK; by default the copy in the Fantasy Empires project.
# Test locally: python3 -m http.server 8080 --directory build-web/web   then open http://127.0.0.1:8080/
set -e
cd "$(dirname "$0")/.."
EMSDK=${EMSDK:-$PWD/../fantemp/work/emsdk}
source "$EMSDK/emsdk_env.sh" >/dev/null 2>&1
emcmake cmake -S . -B build-web -DCMAKE_BUILD_TYPE=Release >/dev/null
cmake --build build-web -j"$(nproc)"
W=build-web/web
rm -f $W/dragons-of-flame.data
cp -f web/static/* $W/
cp -f $W/dragons-of-flame.html $W/index.html   # (the server calls it index.html)
python3 tools/web/pack.py $W $W/dragons-of-flame.html $W/dragons-of-flame.js $W/dragons-of-flame.wasm $W/packs.js $W/exit.html
# The public build (build-web-public/web/, web/deploy.sh puts it at /rekindled/): the same program, but none of the original game.
# No .dat pack, no data read from game.exe, no music arranged from the original; the page asks for the player's own copy (ownfiles.js).
P=build-web-public/web
rm -rf $P; mkdir -p $P
cp -f $W/dragons-of-flame.js $W/dragons-of-flame.wasm $P/
cp -f web/static/* $P/; rm -f $P/music_title.ogg $P/music_elven.ogg
sed -E 's#(<script src="?packs.js"?></script>)#\1<script src="ownfiles.js"></script>#' $W/dragons-of-flame.html > $P/index.html   # (the page loads ownfiles.js after packs.js)
grep -q 'src="ownfiles.js"' $P/index.html || { echo "public page: no ownfiles.js"; exit 1; }
DOF_PUBLIC=1 python3 tools/web/pack.py $P $P/index.html $P/dragons-of-flame.js $P/dragons-of-flame.wasm $P/packs.js $P/ownfiles.js $P/exit.html
rm -f $W/ownfiles.js   # (only the public page uses it)
ls -la $W $P
