// Run once after `cap add android`: microphone permissions, Google Play's target SDK, the version from
// package.json, and the screen kept free of the system bars' colour clash. Safe to run again.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const A = p => join(root, 'android', p);
const edit = (p, fn) => { const f = A(p); if (!existsSync(f)) throw new Error('missing ' + f); const s = readFileSync(f, 'utf8'), t = fn(s); if (t !== s) writeFileSync(f, t); return t; };

// 1. Permissions: the web page's getUserMedia() needs RECORD_AUDIO (Capacitor asks for it at runtime when the page
//    asks), and MODIFY_AUDIO_SETTINGS lets the WebView open the input. The mic is not required hardware.
edit('app/src/main/AndroidManifest.xml', s => {
  const add = [
    '<uses-permission android:name="android.permission.RECORD_AUDIO" />',
    '<uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />',
    '<uses-feature android:name="android.hardware.microphone" android:required="false" />',
  ].filter(l => !s.includes(l.match(/name="([^"]+)"/)[1]));
  return add.length ? s.replace(/(\s*)<\/manifest>/, `\n    ${add.join('\n    ')}$1</manifest>`) : s;
});

// 2. Google Play: new apps and updates must target Android 16 (API 36) from 31 Aug 2026.
const SDK = 36;
edit('variables.gradle', s => s
  .replace(/compileSdkVersion\s*=\s*\d+/, m => +m.match(/\d+$/)[0] < SDK ? `compileSdkVersion = ${SDK}` : m)
  .replace(/targetSdkVersion\s*=\s*\d+/, m => +m.match(/\d+$/)[0] < SDK ? `targetSdkVersion = ${SDK}` : m));

// 3. Version: name from package.json, code from the CI run number (each upload to Play needs a higher code).
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const code = +(process.env.VERSION_CODE || process.env.GITHUB_RUN_NUMBER || 1);
edit('app/build.gradle', s => s
  .replace(/versionCode\s+\d+/, `versionCode ${code}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${pkg.version}"`));

const v = readFileSync(A('variables.gradle'), 'utf8');
console.log('android patched:', (v.match(/targetSdkVersion\s*=\s*\d+/) || ['?'])[0], `versionName ${pkg.version}`, `versionCode ${code}`);
