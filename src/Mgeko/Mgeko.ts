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
    version: '1.1.0',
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

    /**
     * "55 minutes" / "1 week" / "2 weeks, 6 days" / "6 months, 3
     * weeks" / "1 year, 2 months" -> seconds ago. Handles every
     * format your paste shows, plus hours/days/years.
     */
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

    /**
     * "Dec. 3, 2026, 4:15 a.m." -> unix seconds. 0 if no match.
     */
    parseMgekoDate(input: string): number {
        if (!input) {
            return 0
        }
        const months: Record<string, number> = {
            jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
            jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
        }
        const m = input.match(
            /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/i
        )
        if (!m) {
            return 0
        }
        const month =
            months[(m[1] ?? '').toLowerCase().slice(0, 3)] ?? -1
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
        return Math.floor(
            Date.UTC(year, month, day, hour, minute) / 1000
        )
    }

    /**
     * THE NEW APPROACH: a chapter <li>/<a> block may carry its
     * release time in ANY of these places depending on which page
     * variant the site serves us. Try ALL of them, first non-zero
     * wins. Sources, in order:
     *
     *   1. <time datetime="Dec. 3, 2026, 4:15 a.m."> attribute
     *   2. <time>YYYY-MM-DDTHH:MM:SS+00:00</time> (ISO) attribute
     *   3. any absolute date text in the block
     *      ("Dec. 3, 2026" / "Nov 28, 26")
     *   4. <time>55 minutes</time> inner text (relative)
     *   5. "Added 55 minutes" text (relative)
     *   6. bare relative text after the chapter label
     *      ("18-eng-li 55 minutes")
     *
     * Returns 0 ONLY if nothing matches - the caller then shows
     * no time rather than a ticking fake "now".
     */
    extractChapterTime(block: string): number {
        // --- 1. datetime attribute (site format: "Dec. 3, 2026..")
        const dtAttr = block.match(/datetime="([^"]+)"/i)?.[1] ?? ''
        if (dtAttr) {
            const t = this.parseMgekoDate(this.decodeEntities(dtAttr))
            if (t > 0) {
                return t
            }
            // --- 2. ISO format datetime attribute
            const iso = dtAttr.match(
                /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/
            )
            if (iso) {
                return Math.floor(
                    Date.UTC(
                        Number(iso[1]),
                        Number(iso[2]) - 1,
                        Number(iso[3]),
                        Number(iso[4]),
                        Number(iso[5])
                    ) / 1000
                )
            }
        }

        // --- 3. any absolute date text in the block
        const absText = block.match(
            /([A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{2,4})/
        )?.[1]
        if (absText) {
            const t = this.parseMgekoDate(this.decodeEntities(absText))
            if (t > 0) {
                return t
            }
        }

        // --- 4. <time> inner relative text
        const timeInner = this.stripTags(
            block.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i)?.[1] ?? ''
        )
        let secondsAgo = this.relativeTimeToSeconds(timeInner)
        if (secondsAgo > 0) {
            return Math.floor(Date.now() / 1000) - secondsAgo
        }

        // --- 5. "Added ..." text
        const addedText = this.stripTags(block).match(
            /Added\s+([\d\s,]+(?:minutes?|hours?|days?|weeks?|months?|years?)*)/i
        )?.[1]
        if (addedText) {
            secondsAgo = this.relativeTimeToSeconds(addedText)
            if (secondsAgo > 0) {
                return Math.floor(Date.now() / 1000) - secondsAgo
            }
        }

        // --- 6. bare relative text after the chapter label
        //     "18-eng-li 55 minutes" / "18-eng-li 2 weeks, 6 days"
        const bare = this.stripTags(block).match(
            /(?:^|\s)[0-9.\-]+[-\w]*\s+((?:\d+\s*(?:second|minute|hour|day|week|month|year)s?[\s,]*)+)/i
        )?.[1]
        if (bare) {
            secondsAgo = this.relativeTimeToSeconds(bare)
            if (secondsAgo > 0) {
                return Math.floor(Date.now() / 1000) - secondsAgo
            }
        }

        return 0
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

            let num =
                inner.match(
                    /chapter-([0-9]+(?:\.[0-9]+)?)/i
                )?.[1] ?? ''
            if (!num) {
                num =
                    text.match(
                        /Chapter\s+([0-9]+(?:\.[0-9]+)?)/i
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
        // Full chapter list lives at /manga/<slug>/all-chapters/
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
                name: '',
                // Try ALL time formats on the full block - one will
                // hit no matter which page variant we received.
                time: this.extractChapterTime(block),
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