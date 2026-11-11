import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'

export type DocumentReviewStatus = 'generating' | 'done' | 'error'

export type DocumentActionVariant = 'primary' | 'secondary'

export interface DocumentAction {
  /** 用于列表渲染的稳定 key，未传时回退到 label */
  key?: string
  label: string
  onClick: () => void
  variant: DocumentActionVariant
  disabled?: boolean
}

export interface DocumentReviewProps {
  /** 文档标题 */
  title: string
  /** 受控的文档正文（生成完成后编辑的就是它） */
  content: string
  /** 生成中的增量内容，仅在 status 为 generating 时展示 */
  streamingContent: string
  status: DocumentReviewStatus
  /** 错误态的可读提示 */
  errorMessage?: string
  /**
   * AI 优化是否进行中。传了（包括传 false）即以父组件为准；
   * 不传时由组件内部根据 onOptimize 的返回值自行管理加载态。
   */
  optimizing?: boolean
  /** 编辑内容回调 */
  onChange?: (value: string) => void
  /**
   * AI 优化请求回调，父组件负责调用接口。
   * 返回 Promise 时组件会在 resolve/reject 后自动结束内部加载态；
   * 返回 void 时需通过 optimizing prop 控制加载态，否则最多 60 秒后自动解除。
   */
  onOptimize?: () => void | Promise<void>
  /** 复制成功后的通知回调，剪贴板写入由组件内部完成 */
  onCopy?: () => void
  /** 错误态重试回调 */
  onRetry?: () => void
  /** 底部自定义操作按钮列表 */
  actions?: DocumentAction[]
}

const MAX_TEXTAREA_HEIGHT = 480
/** 内部优化加载态的最长持续时间，避免父组件忘记清理导致按钮永久禁用 */
const OPTIMIZE_TIMEOUT_MS = 60_000

// Markdown 基础排版（与 MessageList 保持同一套风格，全部使用 Tailwind 类名）
const markdownComponents: Components = {
  pre: ({ children }) => (
    <pre className="mt-2 overflow-x-auto rounded-md bg-gray-900 p-3 text-xs text-gray-100">
      {children}
    </pre>
  ),
  code: ({ className, children }) => {
    const isBlock = Boolean(className)
    return (
      <code
        className={
          isBlock
            ? 'font-mono text-gray-100'
            : 'rounded bg-gray-200 px-1 py-0.5 font-mono text-xs text-gray-800'
        }
      >
        {children}
      </code>
    )
  },
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="break-all text-primary-600 underline underline-offset-2"
    >
      {children}
    </a>
  ),
  ul: ({ children }) => (
    <ul className="mt-2 list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mt-2 list-decimal space-y-1 pl-5">{children}</ol>
  ),
  p: ({ children }) => (
    <p className="whitespace-pre-wrap break-words leading-relaxed">{children}</p>
  ),
  h1: ({ children }) => (
    <h3 className="mt-3 text-base font-semibold text-gray-900">{children}</h3>
  ),
  h2: ({ children }) => (
    <h4 className="mt-3 text-sm font-semibold text-gray-900">{children}</h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-2 text-sm font-semibold text-gray-800">{children}</h5>
  ),
}

const STATUS_LABEL: Record<DocumentReviewStatus, string> = {
  generating: '生成中',
  done: '已完成',
  error: '生成失败',
}

const STATUS_CLASS: Record<DocumentReviewStatus, string> = {
  generating: 'border-primary-200 bg-primary-50 text-primary-700',
  done: 'border-green-200 bg-green-50 text-green-700',
  error: 'border-red-200 bg-red-50 text-red-700',
}

const PRIMARY_BUTTON =
  'rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-primary-300'

const SECONDARY_BUTTON =
  'rounded-md border border-primary-200 bg-white px-3 py-1.5 text-sm font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:cursor-not-allowed disabled:border-gray-200 disabled:text-gray-400'

/** 剪贴板写入：优先 navigator.clipboard，失败或不可用（非安全上下文）时降级到 execCommand */
async function writeClipboardText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // 继续尝试降级方案
    }
  }

  try {
    const helper = document.createElement('textarea')
    helper.value = text
    helper.setAttribute('readonly', '')
    helper.style.position = 'fixed'
    helper.style.top = '-9999px'
    helper.style.opacity = '0'
    document.body.appendChild(helper)
    helper.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(helper)
    return copied
  } catch {
    return false
  }
}

export function DocumentReview({
  title,
  content,
  streamingContent,
  status,
  errorMessage,
  optimizing: optimizingProp,
  onChange,
  onOptimize,
  onCopy,
  onRetry,
  actions = [],
}: DocumentReviewProps) {
  const streamRef = useRef<HTMLDivElement | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const feedbackTimerRef = useRef<number | null>(null)
  const optimizeTimeoutRef = useRef<number | null>(null)
  const optimizeInFlightRef = useRef(false)
  const [copyFeedback, setCopyFeedback] = useState<'copied' | 'failed' | null>(
    null,
  )
  const [editing, setEditing] = useState(false)
  const [internalOptimizing, setInternalOptimizing] = useState(false)

  // 父级传了 optimizing 就完全以父级为准
  const optimizing = optimizingProp ?? internalOptimizing
  const isEditing = status === 'done' && editing

  // 生成中自动跟随到底部
  useEffect(() => {
    const el = streamRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [streamingContent])

  // 文本域高度自适应，超过上限后内部滚动
  const resizeTextarea = () => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`
    el.style.overflowY =
      el.scrollHeight > MAX_TEXTAREA_HEIGHT ? 'auto' : 'hidden'
  }

  useEffect(() => {
    if (status === 'done' && isEditing) resizeTextarea()
  }, [content, status, isEditing])

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current)
      }
      if (optimizeTimeoutRef.current !== null) {
        window.clearTimeout(optimizeTimeoutRef.current)
      }
    }
  }, [])

  const copyableText = status === 'generating' ? streamingContent : content
  const canCopy = copyableText.trim().length > 0
  const canOptimize = status === 'done' && !optimizing && !!onOptimize

  const handleCopy = async () => {
    const copied = await writeClipboardText(copyableText)
    setCopyFeedback(copied ? 'copied' : 'failed')
    if (copied) onCopy?.()
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current)
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setCopyFeedback(null)
      feedbackTimerRef.current = null
    }, 2000)
  }

  const clearOptimizeTimeout = () => {
    if (optimizeTimeoutRef.current !== null) {
      window.clearTimeout(optimizeTimeoutRef.current)
      optimizeTimeoutRef.current = null
    }
  }

  const finishOptimize = () => {
    optimizeInFlightRef.current = false
    // 父级控制时不改动内部状态，由 optimizing prop 决定展示
    if (optimizingProp === undefined) {
      clearOptimizeTimeout()
      setInternalOptimizing(false)
    }
  }

  const handleOptimize = () => {
    if (!onOptimize || !canOptimize || optimizeInFlightRef.current) return

    optimizeInFlightRef.current = true
    const externallyControlled = optimizingProp !== undefined

    if (!externallyControlled) {
      setInternalOptimizing(true)
      clearOptimizeTimeout()
      // 兜底：父组件返回 void 或迟迟不清理时，60 秒后自动解除
      optimizeTimeoutRef.current = window.setTimeout(() => {
        optimizeTimeoutRef.current = null
        optimizeInFlightRef.current = false
        setInternalOptimizing(false)
      }, OPTIMIZE_TIMEOUT_MS)
    }

    try {
      const result = onOptimize()
      if (result && typeof result.then === 'function') {
        // 父组件返回 Promise：resolve / reject 后组件自行结束内部加载态
        result.then(finishOptimize, finishOptimize)
      } else if (externallyControlled) {
        optimizeInFlightRef.current = false
      }
      // 返回 void 且未受控：保留内部加载态，由 60 秒上限兜底
    } catch {
      finishOptimize()
    }
  }

  const copyLabel =
    copyFeedback === 'copied'
      ? '已复制'
      : copyFeedback === 'failed'
        ? '复制失败'
        : '复制'

  return (
    <section
      aria-busy={status === 'generating' || optimizing}
      className="rounded-lg border border-gray-200 bg-white p-5 shadow-sm"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          <span
            className={`rounded-full border px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}
          >
            {STATUS_LABEL[status]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {status === 'done' && (
            <button
              type="button"
              onClick={() => setEditing((prev) => !prev)}
              className={SECONDARY_BUTTON}
            >
              {isEditing ? '预览' : '编辑'}
            </button>
          )}
          {onOptimize && (
            <button
              type="button"
              onClick={handleOptimize}
              disabled={!canOptimize}
              aria-busy={optimizing}
              className={SECONDARY_BUTTON}
            >
              {optimizing ? '优化中…' : 'AI 优化'}
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            disabled={!canCopy}
            className={SECONDARY_BUTTON}
          >
            {copyLabel}
          </button>
        </div>
      </header>

      {status === 'error' && (
        <div
          role="alert"
          className="mt-4 rounded-md border border-red-200 bg-red-50 p-3"
        >
          <p className="text-sm text-red-700">
            {errorMessage || '生成过程出现错误，请重试。'}
          </p>
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className={`mt-2 ${PRIMARY_BUTTON}`}
            >
              重试
            </button>
          )}
        </div>
      )}

      <div className="mt-4">
        {status === 'generating' ? (
          <>
            <div
              ref={streamRef}
              aria-readonly="true"
              aria-live="polite"
              className="max-h-[60vh] min-h-[200px] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-gray-200 bg-gray-50 p-4 text-sm leading-6 text-gray-800"
            >
              {streamingContent || (
                <span className="text-gray-400">正在生成内容…</span>
              )}
              <span
                aria-hidden="true"
                className="ml-0.5 inline-block h-4 w-1 animate-pulse bg-primary-500 align-middle"
              />
            </div>
            <p className="mt-2 animate-pulse text-xs text-primary-600">
              正在生成，内容自动跟随…
            </p>
          </>
        ) : status === 'done' ? (
          isEditing ? (
            <textarea
              ref={textareaRef}
              value={content}
              onChange={(event) => {
                onChange?.(event.target.value)
                resizeTextarea()
              }}
              readOnly={!onChange}
              placeholder="在这里编辑文档内容…"
              aria-label={`${title} 正文`}
              className="block w-full resize-none rounded-md border border-gray-200 bg-white p-4 text-sm leading-6 text-gray-800 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-200"
            />
          ) : (
            <div className="max-h-[60vh] min-h-[200px] overflow-y-auto rounded-md border border-gray-200 bg-white p-4 text-sm text-gray-800">
              {content.trim() ? (
                <ReactMarkdown components={markdownComponents}>
                  {content}
                </ReactMarkdown>
              ) : (
                <p className="py-8 text-center text-sm text-gray-400">
                  暂无内容，点击「编辑」开始撰写。
                </p>
              )}
            </div>
          )
        ) : (
          <div className="max-h-[60vh] min-h-[120px] overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-gray-200 bg-gray-50 p-4 text-sm leading-6 text-gray-600">
            {content || (
              <span className="text-gray-400">没有可展示的内容。</span>
            )}
          </div>
        )}
      </div>

      {actions.length > 0 && (
        <footer className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-4">
          {actions.map((action) => (
            <button
              key={action.key ?? action.label}
              type="button"
              onClick={action.onClick}
              disabled={action.disabled}
              className={
                action.variant === 'primary'
                  ? PRIMARY_BUTTON
                  : SECONDARY_BUTTON
              }
            >
              {action.label}
            </button>
          ))}
        </footer>
      )}
    </section>
  )
}

export default DocumentReview
