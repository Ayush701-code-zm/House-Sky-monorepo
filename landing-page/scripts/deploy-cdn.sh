#!/usr/bin/env bash
# Deploy the landing static export to S3 + Amplify (CDN).
# Shares Amplify app with admin (account app limit); branch = landing.
# Usage: from landing-page/: ./scripts/deploy-cdn.sh
set -euo pipefail

PROFILE="${AWS_PROFILE:-house-and-sky}"
REGION="${AWS_REGION:-ap-south-1}"
BUCKET="${LANDING_S3_BUCKET:-houseandsky-landing-ui}"
APP_ID="${AMPLIFY_APP_ID:-d5vfdu58v5ej1}"
BRANCH="${AMPLIFY_BRANCH:-landing}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

cd "$ROOT"
# Never bake local .env into the CDN build.
export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-https://api.houseandsky.com/api/v1}"
npm run build
test -f out/index.html

echo "Syncing to s3://$BUCKET ..."
aws s3 sync out/ "s3://$BUCKET/" --profile "$PROFILE" --region "$REGION" --delete \
  --cache-control "public,max-age=31536000,immutable" \
  --exclude "*.html" --exclude "*.xml" --exclude "robots.txt"
find out -name '*.html' -print0 | while IFS= read -r -d '' f; do
  key="${f#out/}"
  aws s3 cp "$f" "s3://$BUCKET/$key" --profile "$PROFILE" --region "$REGION" \
    --cache-control "public,max-age=60,must-revalidate" --content-type text/html
done
[ -f out/robots.txt ] && aws s3 cp out/robots.txt "s3://$BUCKET/robots.txt" --profile "$PROFILE" --region "$REGION" --cache-control "public,max-age=3600"
[ -f out/sitemap.xml ] && aws s3 cp out/sitemap.xml "s3://$BUCKET/sitemap.xml" --profile "$PROFILE" --region "$REGION" --cache-control "public,max-age=3600"

echo "Publishing Amplify deployment (branch=$BRANCH)..."
rm -f /tmp/hs-landing-dist.zip
(cd out && zip -r /tmp/hs-landing-dist.zip .)
JOB=$(aws amplify create-deployment --profile "$PROFILE" --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --output json)
UPLOAD_URL=$(python3 -c "import json,sys; print(json.load(sys.stdin)['zipUploadUrl'])" <<<"$JOB")
JOB_ID=$(python3 -c "import json,sys; print(json.load(sys.stdin)['jobId'])" <<<"$JOB")
curl -sS --upload-file /tmp/hs-landing-dist.zip "$UPLOAD_URL" >/dev/null
aws amplify start-deployment --profile "$PROFILE" --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" >/dev/null

for i in $(seq 1 60); do
  STATUS=$(aws amplify get-job --profile "$PROFILE" --region "$REGION" --app-id "$APP_ID" --branch-name "$BRANCH" --job-id "$JOB_ID" --query 'job.summary.status' --output text)
  echo "Amplify job: $STATUS"
  case "$STATUS" in
    SUCCEED) echo "Live at https://landing.$APP_ID.amplifyapp.com (and houseandsky.com once DNS points here)"; exit 0 ;;
    FAILED|CANCELLED) exit 1 ;;
  esac
  sleep 5
done
echo "Timed out waiting for Amplify job $JOB_ID" >&2
exit 1
