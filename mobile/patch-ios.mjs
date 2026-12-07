// Run once after `cap add ios` (on a Mac): the microphone usage text iOS shows in its permission prompt.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const f = join(dirname(fileURLToPath(import.meta.url)), '..', 'ios', 'App', 'App', 'Info.plist');
let s = readFileSync(f, 'utf8');
if (!s.includes('NSMicrophoneUsageDescription')) {
  s = s.replace(/<dict>/, '<dict>\n\t<key>NSMicrophoneUsageDescription</key>\n\t<string>The app listens to your guitar to measure how close each note is to the beat. The sound is analysed on your device and never leaves it.</string>');
  writeFileSync(f, s);
}
console.log('ios patched: NSMicrophoneUsageDescription set');
