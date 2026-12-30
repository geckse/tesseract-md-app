// Local macOS test builds need a sealed bundle so TCC attributes protected
// folder access to Tesseract instead of the generic Electron executable.
// This hook intentionally uses an ad-hoc identity and never notarizes.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { spawnSync } = require('node:child_process')
// eslint-disable-next-line @typescript-eslint/no-require-imports
const path = require('node:path')

module.exports = async function adhocSign(context) {
  if (context.electronPlatformName !== 'darwin') return

  const appPath = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`)
  const entitlements = path.join(context.packager.projectDir, 'resources/entitlements.mac.plist')
  const result = spawnSync(
    'codesign',
    ['--force', '--deep', '--sign', '-', '--entitlements', entitlements, appPath],
    { encoding: 'utf8' }
  )

  if (result.error) throw result.error
  if (result.status !== 0) {
    throw new Error(
      `Ad-hoc signing failed (codesign exit ${result.status}):\n${result.stdout}${result.stderr}`
    )
  }
}
