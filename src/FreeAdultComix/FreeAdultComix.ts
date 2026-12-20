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
} from '../Manga18FX/components/SourceRequestManager'

const BASE = 'https://freeadultcomix.com'

const BANNED_SLUGS = new Set([
    'category', 'tag', 'page', 'wp-content', 'wp-admin',
    'wp-login', 'wp-json', 'author', 'feed', 'search',
    'about', 'contact', 'privacy-policy', 'dmca', 'home',
    'comments', 'cdn-cgi'
])

interface PageMetadata {
    page?: number
}

export const FreeAdultComixInfo: SourceInfo = {
    version: '1.0.4',
    name: 'FreeAdultComix',
    description: 'Extension that pulls comics from freeadultcomix.com.',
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

export class FreeAdultComix implements CloudflareBypassRequestProviding {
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

    private postSlugFromHref(href: string): string {
        if (!href) {
            return ''
        }
        const clean = href.split('?')[0]?.split('#')[0]?.replace(/\/$/, '') ?? ''
        const parts = clean
            .replace(/^https?:\/\/[^/]+/, '')
            .split('/')
            .filter((x) => x.length > 0)
        if (parts.length !== 1) {
            return ''
        }
        const slug = parts[0] ?? ''
        return BANNED_SLUGS.has(slug.toLowerCase()) ? '' : slug
    }

    private parseTaxonomyTags(html: string): Tag[] {
        const tags: Tag[] = []
        const seen = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/(?:tag|category)\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id =
                getAttr(openTag, 'href')
                    .match(/\/((?:tag|category)\/[^/?#]+)/i)?.[1]
                    ?.replace(/\/$/, '') ?? ''
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (
                id &&
                label &&
                label.length > 1 &&
                label.length < 25 &&
                !seen.has(id)
            ) {
                seen.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }
        return tags
    }

    private parseCards(html: string): PartialSourceManga[] {
        const covers: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const order: string[] = []
        const seenOrder = new Set<string>()

        for (const block of html.match(
            /<a\b[^>]*href=["'](?:https?:\/\/(?:www\.)?freeadultcomix\.com)?\/[^"']+["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const slug = this.postSlugFromHref(getAttr(openTag, 'href'))
            if (!slug) {
                continue
            }
            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            if (!covers[slug]) {
                const image = imageSrcFromTag(
                    BASE,
                    inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
                )
                if (image) {
                    covers[slug] = image
                }
            }

            if (!titles[slug]) {
                const title = decodeEntities(
                    stripTags(
                        inner.match(
                            /<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i
                        )?.[1] ?? ''
                    ) ||
                        getAttr(openTag, 'title') ||
                        getAttr(openTag, 'aria-label') ||
                        getAttr(
                            inner.match(/<img\b[^>]*>/i)?.[0] ?? '',
                            'alt'
                        )
                )
                if (title && title.length >= 2) {
                    titles[slug] = title
                }
            }

            if (!seenOrder.has(slug)) {
                seenOrder.add(slug)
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
        return `${BASE}/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        let html = await this.helper.fetchHtml(`${BASE}/${mangaId}/`)

        const title =
            stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
            mangaId.replace(/-/g, ' ')

        const relatedIdx = html.toUpperCase().indexOf('RELATED')
        if (relatedIdx > 0) {
            html = html.slice(0, relatedIdx)
        }

        let desc = ''
        for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
            const text = stripTags(p)
            if (text.length > 40 && !text.includes('Categorias')) {
                desc = text
                break
            }
        }

        const imgTag =
            html.match(
                /<img\b[^>]*(?:data-src|src)=["'][^"']*wp-content\/uploads[^"']*["'][^>]*>/i
            )?.[0] ?? ''
        const image = imageSrcFromTag(BASE, imgTag)

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [decodeEntities(title)],
                image,
                status: 'Completed',
                author: 'Unknown',
                artist: 'Unknown',
                tags: [
                    App.createTagSection({
                        id: '0',
                        label: 'tags',
                        tags: this.parseTaxonomyTags(html)
                    })
                ],
                desc: decodeEntities(desc) || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        return [
            App.createChapter({
                id: `${mangaId}`,
                langCode: 'en',
                chapNum: 1,
                name: 'Complete',
                time: 0,
                sortingIndex: 0,
                volume: 0,
                group: ''
            })
        ]
    }

    async getChapterDetails(
        mangaId: string,
        chapterId: string
    ): Promise<ChapterDetails> {
        let html = await this.helper.fetchHtml(`${BASE}/${mangaId}/`)
        const relatedIdx = html.toUpperCase().indexOf('RELATED')
        if (relatedIdx > 0) {
            html = html.slice(0, relatedIdx)
        }

        const pages: string[] = []
        const seen = new Set<string>()
        for (const url of html.match(
            /https?:\/\/(?:[a-z0-9-]+\.)?freeadultcomix\.com\/wp-content\/uploads\/[^"'\s)]+\.(?:webp|jpe?g|png|gif)/gi
        ) ?? []) {
            const base = decodeEntities(url).replace(
                /-\d+x\d+(?=\.(?:webp|jpe?g|png|gif))/i,
                ''
            )
            if (!seen.has(base)) {
                seen.add(base)
                pages.push(this.safeEncodeUrl(base))
            }
        }

        if (pages.length === 0) {
            throw new Error(`Could not parse any pages for: ${mangaId}`)
        }
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    async getSearchTags(): Promise<TagSection[]> {
        const html = await this.helper.fetchHtml(`${BASE}/`)
        return [
            App.createTagSection({
                id: '0',
                label: 'tags',
                tags: this.parseTaxonomyTags(html)
            })
        ]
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
                ? `${BASE}/${firstTag.replace(/^\/|\/$/g, '')}/`
                : `${BASE}/${firstTag.replace(/^\/|\/$/g, '')}/page/${page}/`
            : page === 1
              ? `${BASE}/?s=${search}`
              : `${BASE}/page/${page}/?s=${search}`

        const html = await this.helper.fetchHtml(url)
        let items = this.parseCards(html)
        if (firstTag && query?.title) {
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
        const section = App.createHomeSection({
            id: 'latest_updates',
            title: 'Latest Comics',
            containsMoreItems: true,
            type: 'singleRowNormal'
        })
        sectionCallback(section)

        const html = await this.helper.fetchHtml(`${BASE}/`)
        section.items = this.parseCards(html)
        sectionCallback(section)
    }

    async getViewMoreItems(
        homepageSectionId: string,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        if (homepageSectionId !== 'latest_updates') {
            throw new Error(`Invalid homepageSectionId: ${homepageSectionId}`)
        }
        const page = metadata?.page ?? 1
        const url = page === 1 ? `${BASE}/` : `${BASE}/page/${page}/`
        const html = await this.helper.fetchHtml(url)
        const items = this.parseCards(html)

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