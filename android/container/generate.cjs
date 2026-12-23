/* global process, require, URL -- a plain Node script, outside the ESLint projects */
// Runs inside the Bubblewrap image (scripts/android/build.ts): creates the Android project in /work from
// /input/twa-manifest.json. The icons come from this repository instead of the live site, so a build needs no deployed
// app: a small server on the container's own loopback hands them to Bubblewrap, which only takes URLs.
const { readFileSync, writeFileSync } = require('node:fs');
const { createServer } = require('node:http');
const { basename, join } = require('node:path');

const CORE = '/usr/local/lib/node_modules/@bubblewrap/cli/node_modules/@bubblewrap/core';
const { ConsoleLog, fetchUtils, TwaGenerator, TwaManifest } = require(CORE);
// The default (HTTP/2) client keeps its connections open, so this process would never end.
fetchUtils.setFetchEngine('node-fetch');

const PROJECT = '/work';
const server = createServer((request, response) => {
  try {
    const icon = readFileSync(join('/input/icons', basename(request.url ?? '')));
    response.writeHead(200, { 'Content-Type': 'image/png' }).end(icon);
  } catch {
    response.writeHead(404).end();
  }
});

server.listen(0, '127.0.0.1', async () => {
  const local = (url) => `http://127.0.0.1:${server.address().port}/${basename(new URL(url).pathname)}`;
  const json = JSON.parse(readFileSync('/input/twa-manifest.json', 'utf8'));
  for (const key of ['iconUrl', 'maskableIconUrl', 'monochromeIconUrl']) json[key] = local(json[key]);
  for (const shortcut of json.shortcuts) shortcut.chosenIconUrl = local(shortcut.chosenIconUrl);
  await new TwaGenerator().createTwaProject(PROJECT, new TwaManifest(json), new ConsoleLog('project'));
  server.close();
  server.closeAllConnections();
});

// Bubblewrap does not wait for its own last files, so the finishing touches run when nothing is left to write.
process.once('beforeExit', () => {
  // JCenter is closed (read-only since 2021): libraries come from Google and Maven Central only.
  const file = join(PROJECT, 'build.gradle');
  const gradle = readFileSync(file, 'utf8');
  if (!gradle.includes('jcenter()')) throw new Error('generate: build.gradle has changed, check its repositories');
  writeFileSync(file, gradle.replaceAll('jcenter()', 'mavenCentral()'));
  const wrapper = readFileSync(join(PROJECT, 'gradle/wrapper/gradle-wrapper.properties'), 'utf8');
  if (!wrapper.includes(`gradle-${process.env.GRADLE_VERSION}-bin.zip`)) {
    throw new Error('generate: the project wants another Gradle version, update build.sh');
  }
});
