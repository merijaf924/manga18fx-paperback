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
    TagSection
} from '@paperback/types'

import * as cheerio from 'cheerio'

import { getSourceRequestManager } from './components/SourceRequestManager'

const BASE = 'https://manga18fx.com'

export const Manga18FXInfo: SourceInfo = {
    version: '1.0.3',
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

    // ---------- helpers (inlined, no external imports) ----------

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

    imageSrc(el: cheerio.Cheerio<cheerio.Element>): string {
        const src =
            el.attr('data-src') ??
            el.attr('data-lazy-src') ??
            el.attr('data-cfsrc') ??
            el.attr('src') ??
            ''
        if (!src || src.includes('search-loading')) {
            return ''
        }
        if (src.startsWith('http')) {
            return encodeURI(src.trim())
        }
        if (src.startsWith('//')) {
            return encodeURI(`https:${src.trim()}`)
        }
        return encodeURI(`${BASE}${src}`)
    }

    parseCards($: cheerio.CheerioAPI): PartialSourceManga[] {
        const images: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const subtitles: Record<string, string> = {}

        for (const img of $('img').toArray()) {
            const slug = this.slugFromHref(
                $(img).closest('a[href*="/manga/"]').attr('href') ?? ''
            )
            const src = this.imageSrc($(img))
            if (slug && src && !images[slug]) {
                images[slug] = src
            }
        }

        for (const anchor of $('a[href*="/manga/"]').toArray()) {
            const slug = this.slugFromHref($(anchor).attr('href') ?? '')
            if (!slug || titles[slug]) {
                continue
            }
            const candidate =
                ($(anchor).attr('title') ?? '').trim() ||
                $(anchor).text().trim()
            if (
                !candidate ||
                candidate.length < 2 ||
                candidate.toLowerCase().startsWith('read ') ||
                candidate === '18+' ||
                candidate.toLowerCase() === 'manga'
            ) {
                continue
            }
            titles[slug] = candidate
        }

        for (const anchor of $('a[href*="/chapter-"]').toArray()) {
            const parts = (($(anchor).attr('href') ?? '').split('?')[0] ?? '')
                .replace(/\/$/, '')
                .split('/')
                .filter((x) => x.length > 0)
            const slug =
                parts.length >= 3 && parts[0] === 'manga' ? parts[1] ?? '' : ''
            const label = $(anchor).text().trim()
            if (slug && !subtitles[slug] && label) {
                subtitles[slug] = label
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
            App.createRequest({ url: `${BASE}/manga/${mangaId}`, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        const title = $('h1').first().text().trim() || mangaId
        const author = $('div.author-content a')
            .toArray()
            .map((el) => $(el).text().trim())
            .join(', ')
        const artist = $('a[href*="manga-artist"]')
            .toArray()
            .map((el) => $(el).text().trim())
            .join(', ')
        const tags: TagSection[] = [
            App.createTagSection({
                id: '0',
                label: 'genres',
                tags: $('div.genres-content a')
                    .toArray()
                    .map((el) => {
                        const label = $(el).text().trim()
                        const id = (($(el).attr('href') ?? '').split('/').pop() ?? '')
                        return label && id ? App.createTag({ id, label }) : null
                    })
                    .filter((x): x is ReturnType<typeof App.createTag> => x !== null)
            })
        ]
        let desc = ''
        const summaryHeading = $('h2.manga-panel-title')
            .toArray()
            .find((el) => $(el).text().toLowerCase().includes('summary'))
        if (summaryHeading) {
            desc = $(summaryHeading)
                .parent()
                .find('p')
                .toArray()
                .map((el) => $(el).text().trim())
                .join('\n')
        }
        const image = this.imageSrc($('img.img-loading').first())

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status: 'Ongoing',
                author: author || 'Unknown',
                artist: artist || 'Unknown',
                tags,
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({ url: `${BASE}/manga/${mangaId}`, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        const chapters: Chapter[] = []
        let sortingIndex = 0
        for (const chapter of $('div#chapterlist li').toArray()) {
            const link = $('a.chapter-name', chapter)
            const href = link.attr('href') ?? ''
            const name = link.text().trim()
            if (!href || !name) {
                continue
            }
            const id = href
                .replace(/^https?:\/\/[^/]+/, '')
                .split('?')[0]
                .replace(/\/$/, '')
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
        const $ = cheerio.load(response.data as string)

        const pages: string[] = []
        for (const img of $('div.read-content div.page-break img').toArray()) {
            const src = this.imageSrc($(img))
            if (src) {
                pages.push(src)
            }
        }
        if (pages.length === 0) {
            for (const img of $('div.read-content img').toArray()) {
                const src = this.imageSrc($(img))
                if (src) {
                    pages.push(src)
                }
            }
        }
        if (pages.length === 0) {
            throw new Error(`Could not parse any pages for chapter: ${chapterId}`)
        }
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    async getSearchTags(): Promise<TagSection[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({ url: `${BASE}/`, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        const seen = new Set<string>()
        const tags = []
        for (const anchor of $('a[href*="/manga-genre/"]').toArray()) {
            const id = (($(anchor).attr('href') ?? '').replace(/\/$/, '').split('/').pop() ?? '')
            const label = $(anchor).text().trim()
            if (!id || !label || label.length < 2 || seen.has(id)) {
                continue
            }
            seen.add(id)
            tags.push(App.createTag({ id, label }))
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
        const $ = cheerio.load(response.data as string)

        let items = this.parseCards($)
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
            { id: 'latest_updates', title: 'Latest Manga Updates', url: `${BASE}/` },
            { id: 'hot_manga', title: 'Hot Manga', url: `${BASE}/hot-manga` }
        ]

        const promises: Promise<void>[] = []
        for (const def of definitions) {
            const section = App.createHomeSection({
                id: def.id,
                title: def.title,
                containsMoreItems: false,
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
                        const $ = cheerio.load(response.data as string)
                        section.items = this.parseCards($)
                        sectionCallback(section)
                    })
                    .catch((error: unknown) => {
                        console.error(`Failed section ${def.id}:`, error)
                    })
            )
        }
        await Promise.allSettled(promises)
    }

    async getViewMoreItems(): Promise<PagedResults> {
        const response = await this.requestManager.schedule(
            App.createRequest({ url: `${BASE}/hot-manga`, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)
        return App.createPagedResults({ results: this.parseCards($) })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({
            url: `${BASE}/`,
            method: 'GET',
            headers: {
                referer: `${BASE}/`,
                origin: BASE
            }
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