#!/usr/bin/env node
/**
 * Compares the list of maps that have a picture with the pictures themselves.
 *
 * A name without a picture shows a broken image, and a picture without its name is
 * never shown. The unit tests cannot see this, because a browser cannot list a folder.
 *
 * Run: `npm run lint:maps` (wired into `npm run lint`, so CI enforces it).
 */
import { readFileSync, readdirSync } from 'node:fs';

const LIST = 'src/app/features/admin/config-editor/maps-with-picture.json';
const maps = JSON.parse(readFileSync(new URL(`../${LIST}`, import.meta.url), 'utf8'));
const failures = [];

for (const size of ['sm', 'lg']) {
    const folder = `src/assets/images/maps/${size}`;
    const files = readdirSync(new URL(`../${folder}`, import.meta.url));
    const expected = maps.map((map) => `${map}.jpg`);
    for (const file of expected) {
        if (!files.includes(file)) failures.push(`${folder}/${file} is in the list but missing`);
    }
    for (const file of files) {
        if (!expected.includes(file)) failures.push(`${folder}/${file} is not in the list`);
    }
}

if (failures.length > 0) {
    console.error(`\n✗ map pictures: ${failures.length} difference(s)\n`);
    for (const failure of failures) console.error(`  ${failure}`);
    console.error(`\nThe list is in ${LIST}.`);
    process.exit(1);
}

console.log(`✓ map pictures: ${maps.length} maps, each in both sizes`);
