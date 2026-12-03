export class Configuration {
    /**
     * The base URL of the website, without a trailing slash.
     */
    static baseUrl = 'https://manga18fx.com'

    /**
     * The language this source provides content in.
     */
    static language = 'en'

    /**
     * Path between the domain and the manga slug.
     * https://manga18fx.com/manga/<slug>
     */
    static directoryPath = 'manga'

    /**
     * A page that is known to sit behind Cloudflare, used by the
     * in-app bypass screen. If the site has no Cloudflare challenge,
     * the bypass simply loads this page and the cookies carry over.
     */
    static bypassPage = `${Configuration.baseUrl}/manga/the-reversal-of-my-life-as-a-side-character`
}