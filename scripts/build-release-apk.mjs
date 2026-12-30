import { copyFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'

const required = [
  'SCIENCE_X_RELEASE_STORE_FILE',
  'SCIENCE_X_RELEASE_STORE_PASSWORD',
  'SCIENCE_X_RELEASE_KEY_ALIAS',
  'SCIENCE_X_RELEASE_KEY_PASSWORD',
]
const missing = required.filter(name => !process.env[name])

if (missing.length) {
  console.error(`Set these environment variables to sign a release APK: ${missing.join(', ')}`)
  process.exit(1)
}

const keystorePath = resolve(process.env.SCIENCE_X_RELEASE_STORE_FILE)
if (!existsSync(keystorePath)) {
  console.error('SCIENCE_X_RELEASE_STORE_FILE must point to an existing keystore file.')
  process.exit(1)
}

const root = resolve(import.meta.dirname, '..')
const releaseEnv = { ...process.env, SCIENCE_X_RELEASE_STORE_FILE: keystorePath }
const steps = [
  { command: 'npm', args: ['run', 'build', '--', '--config', 'vite.android.config.js'], cwd: root },
  { command: 'npm', args: ['run', 'android:sync'], cwd: root },
  { command: './gradlew', args: ['assembleRelease'], cwd: resolve(root, 'android') },
]

for (const step of steps) {
  const result = spawnSync(step.command, step.args, { cwd: step.cwd, env: releaseEnv, stdio: 'inherit' })
  if (result.error) {
    console.error(`Could not run ${step.command}: ${result.error.message}`)
    process.exit(1)
  }
  if (result.status !== 0) process.exit(result.status ?? 1)
}

const releaseApk = resolve(root, 'android/app/build/outputs/apk/release/app-release.apk')
if (!existsSync(releaseApk)) {
  console.error('The Android release build did not produce an APK.')
  process.exit(1)
}

copyFileSync(releaseApk, resolve(root, 'apkfile/Science-X-release.apk'))
console.log('Signed release APK copied to apkfile/Science-X-release.apk')
