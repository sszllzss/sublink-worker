import { decodeBase64 } from '../../utils.js';

const MODES = new Set(['default', 'unshaped', 'unsafe-raw']);
const SHADOWROCKET_PREFIX = 'chacha20-ietf-poly1305:';

// URI、Mihomo、Surge 和 Sub-Store 共用同一套 V6 校验，避免把旧版本误转为 V6。
export function normalizeSnell(node) {
    const { version, mode = 'default', psk, server, port, name } = node;
    if (version !== 6 && version !== '6') return null;
    if (!MODES.has(mode) || node.obfs || node['obfs-opts'] || node.plugin || node['shadow-tls-password']) return null;
    if (typeof psk !== 'string' || !psk.trim() || /[\r\n\0]/.test(psk)) return null;
    const keyLength = new TextEncoder().encode(psk).length;
    if (keyLength < 12 || keyLength > 255) return null;
    if (typeof server !== 'string' || !server || /[\s,/?#@\\=]/.test(server)) return null;
    if (!['string', 'number'].includes(typeof port) || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) return null;
    if (name != null && (typeof name !== 'string' || /[\r\n\0]/.test(name))) return null;

    const proxy = {
        type: 'snell', tag: name || 'Snell V6', server, server_port: Number(port),
        psk, version: 6, mode
    };
    for (const [key, value] of Object.entries({
        reuse: node.reuse, tcp_fast_open: node.tfo ?? node['fast-open'], udp: node.udp ?? node['udp-relay']
    })) {
        if (value == null) continue;
        if ([true, 1, '1', 'true'].includes(value)) proxy[key] = true;
        else if ([false, 0, '0', 'false'].includes(value)) proxy[key] = false;
        else return null;
    }
    if (proxy.udp === false) proxy.network = 'tcp';
    return proxy;
}

export function parseSnell(url) {
    try {
        const match = /^snell:\/\/([^?#]+)(?:\?([^#]*))?(?:#(.*))?$/.exec(url);
        if (!match) return null;
        const [, authority, query, fragment] = match;
        const params = Object.fromEntries(new URLSearchParams(query));
        let payload = authority;
        const encoded = !authority.includes('@');
        if (encoded) {
            const base64 = decodeURIComponent(authority).replace(/-/g, '+').replace(/_/g, '/');
            if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64) || base64.replace(/=+$/, '').length % 4 === 1) return null;
            const decoded = decodeBase64(base64);
            if (!decoded.startsWith(SHADOWROCKET_PREFIX) || decoded.includes('\uFFFD')) return null;
            payload = decoded.slice(SHADOWROCKET_PREFIX.length);
        }
        const at = payload.lastIndexOf('@');
        if (at < 1) return null;
        const endpoint = /^(?:\[([a-fA-F0-9:.]+)\]|([^:[\]]+)):(\d+)$/.exec(payload.slice(at + 1));
        if (!endpoint) return null;
        const key = payload.slice(0, at);
        return normalizeSnell({
            ...params, name: decodeURIComponent(fragment || ''),
            psk: encoded ? key : decodeURIComponent(key),
            server: endpoint[1] || endpoint[2], port: endpoint[3]
        });
    } catch {
        return null;
    }
}

export function toClashSnell(proxy) {
    if (proxy.version !== 6) return null;
    return {
        name: proxy.tag, type: 'snell', server: proxy.server, port: proxy.server_port,
        psk: proxy.psk, version: proxy.version, mode: proxy.mode,
        ...(proxy.reuse !== undefined ? { reuse: proxy.reuse } : {}),
        ...(proxy.tcp_fast_open !== undefined ? { tfo: proxy.tcp_fast_open } : {}),
        udp: proxy.udp ?? (proxy.network !== 'tcp')
    };
}
