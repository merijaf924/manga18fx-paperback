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

const BASE = 'https://comix.st'

const COMIX_GENRES: Array<[string, string]> = [
    ['6', 'Action'],
    ['7', 'Adventure'],
    ['8', "Boys' Love"],
    ['9', 'Comedy'],
    ['10', 'Crime'],
    ['11', 'Drama'],
    ['12', 'Fantasy'],
    ['13', "Girls' Love"],
    ['14', 'Historical'],
    ['15', 'Horror'],
    ['16', 'Isekai'],
    ['17', 'Magical Girls'],
    ['18', 'Mecha'],
    ['19', 'Medical'],
    ['20', 'Mystery'],
    ['21', 'Philosophical'],
    ['22', 'Psychological'],
    ['23', 'Romance'],
    ['24', 'Sci-Fi'],
    ['25', 'Slice of Life'],
    ['26', 'Sports'],
    ['27', 'Superhero'],
    ['28', 'Thriller'],
    ['29', 'Tragedy'],
    ['30', 'Wuxia']
]

interface PageMetadata {
    page?: number
}

interface ComixApiManga {
    hash_id?: string
    id?: string | number
    slug?: string
    title?: string
    name?: string
    synopsis?: string
    description?: string
    summary?: string
    status?: string
    poster?: { medium?: string; large?: string; small?: string } | string
    cover?: string
    latest_chapter?: number | string
    chapters_count?: number | string
    authors?: Array<{ name?: string } | string>
    artists?: Array<{ name?: string } | string>
    genres?: Array<{ id?: string | number; term_id?: string | number; name?: string; title?: string }>
}

interface ComixApiChapter {
    chapter_id?: string | number
    id?: string | number
    number?: number | string
    name?: string
    title?: string
    scanlation_group?: { name?: string } | string
    updated_at?: string | number
    created_at?: string | number
}

export const ComixInfo: SourceInfo = {
    version: '1.0.2',
    name: 'Comix',
    description: 'Extension that pulls manga and webtoons from comix.st.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: `${BASE}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Comix implements CloudflareBypassRequestProviding {
    stateManager = App.createSourceStateManager()
    requestManager: RequestManager = getSourceRequestManager(BASE, {
        requestsPerSecond: 3,
        stateManager: this.stateManager
    })
    private helper = new SourceHelper(BASE, this.requestManager)

    private shortIdFromMangaId(mangaId: string): string {
        return mangaId.split('-')[0] ?? mangaId
    }

    private absCover(src: string): string {
        if (!src) {
            return ''
        }
        if (src.startsWith('http')) {
            return encodeURI(decodeEntities(src))
        }
        if (src.startsWith('//')) {
            return encodeURI(decodeEntities('https:' + src))
        }
        return encodeURI(
            decodeEntities(BASE + (src.startsWith('/') ? src : '/' + src))
        )
    }

    private posterFromApi(m: ComixApiManga): string {
        if (typeof m.poster === 'string') {
            return this.absCover(m.poster)
        }
        if (m.poster && typeof m.poster === 'object') {
            return this.absCover(
                m.poster.large ?? m.poster.medium ?? m.poster.small ?? ''
            )
        }
        if (m.cover) {
            return this.absCover(m.cover)
        }
        return ''
    }

    private parseHomeCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        for (const block of html.match(
            /<a\b[^>]*class=["'][^"']*\bcard\b[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag = openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const slugMatch = href.match(/\/title\/([^/?#]+)/i)
            const mangaId = slugMatch?.[1] ?? ''
            if (!mangaId || seen.has(mangaId)) {
                continue
            }
            seen.add(mangaId)

            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')

            const titleTag =
                inner.match(
                    /<div\b[^>]*class=["'][^"']*card__title[^"']*["'][^>]*>/i
                )?.[0] ?? ''
            const titleText = stripTags(
                inner.match(
                    /class=["'][^"']*card__title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
                )?.[1] ?? ''
            )
            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''

            const title = decodeEntities(
                getAttr(titleTag, 'title') ||
                    titleText ||
                    getAttr(openTag, 'title') ||
                    getAttr(imgTag, 'alt')
            )
            if (!title) {
                continue
            }

            const ch = stripTags(
                inner.match(
                    /class=["'][^"']*card__ch[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
                )?.[1] ?? ''
            )
            const time = stripTags(
                inner.match(
                    /class=["'][^"']*card__time[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
                )?.[1] ?? ''
            )
            const subtitle = [ch, time].filter((x) => x.length > 0).join(' · ')
            const image = imageSrcFromTag(BASE, imgTag)

            results.push(
                App.createPartialSourceManga({
                    mangaId,
                    title,
                    image,
                    subtitle
                })
            )
        }
        return results
    }

    private parseBrowseHtmlCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/title\/[^"']+["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag = openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const mangaId = href.match(/\/title\/([^/?#]+)/i)?.[1] ?? ''
            if (!mangaId || seen.has(mangaId)) {
                continue
            }

            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')
            const imgTag = inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            const title = decodeEntities(
                stripTags(
                    inner.match(
                        /class=["'][^"']*card__title[^"']*["'][^>]*>([\s\S]*?)<\/div>/i
                    )?.[1] ??
                        inner.match(/<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>/i)?.[1] ??
                        ''
                ) ||
                    getAttr(openTag, 'title') ||
                    getAttr(imgTag, 'alt') ||
                    stripTags(inner)
            )
            if (!title || title.length < 2) {
                continue
            }
            seen.add(mangaId)

            const image = imageSrcFromTag(BASE, imgTag)
            results.push(
                App.createPartialSourceManga({
                    mangaId,
                    title,
                    image,
                    subtitle: ''
                })
            )
        }
        return results
    }

    private parseApiMangaList(raw: string): {
        items: PartialSourceManga[]
        hasMore: boolean
    } {
        const trimmed = raw.trim()
        if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
            const items = this.parseBrowseHtmlCards(raw)
            return { items, hasMore: items.length >= 20 }
        }

        const json = JSON.parse(trimmed) as {
            result?: {
                items?: ComixApiManga[]
                pagination?: { current_page?: number; last_page?: number }
            }
            data?: ComixApiManga[]
            items?: ComixApiManga[]
        }

        const list: ComixApiManga[] =
            json.result?.items ?? json.data ?? json.items ?? []
        const items: PartialSourceManga[] = []

        for (const m of list) {
            const idPart = String(m.hash_id ?? m.id ?? '').trim()
            const slugPart = String(m.slug ?? '').trim()
            const mangaId =
                idPart && slugPart
                    ? `${idPart}-${slugPart}`
                    : slugPart || idPart
            const title = decodeEntities(String(m.title ?? m.name ?? '').trim())
            if (!mangaId || !title) {
                continue
            }

            const ch = m.latest_chapter ? `Ch. ${m.latest_chapter}` : ''
            items.push(
                App.createPartialSourceManga({
                    mangaId,
                    title,
                    image: this.posterFromApi(m),
                    subtitle: ch
                })
            )
        }

        const pag = json.result?.pagination
        const hasMore =
            pag && pag.current_page !== undefined && pag.last_page !== undefined
                ? pag.current_page < pag.last_page
                : items.length >= 28

        return { items, hasMore }
    }

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/title/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const shortId = this.shortIdFromMangaId(mangaId)

        try {
            const raw = await this.helper.fetchHtml(
                `${BASE}/api/v1/manga/${encodeURIComponent(shortId)}`
            )
            const trimmed = raw.trim()
            if (trimmed.startsWith('{')) {
                const json = JSON.parse(trimmed) as {
                    result?: ComixApiManga
                    data?: ComixApiManga
                }
                const m = json.result ?? json.data
                if (m && (m.title || m.name)) {
                    const title = decodeEntities(
                        String(m.title ?? m.name ?? mangaId).trim()
                    )
                    const image = this.posterFromApi(m)
                    const desc = decodeEntities(
                        stripTags(
                            String(
                                m.synopsis ?? m.description ?? m.summary ?? ''
                            )
                        )
                    )
                    const statusRaw = String(m.status ?? 'ongoing').toLowerCase()
                    const status =
                        statusRaw.includes('complet') ||
                        statusRaw.includes('finish')
                            ? 'Completed'
                            : 'Ongoing'
                    const author = (m.authors ?? [])
                        .map((a) => (typeof a === 'string' ? a : a?.name ?? ''))
                        .filter((x) => x.length > 0)
                        .join(', ')
                    const artist = (m.artists ?? [])
                        .map((a) => (typeof a === 'string' ? a : a?.name ?? ''))
                        .filter((x) => x.length > 0)
                        .join(', ')
                    const tags: Tag[] = (m.genres ?? [])
                        .map((g) => {
                            const id = String(g.id ?? g.term_id ?? '').trim()
                            const label = decodeEntities(
                                String(g.name ?? g.title ?? '').trim()
                            )
                            return id && label
                                ? App.createTag({ id, label })
                                : undefined
                        })
                        .filter((t): t is Tag => t !== undefined)

                    return App.createSourceManga({
                        id: mangaId,
                        mangaInfo: App.createMangaInfo({
                            titles: [title],
                            image,
                            status,
                            author: author || 'Unknown',
                            artist: artist || 'Unknown',
                            tags: [
                                App.createTagSection({
                                    id: '0',
                                    label: 'genres',
                                    tags
                                })
                            ],
                            desc: desc || 'N/A'
                        })
                    })
                }
            }
        } catch (err) {
            if ((err as Error)?.name === 'CloudflareError') {
                throw err
            }
        }

        const html = await this.helper.fetchHtml(`${BASE}/title/${mangaId}`)

        const title =
            decodeEntities(
                stripTags(
                    html.match(
                        /<h1[^>]*class=["'][^"']*mpage__title[^"']*["'][^>]*>([\s\S]*?)<\/h1>/i
                    )?.[1] ??
                        html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ??
                        ''
                )
            ) || mangaId

        const posterBlock =
            html.match(
                /class=["'][^"']*\bposter\b[^"']*["'][\s\S]{0,600}?<\/div>/i
            )?.[0] ?? ''
        const image = imageSrcFromTag(
            BASE,
            posterBlock.match(/<img\b[^>]*>/i)?.[0] ??
                html.match(/<img\b[^>]*\/images\/covers\/[^>]*>/i)?.[0] ??
                ''
        )

        const authorMatch = html.match(
            /Story[\s\S]{0,200}?<a\b[^>]*class=["'][^"']*mpage__credit-name[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
        )?.[1]
        const artistMatch = html.match(
            /Art[\s\S]{0,200}?<a\b[^>]*class=["'][^"']*mpage__credit-name[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
        )?.[1]

        const desc = decodeEntities(
            stripTags(
                html.match(
                    /<p[^>]*class=["'][^"']*mpage__desc[^"']*["'][^>]*>([\s\S]*?)<\/p>/i
                )?.[1] ?? ''
            )
        )

        const tags: Tag[] = []
        const seenTags = new Set<string>()
        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/browse\?genres_in=[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag = openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const id =
                getAttr(openTag, 'href').match(/genres_in=(\d+)/i)?.[1] ?? ''
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            )
            if (id && label && !seenTags.has(id)) {
                seenTags.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        const statusRaw = stripTags(
            html.match(/Status[\s\S]{0,120}?<span[^>]*>([\s\S]*?)<\/span>/i)?.[1] ??
                'Ongoing'
        )
        const status = statusRaw.toLowerCase().includes('complet')
            ? 'Completed'
            : 'Ongoing'

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status,
                author: stripTags(authorMatch ?? '') || 'Unknown',
                artist: stripTags(artistMatch ?? '') || 'Unknown',
                tags: [App.createTagSection({ id: '0', label: 'genres', tags })],
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const shortId = this.shortIdFromMangaId(mangaId)
        const chapters: Chapter[] = []
        const seenIds = new Set<string>()
        let sortingIndex = 0
        let page = 1

        while (page <= 20) {
            const raw = await this.helper.fetchHtml(
                `${BASE}/api/v1/manga/${encodeURIComponent(shortId)}/chapters?page=${page}&limit=100&order[number]=desc`
            )
            const trimmed = raw.trim()
            if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
                break
            }

            const json = JSON.parse(trimmed) as {
                result?: {
                    items?: ComixApiChapter[]
                    pagination?: { current_page?: number; last_page?: number }
                }
                data?: ComixApiChapter[]
                items?: ComixApiChapter[]
            }

            const list = json.result?.items ?? json.data ?? json.items ?? []
            for (const ch of list) {
                const cid = String(ch.chapter_id ?? ch.id ?? '').trim()
                if (!cid || seenIds.has(cid)) {
                    continue
                }
                seenIds.add(cid)

                const num = Number(ch.number ?? 0) || 0
                const chName = decodeEntities(
                    String(ch.name ?? ch.title ?? '').trim()
                )
                const group =
                    typeof ch.scanlation_group === 'string'
                        ? ch.scanlation_group
                        : ch.scanlation_group?.name ?? ''

                chapters.push({
                    id: `${cid}-chapter-${num}`,
                    langCode: 'en',
                    chapNum: num,
                    name: chName,
                    time: 0,
                    sortingIndex,
                    volume: 0,
                    group: decodeEntities(group)
                })
                sortingIndex--
            }

            const pag = json.result?.pagination
            if (
                !pag ||
                pag.current_page === undefined ||
                pag.last_page === undefined ||
                pag.current_page >= pag.last_page ||
                list.length === 0
            ) {
                break
            }
            page++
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
        const numericId = chapterId.split('-')[0] ?? chapterId
        const pages: string[] = []

        try {
            const raw = await this.helper.fetchHtml(
                `${BASE}/api/v1/chapters/${encodeURIComponent(numericId)}`
            )
            const trimmed = raw.trim()
            if (trimmed.startsWith('{')) {
                const json = JSON.parse(trimmed) as {
                    result?: { images?: Array<string | { url?: string }> }
                    data?: { images?: Array<string | { url?: string }> }
                    images?: Array<string | { url?: string }>
                }
                const imgs =
                    json.result?.images ?? json.data?.images ?? json.images ?? []
                for (const img of imgs) {
                    const url = typeof img === 'string' ? img : img?.url ?? ''
                    if (url) {
                        pages.push(encodeURI(decodeEntities(url)))
                    }
                }
            }
        } catch (err) {
            if ((err as Error)?.name === 'CloudflareError') {
                throw err
            }
        }

        if (pages.length === 0) {
            const html = await this.helper.fetchHtml(
                `${BASE}/title/${mangaId}/${chapterId}`
            )
            for (const imgTag of html.match(/<img\b[^>]*>/gi) ?? []) {
                const cls = getAttr(imgTag, 'class')
                const src =
                    getAttr(imgTag, 'data-src') || getAttr(imgTag, 'src')
                if (
                    src &&
                    (cls.includes('rpage-page__img') || src.includes('/hi/'))
                ) {
                    pages.push(encodeURI(decodeEntities(src)))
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
        const tags = COMIX_GENRES.map(([id, label]) =>
            App.createTag({ id, label })
        )
        return [App.createTagSection({ id: '0', label: 'genres', tags })]
    }

    async getSearchResults(
        query: SearchRequest,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const search = encodeURIComponent((query?.title ?? '').trim())
        const genres = (query?.includedTags ?? [])
            .map((t) => `genres_in[]=${encodeURIComponent(t.id)}`)
            .join('&')

        const parts = [
            search ? 'order[relevance]=desc' : 'order[chapter_updated_at]=desc',
            `page=${page}`,
            'limit=28',
            'content_rating[]=safe',
            'content_rating[]=suggestive'
        ]
        if (search) {
            parts.push(`keyword=${search}`)
        }
        if (genres) {
            parts.push(genres, 'genres_mode=and')
        }

        const raw = await this.helper.fetchHtml(
            `${BASE}/api/v1/manga?${parts.join('&')}`
        )
        const { items, hasMore } = this.parseApiMangaList(raw)

        return App.createPagedResults({
            results: items,
            metadata: hasMore ? { page: page + 1 } : undefined
        })
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const popularSection = App.createHomeSection({
            id: 'popular',
            title: 'Most Recent Popular',
            containsMoreItems: true,
            type: 'singleRowLarge'
        })
        const latestSection = App.createHomeSection({
            id: 'latest_updates',
            title: 'Latest Updates',
            containsMoreItems: true,
            type: 'singleRowNormal'
        })
        sectionCallback(popularSection)
        sectionCallback(latestSection)

        const [popRaw, latestRaw] = await Promise.all([
            this.helper.fetchHtml(
                `${BASE}/api/v1/manga?order[follows_total]=desc&page=1&limit=20&content_rating[]=safe&content_rating[]=suggestive`
            ),
            this.helper.fetchHtml(
                `${BASE}/api/v1/manga?order[chapter_updated_at]=desc&page=1&limit=28&content_rating[]=safe&content_rating[]=suggestive`
            )
        ])

        popularSection.items = this.parseApiMangaList(popRaw).items
        latestSection.items = this.parseApiMangaList(latestRaw).items
        sectionCallback(popularSection)
        sectionCallback(latestSection)
    }

    async getViewMoreItems(
        homepageSectionId: string,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const order =
            homepageSectionId === 'latest_updates'
                ? 'order[chapter_updated_at]=desc'
                : 'order[follows_total]=desc'

        const raw = await this.helper.fetchHtml(
            `${BASE}/api/v1/manga?${order}&page=${page}&limit=28&content_rating[]=safe&content_rating[]=suggestive`
        )
        const { items, hasMore } = this.parseApiMangaList(raw)

        return App.createPagedResults({
            results: items,
            metadata: hasMore ? { page: page + 1 } : undefined
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        const ua = await this.requestManager.getDefaultUserAgent()
        return App.createRequest({
            url: `${BASE}/`,
            method: 'GET',
            headers: {
                'user-agent': ua,
                referer: `${BASE}/`
            }
        })
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }
}