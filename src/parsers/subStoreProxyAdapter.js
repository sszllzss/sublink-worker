import { convertYamlProxyToObject } from './convertYamlProxyToObject.js';

const SUPPORTED_TYPES = new Set(['ss', 'shadowsocks', 'vmess', 'vless', 'trojan', 'hysteria2', 'tuic', 'anytls', 'socks5', 'snell']);
const TRANSPORTS = {
    vmess: new Set(['tcp', 'ws', 'http', 'h2', 'grpc']),
    vless: new Set(['tcp', 'ws', 'grpc', 'xhttp']),
    trojan: new Set(['tcp', 'ws', 'grpc'])
};

function optionalBoolean(value) {
    if (value === undefined || value === null) return undefined;
    if (value === true || value === 1 || value === '1' || value === 'true') return true;
    if (value === false || value === 0 || value === '0' || value === 'false') return false;
    throw new Error('invalid boolean');
}

export function adaptSubStoreProxies(input) {
    if (!Array.isArray(input)) {
        throw new Error('Sub-Store must return a JSON node array');
    }

    return input.map((node, index) => {
        const fail = (reason) => new Error(`Sub-Store node #${index + 1}: ${reason}`);
        if (!node || typeof node !== 'object' || Array.isArray(node)) throw fail('invalid node');
        const type = String(node.type || '').toLowerCase();
        if (!SUPPORTED_TYPES.has(type)) throw fail('unsupported protocol');
        if (type === 'snell' && ![6, '6'].includes(node.version)) throw fail('unsupported protocol version');
        const port = Number(node.port);
        if (typeof node.server !== 'string' || !node.server.trim() || !Number.isInteger(port) || port < 1 || port > 65535) {
            throw fail('invalid server or port');
        }
        if (TRANSPORTS[type] && !TRANSPORTS[type].has(node.network || 'tcp')) {
            throw fail('unsupported transport');
        }
        if (!TRANSPORTS[type] && node.network && node.network !== 'tcp') throw fail('unsupported transport');
        // 这些参数尚不能由现有构建器完整输出，拒绝整份来源以保留上一份有效缓存。
        if (node['dialer-proxy'] || node.detour || node.smux?.enabled || node['ech-opts'] || node['shadow-tls-opts'] || node['restls-opts'] || node['jls-opts']) {
            throw fail('unsupported chaining, multiplexing or TLS options');
        }
        const normalized = { ...node, type, port };
        if (type === 'snell') {
            normalized.psk = node.psk ?? node.password;
            normalized.port = node.port;
            if (node.userkey || node._userkey) throw fail('unsupported Snell options');
        }
        try {
            for (const key of ['tls', 'udp', 'tfo', 'fast-open', 'skip-cert-verify', 'zero-rtt', 'reduce-rtt', 'disable-sni']) {
                if (node[key] !== undefined) normalized[key] = optionalBoolean(node[key]);
            }
        } catch {
            throw fail('invalid boolean option');
        }
        if (type === 'socks5' && normalized.tls) throw fail('SOCKS over TLS is not supported');
        if (type === 'snell' && normalized.tls) throw fail('unsupported Snell TLS');
        if (type === 'trojan' && node['client-fingerprint'] && !node['reality-opts']) {
            throw fail('ordinary Trojan TLS fingerprint is not supported by this adapter');
        }
        if (node['reality-opts'] && !['vless', 'trojan'].includes(type)) throw fail('unsupported Reality protocol');
        if (['vmess', 'vless', 'tuic'].includes(type) && !node.uuid) throw fail('missing UUID');
        if (['ss', 'shadowsocks', 'trojan', 'hysteria2', 'tuic', 'anytls'].includes(type) && typeof node.password !== 'string') {
            throw fail('missing password');
        }
        if (['ss', 'shadowsocks'].includes(type) && !(node.cipher || node.method)) throw fail('missing cipher');

        const name = typeof node.name === 'string' && node.name.trim() ? node.name : `${type} ${node.server}:${port}`;
        normalized.name = name;
        const proxy = type === 'socks5'
            ? { type: 'socks', tag: name, server: node.server, server_port: port, username: node.username, password: node.password }
            : convertYamlProxyToObject(normalized);
        if (!proxy) throw fail('invalid node parameters');

        if (normalized.udp !== undefined) proxy.udp = normalized.udp;
        delete proxy.network;
        if (['tcp', 'udp'].includes(node._network)) proxy.network = node._network;
        else if (normalized.udp === false && !['hysteria2', 'tuic'].includes(type)) proxy.network = 'tcp';
        if (normalized.tfo !== undefined) proxy.tcp_fast_open = normalized.tfo;
        if (type === 'vless') proxy.security = node.encryption ?? node.security ?? 'none';
        if (proxy.tls?.enabled) {
            if (node.alpn !== undefined) {
                proxy.tls.alpn = Array.isArray(node.alpn) ? [...node.alpn] : [node.alpn];
            }
            if (node['client-fingerprint']) {
                proxy.tls.utls = { enabled: true, fingerprint: node['client-fingerprint'] };
            }
        }
        if (node['reality-opts'] && (!proxy.tls?.enabled || !node['reality-opts']['public-key'])) {
            throw fail('Reality requires TLS and a public key');
        }
        return proxy;
    });
}
