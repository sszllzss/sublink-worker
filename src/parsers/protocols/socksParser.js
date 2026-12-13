import { decodeBase64 } from '../../utils.js';

function decodeURIComponentSafe(value) {
    try {
        return decodeURIComponent(value);
    } catch (_) {
        return value;
    }
}

function decodeBase64Credentials(value) {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
        return null;
    }

    try {
        const decoded = decodeBase64(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '='));
        const separator = decoded.indexOf(':');
        if (separator < 0 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(decoded)) {
            return null;
        }
        return {
            username: decoded.slice(0, separator),
            password: decoded.slice(separator + 1)
        };
    } catch (_) {
        return null;
    }
}

/**
 * Parse a SOCKS share URI. The common form uses Base64(username:password)
 * as userinfo, while plain/percent-encoded username:password is also accepted.
 */
export function parseSocks(url) {
    try {
        const match = url.match(/^socks5?:\/\/([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i);
        if (!match) {
            return null;
        }

        const authority = match[1];
        const atIndex = authority.lastIndexOf('@');
        const rawUserInfo = atIndex >= 0 ? decodeURIComponentSafe(authority.slice(0, atIndex)) : '';
        const serverPart = atIndex >= 0 ? authority.slice(atIndex + 1) : authority;
        const serverMatch = serverPart.match(/^\[([^\]]+)]:(\d+)$/) || serverPart.match(/^(.+):(\d+)$/);
        const server = serverMatch?.[1];
        const port = Number.parseInt(serverMatch?.[2], 10);
        if (!server || !Number.isInteger(port) || port < 1 || port > 65535) {
            return null;
        }

        const separator = rawUserInfo.indexOf(':');
        const credentials = separator >= 0
            ? {
                username: rawUserInfo.slice(0, separator),
                password: rawUserInfo.slice(separator + 1)
            }
            : decodeBase64Credentials(rawUserInfo);

        const config = {
            tag: match[3] ? decodeURIComponentSafe(match[3]) : 'SOCKS5',
            type: 'socks',
            server: decodeURIComponentSafe(server),
            server_port: port,
            version: '5',
            tcp_fast_open: false
        };

        if (credentials) {
            config.username = credentials.username;
            config.password = credentials.password;
        } else if (rawUserInfo) {
            config.username = rawUserInfo;
        }

        const udp = new URLSearchParams(match[2] || '').get('udp');
        if (udp !== null) {
            config.udp = udp === '1' || udp.toLowerCase() === 'true';
        }

        return config;
    } catch (e) {
        console.error('Failed to parse SOCKS URL:', e);
        return null;
    }
}
