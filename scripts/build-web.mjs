// Builds the website of this fork with the game data bundled in (see mirror-data.mjs).
// Used by Vercel (vercel.json) and by the GitHub Pages workflow.
//
// usage: node scripts/build-web.mjs [base href, default /]
// Optional environment: COOP_URL / COOP_KEY - the default co-op server (Supabase) baked into the build.

import {execSync} from 'node:child_process';
import {cpSync, copyFileSync, existsSync, readFileSync, writeFileSync} from 'node:fs';

const baseHref = process.argv[2] || '/';
const ENV_PROD = 'src/env/env.prod.ts';
const ENV_LOCAL = 'src/env/env.ts';
const MIRROR_CACHE = '.mirror';

const original = readFileSync(ENV_PROD, 'utf8');
const hadLocalEnv = existsSync(ENV_LOCAL);
const run = command => execSync(command, {stdio: 'inherit'});

try {
	// Relative, so it resolves against <base href> wherever the site lives.
	let patched = original.replace(/apiUrl: '[^']*'/, `apiUrl: 'mirror'`);
	if (process.env.COOP_URL) {
		patched = patched.replace(/url: '',/, `url: ${JSON.stringify(process.env.COOP_URL)},`);
	}
	if (process.env.COOP_KEY) {
		patched = patched.replace(/key: '',/, `key: ${JSON.stringify(process.env.COOP_KEY)},`);
	}
	writeFileSync(ENV_PROD, patched);
	// The TypeScript path @env/env must exist before the production file replaces it.
	if (!hadLocalEnv) {
		writeFileSync(ENV_LOCAL, patched);
	}

	run(`npx ng build --base-href "${baseHref}"`);
} finally {
	writeFileSync(ENV_PROD, original);
}

run(`node scripts/mirror-data.mjs ${MIRROR_CACHE}`);
cpSync(MIRROR_CACHE, 'dist/mirror', {recursive: true});

// A reload on a path route (e.g. /coop/join) is answered by the app on GitHub Pages.
copyFileSync('dist/index.html', 'dist/404.html');
writeFileSync('dist/.nojekyll', '');
console.log('Website built in dist/.');
