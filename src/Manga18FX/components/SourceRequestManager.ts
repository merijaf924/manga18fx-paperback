import {
    Cookie,
    Request,
    RequestManager,
    Response,
    SourceStateManager
} from '@paperback/types'

const CF_BODY_RE =
    /Just a moment|cf-chl-|_cf_chl_opt|cf_chl_prog|g-recaptcha|challenge-platform/i

export function headerValue(
    headers: Record<string, unknown> | undefined,
    name: string
): string {
    if (!headers) {
        return ''
    }
    const target = name.toLowerCase()
    for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === target) {
            const val = headers[key]
            if (Array.isArray(val)) {
                return String(val[0] ?? '')
            }
            return val !== undefined && val !== null ? String(val) : ''
        }
    }
    return ''
}

export function hostOf(url: string): string {
    const m = url.match(/^https?:\/\/([^/:?#]+)/i)
    return (m?.[1] ?? '').toLowerCase()
}

function cookieMatchesHost(
    cookieDomain: string | undefined,
    host: string
): boolean {
    if (!cookieDomain || !host) {
        return true
    }
    const clean = cookieDomain.replace(/^\./, '').toLowerCase()
    return host === clean || host.endsWith('.' + clean)
}

export function isCloudflareChallenge(
    status: number,
    headers: Record<string, unknown> | undefined,
    body: string
): boolean {
    if (headerValue(headers, 'cf-mitigated').toLowerCase() === 'challenge') {
        return true
    }
    if (status === 403 || status === 503) {
        if (CF_BODY_RE.test(body)) {
            return true
        }
        if (
            headerValue(headers, 'server').toLowerCase().includes('cloudflare')
        ) {
            return true
        }
    }
    return false
}

export class CloudflareError extends Error {
    readonly request: Request

    constructor(request: Request) {
        super(
            'CLOUDFLARE BYPASS REQUIRED:\n' +
                'Press the cloud icon on this source to complete ' +
                'the check, then try again.'
        )
        this.name = 'CloudflareError'
        this.request = request
    }
}

export interface RequestManagerOptions {
    requestsPerSecond?: number
    requestTimeout?: number
    stateManager?: SourceStateManager
    refererFor?: (url: string) => string
}

export function getSourceRequestManager(
    baseUrl: string,
    options: RequestManagerOptions = {}
): RequestManager {
    let hydrated = false
    let storedCookies: Record<string, string> = {}

    const manager: RequestManager = App.createRequestManager({
        requestsPerSecond: options.requestsPerSecond ?? 3,
        requestTimeout: options.requestTimeout ?? 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                if (!hydrated && options.stateManager) {
                    hydrated = true
                    try {
                        const saved = (await options.stateManager.retrieve(
                            'stored_cookies'
                        )) as Record<string, string> | undefined
                        if (saved && typeof saved === 'object') {
                            storedCookies = { ...saved, ...storedCookies }
                        }
                    } catch {
                        // ignore state read errors
                    }
                }

                const host = hostOf(request.url)
                const merged: Record<string, string> = { ...storedCookies }
                const storeCookies =
                    manager.cookieStore?.getAllCookies() ?? []
                let storeChanged = false

                for (const c of storeCookies) {
                    if (!cookieMatchesHost(c.domain, host)) {
                        continue
                    }
                    if (c.expires && c.expires.getTime() <= Date.now()) {
                        if (c.name in storedCookies) {
                            delete storedCookies[c.name]
                            delete merged[c.name]
                            storeChanged = true
                        }
                        continue
                    }
                    if (storedCookies[c.name] !== c.value) {
                        storedCookies[c.name] = c.value
                        storeChanged = true
                    }
                    merged[c.name] = c.value
                }

                if (storeChanged && options.stateManager) {
                    void options.stateManager.store(
                        'stored_cookies',
                        storedCookies
                    )
                }

                for (const c of request.cookies ?? []) {
                    merged[c.name] = c.value
                }

                const cookieList: Cookie[] = Object.keys(merged).map((name) =>
                    App.createCookie({
                        name,
                        value: merged[name] ?? '',
                        domain: host || hostOf(baseUrl),
                        path: '/'
                    })
                )

                const ua = await manager.getDefaultUserAgent()
                const defaultReferer = options.refererFor
                    ? options.refererFor(request.url)
                    : `${baseUrl}/`

                request.headers = {
                    ...(request.headers ?? {}),
                    'user-agent':
                        request.headers?.['user-agent'] ??
                        request.headers?.['User-Agent'] ??
                        ua,
                    referer: request.headers?.referer ?? defaultReferer
                }
                if (cookieList.length > 0) {
                    request.cookies = cookieList
                }
                return request
            },
            interceptResponse: async (response: Response): Promise<Response> => {
                return response
            }
        }
    })

    return manager
}

export class SourceHelper {
    constructor(
        private readonly baseUrl: string,
        private readonly requestManager: RequestManager
    ) {}

    private pendingChallenge?: Request

    async fetchHtml(url: string): Promise<string> {
        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        return response.data as string
    }

    checkResponseError(response: Response): void {
        const body = typeof response.data === 'string' ? response.data : ''
        if (isCloudflareChallenge(response.status, response.headers, body)) {
            this.pendingChallenge = App.createRequest({
                url: response.request?.url || `${this.baseUrl}/`,
                method: 'GET'
            })
            throw new CloudflareError(this.pendingChallenge)
        }
        if (response.status === 404) {
            throw new Error(`Page not found: ${response.request.url}`)
        }
        if (response.status >= 400) {
            throw new Error(
                `HTTP ${response.status} on ${response.request?.url ?? 'request'}`
            )
        }
    }

    async getBypassRequest(
        fallbackUrl: string,
        referer?: string
    ): Promise<Request> {
        const ua = await this.requestManager.getDefaultUserAgent()
        const target = this.pendingChallenge?.url || fallbackUrl
        this.pendingChallenge = undefined
        return App.createRequest({
            url: target,
            method: 'GET',
            headers: {
                'user-agent': ua,
                referer: referer ?? `${this.baseUrl}/`
            }
        })
    }
}

export function decodeEntities(input: string): string {
    return input
        .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) =>
            String.fromCharCode(parseInt(h, 16))
        )
        .replace(/&#(\d+);/g, (_m, d: string) =>
            String.fromCharCode(parseInt(d, 10))
        )
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\u00a0/g, ' ')
        .trim()
}

export function stripTags(input: string): string {
    return decodeEntities(
        input.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
    )
}

export function getAttr(tag: string, name: string): string {
    const m = tag.match(
        new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i')
    )
    return m?.[1] ?? m?.[2] ?? ''
}

export function absoluteImage(baseUrl: string, src: string): string {
    if (!src || src.startsWith('data:')) {
        return ''
    }
    let full = src
    if (full.startsWith('//')) {
        full = 'https:' + full
    } else if (!full.startsWith('http')) {
        full = baseUrl + (full.startsWith('/') ? full : '/' + full)
    }
    return encodeURI(decodeEntities(full))
}

export function imageSrcFromTag(baseUrl: string, imgTag: string): string {
    if (!imgTag) {
        return ''
    }
    const src =
        getAttr(imgTag, 'data-src') ||
        getAttr(imgTag, 'data-lazy-src') ||
        getAttr(imgTag, 'data-original') ||
        getAttr(imgTag, 'src') ||
        getAttr(imgTag, 'srcset').split(' ')[0] ||
        ''
    if (
        !src ||
        src.startsWith('data:') ||
        src.includes('dflazy') ||
        src.includes('placeholder') ||
        src.includes('loading') ||
        src.includes('.svg')
    ) {
        return ''
    }
    return absoluteImage(baseUrl, src)
}