import { afterEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { adaptSubStoreProxies } from '../src/parsers/subStoreProxyAdapter.js';
import { fetchSubStoreSource, getSubStoreRequest } from '../src/services/subStoreService.js';
import { AggregatorService } from '../src/services/aggregatorService.js';
import { AggregatorScheduler } from '../src/services/aggregatorScheduler.js';
import { MemoryKVAdapter } from '../src/adapters/kv/memoryKv.js';
import { createApp } from '../src/app/createApp.jsx';
import { aggregatorLogicFn } from '../src/components/aggregatorLogic.js';

const uuid = 'e7b0699e-fb3a-4c3f-9237-92355b6904cc';
const collectionUrl = 'https://substore.example/private/share/col/My%20Collection?token=secret';
const nodes = [
    { type: 'vless', name: 'Reality', server: 'reality.example', port: 443, uuid, tls: true, servername: 'cover.example', 'skip-cert-verify': false, 'client-fingerprint': 'chrome', 'reality-opts': { 'public-key': 'test-public-key', 'short-id': 'abcd' }, flow: 'xtls-rprx-vision', udp: false, alpn: ['h2'], tfo: true },
    { type: 'vmess', name: 'WebSocket', server: 'ws.example', port: 443, uuid, cipher: 'auto', tls: true, servername: 'cdn.example', 'client-fingerprint': 'firefox', alpn: ['http/1.1'], network: 'ws', 'ws-opts': { path: '/ws', headers: { Host: 'cdn.example' } }, udp: true },
    { type: 'trojan', name: 'Trojan', server: 'trojan.example', port: 443, password: 'pass', sni: 'sni.example', 'skip-cert-verify': false, network: 'grpc', 'grpc-opts': { 'grpc-service-name': 'tunnel' }, udp: false },
    { type: 'ss', name: 'SS', server: 'ss.example', port: 8388, cipher: 'aes-128-gcm', password: 'pass', plugin: 'obfs', 'plugin-opts': { mode: 'http', host: 'cover.example' } },
    { type: 'hysteria2', name: 'HY2', server: 'hy2.example', port: 443, password: 'pass', sni: 'cover.example', obfs: 'salamander', 'obfs-password': 'obfs-pass' },
    { type: 'tuic', name: 'TUIC', server: 'tuic.example', port: 443, uuid, password: 'pass', sni: 'cover.example', alpn: ['h3'], 'congestion-controller': 'bbr' },
    { type: 'anytls', name: 'AnyTLS', server: 'anytls.example', port: 443, password: 'pass', sni: 'cover.example', 'idle-session-timeout': '30s' },
    { type: 'socks5', name: 'SOCKS', server: 'socks.example', port: 1080, username: 'user', password: 'pass', udp: true },
    { type: 'vless', name: 'XHTTP', server: 'xhttp.example', port: 443, uuid, tls: true, servername: 'cdn.example', network: 'xhttp', 'xhttp-opts': { path: '/x', host: 'cdn.example', mode: 'auto', 'download-settings': { server: 'download.example', port: 443, tls: true, servername: 'download.example' } } }
];
const respond = (body = nodes) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

describe('Sub-Store download contract', () => {
    it.each([
        ['/private/download/collection/Combo/mihomo', '/private/download/collection/Combo'],
        ['/private/download/Single/Surge', '/private/download/Single'],
        ['/share/col/Combo/ClashMeta', '/share/col/Combo'],
        ['/share/sub/Single', '/share/sub/Single']
    ])('requests JSON through %s', (input, expected) => {
        const result = getSubStoreRequest(`https://substore.example${input}?token=secret&target=Surge&platform=Surge&produceType=internal#args`);
        const url = new URL(result.url);
        expect(url.pathname).toBe(expected);
        expect(url.searchParams.get('token')).toBe('secret');
        expect(url.searchParams.get('target')).toBe('JSON');
        expect(url.searchParams.get('ignoreFailedRemoteSub')).toBe('disabled');
        expect(url.searchParams.has('platform')).toBe(false);
        expect(url.searchParams.has('produceType')).toBe(false);
        expect(url.hash).toBe('');
    });

    it.each(['file:///download/test', 'https://user:pass@host/download/test', 'https://host/api/collections', 'https://host/download/collection', 'https://host/share/col/%ZZ'])('rejects invalid URL %s', (url) => {
        expect(() => getSubStoreRequest(url)).toThrow('Sub-Store:');
    });

    it('fetches processed JSON with the source UA and keeps the collection name', async () => {
        const fetcher = vi.fn(async () => respond());
        vi.stubGlobal('fetch', fetcher);
        const result = await fetchSubStoreSource(collectionUrl, 'clash.meta');
        expect(result.profileName).toBe('My Collection');
        expect(result.proxies).toHaveLength(nodes.length);
        expect(fetcher.mock.calls[0][1].headers['User-Agent']).toBe('clash.meta');
        expect(new URL(fetcher.mock.calls[0][0]).searchParams.get('token')).toBe('secret');
    });

    it.each([
        [() => new Response('secret response', { status: 403 }), 'Sub-Store HTTP 403'],
        [() => new Response('<html>secret</html>'), 'invalid JSON'],
        [() => respond({ status: 'failed' }), 'JSON node array'],
        [() => respond([]), 'no nodes'],
        [() => respond([nodes[0], { type: 'unknown' }]), 'unsupported protocol']
    ])('rejects failed or unusable upstream results', async (response, message) => {
        vi.stubGlobal('fetch', async () => response());
        await expect(fetchSubStoreSource(collectionUrl)).rejects.toThrow(message);
    });

    it('does not expose URL credentials in network errors', async () => {
        vi.stubGlobal('fetch', async () => { throw new Error(collectionUrl); });
        await expect(fetchSubStoreSource(collectionUrl)).rejects.toThrow(/^Sub-Store request failed$/);
    });

    it('aborts a stalled request', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', (_, { signal }) => new Promise((resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        }));
        const pending = expect(fetchSubStoreSource(collectionUrl, '', { timeoutMs: 50 })).rejects.toThrow('timed out');
        await vi.advanceTimersByTimeAsync(51);
        await pending;
    });

    it('keeps the timeout active while reading the response body', async () => {
        vi.useFakeTimers();
        vi.stubGlobal('fetch', async (_, { signal }) => new Response(new ReadableStream({
            start(controller) {
                signal.addEventListener('abort', () => controller.error(new Error('aborted body')), { once: true });
            }
        })));
        const pending = expect(fetchSubStoreSource(collectionUrl, '', { timeoutMs: 50 })).rejects.toThrow('timed out');
        await vi.advanceTimersByTimeAsync(51);
        await pending;
    });
});

describe('Sub-Store node adaptation', () => {
    it('preserves credentials, Reality, TLS, UDP and transport parameters without changing the input', () => {
        const original = JSON.stringify(nodes);
        const proxies = adaptSubStoreProxies(nodes);
        expect(proxies[0]).toMatchObject({ tag: 'Reality', server_port: 443, uuid, flow: 'xtls-rprx-vision', udp: false, network: 'tcp', tcp_fast_open: true, tls: { enabled: true, server_name: 'cover.example', insecure: false, alpn: ['h2'], utls: { fingerprint: 'chrome' }, reality: { public_key: 'test-public-key', short_id: 'abcd' } } });
        expect(proxies[1]).toMatchObject({ transport: { type: 'ws', path: '/ws', headers: { Host: 'cdn.example' } }, tls: { utls: { fingerprint: 'firefox' } }, udp: true });
        expect(proxies[1].network).toBeUndefined();
        expect(proxies[2]).toMatchObject({ udp: false, transport: { type: 'grpc', service_name: 'tunnel' } });
        expect(proxies[3]).toMatchObject({ type: 'shadowsocks', method: 'aes-128-gcm', password: 'pass', plugin_opts: { mode: 'http' } });
        expect(proxies[4]).toMatchObject({ obfs: { type: 'salamander', password: 'obfs-pass' } });
        expect(proxies[5]).toMatchObject({ congestion_control: 'bbr', tls: { alpn: ['h3'] } });
        expect(proxies[7]).toMatchObject({ type: 'socks', username: 'user', password: 'pass' });
        expect(proxies[8]).toMatchObject({ transport: { type: 'xhttp', path: '/x', host: 'cdn.example', mode: 'auto', download_settings: { server: 'download.example', server_name: 'download.example', tls: true } } });
        expect(JSON.stringify(nodes)).toBe(original);
    });

    it.each([
        { type: 'hysteria' },
        { port: 0 },
        { port: 65536 },
        { network: 'kcp' },
        { uuid: '' },
        { 'reality-opts': { 'short-id': 'abcd' } },
        { udp: 'unknown' },
        { 'dialer-proxy': 'another-node' },
        { smux: { enabled: true } }
    ])('rejects nodes that cannot be represented safely: %j', (fields) => {
        expect(() => adaptSubStoreProxies([{ ...nodes[0], ...fields }])).toThrow('Sub-Store node #1:');
    });

    it('rejects TLS and transport options unsupported by the existing builders', () => {
        expect(() => adaptSubStoreProxies([{ ...nodes[2], 'client-fingerprint': 'chrome' }])).toThrow('ordinary Trojan');
        expect(() => adaptSubStoreProxies([{ ...nodes[6], network: 'ws' }])).toThrow('unsupported transport');
        expect(() => adaptSubStoreProxies([{ ...nodes[7], tls: true }])).toThrow('SOCKS over TLS');
        expect(() => adaptSubStoreProxies([{ ...nodes[0], 'shadow-tls-opts': { password: 'pass' } }])).toThrow('TLS options');
    });
});

describe('Sub-Store aggregator integration', () => {
    it('keeps the source type when editing and leaves legacy source storage compatible', async () => {
        const service = new AggregatorService(new MemoryKVAdapter());
        const source = { type: 'sub-store', url: collectionUrl, prefix: 'Sub', name: 'Collection' };
        const agg = await service.create('user', { airportSources: [source, { url: 'https://airport.example/sub' }] });
        const updated = await service.update(agg.id, 'user', { name: 'Edited' });
        expect(updated.airportSources[0]).toMatchObject(source);
        expect(updated.airportSources[1]).not.toHaveProperty('type');
        const fakeWindow = {};
        new Function('window', `(${aggregatorLogicFn.toString()})();`)(fakeWindow);
        const form = fakeWindow.aggData();
        form.restoreCustomRules = vi.fn();
        form.openEdit(updated);
        expect(form.form.airportSources[0].type).toBe('sub-store');
        expect(form.form.airportSources[1].type).toBe('subscription');
    });

    it('resolves collection metadata using the same adapter', async () => {
        vi.stubGlobal('fetch', async () => respond());
        const service = new AggregatorService(new MemoryKVAdapter());
        expect(await service.resolveAirportSourceMeta({ type: 'sub-store', url: collectionUrl })).toMatchObject({ name: 'My Collection', prefix: 'My Collection' });
    });

    it.each([403, 'empty', 'unsupported'])('retains only the failed Sub-Store cache on %s during scheduled refresh', async (failure) => {
        const kv = new MemoryKVAdapter();
        const service = new AggregatorService(kv);
        vi.stubGlobal('fetch', async () => respond([nodes[0]]));
        const agg = await service.create('user', { airportSources: [{ type: 'sub-store', url: collectionUrl, prefix: 'Sub' }, { url: 'https://airport.example/sub', prefix: 'Airport' }] });
        service._fetchSourceWithMeta = async () => ({ proxies: [{ type: 'trojan', tag: 'Old', server: 'old.example', server_port: 443, password: 'pass' }] });
        const first = await service.refresh(agg.id);
        const next = { ...first, lastRefresh: 1 };
        await kv.put(`agg:${agg.id}`, JSON.stringify(next));
        vi.stubGlobal('fetch', async (url) => {
            if (new URL(url).hostname === 'airport.example') return new Response('trojan://pass@new.example:443#New');
            if (failure === 403) return new Response('secret', { status: 403 });
            return respond(failure === 'empty' ? [] : [{ type: 'snell', version: 5 }]);
        });
        const logger = { info: vi.fn(), error: vi.fn() };
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        await new AggregatorScheduler(kv, logger).tick();
        const refreshed = await service.get(agg.id);
        expect(refreshed.cachedProxies.map(p => p.tag)).toEqual(['Sub Reality', 'Airport New']);
        expect(refreshed.airportRefreshResults.map(r => r.status)).toEqual(['error', 'success']);
        expect(log.mock.calls.flat().join(' ')).not.toContain('token=secret');
        expect(log.mock.calls.flat().join(' ')).not.toContain('/private/');
    });

    it('serves a complete Clash config through existing auth and output routes', async () => {
        const app = createApp({ kv: new MemoryKVAdapter() });
        vi.stubGlobal('fetch', async () => respond());
        const jsonRequest = (method, body, cookie) => ({ method, headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
        const registered = await app.request('/api/auth/register', jsonRequest('POST', { username: 'test-user', password: 'test-password' }));
        expect(registered.status).toBe(200);
        const login = await app.request('/api/auth/login', jsonRequest('POST', { username: 'test-user', password: 'test-password' }));
        const cookie = login.headers.get('set-cookie').split(';')[0];
        const created = await app.request('/api/aggregators', jsonRequest('POST', {
            name: 'Sub-Store integration',
            airportSources: [{ type: 'sub-store', url: collectionUrl, prefix: 'Sub', name: 'Collection' }],
            directNodeGroups: [{ prefix: 'Manual', content: 'trojan://pass@manual.example:443?sni=manual.example#Local' }],
            preferredIpGroups: [{ prefix: 'Preferred', node: 'trojan://pass@origin.example:443?sni=cover.example#IP', ips: '192.0.2.1\n192.0.2.2' }],
            selectedRules: ['minimal']
        }, cookie));
        expect(created.status).toBe(200);
        const agg = await created.json();
        const denied = await app.request(`/api/aggregators/${agg.id}/refresh`, { method: 'POST' });
        expect(denied.status).toBe(401);
        const refreshed = await app.request(`/api/aggregators/${agg.id}/refresh`, { method: 'POST', headers: { Cookie: cookie } });
        expect(refreshed.status).toBe(200);
        expect((await refreshed.json()).cachedProxyCount).toBe(nodes.length + 3);

        const response = await app.request(`/agg/${agg.id}/clash`);
        expect(response.status).toBe(200);
        const config = yaml.load(await response.text());
        const byName = Object.fromEntries(config.proxies.map(p => [p.name, p]));
        expect(byName['Sub Reality']).toMatchObject({ uuid, servername: 'cover.example', 'client-fingerprint': 'chrome', 'reality-opts': { 'public-key': 'test-public-key', 'short-id': 'abcd' }, udp: false, flow: 'xtls-rprx-vision', alpn: ['h2'] });
        expect(byName['Sub WebSocket']).toMatchObject({ 'client-fingerprint': 'firefox', alpn: ['http/1.1'], 'ws-opts': { path: '/ws', headers: { Host: 'cdn.example' } } });
        expect(byName['Sub Trojan']).toMatchObject({ sni: 'sni.example', udp: false, 'grpc-opts': { 'grpc-service-name': 'tunnel' } });
        expect(byName['Sub XHTTP']['xhttp-opts']['download-settings']).toMatchObject({ server: 'download.example', servername: 'download.example' });
        expect(byName['Preferred IP [192.0.2.1]']).toMatchObject({ server: '192.0.2.1', sni: 'cover.example' });
        expect(config['proxy-groups'].find(g => g.name === '✈️ Collection').proxies).toContain('Sub Reality');
        const validNames = new Set(['DIRECT', 'REJECT', ...config.proxies.map(p => p.name), ...config['proxy-groups'].map(g => g.name)]);
        for (const group of config['proxy-groups']) {
            for (const name of group.proxies || []) expect(validNames.has(name), `dangling group member: ${name}`).toBe(true);
        }
        expect(config.rules.length).toBeGreaterThan(0);
        expect(config.dns).toBeDefined();
        expect(JSON.stringify(config)).not.toContain('_aggregator');
        expect(JSON.stringify(config)).not.toContain('token=secret');
    });
});
