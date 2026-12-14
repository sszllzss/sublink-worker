import { describe, expect, it } from 'vitest';
import yaml from 'js-yaml';
import { ClashConfigBuilder } from '../src/builders/ClashConfigBuilder.js';
import { SingboxConfigBuilder } from '../src/builders/SingboxConfigBuilder.js';
import { parseVless } from '../src/parsers/protocols/vlessParser.js';
import { convertYamlProxyToObject } from '../src/parsers/convertYamlProxyToObject.js';
import { serializeProxyToShareUri } from '../src/parsers/shareLinkSerializer.js';

const flag = 'support-x25519mlkem768';
const encryption = 'mlkem768x25519plus.native.0rtt.' + 'A_b-'.repeat(395);
const base = 'vless://00000000-0000-4000-8000-000000000001@example.org:443?';
const reality = 'security=reality&pbk=test-key&sid=00001234&sni=cover.example&fp=chrome&flow=xtls-rprx-vision';
const clash = new ClashConfigBuilder('', 'minimal', [], null, 'zh-CN');

describe('VLESS Reality ML-KEM', () => {
    it('enables hybrid key exchange on encrypted TCP and XHTTP links and preserves YAML encryption', async () => {
        const input = ['tcp&headerType=none', 'xhttp&path=example-xh&mode=auto']
            .map((transport, i) => `${base}encryption=${encryption}&${reality}&type=${transport}#test${i}`);
        const builder = new ClashConfigBuilder(input.join('\n'), 'minimal', [], null, 'zh-CN');
        const { proxies } = yaml.load(await builder.build());
        expect(proxies).toHaveLength(2);
        for (const [i, proxy] of proxies.entries()) {
            expect(proxy).toMatchObject({
                encryption, network: i ? 'xhttp' : 'tcp', flow: 'xtls-rprx-vision',
                servername: 'cover.example', 'client-fingerprint': 'chrome',
                'reality-opts': { 'public-key': 'test-key', 'short-id': '00001234', [flag]: true }
            });
            expect(proxy).not.toHaveProperty(flag);
            delete proxy['reality-opts'][flag];
            expect(clash.convertProxy(convertYamlProxyToObject(proxy))).toMatchObject({
                encryption, 'reality-opts': { [flag]: true }
            });
        }
        expect(proxies[1]['xhttp-opts']).toMatchObject({ path: 'example-xh', mode: 'auto' });
    });

    it('preserves explicit overrides through YAML and URI without leaking metadata into sing-box', () => {
        for (const enabled of [true, false]) {
            const value = enabled ? 'none' : encryption;
            const parsed = parseVless(`${base}${reality}&encryption=${value}&${flag}=${Number(enabled)}`);
            const node = clash.convertProxy(parsed);
            expect(node['reality-opts'][flag]).toBe(enabled);
            const restored = convertYamlProxyToObject(node);
            const link = serializeProxyToShareUri(restored);
            expect(new URL(link).searchParams.get(flag)).toBe(String(enabled));
            expect(clash.convertProxy(parseVless(link))['reality-opts'][flag]).toBe(enabled);
            const singbox = new SingboxConfigBuilder('', [], [], null, 'zh-CN').convertProxy(restored);
            expect(singbox).not.toHaveProperty('_realityMlkem');
            expect(singbox.tls.reality).not.toHaveProperty(flag);
        }
    });

    it('leaves ordinary Reality and non-Reality transports unchanged', () => {
        const convert = query => clash.convertProxy(parseVless(base + query));
        expect(convert(reality + '&encryption=none')['reality-opts']).not.toHaveProperty(flag);
        expect(convert('security=tls&encryption=' + encryption)['reality-opts']).toBeUndefined();
        expect(convert('security=reality&encryption=' + encryption)['reality-opts']).not.toHaveProperty(flag);
    });
});
