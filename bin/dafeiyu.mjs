#!/usr/bin/env node
// 启动：node bin/dafeiyu.mjs [config.json]   （默认读当前目录的 config.json，没有就用 config.example.json）
import {existsSync} from 'node:fs';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readJson} from '../src/util.mjs';
import {createFish} from '../src/index.mjs';

const arg = process.argv[2];
const file = resolve(arg || (existsSync('config.json') ? 'config.json' : fileURLToPath(new URL('../config.example.json', import.meta.url))));
const config = readJson(file, null);
if (!config) { console.error('读不到配置文件：', file); process.exit(1); }
config.baseDir ??= dirname(file);
const fish = createFish(config);
await fish.start();
const bye = async () => { await fish.stop(); process.exit(0); };
process.on('SIGINT', bye); process.on('SIGTERM', bye);
