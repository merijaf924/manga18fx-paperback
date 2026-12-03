import {
    Chapter,
    ChapterDetails,
    ContentRating,
    HomeSection,
    HomeSectionType,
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
import { Metadata, Source } from './components/Types'
import { getSourceRequestManager } from './components/SourceRequestManager'

export const Manga18FXInfo: SourceInfo = {
    version: '1.0.1',
    name: 'Manga18FX',
    description: 'Extension that pulls manga from manga18fx.com.',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.ADULT,
    websiteBaseURL: `${Configuration.baseUrl}/`,
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
    sourceTags: []
}

export class Manga18FX extends Configuration implements Source {
    requestManager: RequestManager
    stateManager = App.createSourceStateManager()
    parser = new Manga18FXParser()

    constructor() {
        super()
        this.requestManager = getSourceRequestManager(Configuration.baseUrl)
    }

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
        const sections: { id: string; title: string; url: string }[] = [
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
        for (const sectionData of sections) {
            const section = App.createHomeSection({
                id: sectionData.id,
                title: sectionData.title,
                containsMoreItems: false,
                type: HomeSectionType.singleRowNormal
            })
            sectionCallback(section)

            promises.push(
                this.requestManager
                    .schedule(
                        App.createRequest({
                            url: sectionData.url,
                            method: 'GET'
                        }),
                        1
                    )
                    .then((response: Response) => {
                        this.checkResponseError(response)
                        const $ = cheerio.load(response.data as string)
                        section.items = this.parser.parseCards($)
                        sectionCallback(section)
                    })
                    .catch((error: unknown) => {
                        console.error(
                            `Failed to load section ${sectionData.id}:`,
                            error
                        )
                    })
            )
        }

        await Promise.allSettled(promises)
    }

    async getViewMoreItems(
        homepageSectionId: string,
        _metadata?: Metadata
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

        if (homepageSectionId === 'latest_updates') {
            const request = App.createRequest({
                url: `${Configuration.baseUrl}/`,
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