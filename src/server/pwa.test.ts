import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('PWA Manifest & Icon Specification Compliance', () => {
  const manifestPath = path.resolve('public/manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'manifest.webmanifest must exist');

  const content = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(content.name, 'Happer');
  assert.equal(content.short_name, 'Happer');
  assert.ok(content.short_name.length <= 12, 'short_name must be 12 chars or fewer for mobile home screens');
  assert.equal(content.display, 'standalone');
  assert.equal(content.start_url, '/');
  assert.equal(content.scope, '/');
  assert.equal(content.theme_color, '#FCCD31');
  assert.equal(content.background_color, '#141413');

  // Verify serviceworker declaration for PWABuilder manifest parser
  assert.ok(content.serviceworker, 'Manifest must declare serviceworker for PWABuilder scanner');
  assert.equal(content.serviceworker.src, '/sw.js');
  assert.equal(content.serviceworker.scope, '/');

  // Verify icons array
  assert.ok(Array.isArray(content.icons) && content.icons.length >= 3);
  const icon192 = content.icons.find((i: { sizes: string; purpose?: string }) => i.sizes === '192x192' && i.purpose === 'any');
  const icon512 = content.icons.find((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'any');
  const iconMaskable = content.icons.find((i: { sizes: string; purpose?: string }) => i.sizes === '512x512' && i.purpose === 'maskable');

  assert.ok(icon192, 'Must include 192x192 any icon');
  assert.ok(icon512, 'Must include 512x512 any icon');
  assert.ok(iconMaskable, 'Must include 512x512 maskable icon with safe zone');

  // Verify files exist on disk
  assert.ok(fs.existsSync(path.resolve(`public${icon192.src}`)), '192x192 icon file must exist');
  assert.ok(fs.existsSync(path.resolve(`public${icon512.src}`)), '512x512 icon file must exist');
  assert.ok(fs.existsSync(path.resolve(`public${iconMaskable.src}`)), 'Maskable icon file must exist');
  assert.ok(fs.existsSync(path.resolve('public/apple-touch-icon.png')), 'apple-touch-icon.png must exist');
});

test('PWA Service Worker Safety & Exclusions', () => {
  const swPath = path.resolve('public/sw.js');
  assert.ok(fs.existsSync(swPath), 'sw.js must exist');

  const swSource = fs.readFileSync(swPath, 'utf8');

  // Ensure strict safety: no caching of API, tokens, messages, or WebSockets
  assert.ok(swSource.includes('/api/'), 'Must explicitly bypass /api/ routes');
  assert.ok(swSource.includes('/ws'), 'Must explicitly bypass WebSockets');
  assert.ok(swSource.includes('authorization'), 'Must explicitly bypass authenticated requests');
  assert.ok(swSource.includes('skipWaiting'), 'Must handle skipWaiting for seamless deployments');
  assert.ok(swSource.includes('clients.claim'), 'Must claim clients for immediate activation');

  // Ensure network-first navigation with offline fallback
  assert.ok(swSource.includes('navigate'), 'Must handle navigation requests');
  assert.ok(swSource.includes('index.html'), 'Must have offline fallback to index.html shell');
});

test('HTML Head Links PWA Manifest, Service Worker & Apple Touch Icons', () => {
  const htmlPath = path.resolve('index.html');
  const htmlSource = fs.readFileSync(htmlPath, 'utf8');

  assert.ok(htmlSource.includes('rel="manifest" href="/manifest.webmanifest"'), 'Must link manifest.webmanifest');
  assert.ok(htmlSource.includes('rel="serviceworker" href="/sw.js"'), 'Must declare link rel="serviceworker" for PWABuilder');
  assert.ok(htmlSource.includes('navigator.serviceWorker.register(\'/sw.js\', { scope: \'/\' })'), 'Must have inline SW registration for PWABuilder static and fast AST scanner');
  assert.ok(htmlSource.includes('name="theme-color" content="#FCCD31"'), 'Must specify theme-color #FCCD31');
  assert.ok(htmlSource.includes('name="apple-mobile-web-app-capable" content="yes"'), 'Must declare iOS web app capability');
  assert.ok(htmlSource.includes('rel="apple-touch-icon" href="/apple-touch-icon.png"'), 'Must specify apple-touch-icon.png');
});

test('pwa.ts registers immediately without event-loop load deadlocks', () => {
  const pwaSrc = fs.readFileSync(path.resolve('src/lib/pwa.ts'), 'utf8');
  assert.ok(pwaSrc.includes("document.readyState === 'complete'"), 'pwa.ts must check document.readyState to avoid missing already-fired load events');
  assert.ok(pwaSrc.includes("navigator.serviceWorker.register('/sw.js', { scope: '/' })"), 'pwa.ts must register /sw.js with scope /');
});
