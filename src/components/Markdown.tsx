import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { normalizeEmbeds } from '../lib/recipe'
import { useImageUrl } from './hooks'

export function RecipeImage({ src, baseDir, alt, className }: { src?: string; baseDir: string; alt?: string; className?: string }) {
  const url = useImageUrl(src, baseDir)
  if (!url) return <span className={`img-placeholder ${className ?? ''}`} aria-label={alt} />
  return <img src={url} alt={alt ?? ''} className={className} loading="lazy" />
}

export function Markdown({ text, baseDir }: { text: string; baseDir: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          img: ({ src, alt }) => <RecipeImage src={typeof src === 'string' ? src : undefined} alt={alt} baseDir={baseDir} />,
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noreferrer">
              {children}
            </a>
          ),
        }}
      >
        {normalizeEmbeds(text)}
      </ReactMarkdown>
    </div>
  )
}
