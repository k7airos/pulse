import { parseOptionalStringParam } from '../../utils/http'
import { getOpenApiDocument } from '../../utils/openapiDoc'

/** `?lang=en` returns English text; default is the Chinese source. */
export default defineEventHandler((event) => {
  const origin = getRequestURL(event).origin
  const lang = parseOptionalStringParam(getQuery(event).lang, 'lang') === 'en' ? 'en' : 'zh'
  return getOpenApiDocument(origin, lang)
})
