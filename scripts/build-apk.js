const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const packageJsonPath = path.join(root, 'package.json');
const appCorePath = path.join(root, 'public', 'js', 'app-core.js');
const swPath = path.join(root, 'public', 'sw.js');
const buildGradlePath = path.join(root, 'android', 'app', 'build.gradle');
const releaseDir = path.join(root, 'releases');

const args = new Set(process.argv.slice(2));
const noBump = args.has('--no-bump');
const bumpMinor = args.has('--minor');
const bumpMajor = args.has('--major');
const buildType = args.has('--release') ? 'release' : 'debug';

function bumpSemver(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) {
    throw new Error(`Ongeldig versienummer in package.json: "${version}"`);
  }
  let [, major, minor, patch] = match.map(Number);
  if (bumpMajor) {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (bumpMinor) {
    minor += 1;
    patch = 0;
  } else {
    patch += 1;
  }
  return `${major}.${minor}.${patch}`;
}

function versionToCode(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) {
    throw new Error(`Ongeldig versienummer: "${version}"`);
  }
  const [, major, minor, patch] = match.map(Number);
  return major * 10000 + minor * 100 + patch;
}

// 1. Read current versions
const pkgRaw = fs.readFileSync(packageJsonPath, 'utf8');
const pkg = JSON.parse(pkgRaw);
const oldVersion = pkg.version;
const newVersion = noBump ? oldVersion : bumpSemver(oldVersion);

const gradleRaw = fs.readFileSync(buildGradlePath, 'utf8');
const codeMatch = /versionCode\s+(\d+)/.exec(gradleRaw);
if (!codeMatch) {
  throw new Error('versionCode niet gevonden in android/app/build.gradle');
}
const oldVersionCode = Number(codeMatch[1]);
const computedCode = versionToCode(newVersion);
const newVersionCode = noBump
  ? Math.max(oldVersionCode, computedCode)
  : Math.max(oldVersionCode + 1, computedCode);

// 2. Update package.json
if (newVersion !== oldVersion) {
  const updatedPkg = pkgRaw.replace(
    /("version"\s*:\s*")[^"]+(")/,
    `$1${newVersion}$2`
  );
  fs.writeFileSync(packageJsonPath, updatedPkg, 'utf8');
}

// 3. Sync APP_VERSION in public/js/app-core.js & CACHE_NAME in public/sw.js
const appCoreRaw = fs.readFileSync(appCorePath, 'utf8');
const updatedAppCore = appCoreRaw.replace(
  /(const\s+APP_VERSION\s*=\s*')[^']+(')/,
  `$1${newVersion}$2`
);
if (updatedAppCore !== appCoreRaw) {
  fs.writeFileSync(appCorePath, updatedAppCore, 'utf8');
}
if (fs.existsSync(swPath)) {
  const swRaw = fs.readFileSync(swPath, 'utf8');
  const updatedSw = swRaw.replace(
    /(const\s+CACHE_NAME\s*=\s*'alphatron-geosnap-mobile-shell-)[^']+(')/,
    `$1v${newVersion}$2`
  );
  if (updatedSw !== swRaw) {
    fs.writeFileSync(swPath, updatedSw, 'utf8');
  }
}

// 4. Update versionCode & versionName in android/app/build.gradle
let updatedGradle = gradleRaw.replace(
  /(versionCode\s+)\d+/,
  `$1${newVersionCode}`
);
updatedGradle = updatedGradle.replace(
  /(versionName\s+")[^"]+(")/,
  `$1${newVersion}$2`
);
if (updatedGradle !== gradleRaw) {
  fs.writeFileSync(buildGradlePath, updatedGradle, 'utf8');
}

console.log(
  `Versie bijgewerkt: v${oldVersion} (code ${oldVersionCode}) -> v${newVersion} (code ${newVersionCode})`
);

// 5. Sync Capacitor web assets to Android
console.log('Capacitor Android synchroniseren...');
execSync('npx cap sync android', { cwd: root, stdio: 'inherit' });

// 6. Build APK with Gradle
const isWindows = process.platform === 'win32';
const gradleCmd = isWindows ? 'gradlew.bat' : './gradlew';
const gradleTask = buildType === 'release' ? 'assembleRelease' : 'assembleDebug';
console.log(`APK bouwen (${gradleTask})...`);
execSync(`${gradleCmd} ${gradleTask}`, {
  cwd: path.join(root, 'android'),
  stdio: 'inherit'
});

// 7. Copy versioned APK to releases/
const apkFileName = `alphatron-geosnap-mobile-${newVersion}-${buildType}.apk`;
const apkSource = path.join(
  root,
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  buildType,
  apkFileName
);

if (!fs.existsSync(apkSource)) {
  throw new Error(`Gebouwde APK niet gevonden op: ${apkSource}`);
}

fs.mkdirSync(releaseDir, { recursive: true });
const apkDest = path.join(releaseDir, apkFileName);
fs.copyFileSync(apkSource, apkDest);

const sizeMb = (fs.statSync(apkDest).size / (1024 * 1024)).toFixed(2);
console.log(`\nAPK klaar: ${apkDest} (${sizeMb} MB)`);
