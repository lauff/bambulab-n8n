#!/usr/bin/env node
// Bambu Lab API spike: checks what works via Cloud (and optionally LAN) before we build the n8n node.
//
// Usage:
//   npm install
//   node bambu-test.mjs cloud            # login, list printers, read status via cloud MQTT
//   node bambu-test.mjs cloud --control  # additionally toggle chamber light (on, then off)
//   node bambu-test.mjs lan --control    # same via LAN MQTT (needs IP, serial, access code)
//
// Your password is never stored. The cloud token is cached in .bambu-token.json (gitignored)
// so you don't need a new e-mail code on every run. Output is redacted so you can paste it back.

import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import fs from 'node:fs';
import mqtt from 'mqtt';

const API = 'https://api.bambulab.com';
const CLOUD_BROKER = 'mqtts://us.mqtt.bambulab.com:8883';
const TOKEN_FILE = new URL('./.bambu-token.json', import.meta.url);

const mode = process.argv[2] ?? 'cloud';
const doControl = process.argv.includes('--control');
const rl = readline.createInterface({ input: stdin, output: stdout });

const log = (...a) => console.log(...a);
// Every prompt can be pre-filled via an env var (e.g. BAMBU_IP), handy for repeated runs.
const ask = async (q, env) => (process.env[env] ?? (await rl.question(q))).trim();
const redact = (s) => (s ? String(s).slice(0, 4) + '…' + String(s).slice(-3) : s);

async function api(path, { method = 'GET', body, token } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 300) }; }
  return { status: res.status, json };
}

function jwtPayload(token) {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
  } catch { return null; }
}

async function cloudLogin() {
  if (fs.existsSync(TOKEN_FILE)) {
    const cached = JSON.parse(fs.readFileSync(TOKEN_FILE, 'utf8'));
    const r = await api('/v1/iot-service/api/user/bind', { token: cached.accessToken });
    if (r.status === 200) { log('✓ Cached token still valid'); return cached.accessToken; }
    log('Cached token expired, logging in again');
  }
  const account = await ask('Bambu account e-mail: ', 'BAMBU_EMAIL');
  const password = await ask('Password (leave empty to log in with e-mail code): ', 'BAMBU_PASSWORD');

  let r;
  if (password) {
    r = await api('/v1/user-service/user/login', { method: 'POST', body: { account, password, apiError: '' } });
    log(`  login → HTTP ${r.status}, loginType=${r.json.loginType ?? '-'}`);
  }
  if (!password || r.json.loginType === 'verifyCode') {
    const s = await api('/v1/user-service/user/sendemail/code', { method: 'POST', body: { email: account, type: 'codeLogin' } });
    log(`  send e-mail code → HTTP ${s.status}`);
    const code = await ask('6-digit code from e-mail: ', 'BAMBU_CODE');
    r = await api('/v1/user-service/user/login', { method: 'POST', body: { account, code } });
    log(`  login with code → HTTP ${r.status}`);
  } else if (r.json.loginType === 'tfa') {
    const tfaCode = await ask('2FA code from authenticator app: ', 'BAMBU_TFA');
    const t = await fetch('https://bambulab.com/api/sign-in/tfa', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tfaKey: r.json.tfaKey, tfaCode }),
    });
    const cookie = t.headers.get('set-cookie') ?? '';
    const token = /token=([^;]+)/.exec(cookie)?.[1];
    log(`  2FA → HTTP ${t.status}, token ${token ? 'received' : 'MISSING'}`);
    r = { status: t.status, json: { accessToken: token } };
  }
  const token = r.json.accessToken;
  if (!token) { log('✗ Login failed:', JSON.stringify(r.json).slice(0, 300)); process.exit(1); }
  fs.writeFileSync(TOKEN_FILE, JSON.stringify({ accessToken: token, refreshToken: r.json.refreshToken }));
  log(`✓ Logged in (token expires in ${r.json.expiresIn ?? '?'}s)`);
  return token;
}

async function getUid(token) {
  const p = await api('/v1/design-user-service/my/preference', { token });
  if (p.json?.uid) return String(p.json.uid);
  const prof = await api('/v1/user-service/my/profile', { token });
  if (prof.json?.uid) return String(prof.json.uid);
  const jwt = jwtPayload(token);
  return jwt?.uid ?? jwt?.user_id ?? jwt?.sub ?? null;
}

function connectAndTest({ url, username, password, serial, insecure = false }) {
  return new Promise((resolve) => {
    const client = mqtt.connect(url, {
      username, password, rejectUnauthorized: !insecure,
      clientId: 'n8n-spike-' + Math.random().toString(16).slice(2, 8),
      reconnectPeriod: 0, connectTimeout: 15000,
    });
    const reportTopic = `device/${serial}/report`;
    const requestTopic = `device/${serial}/request`;
    let gotStatus = false;
    const replies = [];
    const finish = (why) => {
      log(`\n— MQTT done (${why}) —`);
      log(`Status received: ${gotStatus ? 'YES' : 'NO'}`);
      if (doControl) {
        log(`Replies to control command: ${replies.length ? '' : 'NONE (likely blocked/ignored)'}`);
        replies.forEach((x) => log('  ', JSON.stringify(x)));
      }
      client.end(true); resolve();
    };
    client.on('error', (e) => { log('✗ MQTT error:', e.message); finish('error'); });
    client.on('connect', () => {
      log(`✓ MQTT connected to ${url.replace(/\/\/.*@/, '//')}`);
      client.subscribe(reportTopic, (err) => {
        if (err) { log('✗ Subscribe failed:', err.message); return finish('subscribe failed'); }
        log(`✓ Subscribed to device/${redact(serial)}/report`);
        client.publish(requestTopic, JSON.stringify({ pushing: { sequence_id: '1', command: 'pushall', version: 1, push_target: 1 } }));
        if (doControl) {
          const led = (m, seq) => ({ system: { sequence_id: seq, command: 'ledctrl', led_node: 'chamber_light', led_mode: m, led_on_time: 500, led_off_time: 500, loop_times: 0, interval_time: 0 } });
          setTimeout(() => { log('→ Sending: chamber light ON'); client.publish(requestTopic, JSON.stringify(led('on', '2001'))); }, 3000);
          setTimeout(() => { log('→ Sending: chamber light OFF'); client.publish(requestTopic, JSON.stringify(led('off', '2002'))); }, 8000);
        }
        setTimeout(() => finish('timeout'), doControl ? 15000 : 10000);
      });
    });
    client.on('message', (_t, buf) => {
      let msg; try { msg = JSON.parse(buf.toString()); } catch { return; }
      const p = msg.print;
      if (p && (p.gcode_state || p.nozzle_temper !== undefined) && !gotStatus) {
        gotStatus = true;
        log('✓ Status:', JSON.stringify({
          gcode_state: p.gcode_state, mc_percent: p.mc_percent, mc_remaining_time: p.mc_remaining_time,
          nozzle_temper: p.nozzle_temper, bed_temper: p.bed_temper, chamber_temper: p.chamber_temper,
          subtask_name: p.subtask_name, print_error: p.print_error, hms: p.hms?.length,
          ams_units: p.ams?.ams?.length, lights: p.lights_report, fw: p.upgrade_state?.new_ver_list?.[0]?.cur_ver,
        }));
        log('  top-level keys:', Object.keys(p).length);
      }
      const seq = (msg.system ?? msg.print)?.sequence_id;
      if (['2001', '2002'].includes(String(seq)) || msg.system?.command === 'ledctrl' || p?.lights_report) {
        if (doControl) replies.push(msg.system ?? { lights_report: p.lights_report, result: p.result, reason: p.reason, err_code: p.err_code });
      }
    });
  });
}

async function runCloud() {
  log('== Cloud test ==');
  const token = await cloudLogin();
  const uid = await getUid(token);
  log(uid ? `✓ User id found (${redact(uid)})` : '✗ Could not determine user id');

  const b = await api('/v1/iot-service/api/user/bind', { token });
  const devs = b.json.devices ?? [];
  log(`✓ Printers: ${devs.length}`);
  devs.forEach((d, i) => log(`  [${i}] ${d.name} | product=${d.dev_product_name} model=${d.dev_model_name} online=${d.online} status=${d.print_status} serial=${redact(d.dev_id)}`));

  const t = await api('/v1/user-service/my/tasks?limit=3', { token });
  log(`✓ Task history → HTTP ${t.status}, ${t.json.tasks?.length ?? 0} entries, latest: ${t.json.tasks?.[0]?.designTitle ?? t.json.tasks?.[0]?.title ?? '-'} (${t.json.tasks?.[0]?.status ?? '-'})`);

  if (!devs.length || !uid) return;
  const idx = devs.length > 1 ? Number((await ask('Which printer [0]? ', 'BAMBU_PRINTER_INDEX')) || 0) : 0;
  await connectAndTest({ url: CLOUD_BROKER, username: `u_${uid}`, password: token, serial: devs[idx].dev_id });
}

async function runLan() {
  log('== LAN test ==');
  const ip = await ask('Printer IP: ', 'BAMBU_IP');
  const serial = await ask('Printer serial number: ', 'BAMBU_SERIAL');
  const code = await ask('LAN access code (printer display): ', 'BAMBU_ACCESS_CODE');
  await connectAndTest({ url: `mqtts://${ip}:8883`, username: 'bblp', password: code, serial, insecure: true });
}

try {
  log(`Node ${process.version}, mode=${mode}, control=${doControl}\n`);
  if (mode === 'lan') await runLan(); else await runCloud();
} catch (e) {
  log('✗ Unexpected error:', e.message);
} finally {
  rl.close();
}
