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

const BASE = 'https://www.mgeko.cc'
const UPDATES_PAGE_SIZE = 50

const FALLBACK_GENRES: Array<[string, string]> = [
    ['action', 'Action'],
    ['adult', 'Adult'],
    ['adventure', 'Adventure'],
    ['comedy', 'Comedy'],
    ['cooking', 'Cooking'],
    ['doujinshi', 'Doujinshi'],
    ['drama', 'Drama'],
    ['ecchi', 'Ecchi'],
    ['fantasy', 'Fantasy'],
    ['gender bender', 'Gender Bender'],
    ['harem', 'Harem'],
    ['historical', 'Historical'],
    ['horror', 'Horror'],
    ['isekai', 'Isekai'],
    ['josei', 'Josei'],
    ['martial arts', 'Martial Arts'],
    ['mature', 'Mature'],
    ['mecha', 'Mecha'],
    ['medical', 'Medical'],
    ['mystery', 'Mystery'],
    ['one shot', 'One shot'],
    ['psychological', 'Psychological'],
    ['romance', 'Romance'],
    ['school life', 'School Life'],
    ['sci-fi', 'Sci-fi'],
    ['seinen', 'Seinen'],
    ['shoujo', 'Shoujo'],
    ['shoujo ai', 'Shoujo Ai'],
    ['shounen', 'Shounen'],
    ['shounen ai', 'Shounen Ai'],
    ['slice of life', 'Slice of Life'],
    ['smut', 'Smut'],
    ['sports', 'Sports'],
    ['supernatural', 'Supernatural'],
    ['tragedy', 'Tragedy'],
    ['webtoons', 'Webtoons'],
    ['yaoi', 'Yaoi'],
    ['yuri', 'Yuri']
]

interface PageMetadata {
    page?: number
}

interface UpdateJsonItem {
    id?: number
    title?: string
    slug?: string
    kind?: string
    score?: number
    cover?: string
    ch?: string | number
    reader?: string
    likes?: number
    when?: string
}

interface UpdatesDataPayload {
    books?: UpdateJsonItem[]
    hot?: UpdateJsonItem[]
    new?: UpdateJsonItem[]
}

export const MgekoInfo: SourceInfo = {
    version: '1.2.9',
    name: 'Mgeko',
    description: 'Extension that pulls manga from mgeko.cc.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: `${BASE}/jumbo/manga/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Mgeko implements CloudflareBypassRequestProviding {
    stateManager = App.createSourceStateManager()
    requestManager: RequestManager = getSourceRequestManager(BASE, {
        requestsPerSecond: 2,
        stateManager: this.stateManager,
        refererFor: (url) =>
            url.includes('/jumbo/manga/?')
                ? `${BASE}/jumbo/manga/`
                : url.includes('/browse-comics/')
                  ? `${BASE}/browse-comics/`
                  : `${BASE}/`
    })
    private helper = new SourceHelper(BASE, this.requestManager)

    private slugFromHref(href: string): string {
        if (!href) {
            return ''
        }
        return href.match(/\/manga\/([^/?#]+)\/?(?:[?#]|$)/i)?.[1] ?? ''
    }

    private relativeTimeToSeconds(text: string): number {
        if (!text) {
            return 0
        }
        let seconds = 0
        const hour = 3600
        const re =
            /(\d+)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|s|m|h|d|w|y)\b/gi
        let m: RegExpExecArray | null
        while ((m = re.exec(text)) !== null) {
            const n = Number(m[1])
            if (Number.isNaN(n)) {
                continue
            }
            const unit = m[2]!.toLowerCase()
            if (unit === 's' || unit.startsWith('sec')) {
                seconds += n
            } else if (unit === 'mo' || unit.startsWith('mon') || unit === 'mos') {
                seconds += n * 730 * hour
            } else if (unit === 'm' || unit.startsWith('min')) {
                seconds += n * 60
            } else if (unit === 'h' || unit.startsWith('hr') || unit.startsWith('hour')) {
                seconds += n * hour
            } else if (unit === 'd' || unit.startsWith('day')) {
                seconds += n * 24 * hour
            } else if (unit === 'w' || unit.startsWith('wk') || unit.startsWith('week')) {
                seconds += n * 168 * hour
            } else if (unit === 'y' || unit.startsWith('yr') || unit.startsWith('year')) {
                seconds += n * 8766 * hour
            }
        }
        return seconds
    }

    private secondsToShortAge(s: number): string {
        if (s < 60) {
            return `${s} sec ago`
        }
        const minutes = Math.floor(s / 60)
        if (minutes < 60) {
            return `${minutes} min ago`
        }
        const hours = Math.floor(minutes / 60)
        if (hours < 24) {
            const remMin = minutes % 60
            return remMin > 0
                ? `${hours} hr ${remMin} min ago`
                : `${hours} hr ago`
        }
        const days = Math.floor(hours / 24)
        if (days < 7) {
            return `${days} d ago`
        }
        const weeks = Math.floor(days / 7)
        if (weeks < 5) {
            const remDays = days % 7
            return remDays > 0
                ? `${weeks} wk ${remDays} d ago`
                : `${weeks} wk ago`
        }
        const months = Math.floor(days / 30)
        if (months < 12) {
            const remWeeks = Math.floor((days % 30) / 7)
            return remWeeks > 0
                ? `${months} mo ${remWeeks} wk ago`
                : `${months} mo ago`
        }
        const years = Math.floor(days / 365)
        const remMonths = Math.floor((days % 365) / 30)
        return remMonths > 0
            ? `${years} yr ${remMonths} mo ago`
            : `${years} yr ago`
    }

    private extractChapterAge(block: string): string {
        const timeInner = stripTags(
            block.match(/<time\b[^>]*>([\s\S]*?)<\/time>/i)?.[1] ?? ''
        )
        if (timeInner) {
            const s = this.relativeTimeToSeconds(timeInner)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const stripped = stripTags(block)
        const added = stripped.match(/Added\s+((?:\d+\s*[a-z]+[\s,]*)+)/i)?.[1]
        if (added) {
            const s = this.relativeTimeToSeconds(added)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const ago = stripped.match(
            /((?:\d+\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|s|m|h|d|w|y)[\s,]*)+)\s+ago\b/i
        )?.[1]
        if (ago) {
            const s = this.relativeTimeToSeconds(ago)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const bare = stripped.match(
            /(?:^|\s)[0-9.\-]+[-\w]*\s+((?:\d+\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|s|m|h|d|w|y)\b[\s,]*)+)/i
        )?.[1]
        if (bare) {
            const s = this.relativeTimeToSeconds(bare)
            if (s > 0) {
                return this.secondsToShortAge(s)
            }
        }

        const dtAttr = decodeEntities(
            block.match(/datetime="([^"]+)"/i)?.[1] ?? ''
        )
        if (dtAttr) {
            const iso = dtAttr.match(
                /(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/
            )
            if (iso) {
                const then = Math.floor(
                    Date.UTC(
                        Number(iso[1]),
                        Number(iso[2]) - 1,
                        Number(iso[3]),
                        Number(iso[4]),
                        Number(iso[5])
                    ) / 1000
                )
                const diff = Math.floor(Date.now() / 1000) - then
                if (diff > 0) {
                    return this.secondsToShortAge(diff)
                }
            }
            const months: Record<string, number> = {
                jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
                jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11
            }
            const m = dtAttr.match(
                /([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})(?:,?\s+(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?))?/i
            )
            if (m) {
                const month =
                    months[(m[1] ?? '').toLowerCase().slice(0, 3)] ?? -1
                let hour = m[4] !== undefined ? Number(m[4]) : 0
                const minute = m[5] !== undefined ? Number(m[5]) : 0
                const ampm = (m[6] ?? 'am').toLowerCase()
                if (ampm.startsWith('p') && hour < 12) {
                    hour += 12
                }
                if (ampm.startsWith('a') && hour === 12) {
                    hour = 0
                }
                if (month >= 0) {
                    const then = Math.floor(
                        Date.UTC(
                            Number(m[3]),
                            month,
                            Number(m[2]),
                            hour,
                            minute
                        ) / 1000
                    )
                    const diff = Math.floor(Date.now() / 1000) - then
                    if (diff > 0) {
                        return this.secondsToShortAge(diff)
                    }
                }
            }
        }
        return ''
    }

    private extractCardTitle(inner: string, openTag: string): string {
        const bold = inner.match(
            /<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/i
        )?.[1]
        if (bold) {
            return decodeEntities(stripTags(bold))
        }
        const heading = inner.match(/<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>/i)?.[1]
        if (heading) {
            return decodeEntities(stripTags(heading))
        }
        const attrTitle = decodeEntities(getAttr(openTag, 'title'))
        if (attrTitle) {
            return attrTitle
        }
        return ''
    }

    private parseGenreTags(html: string): Tag[] {
        const tags: Tag[] = []
        const seen = new Set<string>()

        // New /browse-comics/ genre buttons: <button data-genre="Action" ...>Action</button>
        for (const btn of html.match(
            /<button\b[^>]*data-genre=["'][^"']+["'][^>]*>[\s\S]*?<\/button>/gi
        ) ?? []) {
            const openTag = btn.slice(0, btn.indexOf('>') + 1)
            const label = decodeEntities(
                getAttr(openTag, 'data-genre') ||
                    stripTags(
                        btn
                            .replace(/^<button\b[^>]*>/i, '')
                            .replace(/<\/button>$/i, '')
                    )
            ).trim()
            const id = label.toLowerCase()
            if (label && label.length > 1 && !seen.has(id)) {
                seen.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }

        // Legacy / detail page links: genre_included=, include_genres=, or tags_include=
        for (const block of html.match(
            /<a\b[^>]*(?:include_genres|genre_included|tags_include)=[^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const label = stripTags(
                block.replace(/^<a\b[^>]*>/i, '').replace(/<\/a>$/i, '')
            ).trim()
            const id = label.toLowerCase()
            if (label && label.length > 1 && !seen.has(id)) {
                seen.add(id)
                tags.push(App.createTag({ id, label }))
            }
        }
        return tags
    }

    private parseUpdatesJson(html: string): PartialSourceManga[] {
        const match = html.match(
            /<script\b[^>]*id=["']updates-data["'][^>]*>([\s\S]*?)<\/script>/i
        )
        if (!match?.[1]) {
            return []
        }

        let payload: UpdatesDataPayload
        try {
            payload = JSON.parse(match[1]) as UpdatesDataPayload
        } catch {
            return []
        }

        const results: PartialSourceManga[] = []
        const seen = new Set<string>()
        for (const item of payload.books ?? []) {
            const slug = (item.slug ?? '').trim()
            const title = decodeEntities((item.title ?? '').trim())
            if (!slug || !title || seen.has(slug)) {
                continue
            }
            seen.add(slug)

            const rawCover = (item.cover ?? '').trim()
            const image = rawCover
                ? rawCover.startsWith('http')
                    ? rawCover
                    : imageSrcFromTag(BASE, `<img src="${rawCover}">`)
                : ''
            const ch =
                item.ch !== undefined && item.ch !== null
                    ? String(item.ch).trim()
                    : ''
            const secondsAgo = item.when
                ? this.relativeTimeToSeconds(item.when)
                : 0
            const age =
                secondsAgo > 0
                    ? this.secondsToShortAge(secondsAgo)
                    : item.when
                      ? `${item.when} ago`
                      : ''
            const subtitle = [ch ? `Ch. ${ch}` : '', age]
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

    private parseEntryCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        for (const article of html.match(
            /<article\b[^>]*class=["'][^"']*\bentry\b[^"']*["'][^>]*>[\s\S]*?<\/article>/gi
        ) ?? []) {
            const bookLink = article.match(
                /<a\b[^>]*class=["'][^"']*\bbookname\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
            )
            const posterLink = article.match(
                /<a\b[^>]*href=["'][^"']*\/manga\/[^"']*["'][^>]*>/i
            )?.[0]
            const bookOpenTag =
                bookLink?.[0].slice(0, bookLink[0].indexOf('>') + 1) ?? ''
            const href =
                getAttr(bookOpenTag, 'href') ||
                getAttr(posterLink ?? '', 'href')
            const slug = this.slugFromHref(href)
            if (!slug || seen.has(slug)) {
                continue
            }
            seen.add(slug)

            const title =
                decodeEntities(getAttr(bookOpenTag, 'title')) ||
                decodeEntities(stripTags(bookLink?.[1] ?? ''))
            if (!title || title.length < 2) {
                continue
            }

            const image = imageSrcFromTag(
                BASE,
                article.match(/<img\b[^>]*>/i)?.[0] ?? ''
            )
            const chText = stripTags(
                article.match(
                    /<a\b[^>]*class=["'][^"']*\bread\b[^"']*["'][^>]*>([\s\S]*?)<\/a>/i
                )?.[1] ?? ''
            )
            const num =
                chText.match(/Chapter\s+([0-9]+(?:[.\-][0-9]+)?)/i)?.[1] ?? ''
            const ageText = stripTags(
                article.match(
                    /<span\b[^>]*class=["'][^"']*\bage\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
                )?.[1] ?? ''
            )
            const secondsAgo = this.relativeTimeToSeconds(ageText)
            const age =
                secondsAgo > 0
                    ? this.secondsToShortAge(secondsAgo)
                    : ageText
            const subtitle = [num ? `Ch. ${num}` : '', age]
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

    private parseUpdateCards(html: string): PartialSourceManga[] {
        // Primary: embedded JSON payload rendered by mgeko's updates redesign
        const fromJson = this.parseUpdatesJson(html)
        if (fromJson.length > 0) {
            return fromJson
        }

        // Secondary: new <article class="entry"> card DOM markup
        const fromEntries = this.parseEntryCards(html)
        if (fromEntries.length > 0) {
            return fromEntries
        }

        // Legacy fallback: single-<a> card layout
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/manga\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const slug = this.slugFromHref(getAttr(openTag, 'href'))
            if (!slug || seen.has(slug)) {
                continue
            }

            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')
            const text = stripTags(inner)
            const hasAddedPrefix = /Added\s+/i.test(text)
            const agoText = text.match(
                /((?:\d+\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|s|m|h|d|w|y)[\s,]*)+)\s+ago\b/i
            )?.[1]
            const hasChapter = /\bChapter\s+[0-9]/i.test(text)

            if (!hasAddedPrefix && !(hasChapter && agoText)) {
                continue
            }
            seen.add(slug)

            const title = this.extractCardTitle(inner, openTag)
            if (!title || title.length < 2) {
                continue
            }

            const num =
                text.match(/Chapter\s+([0-9]+(?:[.\-][0-9]+)?)(?=[\s\-]|$)/i)?.[1] ??
                inner.match(/chapter-([0-9]+(?:[.\-][0-9]+)?)/i)?.[1] ??
                ''
            const addedText = hasAddedPrefix
                ? text.match(
                      /Added\s+([\d\s,]+(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|mos?|years?|yrs?|mo|s|m|h|d|w|y)[\s\S]*)/i
                  )?.[1]
                : agoText
            const secondsAgo = addedText
                ? this.relativeTimeToSeconds(addedText)
                : 0
            const age = secondsAgo > 0 ? this.secondsToShortAge(secondsAgo) : ''
            const image = imageSrcFromTag(
                BASE,
                inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            )
            const subtitle = [num ? `Ch. ${num}` : '', age]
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

    private parseBrowseCards(html: string): PartialSourceManga[] {
        const results: PartialSourceManga[] = []
        const seen = new Set<string>()

        // Primary: updated /browse-comics/ <article class="comic-card"> structure
        for (const card of html.match(
            /<article\b[^>]*class=["'][^"']*\bcomic-card\b[^"']*["'][^>]*>[\s\S]*?<\/article>/gi
        ) ?? []) {
            const bookLink = card.match(
                /<a\b[^>]*class=["'][^"']*\bbook\b[^"']*["'][^>]*>/i
            )?.[0] ?? card.match(
                /<a\b[^>]*href=["'][^"']*\/manga\/[^"']*["'][^>]*>/i
            )?.[0]
            const slug = this.slugFromHref(getAttr(bookLink ?? '', 'href'))
            if (!slug || seen.has(slug)) {
                continue
            }
            seen.add(slug)

            const titleSpan = stripTags(
                card.match(
                    /<span\b[^>]*class=["'][^"']*\bcomic-card__title\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
                )?.[1] ?? ''
            )
            const title =
                decodeEntities(titleSpan) ||
                decodeEntities(getAttr(bookLink ?? '', 'title'))
            if (!title || title.length < 2) {
                continue
            }

            const image = imageSrcFromTag(
                BASE,
                card.match(/<img\b[^>]*>/i)?.[0] ?? ''
            )
            const metaText = decodeEntities(
                stripTags(
                    card.match(
                        /<span\b[^>]*class=["'][^"']*\bcomic-card__meta\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
                    )?.[1] ?? ''
                )
            ).replace(/\s+/g, ' ').trim()
            const chMatch = metaText.match(/Ch\.?\s*([0-9]+(?:[.\-][0-9]+)?)/i)?.[1]
            const subtitle = chMatch ? `Ch. ${chMatch}` : ''

            results.push(
                App.createPartialSourceManga({
                    mangaId: slug,
                    title,
                    image,
                    subtitle
                })
            )
        }

        if (results.length > 0) {
            return results
        }

        // Legacy fallback
        for (const block of html.match(
            /<a\b[^>]*href=["'][^"']*\/manga\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const slug = this.slugFromHref(getAttr(openTag, 'href'))
            if (!slug || seen.has(slug)) {
                continue
            }
            seen.add(slug)

            const inner = block
                .replace(/^<a\b[^>]*>/i, '')
                .replace(/<\/a>$/i, '')
            const title =
                this.extractCardTitle(inner, openTag) ||
                decodeEntities(stripTags(inner))
            if (!title || title.length < 2) {
                continue
            }

            const image = imageSrcFromTag(
                BASE,
                inner.match(/<img\b[^>]*>/i)?.[0] ?? ''
            )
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

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `${BASE}/manga/${mangaId}/`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const html = await this.helper.fetchHtml(`${BASE}/manga/${mangaId}/`)

        const title =
            stripTags(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? '') ||
            mangaId
        const author = stripTags(
            html.match(/Author:\s*<a\b[^>]*>([\s\S]*?)<\/a>/i)?.[1] ?? ''
        )

        let desc = stripTags(
            html.match(
                /The Summary is\s*(?:<\/?[a-z]*[^>]*>\s*)*([\s\S]*?)<\/p>/i
            )?.[1] ?? ''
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

        let image = ''
        for (const imgTag of html.match(/<img\b[^>]*imgsrv[^>]*>/gi) ?? []) {
            const src = imageSrcFromTag(BASE, imgTag)
            if (src) {
                image = src
                break
            }
        }

        const rawStatus = stripTags(
            html.match(/(Ongoing|Completed|Hiatus)\s*Status/i)?.[1] ?? 'Ongoing'
        )
        const status = rawStatus.toLowerCase().startsWith('complet')
            ? 'Completed'
            : 'Ongoing'

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [title],
                image,
                status,
                author: author || 'Unknown',
                artist: 'Unknown',
                tags: [
                    App.createTagSection({
                        id: '0',
                        label: 'genres',
                        tags: this.parseGenreTags(html)
                    })
                ],
                desc: desc || 'N/A'
            })
        })
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        let html = ''
        try {
            const allHtml = await this.helper.fetchHtml(
                `${BASE}/manga/${mangaId}/all-chapters/`
            )
            if (allHtml.includes('chapter-')) {
                html = allHtml
            }
        } catch {
            // fall through to main page
        }

        if (!html) {
            html = await this.helper.fetchHtml(`${BASE}/manga/${mangaId}/`)
        }

        const chapters: Chapter[] = []
        const seenIds = new Set<string>()
        let sortingIndex = 0

        for (const block of html.match(
            /<a\b[^>]*\/reader\/en\/[^"']*chapter-[0-9][^"']*["'][^>]*>[\s\S]*?<\/a>/gi
        ) ?? []) {
            const openEnd = block.indexOf('>')
            const openTag =
                openEnd >= 0 ? block.slice(0, openEnd + 1) : block
            const href = getAttr(openTag, 'href')
            const rawNum =
                href.match(/chapter-([0-9]+(?:[.\-][0-9]+)?)(?=-eng|\b|\/)/i)?.[1] ??
                href.match(/chapter-([0-9]+(?:\.[0-9]+)?)/i)?.[1] ??
                ''
            if (!href || !rawNum) {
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
                chapNum: Number(rawNum.replace('-', '.')) || 0,
                name: this.extractChapterAge(block),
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
            : `${BASE}${chapterId}/`
        const html = await this.helper.fetchHtml(url)

        const pages: string[] = []
        const seen = new Set<string>()
        for (const imgTag of html.match(/<img\b[^>]*>/gi) ?? []) {
            // Skip comment reaction/attachment images (<img class="w-100s" ...>)
            if (/\bclass=["'][^"']*\bw-100s\b[^"']*["']/i.test(imgTag)) {
                continue
            }
            const src = getAttr(imgTag, 'data-src') || getAttr(imgTag, 'src')
            if (
                src &&
                (src.includes('imgsrv') || src.includes('fastcdn')) &&
                !src.includes('/avatar/') &&
                !src.includes('placeholder') &&
                !src.includes('loading') &&
                !src.includes('.svg')
            ) {
                const abs = imageSrcFromTag(BASE, `<img src="${src}">`)
                if (abs && !seen.has(abs)) {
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
        let tags: Tag[] = []
        try {
            let html = await this.helper.fetchHtml(`${BASE}/browse-comics/`)
            tags = this.parseGenreTags(html)
            if (tags.length === 0) {
                html = await this.helper.fetchHtml(`${BASE}/jumbo/manga/`)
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
        return [App.createTagSection({ id: '0', label: 'genres', tags })]
    }

    async getSearchResults(
        query: SearchRequest,
        metadata?: PageMetadata
    ): Promise<PagedResults> {
        const page = metadata?.page ?? 1
        const search = encodeURIComponent((query?.title ?? '').trim())
        const genres = (query?.includedTags ?? [])
            .map((t) => encodeURIComponent(t.label || t.id))
            .join(',')

        const params: string[] = [
            `page=${page}`,
            'sort=popular_weekly',
            'safe_mode=1'
        ]
        if (search) {
            params.push(`q=${search}`)
        }
        if (genres) {
            params.push(`include_genres=${genres}`)
        }

        const html = await this.helper.fetchHtml(
            `${BASE}/browse-comics/?${params.join('&')}`
        )
        const items = this.parseBrowseCards(html)

        return App.createPagedResults({
            results: items,
            metadata:
                items.length > 0 && page < 10 ? { page: page + 1 } : undefined
        })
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

        const html = await this.helper.fetchHtml(`${BASE}/jumbo/manga/`)
        section.items = this.parseUpdateCards(html).slice(0, UPDATES_PAGE_SIZE)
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
        const html = await this.helper.fetchHtml(`${BASE}/jumbo/manga/`)
        const allFromJson = this.parseUpdatesJson(html)

        if (allFromJson.length > 0) {
            const start = (page - 1) * UPDATES_PAGE_SIZE
            const items = allFromJson.slice(start, start + UPDATES_PAGE_SIZE)
            return App.createPagedResults({
                results: items,
                metadata:
                    start + UPDATES_PAGE_SIZE < allFromJson.length
                        ? { page: page + 1 }
                        : undefined
            })
        }

        const url =
            page === 1
                ? `${BASE}/jumbo/manga/`
                : `${BASE}/jumbo/manga/?results=${page}&filter=All`
        const fallbackHtml = page === 1 ? html : await this.helper.fetchHtml(url)
        const items = this.parseUpdateCards(fallbackHtml)

        return App.createPagedResults({
            results: items,
            metadata:
                items.length > 0 && page < 10 ? { page: page + 1 } : undefined
        })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return this.helper.getBypassRequest(
            `${BASE}/jumbo/manga/`,
            `${BASE}/jumbo/manga/`
        )
    }

    async getCloudflareBypassRequest(): Promise<Request> {
        return this.getCloudflareBypassRequestAsync()
    }
}