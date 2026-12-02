#!/usr/bin/env bash
# Build standalone Next.js and rsync to the landing EC2.
# Usage: ./scripts/deploy-ec2.sh [ec2-host]
set -euo pipefail

HOST="${1:-${LANDING_EC2_HOST:-}}"
if [ -z "$HOST" ]; then
  HOST=$(aws ec2 describe-instances --profile "${AWS_PROFILE:-house-and-sky}" --region "${AWS_REGION:-ap-south-1}" \
    --filters "Name=tag:Name,Values=houseandsky-landing" "Name=instance-state-name,Values=running" \
    --query 'Reservations[0].Instances[0].PublicIpAddress' --output text)
fi
KEY="${LANDING_SSH_KEY:-$HOME/.ssh/house-and-sky-landing.pem}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAGE=/tmp/hs-landing-standalone
REMOTE_DIR=/home/ubuntu/House-Sky-monorepo/landing-page

export NEXT_PUBLIC_API_URL="${NEXT_PUBLIC_API_URL:-https://api.houseandsky.com/api/v1}"
cd "$ROOT"
npm run build
test -f .next/standalone/landing-page/server.js

rm -rf "$STAGE"
mkdir -p "$STAGE"
cp -R .next/standalone/landing-page/. "$STAGE/"
mkdir -p "$STAGE/.next"
cp -R .next/static "$STAGE/.next/static"
cp -R public "$STAGE/public"
printf '%s\n' \
  'NODE_ENV=production' \
  'PORT=3000' \
  'HOSTNAME=0.0.0.0' \
  "NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL" > "$STAGE/.env"
if [ -f .env ] && grep -q '^NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=' .env; then
  grep '^NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=' .env >> "$STAGE/.env"
fi

rsync -az --delete -e "ssh -o StrictHostKeyChecking=no -i $KEY" "$STAGE/" "ubuntu@$HOST:$REMOTE_DIR/"
ssh -o StrictHostKeyChecking=no -i "$KEY" "ubuntu@$HOST" 'sudo systemctl restart houseandsky-landing'
echo "Deployed to $HOST"
