import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { createApp } from '../src/app/createApp.jsx';
import { ProxyParser } from '../src/parsers/ProxyParser.js';
import { serializeProxyToShareUri } from '../src/parsers/shareLinkSerializer.js';
import { adaptSubStoreProxies } from '../src/parsers/subStoreProxyAdapter.js';
import { parseSubscriptionContent } from '../src/parsers/subscription/subscriptionContentParser.js';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { SingboxConfigBuilder } from '../src/builders/SingboxConfigBuilder.js';
import { SurgeConfigBuilder } from '../src/builders/SurgeConfigBuilder.js';
import { decodeBase64, encodeBase64 } from '../src/utils.js';

const psk = '11111111-1111-4111-8111-111111111111';
const endpoint = '192.0.2.1:11184';
const throne = `snell://${psk}@${endpoint}?version=6&reuse=true&mode=default#US%20V6`;
const payload = btoa(`chacha20-ietf-poly1305:${psk}@${endpoint}`);
const rocket = `snell://${payload}?tfo=1&version=6&reuse=1&mode=default&udp=1#US%20V6`;
const proxy = { type: 'snell', tag: 'US V6', server: '192.0.2.1', server_port: 11184, psk, version: 6, mode: 'default', reuse: true };
const node = { name: 'US V6', type: 'snell', server: proxy.server, port: 11184, psk, version: 6, mode: 'default', reuse: true, tfo: true, udp: true };

describe('Snell V6', () => {
    it('keeps both same-name variants in the source group using the final output names', async () => {
        const name = '🧩 VPS-洛杉矶';
        const input = await Promise.all([throne, rocket].map(async uri => ({
            ...await ProxyParser.parse(uri), _aggregatorSourceGroupName: name
        })));
        for (const Builder of [ClashConfigBuilder, SingboxConfigBuilder, SurgeConfigBuilder]) {
            const builder = new Builder('', [], []);
            builder.setPreParsedProxies(input);
            await builder.build();
            expect(builder.getAggregatedSourceGroups()).toEqual([{ name, proxies: ['US V6', 'US V6 2'] }]);
            if (builder instanceof ClashConfigBuilder) {
                expect(builder.config['proxy-groups'].find(g => g.name === name).proxies).toEqual(['US V6', 'US V6 2']);
            }
        }
        expect(input.map(p => p.tag)).toEqual(['US V6', 'US V6']);
    });

    it('reads both URI variants and preserves credentials across encodings', async () => {
        expect(await ProxyParser.parse(throne)).toEqual(proxy);
        expect(await ProxyParser.parse(rocket)).toEqual({ ...proxy, tcp_fast_open: true, udp: true });
        const special = await ProxyParser.parse('snell://test%40%3A%25%2Bsecret@[2001:db8::1]:443?version=6&mode=unshaped&reuse=false&tfo=0&udp=0#%E7%BE%8E');
        expect(special).toMatchObject({ psk: 'test@:%+secret', tag: '美', server: '2001:db8::1', mode: 'unshaped', reuse: false, tcp_fast_open: false, udp: false, network: 'tcp' });
        for (const format of ['throne', 'shadowrocket']) {
            expect(await ProxyParser.parse(serializeProxyToShareUri(special, format))).toEqual(special);
        }
    });

    it.each(['bad!', 'short@host:443?version=6', 'key@host:0?version=6', 'key@host:65536?version=6', '@host:443?version=6',
        'key@host:443', 'key@host:443?version=5', 'key@host:443?version=6&reuse=bad',
        'key@host:443?version=6&mode=bad', 'key%0Afield@host:443?version=6'
    ])('rejects invalid or unsupported inputs %s', async value => {
        expect(await ProxyParser.parse('snell://' + value.replace('key', psk))).toBeNull();
    });

    it('converts Base64 subscriptions and reimports Mihomo and Surge configurations', async () => {
        const clash = await new ClashConfigBuilder(encodeBase64(rocket), [], []).build();
        expect(yaml.load(clash).proxies).toContainEqual(node);
        const surge = await new SurgeConfigBuilder(rocket, [], []).build();
        expect(surge).toContain(`US V6 = snell, 192.0.2.1, 11184, psk=${psk}, version=6, mode=default, reuse=true, tfo=true`);
        expect(parseSubscriptionContent(clash).proxies).toContainEqual(await ProxyParser.parse(rocket));
        expect(parseSubscriptionContent(surge).proxies).toContainEqual({ ...proxy, tcp_fast_open: true });
        const json = JSON.stringify({ outbounds: [{ ...proxy, network: 'tcp' }] });
        expect(yaml.load(await new ClashConfigBuilder(json, [], []).build()).proxies[0]).toMatchObject({ psk, version: 6, udp: false });
    });

    it('maps Sub-Store flags and strips aggregation metadata from sing-box', () => {
        const [parsed] = adaptSubStoreProxies([{ ...node, version: '6', reuse: '0', udp: 'false', tfo: '1' }]);
        const output = new SingboxConfigBuilder('', [], []).convertProxy({ ...parsed, _rawUri: rocket, _aggregatorSourceKey: 'airport:0' });
        expect(output).toEqual({ ...proxy, reuse: false, network: 'tcp', tcp_fast_open: true });
        for (const bad of [{ version: 4 }, { psk: '' }, { mode: 'bad' }, { reuse: 'invalid' }, { 'obfs-opts': { mode: 'http' } }]) {
            expect(() => adaptSubStoreProxies([node, { ...node, ...bad }])).toThrow('Sub-Store node #2');
        }
    });

    it('only includes Snell in sing-box groups for compatible versions', async () => {
        const app = createApp();
        const path = '/singbox?config=' + encodeURIComponent(throne + '\ntrojan://pass@example.com:443#other');
        const current = await (await app.request(path + '&singbox_version=1.14')).json();
        expect(current.outbounds).toContainEqual(proxy);
        const old = await (await app.request(path, { headers: { 'User-Agent': 'sing-box/1.13.1' } })).json();
        expect(old.outbounds.some(p => p.tag === 'other')).toBe(true);
        expect(JSON.stringify(old.outbounds)).not.toContain('US V6');
    });

    it('uses the client UA or explicit format for mixed URI subscriptions', async () => {
        const app = createApp();
        const other = 'trojan://pass@example.com:443#other';
        const path = '/xray?config=' + encodeURIComponent(throne + '\n' + other);
        const headers = { 'User-Agent': 'Shadowrocket/2' };
        const result = decodeBase64(await (await app.request(path, { headers })).text());
        expect(result).toBe(`snell://${payload}?version=6&reuse=1&mode=default#US%20V6\n${other}`);
        const explicit = await app.request(path + '&snell_format=throne', { headers });
        expect(decodeBase64(await explicit.text())).toBe(throne + '\n' + other);
    });
});
