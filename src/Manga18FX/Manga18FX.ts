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

import { getSourceRequestManager } from './components/SourceRequestManager'

const BASE = 'https://manga18fx.com'

interface PageMetadata {
    page?: number
}

export const Manga18FXInfo: SourceInfo = {
    version: '1.0.5',
    name: 'Manga18FX',
    description: 'Extension that pulls manga from manga18fx.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${BASE}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
    sourceTags: []
}

export class Manga18FX {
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
        const src =
            this.getAttr(imgTag, 'data-src') ||
            this.getAttr(imgTag, 'data-lazy-src') ||
            this.getAttr(imgTag, 'data-original') ||
            this.getAttr(imgTag, 'src') ||
            this.getAttr(imgTag, 'srcset').split(' ')[0] ||
            ''
        if (!src || src.includes('search-loading')) {
            return ''
        }
        return this.absoluteImage(src)
    }

    // ---------- card parsing (home / hot / genre / search pages) ----------

    parseCards(html: string): PartialSourceManga[] {
        const images: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const subtitles: Record<string, string> = {}

        const anchors = html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? []
        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag = openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            // Chapter links -> "Ch. N" subtitles ("/manga/<slug>/chapter-N")
            if (href.includes('/chapter-')) {
                const parts = href
                    .split('?')[0]
                    .replace(/\/$/, '')
                    .split('/')
                    .filter((x) => x.length > 0)
                const slug =
                    parts.length >= 3 && parts[0] === 'manga'
                        ? parts[1] ?? ''
                        : ''
                const num = href.match(/chapter-([0-9.]+)/i)?.[1]
                if (slug && !subtitles[slug]) {
                    // Show the chapter number under each cover
                    subtitles[slug] = num ? `Ch. ${num}` : this.stripTags(inner)
                }
                continue
            }

            // Manga card links -> titles + covers
            const slug = this.slugFromHref(href)
            if (!slug || titles[slug]) {
                continue
            }
            let title = this.getAttr(openTag, 'title')
            if (!title) {
                title = this.stripTags(inner)
            }
            if (
                !title ||
                title.length < 2 ||
                title.toLowerCase().startsWith('read ') ||
                title === '18+'
            ) {
                continue
            }
            titles[slug] = title

            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0]
            if (imgTag) {
                const src = this.imageSrcFromTag(imgTag)
                if (src && !images[slug]) {
                    images[slug] = src
                }
            }
        }

        const results: PartialSourceManga[] = []
        for (const [slug, title] of Object.entries(titles)) {
            if (!slug || !title || title.trim().length < 2) {
                continue
            }
            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title,
                    image: images[slug] ?? '',
                    subtitle: subtitles[slug] ?? ''
                })
            )
        }
        return results
    }

    // ---------- source methods ----------

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/manga/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/manga/${mangaId}`,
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

        const author = (
            html.match(
                /<a\b[^>]*\/manga-author\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []
        )
            .map((block) =>
                this.stripTags(
                    block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
                )
            )
            .filter((x) => x.length > 0)
            .join(', ')

        const artist = (
            html.match(
                /<a\b[^>]*\/manga-artist\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []
        )
            .map((block) =>
                this.stripTags(
                    block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
                )
            )
            .filter((x) => x.length > 0)
            .join(', ')

        const genreBlock =
            html.match(
                /<div[^>]*class="[^"]*genres-content[^"]*"[\s\S]*?<\/div>/i
            )?.[0] ?? ''
        const tags: Tag[] = []
        const seenGenres = new Set<string>()
        for (const block of genreBlock.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ??
            []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id = (this.getAttr(openTag, 'href') ?? '')
                .replace(/\/$/, '')
                .split('/')
                .pop() ?? ''
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (id && label && !seenGenres.has(id)) {
                seenGenres.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        let desc = this.stripTags(
            html.match(/Summary\s*<\/h2>\s*<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ??
                ''
        )
        if (!desc || desc.length < 20) {
            for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
                const text = this.stripTags(
                    p.replace(/^<p[^>]*>/i, '').replace(/<\/p>$/i, '')
                )
                if (text.length > 80) {
                    desc = text
                    break
                }
            }
        }

        const coverTag =
            html.match(
                /<img\b[^>]*class="[^"]*img-loading[^"]*"[^>]*>/i
            )?.[0] ?? ''
        const image = this.imageSrcFromTag(coverTag)

        const tagSections: TagSection[] = [
            App.createTagSection({ id: '0', label: 'genres', tags })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status: 'Ongoing',
                author: author || 'Unknown',
                artist: artist || 'Unknown',
                tags: tagSections,
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/manga/${mangaId}`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const chapters: Chapter[] = []
        let sortingIndex = 0
        const anchors =
            html.match(
                /<a\b[^>]*\/chapter-[0-9.]+[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []
        const seenIds = new Set<string>()
        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const name = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (!href || !name) {
                continue
            }
            const id = href
                .replace(/^https?:\/\/[^/]+/, '')
                .split('?')[0]
                .replace(/\/$/, '')
            if (!id || seenIds.has(id)) {
                continue
            }
            seenIds.add(id)
            const num = id.match(/chapter-([0-9.]+)/i)?.[1] ?? '0'

            chapters.push({
                id,
                langCode: 'en',
                chapNum: Number(num),
                name,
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
            : `${BASE}${chapterId}`
        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const pages: string[] = []
        const imgTags = html.match(/<img\b[^>]*>/gi) ?? []
        for (const imgTag of imgTags) {
            const src =
                this.getAttr(imgTag, 'data-src') ||
                this.getAttr(imgTag, 'src')
            if (
                src &&
                !src.includes('search-loading') &&
                (src.includes('.manga18fx.com') || src.includes('/online/'))
            ) {
                pages.push(encodeURI(this.decodeEntities(src)))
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
            App.createRequest({ url: `${BASE}/`, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const tags: Tag[] = []
        const seen = new Set<string>()
        const anchors =
            html.match(
                /<a\b[^>]*\/manga-genre\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []
        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id = (this.getAttr(openTag, 'href') ?? '')
                .replace(/\/$/, '')
                .split('/')
                .pop() ?? ''
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (id && label && label.length > 1 && !seen.has(id)) {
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
                url: `${BASE}/?s=${search}&post_type=wp-manga`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        let items = this.parseCards(html)
        if (query?.title) {
            const needle = query.title.toLowerCase().trim()
            items = items.filter(
                (item) => item.title?.toLowerCase().includes(needle) ?? false
            )
        }
        return App.createPagedResults({ results: items })
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const definitions = [
            {
                id: 'latest_updates',
                title: 'Latest Manga Updates',
                url: `${BASE}/`
            },
            {
                id: 'hot_manga',
                title: 'Hot Manga',
                url: `${BASE}/hot-manga`
            }
        ]

        const promises: Promise<void>[] = []
        for (const def of definitions) {
            const section = App.createHomeSection({
                id: def.id,
                title: def.title,
                // true = the red expand arrow appears on this section
                containsMoreItems: true,
                type: 'singleRowNormal'
            })
            sectionCallback(section)

            promises.push(
                this.requestManager
                    .schedule(
                        App.createRequest({ url: def.url, method: 'GET' }),
                        1
                    )
                    .then((response: Response) => {
                        this.checkResponseError(response)
                        section.items = this.parseCards(
                            response.data as string
                        )
                        sectionCallback(section)
                    })
                    .catch((error: unknown) => {
                        console.error(`Failed section ${def.id}:`, error)
                    })
            )
        }
        await Promise.allSettled(promises)
    }

    /**
     * The red expand-arrow button opens a full paged grid of the section.
     * "Latest Manga Updates" pages at manga18fx.com/page/N,
     * "Hot Manga" is a single page list.
     */
    async getViewMoreItems(
        homepageSectionId: string,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        const page: number = metadata?.page ?? 1
        let url: string
        let nextMetadata: PageMetadata | undefined

        switch (homepageSectionId) {
            case 'latest_updates': {
                url =
                    page === 1
                        ? `${BASE}/`
                        : `${BASE}/page/${page}`
                nextMetadata = { page: page + 1 }
                break
            }
            case 'hot_manga': {
                url = `${BASE}/hot-manga`
                // Single page list - no further pages
                nextMetadata = undefined
                break
            }
            default:
                throw new Error(
                    `Invalid homepageSectionId: ${homepageSectionId}`
                )
        }

        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const items = this.parseCards(response.data as string)

        // If a page comes back empty, stop paging there
        if (items.length === 0) {
            nextMetadata = undefined
        }

        return App.createPagedResults({
            results: items,
            metadata: nextMetadata
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({
            url: `${BASE}/`,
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