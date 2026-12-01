// Copies the public game data from the upstream API into a folder that ships with the website.
// The upstream API only answers browsers on its own domain, so a fork hosted anywhere else
// serves this copy instead (env.apiUrl = 'mirror'). The paths match the API's, so the app
// needs no other change. Files already in the folder are kept, so a re-run only fetches new ones.
//
// usage: node scripts/mirror-data.mjs <out dir>

import {existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';

const SOURCE = (process.env.MIRROR_SOURCE || 'https://api.new.satisfactorytools.com').replace(/\/+$/, '');
const CONCURRENCY = 16;

const outDir = process.argv[2];
if (!outDir) {
	console.error('usage: node scripts/mirror-data.mjs <out dir>');
	process.exit(1);
}

let fetched = 0;
let kept = 0;
const missing = [];

async function download(path, {optional = false, fresh = false} = {})
{
	const target = join(outDir, path);
	if (!fresh && existsSync(target)) {
		kept++;
		return readFileSync(target);
	}
	for (let attempt = 1; ; attempt++) {
		try {
			const response = await fetch(`${SOURCE}/${path}`);
			if (response.status === 404 && optional) {
				missing.push(path);
				return null;
			}
			if (!response.ok) {
				throw new Error(`HTTP ${response.status}`);
			}
			const body = Buffer.from(await response.arrayBuffer());
			mkdirSync(dirname(target), {recursive: true});
			writeFileSync(target, body);
			fetched++;
			return body;
		} catch (err) {
			if (attempt >= 4) {
				throw new Error(`${path}: ${err.message}`);
			}
			await new Promise(resolve => setTimeout(resolve, attempt * 1000));
		}
	}
}

async function downloadAll(paths, options)
{
	const queue = [...new Set(paths)];
	const workers = Array.from({length: CONCURRENCY}, async () => {
		while (queue.length > 0) {
			await download(queue.shift(), options);
		}
	});
	await Promise.all(workers);
}

const json = body => JSON.parse(body.toString('utf8'));

// The list and the small API answers the home page asks for. Fetched fresh every run.
const versions = json(await download('v1/versions', {fresh: true}));
await download('v1/supporters', {fresh: true});
await download('v1/auth/oauth/providers', {fresh: true});
console.log(`${versions.length} game versions`);

const icons = new Set();
const worldFiles = new Set();
const maps = new Set();
for (const version of versions) {
	const text = (await download(version.dataPath)).toString('utf8');
	for (const match of text.matchAll(/"icon"\s*:\s*"([A-Za-z0-9_-]+)"/g)) {
		icons.add(match[1]);
	}
	const metadata = JSON.parse(text).metadata ?? {};
	for (const path of [metadata.worldNodes, metadata.collectibles]) {
		if (path) {
			worldFiles.add(path);
		}
	}
	if (metadata.map) {
		maps.add(metadata.map);
	}
}

await downloadAll([...worldFiles]);
console.log(`${icons.size} icons`);
await downloadAll([...icons].flatMap(hash => [`data/images/64/${hash}.png`, `data/images/256/${hash}.png`]), {optional: true});

for (const id of maps) {
	const base = `data/maps/${id}`;
	const map = json(await download(`${base}/map.json`, {fresh: true}));
	const files = Object.values(map.icons ?? {}).map(path => `${base}/${path}`);
	const fullSide = Math.ceil(map.size / map.tileSize);
	for (let z = map.minZoom; z <= map.maxZoom; z++) {
		const side = Math.max(1, Math.ceil(fullSide / 2 ** (map.maxZoom - z)));
		for (let x = 0; x < side; x++) {
			for (let y = 0; y < side; y++) {
				files.push(`${base}/tiles/${z}/${x}/${y}.${map.format}`);
			}
		}
	}
	console.log(`map ${id}: ${files.length} files`);
	await downloadAll(files, {optional: true});
}

// Help: the index, every article, and the images the articles point to.
const help = json(await download('data/help/index.json', {fresh: true}));
const slugs = new Set([...Object.keys(help.articles ?? {}), ...(help.categories ?? []).flatMap(category => category.articles ?? [])]);
const helpAssets = new Set();
for (const slug of slugs) {
	const article = await download(`data/help/articles/${encodeURIComponent(slug)}.json`, {optional: true, fresh: true});
	if (article === null) {
		continue;
	}
	for (const match of article.toString('utf8').matchAll(/(?<![\w/])\/?(data\/[A-Za-z0-9_./-]+\.(?:png|jpe?g|webp|gif|svg|mp4|webm))/g)) {
		helpAssets.add(match[1]);
	}
}
await downloadAll([...helpAssets], {optional: true});
console.log(`help: ${slugs.size} articles, ${helpAssets.size} images`);

console.log(`Done: ${fetched} downloaded, ${kept} already there, ${missing.length} not on the server.`);
