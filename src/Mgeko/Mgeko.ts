import {
    Chapter,
    ChapterDetails,
    CloudflareBypassRequestProviding,
    ContentRating,
    Cookie,
    HomeSection,
    PagedResults,
    PartialSourceManga,
    Request,
    RequestManager,
    Response,
    SearchRequest,
    SourceInfo,
    SourceIntents,
    SourceManga,
    Tag,
    TagSection
} from '@paperback/types'

const BASE = 'https://www.mgeko.cc'

const CF_BODY_RE =
    /Just a moment|cf-chl-|_cf_chl_opt|cf_chl_prog|g-recaptcha|challenge-platform/i

interface PageMetadata {
    page?: number
}

function headerValue(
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

function hostOf(url: string): string {
    const m = url.match(/^https?:\/\/([^/:?#]+)/i)
    return (m?.[1] ?? '').toLowerCase()
}

function cookieMatchesHost(cookieDomain: string | undefined, host: string): boolean {
    if (!cookieDomain || !host) {
        return true
    }
    const clean = cookieDomain.replace(/^\./, '').toLowerCase()
    return host === clean || host.endsWith('.' + clean)
}

function isCloudflareChallenge(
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
        if (headerValue(headers, 'server').toLowerCase().includes('cloudflare')) {
            return true
        }
    }
    return false
}

class CloudflareError extends Error {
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

export const MgekoInfo: SourceInfo = {
    version: '1.2.1',
    name: 'Mgeko',
    description: 'Extension that pulls manga from mgeko.cc.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: `${BASE}/jumbo/manga/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Mgeko implements CloudflareBypassRequestProviding {
    stateManager = App.createSourceStateManager()
    private pendingChallenge?: Request
    private hydratedCookies = false
    private storedCookies: Record<string, string> = {}

    requestManager: RequestManager = App.createRequestManager({
        requestsPerSecond: 2,
        requestTimeout: 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                if (!this.hydratedCookies) {
                    this.hydratedCookies = true
                    try {
                        const saved = (await this.stateManager.retrieve(
                            'stored_cookies'
                        )) as Record<string, string> | undefined
                        if (saved && typeof saved === 'object') {
                            this.storedCookies = { ...saved, ...this.storedCookies }
                        }
                    } catch {
                        // ignore state read errors
                    }
                }

                const host = hostOf(request.url)
                const merged: Record<string, string> = { ...this.storedCookies }

                const storeCookies =
                    this.requestManager?.cookieStore?.getAllCookies() ?? []
                let storeChanged = false
                for (const c of storeCookies) {
                    if (!cookieMatchesHost(c.domain, host)) {
                        continue
                    }
                    if (c.expires && c.expires.getTime() <= Date.now()) {
                        if (c.name in this.storedCookies) {
                            delete this.storedCookies[c.name]
                            delete merged[c.name]
                            storeChanged = true
                        }
                        continue
                    }
                    if (this.storedCookies[c.name] !== c.value) {
                        this.storedCookies[c.name] = c.value
                        storeChanged = true
                    }
                    merged[c.name] = c.value
                }

                if (storeChanged) {
                    void this.stateManager.store(
                        'stored_cookies',
                        this.storedCookies
                    )
                }

                for (const c of request.cookies ?? []) {
                    merged[c.name] = c.value
                }

                const cookieList: Cookie[] = Object.keys(merged).map((name) =>
                    App.createCookie({
                        name,
                        value: merged[name] ?? '',
                        domain: host || hostOf(BASE),
                        path: '/'
                    })
                )

                const ua = await this.requestManager.getDefaultUserAgent()
                const defaultReferer = request.url.includes('/jumbo/manga/?')
                    ? `${BASE}/jumbo/manga/`
                    : `${BASE}/`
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

    // ---------- tiny HTML helpers (no cheerio) ----------

    decodeEntities(input: string): string {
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

    stripTags(input: string): string {
        return this.decodeEntities(
            input.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')
        )
    }

    getAttr(tag: string, name: string): string {
        const m = tag.match(new RegExp(name + '\\s*=\\s*"([^"]*)"', 'i'))
        return m?.[1] ?? ''
    }

    slugFromHref(href: string): string {
        if (!href || typeof href !== 'string') {
            return ''
        }
        const clean = href.split('?')[0]?.replace(/\/$/, '') ?? ''
        const parts = clean.split('/').filter((x) => x.length > 0)
        if (parts.length === 2 && parts[0] === 'manga') {
            return parts[1] ?? ''
        }
        return ''
    }

    absoluteImage(src: string): string {
        if (!src || src.startsWith('data:')) {
            return ''
        }
        let full = src
        if (full.startsWith('//')) {
            full = 'https:' + full
        } else if (!full.startsWith('http')) {
            full = BASE + full
        }
        return encodeURI(this.decodeEntities(full))
    }

    imageSrcFromTag(imgTag: string): string {
        if (!imgTag) {
            return ''
        }
        const src =
            this.getAttr(imgTag, 'data-src') ||
            this.getAttr(imgTag, 'data-lazy-src') ||
            this.getAttr(imgTag, 'data-original') ||
            this.getAttr(imgTag, 'src') ||
            this.getAttr(imgTag, 'srcset').split(' ')[0] ||
            ''
        if (
            !src ||
            src.startsWith('data:') ||
            src.includes('placeholder') ||
            src.includes('loading') ||
            src.includes('.svg')
        ) {
            return ''
        }
        return this.absoluteImage(src)
    }

    // ---------- time parsing ----------

    relativeTimeToSeconds(text: string): number {
        if (!text) {
            return 0
        }
        let seconds = 0
        const hour = 3600
        const re = /(\d+)\s*(second|minute|hour|day|week|month|year)s?/gi
        let m: RegExpExecArray | null
        while ((m = re.exec(text)) !== null) {
            const n = Number(m[1])
            if (Number.isNaN(n)) {
                continue
            }
            switch (m[2]!.toLowerCase()) {
                case 'second':
                    seconds += n
                    break
                case 'minute':
                    seconds += n * 60
                    break
                case 'hour':
                    seconds += n * hour
                    break
                case 'day':
                    seconds += n * 24 * hour
                    break
                case 'week':
                    seconds += n * 168 * hour
                    break
                case 'month':
                    seconds += n * 730 * hour
                    break
                case 'year':
                    seconds += n * 8766 * hour
                    break
            }
        }
        return seconds
    }

    extractChapterAge(block: string): string {
        const timeInner = this.stripTags(
            block.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i)?.[1] ?? ''
        )
        if (timeInner) {
            const s = this.relativeTimeToSeconds(timeInner)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const added = this.stripTags(block).match(
            /Added\s+((?:\d+\s*[a-z]+[\s,]*)+)/i
        )?.[1]
        if (added) {
            const s = this.relativeTimeToSeconds(added)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const bare = this.stripTags(block).match(
            /(?:^|\s)[0-9.\-]+[-\w]*\s+((?:\d+\s*(?:second|minute|hour|day|week|month|year)s?[\s,]*)+)/i
        )?.[1]
        if (bare) {
            const s = this.relativeTimeToSeconds(bare)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const dtAttr = this.decodeEntities(
            block.match(/datetime="([^"]+)"/i)?.[1] ?? ''
        )
        if (dtAttr) {
            const iso = dtAttr.match(
                /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/
            )
            if (iso) {
                const then = Math.floor(
                    Date.UTC(
                        Number(iso[1]),
                        Number(iso[2]) - 1,
                        Number(iso[3]),
                        Number(iso[4]),
                        Number(iso[5])
                    ) / 1000
                )
                const diff = Math.floor(Date.now() / 1000) - then
                if (diff > 0) {
                    return this.secondsToShortAge(diff)
                }
            }
            const months: Record<string, number> = {
                jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
                jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
            }
            const m = dtAttr.match(
                /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/i
            )
            if (m) {
                const month =
                    months[(m[1] ?? '').toLowerCase().slice(0, 3)] ?? -1
                let hour = m[4] !== undefined ? Number(m[4]) : 0
                const minute = m[5] !== undefined ? Number(m[5]) : 0
                const ampm = (m[6] ?? 'am').toLowerCase()
                if (ampm.startsWith('p') && hour < 12) {
                    hour += 12
                }
                if (ampm.startsWith('a') && hour === 12) {
                    hour = 0
                }
                if (month >= 0) {
                    const then = Math.floor(
                        Date.UTC(
                            Number(m[3]),
                            month,
                            Number(m[2]),
                            hour,
                            minute
                        ) / 1000
                    )
                    const diff = Math.floor(Date.now() / 1000) - then
                    if (diff > 0) {
                        return this.secondsToShortAge(diff)
                    }
                }
            }
        }
        return ''
    }

    secondsToShortAge(s: number): string {
        if (s < 60) {
            return `${s} sec ago`
        }
        const minutes = Math.floor(s / 60)
        if (minutes < 60) {
            return `${minutes} min ago`
        }
        const hours = Math.floor(minutes / 60)
        if (hours < 24) {
            const remMin = minutes % 60
            return remMin > 0
                ? `${hours} hr ${remMin} min ago`
                : `${hours} hr ago`
        }
        const days = Math.floor(hours / 24)
        if (days < 7) {
            return `${days} d ago`
        }
        const weeks = Math.floor(days / 7)
        if (weeks < 5) {
            const remDays = days % 7
            return remDays > 0
                ? `${weeks} wk ${remDays} d ago`
                : `${weeks} wk ago`
        }
        const months = Math.floor(days / 30)
        if (months < 12) {
            const remWeeks = Math.floor((days % 30) / 7)
            return remWeeks > 0
                ? `${months} mo ${remWeeks} wk ago`
                : `${months} mo ago`
        }
        const years = Math.floor(days / 365)
        const remMonths = Math.floor((days % 365) / 30)
        return remMonths > 0
            ? `${years} yr ${remMonths} mo ago`
            : `${years} yr ago`
    }

    // ---------- update cards from /jumbo/manga/ ----------

    parseUpdateCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        const anchors =
            html.match(
                /<a\b[^>]*href="[^"]*\/manga\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const slug = this.slugFromHref(href)
            if (!slug || seen.has(slug)) {
                continue
            }

            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')
            const text = this.stripTags(inner)

            // Only update cards carry an "Added ..." timestamp.
            if (!/Added\s+/i.test(text)) {
                continue
            }
            seen.add(slug)

            // Title: bold span (new markup), heading, then title attr
            let title = ''
            const boldMatch = inner.match(
                /<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/i
            )
            if (boldMatch?.[1]) {
                title = this.stripTags(boldMatch[1])
            }
            if (!title) {
                title = this.stripTags(
                    inner.match(
                        /<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>/i
                    )?.[1] ?? ''
                )
            }
            if (!title) {
                title = this.getAttr(openTag, 'title')
            }
            title = this.decodeEntities(title)
            if (!title || title.length < 2) {
                continue
            }

            // Chapter number: "Chapter 65-eng-li" text, then href
            let num = ''
            const chText = text.match(
                /Chapter\s+([0-9]+(?:\.[0-9]+)?)(?:[-\s])/i
            )
            if (chText?.[1]) {
                num = chText[1]
            } else {
                num =
                    inner.match(
                        /chapter-([0-9]+(?:\.[0-9]+)?)/i
                    )?.[1] ?? ''
            }

            const addedText = text.match(
                /Added\s+([\d\s,]+(?:minutes?|hours?|days?|weeks?|months?|years?)[\s\S]*)/i
            )?.[1]
            const secondsAgo = addedText
                ? this.relativeTimeToSeconds(addedText)
                : 0
            const age = secondsAgo > 0 ? this.secondsToShortAge(secondsAgo) : ''

            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            const image = this.imageSrcFromTag(imgTag)

            const subtitle = [num ? 'Ch. ' + num : '', age]
                .filter((x) => x.length > 0)
                .join(' · ')

            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title,
                    image,
                    subtitle
                })
            )
        }
        return results
    }

    // ---------- source methods ----------

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/manga/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/manga/${mangaId}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const title =
            this.stripTags(
                html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ''
            ) || mangaId

        const author = this.stripTags(
            html.match(/Author:\s*<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? ''
        )

        const tags: Tag[] = []
        const seenGenres = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*genre_included=[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const id = label.toLowerCase()
            if (label && !seenGenres.has(id)) {
                seenGenres.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        let desc = this.stripTags(
            html.match(
                /The Summary is\s*(?:<\/?[a-z]*[^>]*>\s*)*([\s\S]*?)<\/p>/i
            )?.[1] ?? ''
        )
        if (!desc || desc.length < 20) {
            for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
                const text = this.stripTags(p)
                if (text.length > 80) {
                    desc = text
                    break
                }
            }
        }

        let image = ''
        for (const imgTag of html.match(
            /<img\b[^>]*imgsrv[^>]*>/gi
        ) ?? []) {
            const src = this.imageSrcFromTag(imgTag)
            if (src) {
                image = src
                break
            }
        }

        const rawStatus = this.stripTags(
            html.match(/(Ongoing|Completed|Hiatus)\s*Status/i)?.[1] ??
                'Ongoing'
        )
        const status = rawStatus.toLowerCase().startsWith('complet')
            ? 'Completed'
            : 'Ongoing'

        const tagSections: TagSection[] = [
            App.createTagSection({ id: '0', label: 'genres', tags })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status,
                author: author || 'Unknown',
                artist: 'Unknown',
                tags: tagSections,
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        let html = ''
        try {
            const allResponse = await this.requestManager.schedule(
                App.createRequest({
                    url: `${BASE}/manga/${mangaId}/all-chapters/`,
                    method: 'GET'
                }),
                1
            )
            const allHtml = allResponse.data as string
            if (
                allResponse.status === 200 &&
                allHtml.includes('chapter-')
            ) {
                html = allHtml
            }
        } catch {
            // fall through to main page below
        }

        if (!html) {
            const response = await this.requestManager.schedule(
                App.createRequest({
                    url: `${BASE}/manga/${mangaId}/`,
                    method: 'GET'
                }),
                1
            )
            this.checkResponseError(response)
            html = response.data as string
        }

        const chapters: Chapter[] = []
        let sortingIndex = 0
        const seenIds = new Set<string>()

        const anchors =
            html.match(
                /<a\b[^>]*\/reader\/en\/[^"]*chapter-[0-9][^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            if (!href) {
                continue
            }

            const num =
                href.match(/chapter-([0-9]+(?:\.[0-9]+)?)/i)?.[1] ?? ''
            if (!num) {
                continue
            }

            const id = href.split('?')[0].replace(/\/$/, '')
            if (seenIds.has(id)) {
                continue
            }
            seenIds.add(id)

            chapters.push({
                id,
                langCode: 'en',
                chapNum: Number(num) || 0,
                name: this.extractChapterAge(block),
                time: 0,
                sortingIndex,
                volume: 0,
                group: ''
            })
            sortingIndex--
        }

        if (chapters.length === 0) {
            throw new Error(`Couldn't find any chapters for: ${mangaId}`)
        }
        return chapters
            .map((chapter) => {
                chapter.sortingIndex += chapters.length
                return App.createChapter(chapter)
            })
            .reverse()
    }

    async getChapterDetails(
        mangaId: string,
        chapterId: string
    ): Promise<ChapterDetails> {
        const url = chapterId.startsWith('http')
            ? chapterId
            : `${BASE}${chapterId}/`
        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const pages: string[] = []
        for (const imgTag of html.match(/<img\b[^>]*>/gi) ?? []) {
            const src =
                this.getAttr(imgTag, 'data-src') ||
                this.getAttr(imgTag, 'src')
            if (
                src &&
                (src.includes('imgsrv') || src.includes('fastcdn')) &&
                !src.includes('placeholder') &&
                !src.includes('loading') &&
                !src.includes('.svg')
            ) {
                pages.push(this.absoluteImage(src))
            }
        }

        if (pages.length === 0) {
            throw new Error(
                `Could not parse any pages for chapter: ${chapterId}`
            )
        }
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    async getSearchTags(): Promise<TagSection[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/browse-comics/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const tags: Tag[] = []
        const seen = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*genre_included=[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const id = label.toLowerCase()
            if (label && label.length > 1 && !seen.has(id)) {
                seen.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }
        return [App.createTagSection({ id: '0', label: 'genres', tags })]
    }

    async getSearchResults(query: SearchRequest): Promise<PagedResults> {
        const search = encodeURIComponent(query?.title ?? '')
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/browse-comics/?query=${search}`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const items = this.parseBrowseCards(html)
        return App.createPagedResults({ results: items })
    }

    parseBrowseCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()
        const anchors =
            html.match(
                /<a\b[^>]*href="[^"]*\/manga\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []
        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const slug = this.slugFromHref(href)
            if (!slug || seen.has(slug)) {
                continue
            }
            seen.add(slug)
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            let title = ''
            const boldMatch = inner.match(
                /<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/i
            )
            if (boldMatch?.[1]) {
                title = this.stripTags(boldMatch[1])
            }
            if (!title) {
                title = this.stripTags(
                    inner.match(
                        /<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>/i
                    )?.[1] ?? ''
                )
            }
            if (!title) {
                title = this.getAttr(openTag, 'title')
            }
            if (!title) {
                title = this.stripTags(inner)
            }
            title = this.decodeEntities(title)

            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            const image = this.imageSrcFromTag(imgTag)
            if (!title || title.length < 2) {
                continue
            }
            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title,
                    image,
                    subtitle: ''
                })
            )
        }
        return results
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const section = App.createHomeSection({
            id: 'latest_updates',
            title: 'Recently Updated',
            containsMoreItems: true,
            type: 'singleRowNormal'
        })
        sectionCallback(section)

        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/jumbo/manga/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        section.items = this.parseUpdateCards(response.data as string)
        sectionCallback(section)
    }

    async getViewMoreItems(
        homepageSectionId: string,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        if (homepageSectionId !== 'latest_updates') {
            throw new Error(
                `Invalid homepageSectionId: ${homepageSectionId}`
            )
        }

        const page: number = metadata?.page ?? 1
        const url =
            page === 1
                ? `${BASE}/jumbo/manga/`
                : `${BASE}/jumbo/manga/?results=${page}&filter=All`

        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const items = this.parseUpdateCards(response.data as string)

        const nextMetadata: PageMetadata | undefined =
            items.length > 0 && page < 10 ? { page: page + 1 } : undefined

        return App.createPagedResults({
            results: items,
            metadata: nextMetadata
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        const ua = await this.requestManager.getDefaultUserAgent()
        if (this.pendingChallenge) {
            const req = App.createRequest({
                url: this.pendingChallenge.url,
                method: 'GET',
                headers: {
                    'user-agent': ua,
                    referer: `${BASE}/jumbo/manga/`
                }
            })
            this.pendingChallenge = undefined
            return req
        }

        return App.createRequest({
            url: `${BASE}/jumbo/manga/`,
            method: 'GET',
            headers: {
                'user-agent': ua,
                referer: `${BASE}/`
            }
        })
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }

    checkResponseError(response: Response): void {
        const body = typeof response.data === 'string' ? response.data : ''
        if (isCloudflareChallenge(response.status, response.headers, body)) {
            this.pendingChallenge = App.createRequest({
                url: response.request?.url || `${BASE}/jumbo/manga/`,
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
}