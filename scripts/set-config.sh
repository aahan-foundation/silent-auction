#!/bin/bash
# Writes docs/config.js with the Supabase Project URL and publishable key.
# Both values are public by design. This script refuses secret keys.
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Paste values from Supabase → Project Settings → API Keys / Data API."
echo
read -r -p "Project URL (https://….supabase.co): " URL
read -r -p "Publishable key (starts with sb_publishable_): " KEY

URL="${URL%/}"
URL="$(echo "$URL" | tr -d '[:space:]')"
KEY="$(echo "$KEY" | tr -d '[:space:]')"

if [[ ! "$URL" =~ ^https://[a-z0-9]{10,40}\.supabase\.co$ ]]; then
  echo "⛔ That doesn't look like a Supabase Project URL (https://<letters>.supabase.co). Nothing changed."
  exit 1
fi
case "$KEY" in
  sb_secret_*)
    echo "⛔ That is the SECRET key. Never use it here or share it. Use the publishable key. Nothing changed."
    exit 1 ;;
  sb_publishable_*) ;;
  eyJ*)
    # older "anon" style key: make sure it is not the service_role key
    PAYLOAD="$(echo "$KEY" | cut -d. -f2 | tr '_-' '/+')"
    while [ $(( ${#PAYLOAD} % 4 )) -ne 0 ]; do PAYLOAD="$PAYLOAD="; done
    ROLE="$(echo "$PAYLOAD" | base64 -d 2>/dev/null | grep -o '"role":"[a-z_]*"' || true)"
    if [ "$ROLE" != '"role":"anon"' ]; then
      echo "⛔ That key is not the public anon key. Use the publishable key. Nothing changed."
      exit 1
    fi ;;
  *)
    echo "⛔ That doesn't look like a publishable key (sb_publishable_…). Nothing changed."
    exit 1 ;;
esac

cat > docs/config.js <<EOF_CONFIG
// Written by scripts/set-config.sh. Both values are meant to be public:
// the publishable key can only do what the database rules allow.
window.AUCTION_CONFIG = {
  supabaseUrl: '$URL',
  supabaseAnonKey: '$KEY'
};
EOF_CONFIG

echo "✅ docs/config.js updated for $URL"
