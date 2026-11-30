#!/usr/bin/env node
/** Remove the native messaging host registration (does not delete this folder). */
'use strict';

const { execFileSync } = require('node:child_process');
const HOST_NAME = 'com.yt.asrlive.bridge';
const keys = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
];
for (const key of keys) {
  try {
    execFileSync('reg', ['delete', key, '/f'], { stdio: 'pipe', windowsHide: true });
    console.log(`[uninstall] removed ${key}`);
  } catch {
    console.log(`[uninstall] not present ${key}`);
  }
}
console.log('[uninstall] done. Browser restart may be required.');
