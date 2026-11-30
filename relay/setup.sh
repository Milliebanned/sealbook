#!/bin/sh
# One-time setup of the no-wallet demo relay on Vercel. Run it yourself:
#   sh relay/setup.sh
# It logs you in to Vercel, creates the project "sealbook-relay", and stores
# the two test-only mnemonics (desk, guest) as Vercel secrets, read straight
# from ~/.config/sealbook so they never appear on screen.
set -e
cd "$(dirname "$0")"
npx --yes vercel@latest login
npx --yes vercel@latest link --yes --project sealbook-relay
for name in desk guest; do
  upper=$(echo "$name" | tr a-z A-Z)
  python3 -c "import json,os;print(json.load(open(os.path.expanduser('~/.config/sealbook/$name.json')))['mnemonic'])" \
    | npx --yes vercel@latest env add "SEALBOOK_MNEMONIC_$upper" production
done
echo "Done. Tell Claude the relay is set up."
