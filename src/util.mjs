// 公共小工具：日志、读写 JSON（先写 .tmp 再改名，断电不坏档）、北京日期。
import {readFileSync, mkdirSync} from 'node:fs';
import {writeFile, rename, mkdir, appendFile} from 'node:fs/promises';
import {dirname} from 'node:path';

export function makeLog(prefix = '大肥鱼') {
  return (...a) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${prefix}`, ...a);
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return fallback; }
}

export async function writeJsonAtomic(file, value) {
  await mkdir(dirname(file), {recursive: true});
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value));
  await rename(tmp, file);
}

export async function appendLine(file, line) {
  await mkdir(dirname(file), {recursive: true});
  await appendFile(file, String(line).replace(/\n/g, ' ') + '\n');
}

export function ensureDir(dir) { mkdirSync(dir, {recursive: true}); return dir; }

/** 北京时间（UTC+8）的日期 YYYY-MM-DD，用来按天滚动计数。时区可用 config.tzOffsetHours 改。 */
export const dayOf = (t = Date.now(), tz = 8) => new Date(t + tz * 3600e3).toISOString().slice(0, 10);
export const hourOf = (t = Date.now(), tz = 8) => (new Date(t).getUTCHours() + tz + 24) % 24;

export const sleep = ms => new Promise(r => setTimeout(r, ms));
