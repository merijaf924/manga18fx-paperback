import {
    Chapter,
    ChapterDetails,
    CloudflareBypassRequestProviding,
    ContentRating,
    HomeSection,
    PagedResults,
    PartialSourceManga,
    Request,
    RequestManager,
    SearchRequest,
    SourceInfo,
    SourceIntents,
    SourceManga,
    Tag,
    TagSection
} from '@paperback/types'

import {
    decodeEntities,
    getAttr,
    getSourceRequestManager,
    imageSrcFromTag,
    SourceHelper,
    stripTags
} from './components/SourceRequestManager'

const BASE = 'https://manga18fx.com'

interface PageMetadata {
    page?: number
}

export const Manga18FXInfo: SourceInfo = {
    version: '1.1.1',
    name: 'Manga18FX',
    description: 'Extension that pulls manga from manga18fx.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${BASE}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Manga18FX implements CloudflareBypassRequestProviding {
    stateManager = App.createSourceStateManager()
    requestManager: RequestManager = getSourceRequestManager(BASE, {
        requestsPerSecond: 3,
        stateManager: this.stateManager
    })
    private helper = new SourceHelper(BASE, this.requestManager)

    private safeEncodeUrl(rawUrl: string): string {
        const decoded = decodeEntities(rawUrl).trim()
        try {
            return encodeURI(decodeURI(decoded))
        } catch {
            return encodeURI(decoded)
        }
    }

    private slugFromHref(href: string): string {
        if (!href) {
            return ''
        }
        return href.match(/\/manga\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1] ?? ''
    }

    private chapterHrefToId(href: string): string {
        return href
            .replace(/^https?:\/\/[^/]+/, '')
            .split('?')[0]
            .replace(/\/$/, '')
    }

    private parseCards(html: string): PartialSourceManga[] {
        const images: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const subtitles: Record<string, string> = {}
        const order: string[] = []
        const seen = new Set<string>()

        for (const block of html.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            if (href.includes('/chapter-')) {
                const chMatch = href.match(
                    /\/manga\/([^/?#]+)\/chapter-([0-9.]+)/i
                )
                const slug = chMatch?.[1] ?? ''
                const num = chMatch?.[2] ?? ''
                if (slug && !subtitles[slug]) {
                    subtitles[slug] = num ? `Ch. ${num}` : ''
                }
                continue
            }

            const slug = this.slugFromHref(href)
            if (!slug) {
                continue
            }

            if (!titles[slug]) {
                const title =
                    getAttr(openTag, 'title') ||
                    getAttr(openTag, 'aria-label') ||
                    stripTags(inner)
                if (
                    title &&
                    title.length >= 2 &&
                    !title.toLowerCase().startsWith('read ') &&
                    title !== '18+'
                ) {
                    titles[slug] = title
                }
            }

            if (!images[slug]) {
                const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
                const src = imageSrcFromTag(BASE, imgTag)
                if (src) {
                    images[slug] = src
                }
            }

            if (!seen.has(slug)) {
                seen.add(slug)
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
                    image: images[slug] ?? '',
                    subtitle: subtitles[slug] ?? ''
                })
            )
        }
        return results
    }

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/manga/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.helper.fetchHtml(`${BASE}/manga/${mangaId}`)

        const title =
            stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
            mangaId

        const extractList = (re: RegExp): string =>
            (html.match(re) ?? [])
                .map((b) =>
                    stripTags(
                        b.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
                    )
                )
                .filter((x) => x.length > 0)
                .join(', ')

        const author = extractList(
            /<a\b[^>]*\/manga-author\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        )
        const artist = extractList(
            /<a\b[^>]*\/manga-artist\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        )

        const genreBlock =
            html.match(
                /<div[^>]*class=["'][^"']*genres-content[^"']*["'][\s\S]*?<\/div>/i
            )?.[0] ?? ''
        const tags: Tag[] = []
        const seenGenres = new Set<string>()
        for (const block of genreBlock.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) ??
            []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id =
                (getAttr(openTag, 'href') ?? '')
                    .replace(/\/$/, '')
                    .split('/')
                    .pop() ?? ''
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (id && label && !seenGenres.has(id)) {
                seenGenres.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        let desc = stripTags(
            html.match(/Summary\s*<\/h2>\s*<p[^>]*>([\s\S]*?)<\/p>/i)?.[1] ??
                ''
        )
        if (!desc || desc.length < 20) {
            for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
                const text = stripTags(p)
                if (text.length > 80) {
                    desc = text
                    break
                }
            }
        }

        const coverTag =
            html.match(/<img\b[^>]*class=["'][^"']*img-loading[^"']*["'][^>]*>/i)?.[0] ??
            ''
        const image = imageSrcFromTag(BASE, coverTag)

        const rawStatus = stripTags(
            html.match(
                /Status[\s\S]{0,120}?summary-content[^>]*>([\s\S]*?)<\/div>/i
            )?.[1] ?? 'Ongoing'
        )
        const status = rawStatus.toLowerCase().includes('complet')
            ? 'Completed'
            : 'Ongoing'

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status,
                author: author || 'Unknown',
                artist: artist || 'Unknown',
                tags: [App.createTagSection({ id: '0', label: 'genres', tags })],
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const html = await this.helper.fetchHtml(`${BASE}/manga/${mangaId}`)
        const ownPrefix = `/manga/${mangaId}/chapter-`
        const chapters: Chapter[] = []
        const seenIds = new Set<string>()
        let sortingIndex = 0

        for (const block of html.match(
            /<a\b[^>]*\/chapter-[0-9.]+[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const name = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )

            if (!name || !href || /^read\s+(first|last)$/i.test(name.trim())) {
                continue
            }

            const id = this.chapterHrefToId(href)
            if (!id || !id.startsWith(ownPrefix) || seenIds.has(id)) {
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
            .map((c) => {
                c.sortingIndex += chapters.length
                return App.createChapter(c)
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
        const html = await this.helper.fetchHtml(url)

        const pages: string[] = []
        const seen = new Set<string>()
        for (const imgTag of html.match(/<img\b[^>]*>/gi) ?? []) {
            const src = getAttr(imgTag, 'data-src') || getAttr(imgTag, 'src')
            if (
                src &&
                !src.includes('search-loading') &&
                !src.includes('placeholder') &&
                !src.includes('.svg') &&
                (src.includes('.manga18fx.com') || src.includes('/online/'))
            ) {
                const abs = this.safeEncodeUrl(src)
                if (!seen.has(abs)) {
                    seen.add(abs)
                    pages.push(abs)
                }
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
        const html = await this.helper.fetchHtml(`${BASE}/`)
        const tags: Tag[] = []
        const seen = new Set<string>()

        for (const block of html.match(
            /<a\b[^>]*\/manga-genre\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id =
                (getAttr(openTag, 'href') ?? '')
                    .replace(/\/$/, '')
                    .split('/')
                    .pop() ?? ''
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (id && label && label.length > 1 && !seen.has(id)) {
                seen.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }
        return [App.createTagSection({ id: '0', label: 'genres', tags })]
    }

    async getSearchResults(
        query: SearchRequest,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const search = encodeURIComponent((query?.title ?? '').trim())
        const firstTag = query?.includedTags?.[0]?.id

        const url = firstTag
            ? page === 1
                ? `${BASE}/manga-genre/${encodeURIComponent(firstTag)}`
                : `${BASE}/manga-genre/${encodeURIComponent(firstTag)}/page/${page}`
            : page === 1
              ? `${BASE}/?s=${search}&post_type=wp-manga`
              : `${BASE}/page/${page}?s=${search}&post_type=wp-manga`

        const html = await this.helper.fetchHtml(url)
        let items = this.parseCards(html)
        if (query?.title) {
            const needle = query.title.toLowerCase().trim()
            items = items.filter(
                (item) => item.title?.toLowerCase().includes(needle) ?? false
            )
        }

        return App.createPagedResults({
            results: items,
            metadata: items.length > 0 ? { page: page + 1 } : undefined
        })
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const latestSection = App.createHomeSection({
            id: 'latest_updates',
            title: 'Latest Manga Updates',
            containsMoreItems: true,
            type: 'singleRowNormal'
        })
        sectionCallback(latestSection)

        const html = await this.helper.fetchHtml(`${BASE}/`)
        const latestIdx = html.toUpperCase().indexOf('LATEST MANGA UPDATES')
        if (latestIdx > 0) {
            const hotItems = this.parseCards(html.slice(0, latestIdx)).slice(
                0,
                15
            )
            if (hotItems.length > 0) {
                sectionCallback(
                    App.createHomeSection({
                        id: 'hot_manga',
                        title: 'Hot Manga',
                        containsMoreItems: false,
                        type: 'singleRowLarge',
                        items: hotItems
                    })
                )
            }
            latestSection.items = this.parseCards(html.slice(latestIdx))
        } else {
            latestSection.items = this.parseCards(html)
        }

        sectionCallback(latestSection)
    }

    async getViewMoreItems(
        homepageSectionId: string,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        if (homepageSectionId !== 'latest_updates') {
            throw new Error(`Invalid homepageSectionId: ${homepageSectionId}`)
        }
        const page = metadata?.page ?? 1
        const url = page === 1 ? `${BASE}/` : `${BASE}/page/${page}`
        const html = await this.helper.fetchHtml(url)
        const latestIdx = html.toUpperCase().indexOf('LATEST MANGA UPDATES')
        const items = this.parseCards(
            latestIdx >= 0 ? html.slice(latestIdx) : html
        )

        return App.createPagedResults({
            results: items,
            metadata: items.length > 0 ? { page: page + 1 } : undefined
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return this.helper.getBypassRequest(`${BASE}/`)
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }
}