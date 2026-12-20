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

const BASE = 'https://allporncomic.com'
const PATH = '/porncomic'

const FALLBACK_GENRES: Array<[string, string]> = [
    ['porncomic-genre/3d-comic', '3D Comic'],
    ['porncomic-genre/ahegao', 'Ahegao'],
    ['porncomic-genre/anal', 'Anal'],
    ['porncomic-genre/bdsm', 'BDSM'],
    ['porncomic-genre/big-boobs', 'Big Boobs'],
    ['porncomic-genre/big-butt', 'Big Butt'],
    ['porncomic-genre/blowjob', 'Blowjob'],
    ['porncomic-genre/bondage', 'Bondage'],
    ['porncomic-genre/comic', 'Comic'],
    ['porncomic-genre/creampie', 'Creampie'],
    ['porncomic-genre/cuckold', 'Cuckold'],
    ['porncomic-genre/dark-skin', 'Dark Skin'],
    ['porncomic-genre/double-penetration', 'Double Penetration'],
    ['porncomic-genre/elf', 'Elf'],
    ['porncomic-genre/furry', 'Furry'],
    ['porncomic-genre/futanari', 'Futanari'],
    ['porncomic-genre/gangbang', 'Gangbang'],
    ['porncomic-genre/group', 'Group'],
    ['porncomic-genre/harem', 'Harem'],
    ['porncomic-genre/hentai', 'Hentai'],
    ['porncomic-genre/incest', 'Incest'],
    ['porncomic-genre/interracial', 'Interracial'],
    ['porncomic-genre/lesbian', 'Lesbian'],
    ['porncomic-genre/milf', 'MILF'],
    ['porncomic-genre/mind-control', 'Mind Control'],
    ['porncomic-genre/monster', 'Monster'],
    ['porncomic-genre/netorare', 'Netorare'],
    ['porncomic-genre/oral', 'Oral'],
    ['porncomic-genre/parody', 'Parody'],
    ['porncomic-genre/pregnant', 'Pregnant'],
    ['porncomic-genre/public', 'Public'],
    ['porncomic-genre/shemale', 'Shemale'],
    ['porncomic-genre/tentacles', 'Tentacles'],
    ['porncomic-genre/three-some', 'Threesome'],
    ['porncomic-genre/toys', 'Toys'],
    ['porncomic-genre/transformation', 'Transformation'],
    ['porncomic-genre/uncensored', 'Uncensored'],
    ['porncomic-genre/virgin', 'Virgin'],
    ['porncomic-genre/western', 'Western'],
    ['porncomic-genre/yaoi', 'Yaoi'],
    ['porncomic-genre/yuri', 'Yuri']
]

interface PageMetadata {
    page?: number
}

export const AllPornComicInfo: SourceInfo = {
    version: '1.1.3',
    name: 'AllPornComic',
    description: 'Extension that pulls comics from allporncomic.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${BASE}${PATH}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class AllPornComic implements CloudflareBypassRequestProviding {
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

    private comicSlugFromHref(href: string): string {
        if (!href) {
            return ''
        }
        return href.match(/\/porncomic\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1] ?? ''
    }

    private parseGenreTags(html: string): Tag[] {
        const tags: Tag[] = []
        const seen = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*(?:-genre|\/genres?\/)[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const pathMatch = href.match(
                /\/((?:[^/]*-genre|genres?)\/[^/?#]+)/i
            )
            const id = pathMatch?.[1]?.replace(/\/$/, '') ?? ''
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (
                id &&
                label &&
                label.length > 1 &&
                label.length < 35 &&
                !seen.has(id) &&
                label.toLowerCase() !== 'all genres' &&
                label.toLowerCase() !== 'genres'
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
            /<a\b[^>]*href=["'][^"']*\/porncomic\/[^"']+["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const slug = this.comicSlugFromHref(getAttr(openTag, 'href'))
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
                        stripTags(inner)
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
        return `${BASE}${PATH}/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.helper.fetchHtml(`${BASE}${PATH}/${mangaId}/`)

        const title =
            stripTags(
                html.match(
                    /<div[^>]*class=["'][^"']*post-title[^"']*["'][^>]*>\s*<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i
                )?.[1] ??
                    html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
                    ''
            ) || mangaId

        let desc = ''
        const summaryBlock =
            html.match(
                /class=["'][^"']*summary__content[^"']*["'][\s\S]{0,5000}?<\/div>/i
            )?.[0] ?? ''
        if (summaryBlock) {
            desc = stripTags(summaryBlock).slice(0, 1000)
        }
        if (!desc || desc.length < 20) {
            for (const p of html.match(/<p[^>]*>[\s\S]*?<\/p>/gi) ?? []) {
                const text = stripTags(p)
                if (text.length > 80) {
                    desc = text
                    break
                }
            }
        }

        const coverBlock =
            html.match(
                /<div[^>]*class=["'][^"']*summary_image[^"']*["'][\s\S]{0,3000}?<\/div>/i
            )?.[0] ?? ''
        const image = imageSrcFromTag(
            BASE,
            coverBlock.match(/<img\b[^>]*>/i)?.[0] ?? ''
        )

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
                titles: [decodeEntities(title)],
                image,
                status,
                author: 'Unknown',
                artist: 'Unknown',
                tags: [
                    App.createTagSection({
                        id: '0',
                        label: 'genres',
                        tags: this.parseGenreTags(html)
                    })
                ],
                desc: decodeEntities(desc) || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const html = await this.helper.fetchHtml(`${BASE}${PATH}/${mangaId}/`)
        const chapters: Chapter[] = []
        const seenIds = new Set<string>()
        let sortingIndex = 0

        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/porncomic\/[^"']+\/[^"']+["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            let name = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (!href || !name) {
                continue
            }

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

            const parts = href
                .split('?')[0]
                .replace(/\/$/, '')
                .replace(/^https?:\/\/[^/]+/, '')
                .split('/')
                .filter((x) => x.length > 0)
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

            name = name.replace(/^\d+\s*pages?\s+/i, '').trim()
            const num =
                (parts[2] ?? '').match(/^([0-9]+(?:\.[0-9]+)?)-/)?.[1] ??
                (parts[2] ?? '').match(/chapter-([0-9]+(?:\.[0-9]+)?)/i)?.[1] ??
                name.match(
                    /(?:^|\s)(?:ch\.?|chapter)?\s*([0-9]+(?:\.[0-9]+)?)/i
                )?.[1] ??
                ''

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
            : `${BASE}${chapterId}/`
        let html = await this.helper.fetchHtml(url)

        const relIdx = html.search(/class=["'][^"']*(?:related|recommend)[^"']*["']/i)
        if (relIdx > 0) {
            html = html.slice(0, relIdx)
        }

        const pages: string[] = []
        const seen = new Set<string>()
        for (const pageUrl of html.match(
            /https?:\/\/[^"'\s)]+\/wp-content\/uploads\/[^"'\s)]+\.(?:webp|jpe?g|png|gif)/gi
        ) ?? []) {
            if (
                pageUrl.includes('mdr-chapter-thumbs') ||
                pageUrl.includes('manga_covers') ||
                pageUrl.includes('default-placeholder')
            ) {
                continue
            }
            const base = decodeEntities(pageUrl).replace(
                /-\d+x\d+(?=\.(?:webp|jpe?g|png|gif))/i,
                ''
            )
            if (!seen.has(base)) {
                seen.add(base)
                pages.push(this.safeEncodeUrl(base))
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
        let tags: Tag[] = []
        try {
            let html = await this.helper.fetchHtml(`${BASE}${PATH}/`)
            tags = this.parseGenreTags(html)
            if (tags.length === 0) {
                html = await this.helper.fetchHtml(`${BASE}/`)
                tags = this.parseGenreTags(html)
            }
        } catch {
            // fall back to static genre list if Cloudflare blocks initial tag fetch
        }
        if (tags.length === 0) {
            tags = FALLBACK_GENRES.map(([id, label]) =>
                App.createTag({ id, label })
            )
        }
        return [
            App.createTagSection({
                id: '0',
                label: 'genres',
                tags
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
              ? `${BASE}${PATH}/?s=${search}`
              : `${BASE}${PATH}/page/${page}/?s=${search}`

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

        const html = await this.helper.fetchHtml(`${BASE}${PATH}/`)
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
        const url =
            page === 1 ? `${BASE}${PATH}/` : `${BASE}${PATH}/page/${page}/`
        const html = await this.helper.fetchHtml(url)
        const items = this.parseCards(html)

        return App.createPagedResults({
            results: items,
            metadata: items.length > 0 ? { page: page + 1 } : undefined
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return this.helper.getBypassRequest(
            `${BASE}${PATH}/`,
            `${BASE}${PATH}/`
        )
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }
}