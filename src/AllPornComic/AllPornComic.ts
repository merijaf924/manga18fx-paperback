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
    version: '1.0.0',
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

    comicSlugFromHref(href: string): string {
        if (!href || typeof href !== 'string') {
            return ''
        }
        const clean = href.split('?')[0]?.replace(/\/$/, '') ?? ''
        const parts = clean.split('/').filter((x) => x.length > 0)
        if (parts.length === 2 && parts[0] === 'porncomic') {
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
            src.includes('dflazy') ||
            src.includes('placeholder') ||
            src.includes('loading')
        ) {
            return ''
        }
        return this.absoluteImage(src)
    }

    // ---------- card parsing (/porncomic/ + /porncomic/page/N/) ----------

    parseCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        // On card grids the cover <img> sits inside the <a> to the comic.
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
            if (!title || title.length < 2) {
                continue
            }

            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            const image = this.imageSrcFromTag(imgTag)

            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title: this.decodeEntities(title),
                    image,
                    subtitle: ''
                })
            )
        }
        return results
    }

    // ---------- source methods ----------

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
                    /<div[^>]*class="[^"]*post-title[^"]*"[^>]*>\s*<h1[^>]*>([\s\S]*?)<\/h1>/i
                )?.[1] ??
                    html.match(
                        /<div[^>]*class="[^"]*post-title[^"]*"[^>]*>\s*<h3[^>]*>([\s\S]*?)<\/h3>/i
                    )?.[1] ??
                    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
                    ''
            ) || mangaId

        // Madara genre links: /porncomic-genre/<slug>/ or wp-manga-genre
        const tags: Tag[] = []
        const seenGenres = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*genre[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const id = label.toLowerCase()
            if (
                label &&
                label.length > 1 &&
                label.length < 25 &&
                !seenGenres.has(id)
            ) {
                seenGenres.add(id)
                tags.push(App.createTag({ id, label }))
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
        const coverTag =
            coverBlock.match(/<img\b[^>]*>/i)?.[0] ?? ''
        image = this.imageSrcFromTag(coverTag)

        const tagSections: TagSection[] = [
            App.createTagSection({ id: '0', label: 'genres', tags })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status: 'Ongoing',
                author: 'Unknown',
                artist: 'Unknown',
                tags: tagSections,
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}${PATH}/${mangaId}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        // Madara chapter list: /porncomic/<slug>/<chapter-slug>/
        // Both /chapter-N/ and named-slug chapters exist ("1 . The Red
        // Comet"), so we accept any sub-path of this comic.
        const chapters: Chapter[] = []
        let sortingIndex = 0
        const seenIds = new Set<string>()

        const anchors =
            html.match(
                /<a\b[^>]*href="[^"]*\/porncomic\/[^"]+\/[^"]+"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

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

            const clean = href.split('?')[0].replace(/\/$/, '')
            const parts = clean.split('/').filter((x) => x.length > 0)
            // Must be /porncomic/<this-slug>/<chapter-slug>/
            if (
                parts.length !== 3 ||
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

            // Number from "Ch. 152" / "1 . The Red Comet" / "1.5 . Jasmin"
            let num = ''
            const numMatch = name.match(
                /^Ch\.?\s*([0-9]+(?:\.[0-9]+)?)/i
            )
            if (numMatch?.[1]) {
                num = numMatch[1]
            } else {
                const leading = name.match(
                    /^([0-9]+(?:\.[0-9]+)?)\s*[.\-]/
                )
                if (leading?.[1]) {
                    num = leading[1]
                } else {
                    const chHref = (parts[2] ?? '').match(
                        /chapter-([0-9]+(?:\.[0-9]+)?)/i
                    )
                    if (chHref?.[1]) {
                        num = chHref[1]
                    }
                }
            }

            chapters.push({
                id,
                langCode: 'en',
                chapNum: num ? Number(num) || 0 : 0,
                name,
                time: 0,
                sortingIndex,
                volume: 0,
                group: ''
            })
            sortingIndex--
        }

        if (chapters.length === 0) {
            // Some comics are single-chapter: fall back to one entry
            // pointing at the comic itself.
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

        // Madara reader: images inside .reading-content with
        // wp-manga-chapter-img class, or inside entry-content
        const pages: string[] = []
        const blocks = [
            // Madara reader content block
            ...(
                html.match(
                    /class="[^"]*reading-content[^"]*"[\s\S]*?<\/div>/i
                ) ?? []
            )
        ]
        let readerHtml = blocks[0] ?? ''
        if (!readerHtml) {
            readerHtml =
                html.match(
                    /class="[^"]*entry-content[^"]*"[\s\S]{0,200000}?<\/div>/i
                )?.[0] ?? html
        }

        for (const imgTag of readerHtml.match(
            /<img\b[^>]*>/gi
        ) ?? []) {
            const src = this.imageSrcFromTag(imgTag)
            if (src && !src.includes('dflazy')) {
                pages.push(src)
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
            /<a\b[^>]*genre[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const id = label.toLowerCase()
            if (label && label.length > 1 && label.length < 25 && !seen.has(id)) {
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
                url: `${BASE}${PATH}/?m_orderby=modified`,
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
                ? `${BASE}${PATH}/?m_orderby=modified`
                : `${BASE}${PATH}/page/${page}/?m_orderby=modified`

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