'use client'

import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

// Renders AI replies as Markdown (headings, bold, lists, tables, code).
// Raw HTML in the reply is not rendered, so model output can't inject markup.
const components: Components = {
  h1: ({ children }) => <h1 className="text-xl font-semibold text-white mt-5 mb-2 first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="text-lg font-semibold text-white mt-5 mb-2 first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="text-base font-semibold text-white mt-4 mb-2 first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="text-[15px] font-semibold text-white mt-4 mb-1.5 first:mt-0">{children}</h4>,
  h5: ({ children }) => <h5 className="font-semibold text-white mt-3 mb-1 first:mt-0">{children}</h5>,
  h6: ({ children }) => <h6 className="font-semibold text-slate-300 mt-3 mb-1 first:mt-0">{children}</h6>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-white">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-blue-400 underline underline-offset-2 hover:text-blue-300">
      {children}
    </a>
  ),
  ul: ({ children }) => <ul className="my-2 pl-5 list-disc space-y-1 marker:text-slate-500">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 pl-5 list-decimal space-y-1 marker:text-slate-500">{children}</ol>,
  li: ({ children }) => <li className="pl-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-2 border-slate-600 pl-4 text-slate-400">{children}</blockquote>
  ),
  hr: () => <hr className="my-4 border-slate-700" />,
  pre: ({ children }) => (
    <pre className="my-3 overflow-x-auto rounded-lg bg-black/40 border border-slate-700/60 p-3 text-[13px] leading-relaxed">
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    // Fenced blocks get a language-* class (or contain newlines); everything else is inline code
    const isBlock = /language-/.test(className || '') || String(children).includes('\n')
    return isBlock ? (
      <code className={`font-mono text-slate-200 ${className || ''}`}>{children}</code>
    ) : (
      <code className="font-mono text-[13px] rounded bg-slate-700/60 px-1.5 py-0.5 text-slate-100">{children}</code>
    )
  },
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-slate-700/60">
      <table className="w-full border-collapse text-left text-[13px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-slate-800/80">{children}</thead>,
  th: ({ children }) => <th className="px-3 py-2 font-semibold text-white border-b border-slate-700/60">{children}</th>,
  td: ({ children }) => <td className="px-3 py-2 align-top border-t border-slate-700/40">{children}</td>,
}

interface MarkdownContentProps {
  content: string
  className?: string
}

export function MarkdownContent({ content, className = '' }: MarkdownContentProps) {
  return (
    <div className={`break-words ${className}`}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
}
