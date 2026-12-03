import {
    ContentRating,
    HomeSection,
    PagedResults,
    PartialSourceManga,
    RequestManager,
    SourceInfo,
    SourceIntents,
    SourceManga,
    TagSection
} from '@paperback/types'

import { getSourceRequestManager } from '../Manga18FX/components/SourceRequestManager'

export const MinimalTestInfo: SourceInfo = {
    version: '1.0.0',
    name: 'MinimalTest',
    description: 'Minimal dispatch test source',
    author: 'YourName',
    authorWebsite: 'https://github.com/merijaf924',
    icon: 'icon.png',
    contentRating: ContentRating.EVERYONE,
    websiteBaseURL: 'https://manga18fx.com/',
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS,
    sourceTags: []
}

export class MinimalTest {
    requestManager: RequestManager = getSourceRequestManager(
        'https://manga18fx.com'
    )
    stateManager = App.createSourceStateManager()

    async getMangaShareUrl(mangaId: string): Promise<string> {
        return `https://manga18fx.com/manga/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        return App.createSourceManga({
            id: mangaId,
            mangaInfo: App.createMangaInfo({
                titles: [mangaId],
                image: '',
                status: 'Ongoing',
                author: 'Unknown',
                artist: 'Unknown',
                tags: [] as TagSection[],
                desc: 'Test source'
            })
        })
    }

    async getChapters(): Promise<unknown[]> {
        return []
    }

    async getChapterDetails(): Promise<unknown> {
        return App.createChapterDetails({
            id: 'none',
            mangaId: 'none',
            pages: []
        })
    }

    async getSearchResults(): Promise<PagedResults> {
        return App.createPagedResults({ results: [] })
    }

    async getSearchTags(): Promise<TagSection[]> {
        return []
    }

    async getHomePageSections(
        sectionCallback: (section: HomeSection) => void
    ): Promise<void> {
        const section = App.createHomeSection({
            id: 'test',
            title: 'Minimal Test Section',
            containsMoreItems: false,
            type: 'singleRowNormal'
        })

        // Announce the section FIRST (empty)
        sectionCallback(section)

        // Then fill it with TWO hardcoded items - no website fetch at all.
        const items: PartialSourceManga[] = [
            App.createPartialSourceManga({
                mangaId: 'test-manga-1',
                title: 'Test Manga One',
                image: 'https://manga18fx.com/images/manga18fx.png',
                subtitle: 'Test subtitle'
            }),
            App.createPartialSourceManga({
                mangaId: 'test-manga-2',
                title: 'Test Manga Two',
                image: 'https://manga18fx.com/images/manga18fx.png',
                subtitle: 'Test subtitle'
            })
        ]
        section.items = items
        // Announce AGAIN with items
        sectionCallback(section)
    }

    async getCloudflareBypassRequestAsync(): Promise<unknown> {
        return App.createRequest({
            url: 'https://manga18fx.com/',
            method: 'GET'
        })
    }
}