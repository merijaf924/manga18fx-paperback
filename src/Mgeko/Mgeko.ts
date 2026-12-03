import {
    Chapter,
    ChapterDetails,
    ContentRating,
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

import { getSourceRequestManager } from '../Manga18FX/components/SourceRequestManager'

const BASE = 'https://www.mgeko.cc'

interface PageMetadata {
    page?: number
}

export const MgekoInfo: SourceInfo = {
    version: '1.0.4',
    name: 'Mgeko',
    description: 'Extension that pulls manga from mgeko.cc.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: `${BASE}/jumbo/manga/`,
    intents:
        SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
    sourceTags: []
}

export class Mgeko {
    requestManager: RequestManager = getSourceRequestManager(BASE)
    stateManager = App.createSourceStateManager()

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
            .replace(/&nbsp;/g, ' ')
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
        if (!src) {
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
            src.includes('placeholder') ||
            src.includes('loading') ||
            src.includes('.svg')
        ) {
            return ''
        }
        return this.absoluteImage(src)
    }

    /**
     * Convert mgeko's relative times ("Added 35 minutes",
     * "1 hour, 24 minutes", "2 years, 4 months") into seconds ago.
     */
    relativeTimeToSeconds(text: string): number {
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

    /**
     * Parse mgeko's absolute datetimes like
     * "Dec. 3, 2026, 4:15 a.m." / "Sept. 25, 2025, 1:44 a.m."
     * / "March 5, 2026, 3:26 a.m." / "Nov. 10, 2022, 4:59 a.m."
     * into a unix timestamp (seconds). Returns 0 if unparseable.
     */
    parseMgekoDate(input: string): number {
        if (!input) {
            return 0
        }
        const months: Record<string, number> = {
            jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
            jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10,
            dec: 11
        }
        const m = input.match(
            /([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/i
        )
        if (!m) {
            return 0
        }
        const monthKey = (m[1] ?? '').toLowerCase().slice(0, 4)
        const month =
            months[monthKey] ?? months[monthKey.slice(0, 3)] ?? -1
        const day = Number(m[2])
        const year = Number(m[3])
        if (month < 0 || Number.isNaN(day) || Number.isNaN(year)) {
            return 0
        }
        let hour = m[4] !== undefined ? Number(m[4]) : 0
        const minute = m[5] !== undefined ? Number(m[5]) : 0
        const ampm = (m[6] ?? 'am').toLowerCase()
        if (ampm.startsWith('p') && hour < 12) {
            hour += 12
        }
        if (ampm.startsWith('a') && hour === 12) {
            hour = 0
        }
        if (Number.isNaN(hour) || Number.isNaN(minute)) {
            return 0
        }
        // Treat as UTC - good enough for "when was this released".
        return Math.floor(
            Date.UTC(year, month, day, hour, minute) / 1000
        )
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
            const addedMatch = text.match(/Added\s+([\d\s,]+?)(?:\s|$)/i)
            if (!addedMatch) {
                continue
            }
            seen.add(slug)

            const addedText = addedMatch[1]?.trim() ?? ''
            const secondsAgo = this.relativeTimeToSeconds(addedText)
            const time =
                secondsAgo > 0
                    ? Math.floor(Date.now() / 1000) - secondsAgo
                    : 0

            let title = this.getAttr(openTag, 'title')
            if (!title) {
                const chunks = text.split(/\s*[|·]\s*/)
                title =
                    chunks.length > 0
                        ? chunks.reduce((a, b) =>
                              a.length >= b.length ? a : b
                          )
                        : ''
            }
            if (!title || title.length < 2) {
                continue
            }

            let num = text.match(/Chapter\s+([0-9][0-9.\-]*)/i)?.[1] ?? ''
            if (!num) {
                num =
                    inner.match(
                        /chapter-([0-9][0-9.\-]*)-eng-li/i
                    )?.[1] ?? ''
            }

            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            const image = this.imageSrcFromTag(imgTag)

            const subtitle = [
                num ? 'Ch. ' + num : '',
                addedText ? 'Added ' + addedText : ''
            ]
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
        // mgeko's main manga page only ships the newest ~45 chapters.
        // The FULL list (all 416) is at /manga/<slug>/all-chapters/ -
        // the "Click Here to Load All Chapters" page. Fetch that
        // first; fall back to the main page if it fails.
        let html = ''
        try {
            const allResponse = await this.requestManager.schedule(
                App.createRequest({
                    url: `${BASE}/manga/${mangaId}/all-chapters/`,
                    method: 'GET'
                }),
                1
            )
            if (
                allResponse.status === 200 &&
                (allResponse.data as string).includes('chapter-')
            ) {
                html = allResponse.data as string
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

        // Each chapter entry is an <a href="/reader/en/...chapter-N...">
        // block containing a <strong class="chapter-title"> and a
        // <time datetime="..."> with the absolute release date.
        // NOTE: do NOT filter by manga slug - mgeko aliases other
        // manga's chapter URLs inside one list (mangatik1-1 mixes
        // unordinary-chapter-* hrefs for the older chapters).
        const anchors =
            html.match(
                /<a\b[^>]*\/reader\/en\/[^"]*chapter-[0-9.\-]+[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            if (!href) {
                continue
            }

            // Chapter number straight from the href - most reliable.
            const num = href.match(/chapter-([0-9][0-9.\-]*)/i)?.[1]
            if (!num) {
                continue
            }

            // Stable id = the full reader path.
            const id = href.split('?')[0].replace(/\/$/, '')
            if (seenIds.has(id)) {
                continue
            }
            seenIds.add(id)

            // Timestamp: prefer the absolute datetime attribute
            // ("Dec. 3, 2026, 4:15 a.m."), fall back to the relative
            // text inside the <time> element ("19 minutes").
            let time = 0
            const datetimeAttr = block.match(
                /datetime="([^"]+)"/i
            )?.[1]
            if (datetimeAttr) {
                time = this.parseMgekoDate(
                    this.decodeEntities(datetimeAttr)
                )
            }
            if (time === 0) {
                const timeText = this.stripTags(
                    block.match(
                        /<time\b[^>]*>([\s\S]*?)<\/time>/i
                    )?.[1] ?? ''
                )
                const secondsAgo = this.relativeTimeToSeconds(timeText)
                if (secondsAgo > 0) {
                    time = Math.floor(Date.now() / 1000) - secondsAgo
                }
            }

            chapters.push({
                id,
                langCode: 'en',
                chapNum: Number(num) || 0,
                name: `Chapter ${num}`,
                time,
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
            let title = this.getAttr(openTag, 'title')
            if (!title) {
                title = this.stripTags(inner)
            }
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

    /**
     * The red expand-arrow grid. Pages through
     * /jumbo/manga/?results=<N*24>&filter=All
     */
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
                : `${BASE}/jumbo/manga/?results=${(page - 1) * 24}&filter=All`

        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const items = this.parseUpdateCards(response.data as string)

        const nextMetadata: PageMetadata | undefined =
            items.length > 0 ? { page: page + 1 } : undefined

        return App.createPagedResults({
            results: items,
            metadata: nextMetadata
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({
            url: `${BASE}/jumbo/manga/`,
            method: 'GET',
            headers: { referer: `${BASE}/`, origin: BASE }
        })
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }

    checkResponseError(response: Response): void {
        if (response.status === 404) {
            throw new Error(`Page not found: ${response.request.url}`)
        }
    }
}