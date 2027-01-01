import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import test from 'node:test'
import { appRelease, isOlder } from '../lib/app-release.ts'

test('urutan versi dibandingkan per angka, bukan per huruf', () => {
  assert.equal(isOlder('1.0.0', '1.0.1'), true)
  assert.equal(isOlder('1.9.0', '1.10.0'), true)
  assert.equal(isOlder('2.0.0', '1.10.9'), false)
  assert.equal(isOlder('1.0.0', '1.0.0'), false)
})

test('berkas rilis yang ditawarkan website memang ada dan cocok', () => {
  const file = `public${appRelease.file}`
  assert.equal(appRelease.file, `/aplikasi/v${appRelease.version}/WA-Expense-v${appRelease.version}.apk`)
  assert.ok(existsSync(file), `${file} tidak ada`)
  assert.equal(statSync(file).size, appRelease.bytes)
})

test('versi proyek Android sama dengan rilis, dan proxy meloloskan berkas aplikasi', () => {
  assert.match(readFileSync('../aplikasi/android/versi.properties', 'utf8'), new RegExp(`^nama=${appRelease.version}$`, 'm'))
  const pattern = readFileSync('proxy.ts', 'utf8').match(/'(\/\(\(.*)',/)![1].replaceAll('\\\\', '\\')
  const matcher = new RegExp(`^${pattern}$`)
  for (const path of ['/.well-known/assetlinks.json', '/manifest.webmanifest', '/sw.js', '/offline.html', appRelease.file, '/ikon/ikon-192.png']) assert.equal(matcher.test(path), false, path)
  for (const path of ['/', '/dashboard/chat', '/login', '/aplikasi-rahasia', '/dashboard/aplikasi/x']) assert.equal(matcher.test(path), true, path)
})
