import {
    ChapterProviding,
    HomePageSectionsProviding,
    MangaProviding,
    SearchResultsProviding
} from '@paperback/types'

export interface Source
    extends MangaProviding,
        ChapterProviding,
        SearchResultsProviding,
        HomePageSectionsProviding {}

export interface Metadata {
    page?: number
}