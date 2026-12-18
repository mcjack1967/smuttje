import ReactMarkdown from 'react-markdown'
import { Link } from 'react-router-dom'
import remarkGfm from 'remark-gfm'
import { normalizeWikiLinks, resolveLink } from '../lib/domain/links'
import { normalizeEmbeds } from '../lib/domain/recipe'
import { recipeUrl } from '../routes'
import { useStore } from '../store'
import { useImageUrl } from './hooks'

/** Drawn stand-in for recipes without a photo: a plate with fork and knife. */
export function DefaultRecipeImage({ className }: { className?: string }) {
  return (
    <svg className={`default-img ${className ?? ''}`} viewBox="0 0 160 120" role="img" aria-hidden="true">
      <g fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="80" cy="60" r="30" />
        <circle cx="80" cy="60" r="21" opacity="0.5" />
        <path d="M34 32v14a6 6 0 0 0 12 0V32M40 32v56" />
        <path d="M120 88V32c-6 4-9 13-9 24h9" />
      </g>
    </svg>
  )
}

interface RecipeImageProps {
  src?: string
  baseDir: string
  alt?: string
  className?: string
  /** Show the default image instead of an empty box when there is no (loadable) image. */
  fallback?: boolean
}

export function RecipeImage({ src, baseDir, alt, className, fallback }: RecipeImageProps) {
  const url = useImageUrl(src, baseDir)
  if (url === null && fallback) return <DefaultRecipeImage className={className} />
  if (!url) return <span data-recipe-image={src} className={`img-placeholder ${className ?? ''}`} aria-label={alt} />
  const hero = className === 'recipe-hero'
  return <img data-recipe-image={src} src={url} alt={alt ?? ''} className={className}
    loading={hero ? 'eager' : 'lazy'} fetchPriority={hero ? 'high' : 'auto'} />
}

export function Markdown({ text, baseDir }: { text: string; baseDir: string }) {
  const { recipes, t } = useStore()
  return (
    <div className="markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          img: ({ src, alt }) => <RecipeImage src={typeof src === 'string' ? src : undefined} alt={alt} baseDir={baseDir} />,
          a: ({ href, children }) => {
            const link = href ? resolveLink(href, baseDir, recipes) : { kind: 'external' as const }
            if (link.kind === 'external')
              return (
                <a href={href} target="_blank" rel="noreferrer">
                  {children}
                </a>
              )
            if (!link.recipe)
              return (
                <span className="broken-link" title={t('notFound')}>
                  {children}
                </span>
              )
            return <Link to={recipeUrl(link.recipe.path)}>{children}</Link>
          },
        }}
      >
        {normalizeWikiLinks(normalizeEmbeds(text))}
      </ReactMarkdown>
    </div>
  )
}
