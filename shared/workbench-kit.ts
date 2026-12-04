/**
 * Same-origin JSON calls into a plugin's host webServer data routes. Pure
 * transport: a workbench reads catalogues, plans, and its local archive through
 * these, while every AI action goes into the current Session instead of a
 * host-side job.
 */

/** A parsed JSON response, or a transport error marker when the body was not JSON. */
export type ApiResult<T> = T | { __err: string; __status: number }

/** The JSON face of one plugin's data routes. */
export interface WorkbenchApi {
  /** GET one path under the plugin's route base. */
  get<T = unknown>(path: string): Promise<ApiResult<T>>
  /** POST one JSON body under the plugin's route base. */
  post<T = unknown>(path: string, body: unknown): Promise<ApiResult<T>>
}

/**
 * Bind one JSON client to a host route base.
 * @param base - the absolute route prefix the host registers, such as `/app-studio/api`.
 * @returns the client every call on that base goes through.
 */
export function createApi(base: string): WorkbenchApi {
  const parse = async <T>(response: Response): Promise<ApiResult<T>> => {
    const text = await response.text()
    try { return JSON.parse(text) as T } catch { return { __err: text, __status: response.status } }
  }
  return {
    async get<T>(path: string): Promise<ApiResult<T>> {
      try { return await parse<T>(await fetch(base + path)) }
      catch (error) { return { __err: (error as Error).message, __status: 0 } }
    },
    async post<T>(path: string, body: unknown): Promise<ApiResult<T>> {
      try {
        const response = await fetch(base + path, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
        })
        return await parse<T>(response)
      } catch (error) {
        return { __err: (error as Error).message, __status: 0 }
      }
    },
  }
}
