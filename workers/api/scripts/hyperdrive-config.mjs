// Writes wrangler.deploy.jsonc: wrangler.jsonc with the Hyperdrive ID from the HYPERDRIVE_ID build variable, so the ID
// is set in the Cloudflare dashboard and nobody has to edit this repository to deploy. Run by `pnpm deploy:api` and `pnpm upload:api`.
import { readFileSync, writeFileSync } from 'node:fs';

const PLACEHOLDER = '00000000000000000000000000000000';
const id = (process.env.HYPERDRIVE_ID ?? '').trim().toLowerCase();
if (!/^[0-9a-f]{32}$/.test(id)) {
  console.error(
    'HYPERDRIVE_ID is not set, or is not a Hyperdrive ID (32 letters and digits).\n' +
      'Add it on the digibook-api Worker: Settings > Build > Variables and secrets (docs/DEPLOYMENT.md, section 2).',
  );
  process.exit(1);
}
const dir = new URL('../', import.meta.url);
const config = readFileSync(new URL('wrangler.jsonc', dir), 'utf8');
if (!config.includes(PLACEHOLDER)) throw new Error('wrangler.jsonc no longer has the Hyperdrive placeholder ID.');
writeFileSync(new URL('wrangler.deploy.jsonc', dir), config.replace(PLACEHOLDER, id));
console.log('Using Hyperdrive configuration', id);
