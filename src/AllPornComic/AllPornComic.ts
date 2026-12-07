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

const BASE = 'https://allporncomic.com'
const PATH = '/porncomic'

interface PageMetadata {
    page?: number
}

export const AllPornComicInfo: SourceInfo = {
    version: '1.0.6',
    name: 'AllPornComic',
    description: 'Extension that pulls comics from allporncomic.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${BASE}${PATH}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
    sourceTags: []
}

export class AllPornComic {
    requestManager: RequestManager = getSourceRequestManager(BASE)
    stateManager = App.createSourceStateManager()

    decodeEntities(input: string): string {
        return input
            .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) =>
                String.fromCharCode(parseInt(h, 16))
            )
            .replace(/&#(\d+);g/, (_m, d: string) =>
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

    comicSlugFromHref(href: string): string {
        if (!href || typeof href !== 'string') {
            return ''
        }
        const clean = href.split('?')[0]?.replace(/\/$/, '') ?? ''
        const parts = clean
            .replace(/^https?:\/\/[^/]+/, '')
            .split('/')
            .filter((x) => x.length > 0)
        if (parts.length === 2 && parts[0] === 'porncomic') {
            return parts[1] ?? ''
        }
        return ''
    }

    chapterPartsFromHref(href: string): string[] {
        if (!href || typeof href !== 'string') {
            return []
        }
        const clean = href.split('?')[0].replace(/\/$/, '')
        return clean
            .replace(/^https?:\/\/[^/]+/, '')
            .split('/')
            .filter((x) => x.length > 0)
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
            src.includes('dflazy') ||
            src.includes('placeholder') ||
            src.includes('loading')
        ) {
            return ''
        }
        return this.absoluteImage(src)
    }

    parseCards(html: string): PartialSourceManga[] {
        const covers: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const order: string[] = []

        const anchors =
            html.match(
                /<a\b[^>]*href="[^"]*\/porncomic\/[^"]+"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const slug = this.comicSlugFromHref(href)
            if (!slug) {
                continue
            }
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            if (!covers[slug]) {
                const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
                const image = this.imageSrcFromTag(imgTag)
                if (image) {
                    covers[slug] = image
                }
            }

            if (!titles[slug]) {
                let title =
                    this.stripTags(
                        inner.match(
                            /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i
                        )?.[1] ?? ''
                    ) ||
                    this.getAttr(openTag, 'title') ||
                    this.stripTags(inner)
                title = this.decodeEntities(title)
                if (title && title.length >= 2) {
                    titles[slug] = title
                }
            }

            if (!order.includes(slug)) {
                order.push(slug)
            }
        }

        const results: PartialSourceManga[] = []
        for (const slug of order) {
            const title = titles[slug]
            if (!title) {
                continue
            }
            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title,
                    image: covers[slug] ?? '',
                    subtitle: ''
                })
            )
        }
        return results
    }

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}${PATH}/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}${PATH}/${mangaId}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const title =
            this.stripTags(
                html.match(
                    /<div[^>]*class="[^"]*post-title[^"]*"[^>]*>\s*<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i
                )?.[1] ??
                    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
                    ''
            ) || mangaId

        const tags: Tag[] = []
        const seenGenres = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href="[^"]*(?:-genre|\/genre\/)[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const lower = label.toLowerCase()
            if (
                label &&
                label.length > 1 &&
                label.length < 25 &&
                !seenGenres.has(lower) &&
                lower !== 'all genres' &&
                lower !== 'genres'
            ) {
                seenGenres.add(lower)
                tags.push(App.createTag({ id: lower, label }))
            }
        }

        let desc = ''
        const summaryBlock =
            html.match(
                /class="[^"]*summary__content[^"]*"[\s\S]{0,5000}?<\/div>/i
            )?.[0] ?? ''
        if (summaryBlock) {
            desc = this.stripTags(summaryBlock).slice(0, 1000)
        }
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
        const coverBlock =
            html.match(
                /<div[^>]*class="[^"]*summary_image[^"]*"[\s\S]{0,3000}?<\/div>/i
            )?.[0] ?? ''
        image = this.imageSrcFromTag(
            coverBlock.match(/<img\b[^>]*>/i)?.[0] ?? ''
        )

        const tagSections: TagSection[] = [
            App.createTagSection({ id: '0', label: 'genres', tags })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [this.decodeEntities(title)],
                image,
                status: 'Ongoing',
                author: 'Unknown',
                artist: 'Unknown',
                tags: tagSections,
                desc: this.decodeEntities(desc) || 'N/A'
            })
        })
    }

    /**
     * THE FIX #1: parse one page's chapter links into the given
     * maps WITHOUT recording shortcut-button hrefs as seen - so
     * the real chapter link that shares the href survives.
     */
    collectChaptersFromHtml(
        html: string,
        mangaId: string,
        seenIds: Set<string>,
        order: string[]
    ): void {
        const anchors =
            html.match(
                /<a\b[^>]*href="[^"]*\/porncomic\/[^"]+\/[^"]+"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            let name = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (!href || !name) {
                continue
            }

            // Shortcut buttons: skip by name AND do NOT record
            // their href - previously recording them swallowed
            // the real newest/oldest chapter links.
            const nameLower = name.toLowerCase().replace(/[^a-z ]/g, '')
            if (
                nameLower.startsWith('start reading') ||
                nameLower.startsWith('latest chapter') ||
                nameLower.startsWith('read first') ||
                nameLower.startsWith('read last') ||
                nameLower.startsWith('first chapter') ||
                nameLower.startsWith('last chapter')
            ) {
                continue
            }

            const parts = this.chapterPartsFromHref(href)
            if (parts.length !== 3) {
                continue
            }
            if (
                parts[0] !== 'porncomic' ||
                (parts[1] ?? '') !== mangaId
            ) {
                continue
            }
            const id = `/${parts[0]}/${parts[1]}/${parts[2]}`
            if (seenIds.has(id)) {
                continue
            }
            seenIds.add(id)
            order.push(block)

            // (keep parsing below minimal - store raw block)
        }
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        // THE FIX #2: fetch the comic page, and if the chapter list
        // looks partial (site lazy-loads older chapters), also try
        // the "load all" AJAX variants Madara uses.
        const urls = [
            `${BASE}${PATH}/${mangaId}/`,
            `${BASE}${PATH}/${mangaId}/?load=wp-manga&action=load_all_chapters`,
            `${BASE}${PATH}/${mangaId}/?load=all-chapters`
        ]

        let bestOrder: string[] = []
        let bestSeen = new Set<string>()
        for (const u of urls) {
            const order: string[] = []
            const seen = new Set<string>()
            let resp: Response | undefined
            try {
                resp = await this.requestManager.schedule(
                    App.createRequest({ url: u, method: 'GET' }),
                    1
                )
            } catch {
                continue
            }
            if (resp.status !== 200) {
                continue
            }
            this.collectChaptersFromHtml(
                resp.data as string,
                mangaId,
                seen,
                order
            )
            if (order.length > bestOrder.length) {
                bestOrder = order
                bestSeen = seen
            }
            // Early exit if we got a full list on the first try
            if (order.length > 0 && u === urls[0] && order.length >= 10) {
                break
            }
        }

        const chapters: Chapter[] = []
        let sortingIndex = 0
        for (const block of bestOrder) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            let name = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (!href || !name) {
                continue
            }

            const parts = this.chapterPartsFromHref(href)
            const id = `/${parts[0]}/${parts[1]}/${parts[2]}`

            name = name.replace(/^\d+\s*pages?\s+/i, '').trim()

            let num = ''
            const nameNum = name.match(
                /(?:^|\s)(?:ch\.?|chapter)?\s*([0-9]+(?:\.[0-9]+)?)/i
            )
            const hrefNum = (parts[2] ?? '').match(
                /chapter-([0-9]+(?:\.[0-9]+)?)/i
            )
            // THE FIX #3: prefer the number from the HREF slug -
            // "11-dismissed" -> 11 - the name text is inconsistent.
            if (hrefNum?.[1]) {
                num = hrefNum[1]
            } else if (nameNum?.[1]) {
                num = nameNum[1]
            } else {
                const slugLead = (parts[2] ?? '').match(
                    /^([0-9]+(?:\.[0-9]+)?)-/
                )
                if (slugLead?.[1]) {
                    num = slugLead[1]
                }
            }

            chapters.push({
                id,
                langCode: 'en',
                chapNum: num ? Number(num) || 0 : 0,
                name: '',
                time: 0,
                sortingIndex,
                volume: 0,
                group: ''
            })
            sortingIndex--
        }

        if (chapters.length === 0) {
            chapters.push({
                id: `${PATH}/${mangaId}`,
                langCode: 'en',
                chapNum: 1,
                name: 'Complete',
                time: 0,
                sortingIndex: 0,
                volume: 0,
                group: ''
            })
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
        const seen = new Set<string>()

        for (const imgTag of html.match(
            /<img\b[^>]*class="[^"]*wp-manga-chapter-img[^"]*"[^>]*>/gi
        ) ?? []) {
            const src = this.imageSrcFromTag(imgTag)
            if (src && src.includes('/WP-manga/data/') && !seen.has(src)) {
                seen.add(src)
                pages.push(src)
            }
        }

        if (pages.length === 0) {
            const urls =
                html.match(
                    /https?:\/\/[^"'\s)]+\/wp-content\/uploads\/WP-manga\/data\/[^"'\s)]+\.(?:webp|jpe?g|png|gif)/gi
                ) ?? []
            for (const pageUrl of urls) {
                const base = this.decodeEntities(pageUrl).replace(
                    /-\d+x\d+(?=\.(?:webp|jpe?g|png|gif))/i,
                    ''
                )
                if (seen.has(base)) {
                    continue
                }
                seen.add(base)
                pages.push(encodeURI(base))
            }
        }

        if (pages.length === 0) {
            const urls =
                html.match(
                    /https?:\/\/[^"'\s)]+\/wp-content\/uploads\/[^"'\s)]+\.(?:webp|jpe?g|png|gif)/gi
                ) ?? []
            for (const pageUrl of urls) {
                if (
                    pageUrl.includes('mdr-chapter-thumbs') ||
                    pageUrl.includes('manga_covers') ||
                    pageUrl.includes('default-placeholder')
                ) {
                    continue
                }
                const base = this.decodeEntities(pageUrl).replace(
                    /-\d+x\d+(?=\.(?:webp|jpe?g|png|gif))/i,
                    ''
                )
                if (seen.has(base)) {
                    continue
                }
                seen.add(base)
                pages.push(encodeURI(base))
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
                url: `${BASE}${PATH}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const tags: Tag[] = []
        const seen = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href="[^"]*(?:-genre|\/genre\/)[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const lower = label.toLowerCase()
            if (
                label &&
                label.length > 1 &&
                label.length < 25 &&
                !seen.has(lower) &&
                lower !== 'all genres' &&
                lower !== 'genres'
            ) {
                seen.add(lower)
                tags.push(App.createTag({ id: lower, label }))
            }
        }
        return [App.createTagSection({ id: '0', label: 'genres', tags })]
    }

    async getSearchResults(query: SearchRequest): Promise<PagedResults> {
        const search = encodeURIComponent(query?.title ?? '')
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}${PATH}/?s=${search}`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const items = this.parseCards(response.data as string)
        return App.createPagedResults({ results: items })
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const section = App.createHomeSection({
            id: 'latest_updates',
            title: 'Latest Comics',
            containsMoreItems: true,
            type: 'singleRowNormal'
        })
        sectionCallback(section)

        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}${PATH}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        section.items = this.parseCards(response.data as string)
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
                ? `${BASE}${PATH}/`
                : `${BASE}${PATH}/page/${page}/`

        const response = await this.requestManager.schedule(
            App.createRequest({ url, method: 'GET' }),
            1
        )
        this.checkResponseError(response)
        const items = this.parseCards(response.data as string)

        const nextMetadata: PageMetadata | undefined =
            items.length > 0 ? { page: page + 1 } : undefined

        return App.createPagedResults({
            results: items,
            metadata: nextMetadata
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({
            url: `${BASE}${PATH}/`,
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