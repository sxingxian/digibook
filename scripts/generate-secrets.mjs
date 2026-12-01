// Prints fresh secrets for a digibook deployment (run once: `node scripts/generate-secrets.mjs`).
// Paste them where docs/DEPLOYMENT.md says. Nothing is written to disk; never commit the output.
import { randomBytes } from 'node:crypto';

const secret = (n) => randomBytes(n).toString('base64url');

console.log(`# 1. Neon SQL Editor (section 1): the API's own database role
create role digibook_app login password '${secret(24)}';

# 2. digibook-api Worker → Settings → Variables and secrets (type: Secret)
BETTER_AUTH_SECRET=${secret(32)}
IP_HASH_SALT=${secret(24)}`);
