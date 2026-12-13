import { adaptSubStoreProxies } from '../parsers/subStoreProxyAdapter.js';
import { InvalidPayloadError } from './errors.js';

export function getSubStoreRequest(input) {
    try {
        const url = new URL(input);
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error();
        const match = url.pathname.match(/^(.*\/(?:download\/collection|share\/col|share\/sub))\/([^/]+)(?:\/[^/]+)?\/?$/)
            || url.pathname.match(/^(.*\/download)\/([^/]+)(?:\/[^/]+)?\/?$/);
        if (!match || (match[1].endsWith('/download') && match[2] === 'collection')) throw new Error();
        const name = decodeURIComponent(match[2]);
        url.pathname = `${match[1]}/${match[2]}`;
        url.hash = '';
        url.searchParams.delete('platform');
        url.searchParams.delete('produceType');
        url.searchParams.set('target', 'JSON');
        url.searchParams.set('ignoreFailedRemoteSub', 'disabled');
        return { url: url.toString(), name };
    } catch {
        throw new InvalidPayloadError('Sub-Store: use a subscription or collection download/share URL');
    }
}

export async function fetchSubStoreSource(input, userAgent, { timeoutMs = 15000 } = {}) {
    const { url, name } = getSubStoreRequest(input);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            headers: { Accept: 'application/json', ...(userAgent ? { 'User-Agent': userAgent } : {}) },
            signal: controller.signal
        });
        if (!response.ok) throw new Error(`Sub-Store HTTP ${response.status}`);
        let nodes;
        try {
            nodes = JSON.parse(await response.text());
        } catch {
            throw new Error('Sub-Store returned invalid JSON');
        }
        const proxies = adaptSubStoreProxies(nodes);
        if (proxies.length === 0) throw new Error('Sub-Store returned no nodes; previous cache retained');
        return { proxies, profileName: name };
    } catch (error) {
        if (controller.signal.aborted) throw new Error('Sub-Store request timed out');
        // 网络错误可能包含完整 URL；状态和解析错误可安全展示，其他错误不回显凭证。
        if (error?.message?.startsWith('Sub-Store')) throw error;
        throw new Error('Sub-Store request failed');
    } finally {
        clearTimeout(timer);
    }
}
