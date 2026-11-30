#!/usr/bin/env node
/**
 * 一次性安装起桥组件：生成 native host 包装脚本 + 清单，并写入 Chrome/Edge 的 HKCU 注册表。
 *
 * 由 install-native-host.bat 调用（它会先找到 node.exe）。本文件不做任何删除操作。
 * 卸载：node bridge/uninstall-native-host.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = __dirname;
const HOST_NAME = 'com.yt.asrlive.bridge';
// manifest.json 里的 key 固定了解压加载时的扩展 ID
const EXT_ID = 'nklbpacimjjkmkcobphiigcemlbfmogd';
const BAT_PATH = path.join(ROOT, 'native-host.bat');
const MANIFEST_PATH = path.join(ROOT, `${HOST_NAME}.json`);
const HOST_JS = path.join(ROOT, 'native-host.js');
const SERVER_JS = path.join(ROOT, 'server.js');

for (const f of [HOST_JS, SERVER_JS]) {
  if (!fs.existsSync(f)) {
    console.error(`[install] missing required file: ${f}`);
    process.exit(1);
  }
}

// native host 的 path 必须指向单个可执行文件且不能带参数，所以用 bat 包装
const bat = [
  '@echo off',
  `"${process.execPath}" "%~dp0native-host.js"`,
  '',
].join('\r\n');
fs.writeFileSync(BAT_PATH, bat, 'ascii');

const manifest = {
  name: HOST_NAME,
  description: 'YT ASR Live Test - start/stop the local ASR bridge',
  path: BAT_PATH,
  type: 'stdio',
  allowed_origins: [`chrome-extension://${EXT_ID}/`],
};
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

const keys = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
];

let ok = 0;
for (const key of keys) {
  try {
    execFileSync('reg', ['add', key, '/ve', '/t', 'REG_SZ', '/d', MANIFEST_PATH, '/f'], {
      stdio: 'pipe', windowsHide: true,
    });
    console.log(`[install] OK  ${key}`);
    ok += 1;
  } catch (err) {
    console.error(`[install] FAIL ${key}: ${String(err.message || err).split('\n')[0]}`);
  }
}

console.log('');
console.log(`[install] node      = ${process.execPath}`);
console.log(`[install] host bat  = ${BAT_PATH}`);
console.log(`[install] manifest  = ${MANIFEST_PATH}`);
console.log(`[install] origin    = chrome-extension://${EXT_ID}/`);
console.log(`[install] registered ${ok}/${keys.length} browsers`);
if (ok < keys.length) {
  console.log('[install] Registry write was blocked (security policy / sandbox may deny reg.exe).');
  console.log('[install] Run install-native-host.bat by double-clicking outside the restricted shell,');
  console.log('[install] or add the two keys manually. The generated files above are still valid.');
  console.log('[install] Until then the popup stays in lightweight mode (manual .bat start).');
}
console.log('[install] Now RELOAD the extension in edge://extensions, then click the bridge button.');
process.exit(ok === keys.length ? 0 : 1);
