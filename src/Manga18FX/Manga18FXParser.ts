import {
    Chapter,
    ChapterDetails,
    PartialSourceManga,
    SourceManga,
    Tag,
    TagSection
} from '@paperback/types'

import { decode as decodeHTMLEntity } from 'html-entities'
import * as cheerio from 'cheerio'

import { Configuration } from './components/Configuration'

export class Manga18FXParser {
    /**
     * Extract the manga slug from a URL such as
     * /manga/the-reversal-of-my-life-as-a-side-character
     * Returns '' for chapter links, genre links, etc.
     */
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

    /**
     * Never return undefined for an image - always a string (possibly ''),
     * so the app's type validator never receives an Optional where it
     * expects a String/IconText.
     */
    imageSrc($: cheerio.CheerioAPI, img: cheerio.Element | undefined): string {
        if (!img) {
            return ''
        }
        const el = $(img)
        const src =
            el.attr('data-src') ??
            el.attr('data-lazy-src') ??
            el.attr('data-cfsrc') ??
            el.attr('src') ??
            ''
        if (!src || typeof src !== 'string') {
            return ''
        }
        if (src.includes('search-loading')) {
            return ''
        }
        if (src.startsWith('http')) {
            return encodeURI(decodeHTMLEntity(src.trim()))
        }
        if (src.startsWith('//')) {
            return encodeURI(
                decodeHTMLEntity(`https:${src.trim()}`)
            )
        }
        return encodeURI(
            decodeHTMLEntity(`${Configuration.baseUrl}${src}`)
        )
    }

    /**
     * Layout-independent card parser. Every manga card contains at least
     * one <a href="/manga/<slug>"> link and an <img> with data-src.
     *
     * DEFENSIVE: every field handed to the app is guaranteed to be a
     * valid string. Items missing a title are skipped entirely so the
     * app never receives an Optional where it expects a String
     * (the cause of the "Invalid type for key title/label" rejections).
     */
    parseCards($: cheerio.CheerioAPI): PartialSourceManga[] {
        const images: Record<string, string> = {}
        const titles: Record<string, string> = {}
        const subtitles: Record<string, string> = {}

        // Gather cover images per slug
        for (const img of $('img').toArray()) {
            const parent = $(img).closest('a[href*="/manga/"]')
            const slug = this.slugFromHref(parent.attr('href') ?? '')
            if (!slug) {
                continue
            }
            const src = this.imageSrc($, img)
            if (src && !images[slug]) {
                images[slug] = src
            }
        }

        // Gather titles per slug
        for (const anchor of $('a[href*="/manga/"]').toArray()) {
            const slug = this.slugFromHref($(anchor).attr('href') ?? '')
            if (!slug) {
                continue }
            const titleAttr = $(anchor).attr('title')?.trim() ?? ''
            const text = $(anchor).text().trim()
            const candidate = titleAttr || text

            // Defensive: skip useless/placeholder link texts so we never
            // register a card with a junk title.
            if (
                !candidate ||
                candidate.length < 2 ||
                titles[slug] ||
                candidate.toLowerCase().startsWith('read ') ||
                candidate === '18+' ||
                candidate.toLowerCase() === 'manga' ||
                candidate.toLowerCase() === 'genres'
            ) {
                continue
            }
            titles[slug] = decodeHTMLEntity(candidate)
        }

        // Gather latest chapter as subtitle per slug
        for (const anchor of $('a[href*="/chapter-"]').toArray()) {
            const href = $(anchor).attr('href') ?? ''
            const parts = href
                .split('?')[0]
                .replace(/\/$/, '')
                .split('/')
                .filter((x) => x.length > 0)
            const slug =
                parts.length >= 3 && parts[0] === 'manga' ? parts[1] ?? '' : ''
            if (!slug || subtitles[slug]) {
                continue
            }
            const label = $(anchor).text().trim()
            if (label && label.length > 1) {
                subtitles[slug] = decodeHTMLEntity(label)
            }
        }

        // DEFENSIVE: only emit items that are complete enough for the
        // app's validator. Missing/short titles get skipped, images and
        // subtitles always fall back to '' (never undefined).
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

    /**
     * Manga details page parser. Selectors match the site's HTML:
     * h1 title, .author-content, .genres-content, img.img-loading,
     * h2.manga-panel-title "Summary" + <p>.
     */
    parseMangaDetails($: cheerio.CheerioAPI, mangaId: string): SourceManga {
        const mainTitleRaw = decodeHTMLEntity($('h1').first().text().trim())
        const mainTitle = mainTitleRaw.length > 0 ? mainTitleRaw : mangaId
        const titles: string[] = [mainTitle]

        // Alternative: <h5>Alternative:</h5> + <div class="summary-content">
        const altHeading = $('h5')
            .toArray()
            .find((el) => $(el).text().toLowerCase().includes('alternative'))
        if (altHeading) {
            const altBlock =
                $(altHeading).next('div.summary-content').text() ??
                $(altHeading)
                    .parent()
                    .find('div.summary-content')
                    .first()
                    .text() ??
                ''
            for (const alt of decodeHTMLEntity(altBlock.trim()).split(/[/,]/)) {
                const trimmed = alt.trim()
                if (
                    trimmed &&
                    trimmed.length > 1 &&
                    !titles.includes(trimmed)
                ) {
                    titles.push(trimmed)
                }
            }
        }

        // <div class="author-content"><a ...>Round</a></div>
        const author = decodeHTMLEntity(
            $('div.author-content a')
                .toArray()
                .map((el) => $(el).text().trim())
                .join(', ')
        )

        // Artist links point at /manga-artist/<name>
        const artist = decodeHTMLEntity(
            $('a[href*="manga-artist"]')
                .toArray()
                .map((el) => $(el).text().trim())
                .join(', ')
        )

        // <div class="genres-content"><a ...>Action</a>...</div>
        // DEFENSIVE: only tags with a real id AND a real, non-empty label.
        const arrayTags: Tag[] = []
        for (const tag of $('div.genres-content a').toArray()) {
            const label = decodeHTMLEntity($(tag).text().trim())
            const id = ($(tag).attr('href') ?? '').split('/').pop() ?? ''
            if (
                !id ||
                !label ||
                label.length < 2 ||
                label.toLowerCase() === 'genres'
            ) {
                continue
            }
            arrayTags.push({ id, label })
        }

        // Cover image: <img class="img-loading" data-src="...">
        const coverImg = $('img.img-loading').first()
        let image = ''
        if (coverImg.length > 0) {
            image = this.imageSrc($, coverImg.get(0))
        }
        if (!image) {
            for (const img of $('img').toArray()) {
                const src = this.imageSrc($, img)
                if (src) {
                    image = src
                    break
                }
            }
        }

        // Summary: <h2 class="manga-panel-title">... Summary </h2> + <p>
        let description = ''
        const summaryHeading = $('h2.manga-panel-title')
            .toArray()
            .find((el) => $(el).text().toLowerCase().includes('summary'))
        if (summaryHeading) {
            description = $(summaryHeading)
                .parent()
                .find('p')
                .toArray()
                .map((el) => $(el).text().trim())
                .join('\n')
        }
        if (!description) {
            // Fallback: first long <p> on the page
            for (const p of $('p').toArray()) {
                const text = $(p).text().trim()
                if (text.length > 80) {
                    description = text
                    break
                }
            }
        }
        // DEFENSIVE: desc is always a string, never undefined.
        description = decodeHTMLEntity(description || 'N/A')

        const tagSections: TagSection[] = [
            App.createTagSection({
                id: '0',
                label: 'genres',
                tags: arrayTags.map((x) => App.createTag(x))
            })
        ]

        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles,
                image: image || '',
                status: 'Ongoing',
                author: author || 'Unknown',
                artist: artist || 'Unknown',
                tags: tagSections,
                desc: description
            })
        })
    }

    /**
     * Chapter list parser.
     * <div id="chapterlist"> <li class="a-h">
     *   <a class="chapter-name" href="...">Chapter 104</a>
     *   <span class="chapter-time">28 Nov 26</span>
     */
    parseChapterList($: cheerio.CheerioAPI, mangaId: string): Chapter[] {
        const chapters: Chapter[] = []
        let sortingIndex = 0

        for (const chapter of $('div#chapterlist li').toArray()) {
            const link = $('a.chapter-name', chapter)
            const href = link.attr('href') ?? ''
            const name = decodeHTMLEntity(link.text().trim())
            const timeText = $('span.chapter-time', chapter).text().trim()

            // DEFENSIVE: skip anything without a usable href and name.
            if (!href || !name) {
                continue
            }

            // Chapter id is the full path: /manga/<slug>/chapter-<n>
            const chapterId = href
                .replace(/^https?:\/\/[^/]+/, '')
                .split('?')[0]
                .replace(/\/$/, '')
            if (!chapterId) {
                continue
            }

            const numMatch = chapterId.match(/chapter-([0-9.]+)/i)
            const chapterNumber = numMatch?.[1] ? Number(numMatch[1]) : 0

            chapters.push({
                id: chapterId,
                langCode: Configuration.language,
                chapNum: chapterNumber,
                name,
                time: this.parseDate(timeText),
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

    /**
     * Convert dates such as "28 Nov 26" or "Nov 28, 26"
     * into seconds since epoch. Always returns a number.
     */
    parseDate(date: string): number {
        if (!date || typeof date !== 'string') {
            return 0
        }
        const cleaned = date.replace(/,/g, '').trim()
        if (!cleaned) {
            return 0
        }
        const match = cleaned.match(
            /([A-Za-z]{3,})\s+(\d{1,2})\s+(\d{2,4})/
        )
        let normalized = cleaned
        if (match) {
            const [, month, day, year] = match
            normalized = `${day} ${month} ${year}`
        }
        const parsed = Date.parse(normalized)
        return Number.isNaN(parsed) ? 0 : Math.floor(parsed / 1000)
    }

    /**
     * Chapter page parser.
     * <div class="read-content"> <div class="page-break">
     *   <img class="loading p1" data-src="https://img01.manga18fx.com/...">
     */
    parseChapterDetails(
        $: cheerio.CheerioAPI,
        mangaId: string,
        chapterId: string
    ): ChapterDetails {
        const pages: string[] = []

        for (const img of $('div.read-content div.page-break img').toArray()) {
            const src = this.imageSrc($, img)
            if (src) {
                pages.push(src)
            }
        }

        // DEFENSIVE fallback: some chapter pages drop the .page-break
        // wrappers - grab any image that looks like a real page.
        if (pages.length === 0) {
            for (const img of $('div.read-content img').toArray()) {
                const src = this.imageSrc($, img)
                if (src) {
                    pages.push(src)
                }
            }
        }

        if (pages.length === 0) {
            throw new Error(
                `Could not parse any pages for chapter: ${chapterId}`
            )
        }

        return App.createChapterDetails({
            id: chapterId,
            mangaId,
            pages
        })
    }

    /**
     * Genres for the filter UI, from the site nav:
     * https://manga18fx.com/manga-genre/<slug>
     * DEFENSIVE: only real id + real label pairs, deduplicated.
     */
    parseTags($: cheerio.CheerioAPI): TagSection[] {
        const seen = new Set<string>()
        const tags: Tag[] = []

        for (const anchor of $('a[href*="/manga-genre/"]').toArray()) {
            const href = $(anchor).attr('href') ?? ''
            const id = href.replace(/\/$/, '').split('/').pop() ?? ''
            const label = decodeHTMLEntity($(anchor).text().trim())

            if (
                !id ||
                !label ||
                label.length < 2 ||
                label.toLowerCase() === 'genres' ||
                seen.has(id)
            ) {
                continue
            }
            seen.add(id)
            tags.push({ id, label })
        }

        return [
            App.createTagSection({
                id: '0',
                label: 'genres',
                tags: tags.map((x) => App.createTag(x))
            })
        ]
    }
}