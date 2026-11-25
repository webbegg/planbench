import { extractText } from 'unpdf'
import { fetchPage, readCapped } from './http'
import { renderSource } from './markdown'
import { SourceError, type ResolvedSource, type SourceAdapter } from './types'

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46] // %PDF

function titleFromPath(url: URL) {
  const file = decodeURIComponent(url.pathname.split('/').filter(Boolean).pop() ?? '')
  return file.replace(/\.pdf$/i, '') || url.hostname
}

/** Turns an already-fetched PDF response into a source (also used by the url adapter). */
export async function pdfFromResponse(url: URL, res: Response): Promise<ResolvedSource> {
  const bytes = await readCapped(res)
  if (!PDF_MAGIC.every((b, i) => bytes[i] === b)) throw new SourceError('The URL did not return a PDF document')
  let pages: number
  let text: string
  try {
    const result = await extractText(bytes, { mergePages: true })
    pages = result.totalPages
    text = result.text
  } catch {
    throw new SourceError('Could not extract text from the PDF')
  }
  const title = titleFromPath(url)
  return {
    type: 'pdf',
    url: url.href,
    title,
    markdown: renderSource(title, [['URL', url.href], ['Pages', pages]], text),
    meta: { pages }
  }
}

export const pdfAdapter: SourceAdapter = {
  type: 'pdf',
  match: url => /\.pdf$/i.test(url.pathname),
  async resolve(url, ctx) {
    return pdfFromResponse(url, await fetchPage(url, ctx, 'application/pdf'))
  }
}
