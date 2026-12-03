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

import { Manga18FXParser } from './Manga18FXParser'
import { Configuration } from './components/Configuration'
import { Source, Metadata } from './components/Types'
import { getSourceRequestManager } from './components/SourceRequestManager'

export const Manga18FXInfo: SourceInfo = {
    version: '1.0.0',
    name: 'Manga18FX',
    description: 'Extension that pulls manga from manga18fx.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/YourName',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${Configuration.baseUrl}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Manga18FX implements Source {
    requestManager: RequestManager = getSourceRequestManager(
        Configuration.baseUrl
    )
    parser = new Manga18FXParser()
    stateManager = App.createSourceStateManager()

    mangaUrl(mangaId: string): string {
        return `${Configuration.baseUrl}/${Configuration.directoryPath}/${mangaId}`
    }

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return this.mangaUrl(mangaId)
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const request = App.createRequest({
            url: this.mangaUrl(mangaId),
            method: 'GET'
        })

        const response = await this.requestManager.schedule(request, 1)
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        return this.parser.parseMangaDetails($, mangaId)
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const request = App.createRequest({
            url: this.mangaUrl(mangaId),
            method: 'GET'
        })

        const response = await this.requestManager.schedule(request, 1)
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        return this.parser.parseChapterList($, mangaId)
    }

    async getChapterDetails(
        mangaId: string,
        chapterId: string
    ): Promise<ChapterDetails> {
        // chapterId is a full path: /manga/<slug>/chapter-<n>
        const url = chapterId.startsWith('http')
            ? chapterId
            : `${Configuration.baseUrl}${chapterId}`

        const request = App.createRequest({ url, method: 'GET' })

        const response = await this.requestManager.schedule(request, 1)
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        return this.parser.parseChapterDetails($, mangaId, chapterId)
    }

    async getSearchTags(): Promise<TagSection[]> {
        const request = App.createRequest({
            url: `${Configuration.baseUrl}/`,
            method: 'GET'
        })

        const response = await this.requestManager.schedule(request, 1)
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        return this.parser.parseTags($)
    }

    async getSearchResults(
        query: SearchRequest,
        metadata?: Metadata
    ): Promise<PagedResults> {
        const page: number = metadata?.page ?? 1
        let url: string
        const genreTag = query?.includedTags?.find((x) =>
            x.id.startsWith('genres:')
        )
        const genre = genreTag?.id.replace('genres:', '')

        if (query?.title) {
            // The site's server-rendered search is unreliable, so we walk
            // the paginated listings and filter by title ourselves.
            const search = encodeURIComponent(query.title)
            url =
                page === 1
                    ? `${Configuration.baseUrl}/?s=${search}&post_type=wp-manga`
                    : `${Configuration.baseUrl}/page/${page}?s=${search}&post_type=wp-manga`
        } else if (genre) {
            url =
                page === 1
                    ? `${Configuration.baseUrl}/manga-genre/${genre}`
                    : `${Configuration.baseUrl}/manga-genre/${genre}/page/${page}`
        } else {
            throw new Error('No search query or genre provided!')
        }

        const request = App.createRequest({ url, method: 'GET' })
        const response = await this.requestManager.schedule(request, 1)
        this.checkResponseError(response)
        const $ = cheerio.load(response.data as string)

        let items: PartialSourceManga[] = this.parser.parseCards($)

        // Client-side title filtering
        if (query?.title) {
            const needle = query.title.toLowerCase().trim()
            items = items.filter(
                (item) => item.title?.toLowerCase().includes(needle) ?? false
            )
        }

        const nextMetadata: Metadata | undefined =
            items.length > 0 ? { page: page + 1 } : undefined

        return App.createPagedResults({
            results: items,
            metadata: nextMetadata
        })
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const sections = [
            {
                id: 'latest_updates',
                title: 'Latest Manga Updates',
                url: `${Configuration.baseUrl}/`
            },
            {
                id: 'hot_manga',
                title: 'Hot Manga',
                url: `${Configuration.baseUrl}/hot-manga`
            }
        ]

        const promises: Promise<void>[] = []
        for (const section of sections) {
            const homeSection = App.createHomeSection({
                id: section.id,
                title: section.title,
                containsMoreItems: false,
                type: 'singleRowNormal'
            })
            sectionCallback(homeSection)

            promises.push(
                this.requestManager
                    .schedule(
                        App.createRequest({
                            url: section.url,
                            method: 'GET'
                        }),
                        1
                    )
                    .then((response: Response) => {
                        this.checkResponseError(response)
                        const $ = cheerio.load(response.data as string)
                        homeSection.items = this.parser.parseCards($)
                        sectionCallback(homeSection)
                    })
                    .catch((error) => {
                        console.error(
                            `Failed to load section ${section.id}:`,
                            error
                        )
                    })
            )
        }

        await Promise.allSettled(promises)
    }

    async getViewMoreItems(
        homepageSectionId: string
    ): Promise<PagedResults> {
        if (homepageSectionId === 'hot_manga') {
            const request = App.createRequest({
                url: `${Configuration.baseUrl}/hot-manga`,
                method: 'GET'
            })
            const response = await this.requestManager.schedule(request, 1)
            this.checkResponseError(response)
            const $ = cheerio.load(response.data as string)
            return App.createPagedResults({
                results: this.parser.parseCards($)
            })
        }

        throw new Error(`Invalid homepageSectionId: ${homepageSectionId}`)
    }

    /**
     * Cloudflare bypass support. The site currently does not appear to
     * sit behind a challenge, but this makes the cloud icon work if it
     * ever starts doing so.
     */
    async getCloudflareBypassRequestAsync(): Promise<Request> {
        this.requestManager?.cookieStore?.getAllCookies().forEach((cookie) => {
            this.requestManager?.cookieStore?.removeCookie(cookie)
        })

        return App.createRequest({
            url: `${Configuration.bypassPage}`,
            method: 'GET',
            headers: {
                referer: `${Configuration.baseUrl}/`,
                origin: `${Configuration.baseUrl}`,
                'user-agent': await this.requestManager.getDefaultUserAgent()
            }
        })
    }

    checkResponseError(response: Response): void {
        switch (response.status) {
            case 403:
            case 503:
                throw new Error(
                    'CLOUDFLARE BYPASS ERROR:\nPlease open the source in Paperback and press the cloud icon to bypass Cloudflare.'
                )
            case 404:
                throw new Error(
                    `The requested page ${response.request.url} was not found!`
                )
        }
    }
}