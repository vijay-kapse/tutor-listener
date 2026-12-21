#!/bin/zsh
# Deploys the committed app (HEAD) to the Vercel project. Generated data and audio are git-ignored, so the
# deploy is assembled in a clean folder: the committed web/ plus the generated private data and audio.
# Usage: ./deploy.sh          smoke-test locally, then deploy to production
#        ./deploy.sh --dry    assemble and smoke-test only
set -e
ROOT=${0:A:h}; OUT=$(mktemp -d)/web; mkdir -p ${OUT:h}
git -C $ROOT archive HEAD web | tar -x -C ${OUT:h}
mkdir -p $OUT/private
for f in $ROOT/web/private/*.json; do cp -n $f $OUT/private/ 2>/dev/null || true; done
[ -d $ROOT/web/private/vc_audio ] && cp -R $ROOT/web/private/vc_audio $OUT/private/
cp -R $ROOT/web/public/audio $OUT/public/audio
cp -R $ROOT/web/.vercel $OUT/.vercel
echo "assembled $OUT: $(ls $OUT/private | wc -l | tr -d ' ') private files, $(find $OUT/public/audio -type f | wc -l | tr -d ' ') audio files"
[ "$1" = "--dry" ] && { echo $OUT; exit 0; }
cd $OUT && /Users/vkapse/.local/node/bin/vercel deploy --prod --yes 2>&1 | grep -E "Production|readyState|Error" | head -5
