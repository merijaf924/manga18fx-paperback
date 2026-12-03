import { Request, Response } from '@paperback/types'

export const getSourceRequestManager = (sourceUrl: string) => {
    const self = App.createRequestManager({
        requestsPerSecond: 3,
        requestTimeout: 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                request.headers = {
                    ...(request.headers ?? {}),
                    ...{
                        'user-agent': await self.getDefaultUserAgent(),
                        // Referer is required so images hosted on
                        // img01.manga18fx.com load correctly.
                        referer: `${sourceUrl}/`,
                        origin: sourceUrl
                    }
                }

                // Never request over plain http
                request.url = request.url.replace(/^http:/, 'https:')
                return request
            },
            interceptResponse: async (
                response: Response
            ): Promise<Response> => {
                if (response.headers.location) {
                    response.headers.location =
                        response.headers.location.replace(/^http:/, 'https:')
                }
                return response
            }
        }
    })
    return self
}