import { useEffect, useRef } from 'react'
import ReactMarkdown from 'react-markdown'
import type { Components } from 'react-markdown'
import type { ConversationMessage } from '../services/api'

export interface MessageListProps {
  messages: ConversationMessage[]
}

// AI 消息的 Markdown 基础排版（不引入额外 CSS 文件，全部使用 Tailwind 类名）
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
}

export function MessageList({ messages }: MessageListProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const visibleMessages = messages.filter((message) => message.role !== 'system')

  useEffect(() => {
    const container = containerRef.current
    if (!container) return
    // 只滚动消息容器，不影响页面本身
    container.scrollTop = container.scrollHeight
  }, [messages])

  return (
    <div
      ref={containerRef}
      data-chat-scroll
      className="max-h-[60vh] min-h-[160px] overflow-y-auto rounded-lg border border-gray-200 bg-white p-4"
    >
      {visibleMessages.length === 0 ? (
        <p className="py-8 text-center text-sm text-gray-400">
          暂无消息，开始对话吧。
        </p>
      ) : (
        <div className="space-y-4">
          {visibleMessages.map((message, index) => {
            const isUser = message.role === 'user'

            return (
              <div
                key={`${message.role}-${index}`}
                className={`flex items-start gap-2 ${
                  isUser ? 'justify-end' : 'justify-start'
                }`}
              >
                {!isUser && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-medium text-primary-700">
                    AI
                  </div>
                )}

                <div
                  data-role={message.role}
                  className={
                    isUser
                      ? 'max-w-[80%] break-words rounded-lg bg-primary-600 px-3 py-2 text-sm text-white'
                      : 'max-w-[80%] break-words rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-800'
                  }
                >
                  {isUser ? (
                    <p className="whitespace-pre-wrap break-words">
                      {message.content}
                    </p>
                  ) : (
                    <ReactMarkdown components={markdownComponents}>
                      {message.content}
                    </ReactMarkdown>
                  )}
                </div>

                {isUser && (
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-600 text-xs font-medium text-white">
                    我
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
