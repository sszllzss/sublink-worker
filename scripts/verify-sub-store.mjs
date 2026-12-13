import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import yaml from 'js-yaml';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';

const bundle = process.argv[2];
if (!bundle) {
    throw new Error('Usage: npm run test:sub-store -- /path/to/official/sub-store.bundle.js');
}

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const temporaryRoot = path.join(projectRoot, '.wrangler');
await fs.mkdir(temporaryRoot, { recursive: true });
const directory = await fs.mkdtemp(path.join(temporaryRoot, 'sub-store-smoke-'));
let backend;
let backendOutput = '';
const kv = new MemoryKVAdapter();

try {
    await fs.mkdir(path.join(directory, 'data'));
    await fs.copyFile(path.resolve(bundle), path.join(directory, 'sub-store.cjs'));
    await build({
        entryPoints: [path.join(projectRoot, 'src/app/createApp.jsx')],
        outfile: path.join(directory, 'app.cjs'),
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node18'
    });
    const { createApp } = createRequire(import.meta.url)(path.join(directory, 'app.cjs'));
    const reservation = net.createServer();
    reservation.listen(0, '127.0.0.1');
    await once(reservation, 'listening');
    const port = reservation.address().port;
    await new Promise(resolve => reservation.close(resolve));
    const base = `http://127.0.0.1:${port}`;
    backend = spawn(process.execPath, [path.join(directory, 'sub-store.cjs')], {
        cwd: directory,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            PATH: process.env.PATH || '',
            ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}),
            TEMP: directory,
            TMP: directory,
            SUB_STORE_DATA_BASE_PATH: path.join(directory, 'data'),
            SUB_STORE_BACKEND_API_HOST: '127.0.0.1',
            SUB_STORE_BACKEND_API_PORT: String(port),
            SUB_STORE_FRONTEND_BACKEND_PATH: '/',
            SUB_STORE_CORS_ALLOWED_ORIGINS: base
        }
    });
    backend.stdout.on('data', chunk => { backendOutput = (backendOutput + chunk).slice(-8000); });
    backend.stderr.on('data', chunk => { backendOutput = (backendOutput + chunk).slice(-8000); });
    let ready = false;
    let upstreamEnvironment;
    for (let attempt = 0; attempt < 100; attempt++) {
        if (backend.exitCode !== null) throw new Error(`Sub-Store exited during startup:\n${backendOutput}`);
        try {
            const response = await fetch(`${base}/api/utils/env`, { signal: AbortSignal.timeout(1000) });
            if (response.ok) {
                upstreamEnvironment = await response.json();
                ready = true;
                break;
            }
        } catch { /* 等待临时后端启动 */ }
        await delay(100);
    }
    assert(ready, `Sub-Store startup timed out:\n${backendOutput}`);

    const post = async (url, body) => {
        const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000) });
        assert(response.ok, `Upstream HTTP ${response.status}: ${await response.text()}`);
    };
    const uuid = 'e7b0699e-fb3a-4c3f-9237-92355b6904cc';
    await post(`${base}/api/subs`, {
        name: 'smoke-local', source: 'local', noFlow: true,
        content: yaml.dump({ proxies: [
            { name: 'Before Snell', type: 'snell', server: 'snell.example', port: 11184, psk: uuid, version: 6, reuse: true, mode: 'default', udp: true, tfo: true },
            { name: 'Before Reality', type: 'vless', server: 'reality.example', port: 443, uuid, tls: true, servername: 'cover.example', 'client-fingerprint': 'chrome', 'reality-opts': { 'public-key': 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'short-id': 'abcd' }, flow: 'xtls-rprx-vision' },
            { name: 'Before WS', type: 'vmess', server: 'ws.example', port: 443, uuid, cipher: 'auto', tls: true, servername: 'cdn.example', network: 'ws', 'ws-opts': { path: '/ws', headers: { Host: 'cdn.example' } } },
            { name: 'Before Trojan', type: 'trojan', server: 'trojan.example', port: 443, password: 'test-password', sni: 'cover.example' }
        ] })
    });
    await post(`${base}/api/collections`, {
        name: 'smoke-collection', subscriptions: ['smoke-local'], noFlow: true,
        process: [{ type: 'Regex Rename Operator', args: [{ expr: '^Before ', now: 'After ' }] }]
    });

    const app = createApp({ kv });
    const appPost = async (url, body, cookie) => {
        const response = await app.request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
        assert(response.ok, `Sublink HTTP ${response.status}: ${await response.clone().text()}`);
        return response;
    };
    await appPost('/api/auth/register', { username: 'smoke-user', password: 'test-password' });
    const login = await appPost('/api/auth/login', { username: 'smoke-user', password: 'test-password' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const created = await appPost('/api/aggregators', {
        name: 'Real Sub-Store smoke test',
        airportSources: [{ type: 'sub-store', url: `${base}/download/collection/smoke-collection`, prefix: 'Sub', name: 'Collection' }],
        directNodeGroups: [{ prefix: 'Manual', content: 'trojan://pass@manual.example:443?sni=manual.example#Local' }],
        preferredIpGroups: [{ prefix: 'Preferred', node: 'trojan://pass@origin.example:443?sni=cover.example#IP', ips: '192.0.2.1\n192.0.2.2' }]
    }, cookie);
    const agg = await created.json();
    const refreshed = await (await appPost(`/api/aggregators/${agg.id}/refresh`, {}, cookie)).json();
    assert.equal(refreshed.cachedProxyCount, 7, JSON.stringify(refreshed));
    assert.equal(refreshed.airportRefreshResults[0].status, 'success');
    const response = await app.request(`/agg/${agg.id}/clash`);
    assert.equal(response.status, 200);
    const config = yaml.load(await response.text());
    const reality = config.proxies.find(p => p.name === 'Sub After Reality');
    assert(reality, 'Sub-Store collection rename processor was not applied');
    assert.equal(reality['reality-opts']['short-id'], 'abcd');
    assert.equal(reality.servername, 'cover.example');
    const snell = config.proxies.find(p => p.name === 'Sub After Snell');
    assert.deepEqual(snell, { name: 'Sub After Snell', type: 'snell', server: 'snell.example', port: 11184, psk: uuid, version: 6, mode: 'default', reuse: true, udp: true, tfo: true });
    const singbox = await (await app.request(`/agg/${agg.id}/singbox`)).json();
    assert.deepEqual(singbox.outbounds.find(o => o.tag === snell.name), {
        tag: snell.name, type: 'snell', server: snell.server, server_port: snell.port,
        psk: uuid, version: 6, mode: 'default', reuse: true, tcp_fast_open: true
    });
    const rocket = await (await app.request(`/agg/${agg.id}/xray?snell_format=shadowrocket`)).text();
    assert(atob(rocket).includes('snell://' + btoa(`chacha20-ietf-poly1305:${uuid}@snell.example:11184`)));
    assert.equal(config.proxies.find(p => p.name === 'Sub After WS')['ws-opts'].path, '/ws');
    assert(config['proxy-groups'].find(g => g.name === '✈️ Collection').proxies.includes('Sub After Reality'));
    assert.equal(config.proxies.find(p => p.name === 'Preferred IP [192.0.2.1]').sni, 'cover.example');
    assert(config.rules.length > 0);
    assert(config.dns);

    const exited = once(backend, 'exit');
    backend.kill();
    await exited;
    const failedRefresh = await (await appPost(`/api/aggregators/${agg.id}/refresh`, {}, cookie)).json();
    assert.equal(failedRefresh.cachedProxyCount, 7);
    assert.equal(failedRefresh.airportRefreshResults[0].status, 'error');
    console.log(JSON.stringify({ result: 'passed', upstreamVersion: upstreamEnvironment.data?.version, proxies: 7, checks: ['real upstream JSON', 'collection rename processor', 'complete Clash config', 'Reality/SNI/WS/Snell V6', 'manual and preferred IP groups', 'cache after backend shutdown'] }, null, 2));
} finally {
    for (const key of kv.expirations.keys()) kv.clearExpiration(key);
    if (backend && backend.exitCode === null && backend.signalCode === null) {
        const exited = once(backend, 'exit');
        backend.kill();
        await exited;
    }
    const cleanupTarget = await fs.realpath(directory);
    if (!cleanupTarget.startsWith((await fs.realpath(temporaryRoot)) + path.sep)) throw new Error('Unsafe temporary cleanup path');
    await fs.rm(cleanupTarget, { recursive: true, force: true });
}
