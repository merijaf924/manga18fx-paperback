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

const BASE = 'https://freeadultcomix.com'

interface PageMetadata {
    page?: number
}

export const FreeAdultComixInfo: SourceInfo = {
    version: '1.0.0',
    name: 'FreeAdultComix',
    description: 'Extension that pulls comics from freeadultcomix.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${BASE}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS,
    sourceTags: []
}

export class FreeAdultComix {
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

    /**
     * A comic post slug is any single path segment on the site:
     * freeadultcomix.com/<slug>/ (e.g. "joana-a-good-mom-by-nandof").
     * Exclude known non-comic paths (category/tag/page/etc).
     */
    postSlugFromHref(href: string): string {
        if (!href || typeof href !== 'string') {
            return ''
        }
        if (!href.includes('freeadultcomix.com') && !href.startsWith('/')) {
            return ''
        }
        const clean = href.split('?')[0]?.replace(/\/$/, '') ?? ''
        const parts = clean
            .replace(/^https?:\/\/[^/]+/, '')
            .split('/')
            .filter((x) => x.length > 0)
        if (parts.length !== 1) {
            return ''
        }
        const slug = parts[0] ?? ''
        const banned = [
            'category', 'tag', 'page', 'wp-content', 'wp-admin',
            'wp-login', 'author', 'feed', 'search', 'about',
            'contact', 'privacy-policy', 'dmca', 'tag', 'home'
        ]
        if (banned.includes(slug.toLowerCase())) {
            return ''
        }
        return slug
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

    // ---------- card parsing (home grid + /page/N/) ----------

    parseCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        // Card structure (verified from the live site):
        // <a href="https://freeadultcomix.com/<slug>/" title="...">
        //   <img src=".../cover-xxx.webp">
        // </a>
        // <a href=".../<slug>/">
        //   <h2>Title</h2>
        // </a>
        const anchors =
            html.match(
                /<a\b[^>]*href="https?:\/\/freeadultcomix\.com\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
            ) ?? []

        for (const block of anchors) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = this.getAttr(openTag, 'href')
            const slug = this.postSlugFromHref(href)
            if (!slug) {
                continue
            }
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            // Cover: only from links that wrap an <img>
            if (!results.some((r) => r.mangaId === slug)) {
                const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
                const image = this.imageSrcFromTag(imgTag)

                // Title: <h2> inside the link, else the title attr,
                // else the img alt
                let title =
                    this.stripTags(
                        inner.match(/<h2[^>]*>([\s\S]*?)<\/h2>/i)?.[1] ?? ''
                    ) ||
                    this.getAttr(openTag, 'title') ||
                    this.getAttr(imgTag, 'alt')

                if (!title) {
                    // Find the title-only link for this slug elsewhere
                    // in the html (second <a> per card)
                    const titleMatch = html.match(
                        new RegExp(
                            `<a\\b[^>]*href="[^"]*/${slug}/?"[^>]*>\\s*<h2[^>]*>([\\s\\S]*?)</h2>`,
                            'i'
                        )
                    )
                    title = this.stripTags(titleMatch?.[1] ?? '')
                }

                title = this.decodeEntities(title)
                if (!title || title.length < 2) {
                    continue
                }
                seen.add(slug)
                results.push(
                    App.createPartialSourceManga({
                        mangaId: slug,
                        title,
                        image,
                        subtitle: ''
                    })
                )
            }
        }
        return results
    }

    // ---------- source methods ----------

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/${mangaId}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const title =
            this.stripTags(
                html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? ''
            ) || mangaId.replace(/-/g, ' ')

        let desc = ''
        for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
            const text = this.stripTags(p)
            if (text.length > 40 && !text.includes('Categorias')) {
                desc = text
                break
            }
        }

        // Cover: first uploads image on the post
        let image = ''
        for (const block of html.match(
            /\(https?:\/\/freeadultcomix\.com\/wp-content\/uploads\/[^)]*\)/gi
        ) ?? []) {
            image = block.replace(/^\(/, '').replace(/\)$/, '')
            break
        }
        if (!image) {
            const imgTag =
                html.match(
                    /<img\b[^>]*src="[^"]*wp-content\/uploads[^"]*"/i
                )?.[0] ?? ''
            image = this.imageSrcFromTag(imgTag)
        }

        // Tags from the post's tag links
        const tags: Tag[] = []
        const seenTags = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href="[^"]*\/tag\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = this.stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            const id = label.toLowerCase()
            if (label && label.length > 1 && !seenTags.has(id)) {
                seenTags.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        const tagSections: TagSection[] = [
            App.createTagSection({ id: '0', label: 'tags', tags })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [this.decodeEntities(title)],
                image,
                status: 'Completed',
                author: 'Unknown',
                artist: 'Unknown',
                tags: tagSections,
                desc: this.decodeEntities(desc) || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        // Each post is one complete comic - a single chapter.
        const chapter = App.createChapter({
            id: `${mangaId}`,
            langCode: 'en',
            chapNum: 1,
            name: 'Complete',
            time: 0,
            sortingIndex: 0,
            volume: 0,
            group: ''
        })
        return [chapter]
    }

    async getChapterDetails(
        mangaId: string,
        chapterId: string
    ): Promise<ChapterDetails> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/${mangaId}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        // Verified: every comic page is
        // freeadultcomix.com/wp-content/uploads/<date>/<file>.webp|.jpg
        // Deduplicated, order preserved.
        const pages: string[] = []
        const seen = new Set<string>()
        const urls =
            html.match(
                /https?:\/\/freeadultcomix\.com\/wp-content\/uploads\/[^"'\s)]+\.(?:webp|jpe?g|png|gif)/gi
            ) ?? []
        for (const url of urls) {
            const clean = this.decodeEntities(url)
            if (seen.has(clean)) {
                continue
            }
            seen.add(clean)
            pages.push(encodeURI(clean))
        }

        if (pages.length === 0) {
            throw new Error(
                `Could not parse any pages for: ${mangaId}`
            )
        }
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    async getSearchTags(): Promise<TagSection[]> {
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        const html = response.data as string

        const tags: Tag[] = []
        const seen = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href="[^"]*\/(?:tag|category)\/[^"]*"[^>]*>[\s\S]*?<\/a>/gi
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
        return [App.createTagSection({ id: '0', label: 'tags', tags })]
    }

    async getSearchResults(query: SearchRequest): Promise<PagedResults> {
        const search = encodeURIComponent(query?.title ?? '')
        const response = await this.requestManager.schedule(
            App.createRequest({
                url: `${BASE}/?s=${search}`,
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
                url: `${BASE}/`,
                method: 'GET'
            }),
            1
        )
        this.checkResponseError(response)
        section.items = this.parseCards(response.data as string)
        sectionCallback(section)
    }

    /**
     * The red expand-arrow grid. Pages through freeadultcomix.com/page/N/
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
                ? `${BASE}/`
                : `${BASE}/page/${page}/`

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