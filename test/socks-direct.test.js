import { describe, it, expect } from 'vitest';
import yaml from 'js-yaml';
import { ProxyParser } from '../src/parsers/index.js';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { SingboxConfigBuilder } from '../src/builders/SingboxConfigBuilder.js';
import { SurgeConfigBuilder } from '../src/builders/SurgeConfigBuilder.js';
import { serializeProxyToShareUri } from '../src/parsers/shareLinkSerializer.js';

const FIRST_NODE = 'socks://ZGVtbzE6ZXhhbXBsZS1wYXNz@192.0.2.51:65535#Demo-WAN';
const SECOND_NODE = 'socks://ZGVtbzE6ZXhhbXBsZS1wYXNz@192.0.2.51:8603#Demo-USB';

describe('direct SOCKS URI support', () => {
    it('parses Base64 username and password, maximum port, and fragment name', async () => {
        const proxy = await ProxyParser.parse(FIRST_NODE);

        expect(proxy).toEqual({
            tag: 'Demo-WAN',
            type: 'socks',
            server: '192.0.2.51',
            server_port: 65535,
            version: '5',
            tcp_fast_open: false,
            username: 'demo1',
            password: 'example-pass'
        });
    });

    it('accepts unescaped Base64 userinfo containing a slash', async () => {
        const proxy = await ProxyParser.parse('socks://Pz8/Oj8/Pw==@example.com:1080#SlashAuth');

        expect(proxy).toMatchObject({
            tag: 'SlashAuth',
            server: 'example.com',
            server_port: 1080,
            username: '???',
            password: '???'
        });
    });

    it('builds both direct nodes for Clash/Mihomo', async () => {
        const builder = new ClashConfigBuilder(`${FIRST_NODE}\n${SECOND_NODE}`, 'minimal', [], null, 'zh-CN', null);
        const config = yaml.load(await builder.build());

        expect(config.proxies).toEqual(expect.arrayContaining([
            expect.objectContaining({
                name: 'Demo-WAN',
                type: 'socks5',
                server: '192.0.2.51',
                port: 65535,
                username: 'demo1',
                password: 'example-pass',
                udp: true
            }),
            expect.objectContaining({
                name: 'Demo-USB',
                type: 'socks5',
                port: 8603
            })
        ]));
    });

    it('converts the node for Sing-box and Surge', async () => {
        const proxy = await ProxyParser.parse(FIRST_NODE);
        const singbox = new SingboxConfigBuilder('', [], [], null, 'zh-CN', null).convertProxy(proxy);
        const surge = new SurgeConfigBuilder('', [], [], null, 'zh-CN', null).convertProxy(proxy);

        expect(singbox).toMatchObject({
            type: 'socks',
            version: '5',
            username: 'demo1',
            password: 'example-pass'
        });
        expect(surge).toBe('Demo-WAN = socks5, 192.0.2.51, 65535, username=demo1, password=example-pass');
    });

    it('serializes SOCKS nodes back to a share URI', async () => {
        const proxy = await ProxyParser.parse(FIRST_NODE);
        expect(serializeProxyToShareUri(proxy)).toBe(FIRST_NODE);
    });
});
