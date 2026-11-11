import { useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'

const MAX_HEIGHT = 160

export interface ChatInputProps {
  onSubmit: (text: string) => void
  disabled?: boolean
  loading?: boolean
}

export function ChatInput({
  onSubmit,
  disabled = false,
  loading = false,
}: ChatInputProps) {
  const [value, setValue] = useState('')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const composingRef = useRef(false)
  const locked = disabled || loading

  const resize = () => {
    const textarea = textareaRef.current
    if (!textarea) return

    textarea.style.height = 'auto'
    const height = Math.min(textarea.scrollHeight, MAX_HEIGHT)
    textarea.style.height = `${height}px`
    textarea.style.overflowY =
      textarea.scrollHeight > MAX_HEIGHT ? 'auto' : 'hidden'
  }

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    setValue(event.target.value)
    resize()
  }

  const submit = () => {
    const text = value.trim()
    if (!text || locked) return

    onSubmit(text)
    setValue('')
    composingRef.current = false

    // 等 React 清空 value 后再复位高度
    requestAnimationFrame(() => {
      const textarea = textareaRef.current
      if (!textarea) return
      textarea.style.height = 'auto'
      textarea.style.overflowY = 'hidden'
      textarea.focus()
    })
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return

    // 中文输入法合成期间的回车只用于选词，不能触发发送
    if (
      composingRef.current ||
      event.nativeEvent.isComposing ||
      event.keyCode === 229
    ) {
      return
    }

    event.preventDefault()
    submit()
  }

  return (
    <div className="flex items-end gap-2">
      <textarea
        ref={textareaRef}
        aria-label="消息输入框"
        rows={2}
        value={value}
        disabled={locked}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onCompositionStart={() => {
          composingRef.current = true
        }}
        onCompositionEnd={() => {
          composingRef.current = false
        }}
        placeholder="输入消息，Enter 发送，Shift+Enter 换行"
        className="max-h-40 w-full resize-none overflow-y-auto rounded-md border border-gray-300 px-3 py-2 text-sm text-gray-800 outline-none focus:border-primary-500 focus:ring-2 focus:ring-primary-200 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
      />

      <button
        type="button"
        onClick={submit}
        disabled={locked || value.trim().length === 0}
        className="shrink-0 rounded-md bg-primary-600 px-4 py-2 text-sm font-medium text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-primary-300"
      >
        {loading ? '发送中…' : '发送'}
      </button>
    </div>
  )
}
