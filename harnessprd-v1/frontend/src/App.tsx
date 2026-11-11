import { useEffect, useRef, useState } from 'react'
import { ChatInput } from './components/ChatInput'
import { DocumentReview } from './components/DocumentReview'
import { FormStep } from './components/FormStep'
import { MessageList } from './components/MessageList'
import {
  continueConversationStream,
  generateApiDocsStream,
  generatePromptsStream,
  generatePrdStream,
  getQuestions,
  optimizeDocumentStream,
  startConversationStream,
} from './services/api'
import { STEPS } from './types'
import type { DocumentAction, DocumentReviewStatus } from './components/DocumentReview'
import type {
  ConversationMessage,
  DocumentStreamResult,
} from './services/api'
import type { QuestionsConfig, ViewState } from './types'

/** 统一会话键：仅在会话进行中（非表单态）存在，回退表单即清空 */
const SESSION_KEY = 'prd-session'
/** 表单草稿键：沿用旧键，保证「重新填写」后填过的值仍可恢复 */
const FORM_DRAFT_KEY = 'prd-form-data'
/** 旧版会话键，只用于一次性迁移 */
const LEGACY_CONVERSATION_KEY = 'prd-conversation'
const LEGACY_DOCS_KEY = 'prd-docs'
/** 合并高频写入（表单逐字输入、文档内容变化）的节流窗口 */
const SESSION_SAVE_DELAY_MS = 300

type StepId = (typeof STEPS)[number]['id']
type DocTarget = 'prd' | 'api-docs' | 'prompts'
type DocViewState =
  | 'generating-prd'
  | 'review-prd'
  | 'generating-api-docs'
  | 'review-api-docs'
  | 'generating-prompts'
  | 'review-prompts'

type DocErrorKind = 'generate' | 'optimize'

const DOC_GENERATING_VIEW: Record<DocTarget, DocViewState> = {
  prd: 'generating-prd',
  'api-docs': 'generating-api-docs',
  prompts: 'generating-prompts',
}

const DOC_REVIEW_VIEW: Record<DocTarget, DocViewState> = {
  prd: 'review-prd',
  'api-docs': 'review-api-docs',
  prompts: 'review-prompts',
}

const DOC_TITLE: Record<DocTarget, string> = {
  prd: 'PRD',
  'api-docs': '接口文档',
  prompts: '提示词',
}

/**
 * 读取时的视图归一：生成中刷新后流已中断，无法继续推进，
 * 一律降级到对应的 review 态，避免卡在 generating。
 */
const RESTORED_VIEW: Record<ViewState, ViewState> = {
  form: 'form',
  chatting: 'chatting',
  'generating-prd': 'review-prd',
  'review-prd': 'review-prd',
  'generating-api-docs': 'review-api-docs',
  'review-api-docs': 'review-api-docs',
  'generating-prompts': 'review-prompts',
  'review-prompts': 'review-prompts',
  done: 'done',
}

function docTargetForView(viewState: ViewState): DocTarget | null {
  switch (viewState) {
    case 'generating-prd':
    case 'review-prd':
      return 'prd'
    case 'generating-api-docs':
    case 'review-api-docs':
      return 'api-docs'
    case 'generating-prompts':
    case 'review-prompts':
      return 'prompts'
    default:
      return null
  }
}

// 生成中与预览态共用同一个进度节点，避免出现 STEPS 之外的步骤
const STEP_FOR_VIEW: Record<ViewState, StepId | null> = {
  form: 'form',
  chatting: 'chatting',
  'generating-prd': 'review-prd',
  'review-prd': 'review-prd',
  'generating-api-docs': 'review-api-docs',
  'review-api-docs': 'review-api-docs',
  'generating-prompts': 'review-prompts',
  'review-prompts': 'review-prompts',
  done: null,
}

interface DocSummaryItem {
  key: DocTarget
  label: string
  content: string
}

/** 恢复页面所需的最小会话集合；瞬态内容（streamingContent 等）不持久化 */
interface SessionData {
  viewState: ViewState
  conversationId: string
  messages: ConversationMessage[]
  formData: Record<string, string>
  prdContent: string
  apiDocsContent: string
  promptsContent: string
}

interface LegacyConversation {
  conversationId: string
  messages: ConversationMessage[]
  started: boolean
}

interface LegacyDocs {
  prdContent: string
  apiDocsContent: string
  promptsContent: string
  viewState: DocViewState | 'done'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isViewState(value: unknown): value is ViewState {
  return (
    typeof value === 'string' &&
    Object.prototype.hasOwnProperty.call(RESTORED_VIEW, value)
  )
}

function isLegacyDocViewState(value: unknown): value is LegacyDocs['viewState'] {
  return (
    typeof value === 'string' &&
    [
      'generating-prd',
      'review-prd',
      'generating-api-docs',
      'review-api-docs',
      'generating-prompts',
      'review-prompts',
      'done',
    ].includes(value)
  )
}

function isConversationMessage(
  value: unknown,
): value is ConversationMessage {
  return (
    isRecord(value) &&
    typeof value.role === 'string' &&
    typeof value.content === 'string'
  )
}

function normalizeFormData(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}

  const data: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') data[key] = item
  }
  return data
}

function normalizeMessages(value: unknown): ConversationMessage[] {
  return Array.isArray(value) ? value.filter(isConversationMessage) : []
}

function removeStorageKeys(...keys: string[]) {
  try {
    for (const key of keys) window.localStorage.removeItem(key)
  } catch {
    // localStorage 不可用时忽略
  }
}

/** 保存会话；表单态没有会话，直接清空键，避免刷新后错误恢复 */
function saveSession(session: SessionData | null) {
  try {
    if (!session || session.viewState === 'form') {
      window.localStorage.removeItem(SESSION_KEY)
      return
    }
    window.localStorage.setItem(SESSION_KEY, JSON.stringify(session))
  } catch {
    // localStorage 不可写时忽略持久化
  }
}

function parseSession(parsed: Record<string, unknown>): SessionData | null {
  if (!isViewState(parsed.viewState)) return null

  return {
    viewState: RESTORED_VIEW[parsed.viewState],
    conversationId:
      typeof parsed.conversationId === 'string' ? parsed.conversationId : '',
    messages: normalizeMessages(parsed.messages),
    formData: normalizeFormData(parsed.formData),
    prdContent: typeof parsed.prdContent === 'string' ? parsed.prdContent : '',
    apiDocsContent:
      typeof parsed.apiDocsContent === 'string' ? parsed.apiDocsContent : '',
    promptsContent:
      typeof parsed.promptsContent === 'string' ? parsed.promptsContent : '',
  }
}

function loadStoredFormDraft(): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(FORM_DRAFT_KEY)
    if (!raw) return {}
    return normalizeFormData(JSON.parse(raw) as unknown)
  } catch {
    return {}
  }
}

function readLegacyConversation(): LegacyConversation | null {
  try {
    const raw = window.localStorage.getItem(LEGACY_CONVERSATION_KEY)
    if (!raw) return null

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed)) return null

    const conversationId =
      typeof parsed.conversationId === 'string' ? parsed.conversationId : ''
    const messages = normalizeMessages(parsed.messages)

    if (!conversationId) return null
    return {
      conversationId,
      messages,
      started: parsed.started === true && messages.length > 0,
    }
  } catch {
    return null
  }
}

function readLegacyDocs(): LegacyDocs | null {
  try {
    const raw = window.localStorage.getItem(LEGACY_DOCS_KEY)
    if (!raw) return null

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || !isLegacyDocViewState(parsed.viewState)) {
      return null
    }

    return {
      prdContent: typeof parsed.prdContent === 'string' ? parsed.prdContent : '',
      apiDocsContent:
        typeof parsed.apiDocsContent === 'string' ? parsed.apiDocsContent : '',
      promptsContent:
        typeof parsed.promptsContent === 'string' ? parsed.promptsContent : '',
      viewState: parsed.viewState,
    }
  } catch {
    return null
  }
}

/** 旧键兜底：把 prd-conversation / prd-docs 合并成一次会话并迁移到新键 */
function migrateLegacySession(): SessionData | null {
  const legacyDocs = readLegacyDocs()
  const legacyConversation = readLegacyConversation()

  if (!legacyDocs && !legacyConversation?.started) return null

  const session: SessionData = {
    viewState: legacyDocs
      ? RESTORED_VIEW[legacyDocs.viewState]
      : 'chatting',
    conversationId: legacyConversation?.conversationId ?? '',
    messages: legacyConversation?.messages ?? [],
    formData: loadStoredFormDraft(),
    prdContent: legacyDocs?.prdContent ?? '',
    apiDocsContent: legacyDocs?.apiDocsContent ?? '',
    promptsContent: legacyDocs?.promptsContent ?? '',
  }

  saveSession(session)
  removeStorageKeys(LEGACY_CONVERSATION_KEY, LEGACY_DOCS_KEY)
  return session
}

function loadSession(): SessionData | null {
  try {
    const raw = window.localStorage.getItem(SESSION_KEY)
    if (raw) {
      const parsed: unknown = JSON.parse(raw)
      if (isRecord(parsed)) {
        const session = parseSession(parsed)
        if (session) return session
      }
    }
  } catch {
    // 新键损坏时继续尝试旧键迁移，最差退化为空会话
  }

  try {
    return migrateLegacySession()
  } catch {
    return null
  }
}

function formatQuestionsError(err: unknown): string {
  return `无法获取问题配置，请确认后端服务已启动（GET /api/conversation/questions）。${
    err instanceof Error ? `错误信息：${err.message}` : ''
  }`
}

function formatChatError(err: unknown): string {
  return `对话请求失败：${
    err instanceof Error ? err.message : '未知错误，请稍后重试。'
  }`
}

function formatDocError(action: string, title: string, err: unknown): string {
  return `${action}${title}失败：${
    err instanceof Error ? err.message : '未知错误，请稍后重试。'
  }`
}

function isAbortError(err: unknown): boolean {
  return isRecord(err) && err.name === 'AbortError'
}

/** 下载文件名的时间戳：YYYYMMDD-HHmmss，避免多次下载同名覆盖 */
function formatFileTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(
    date.getSeconds(),
  )}`
}

/** 三份文档的下载文件名前缀，统一使用 .md 扩展名 */
const DOC_FILE_SLUG: Record<DocTarget, string> = {
  prd: 'prd',
  'api-docs': 'api-docs',
  prompts: 'prompts',
}

/**
 * 用 Blob + object URL 触发浏览器下载。
 * 内容为空时不生成空文件并返回 false，由调用方给出可见提示；
 * 下载触发后延迟释放 object URL（立即 revoke 在部分浏览器会取消下载）。
 */
function downloadFile(fileName: string, content: string): boolean {
  if (!content.trim()) return false

  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  return true
}

/** 下载文件名：{slug}-{YYYYMMDD-HHmmss}.md，放在组件外避免在渲染期取时间 */
function buildDocFileName(target: DocTarget): string {
  return `${DOC_FILE_SLUG[target]}-${formatFileTimestamp(new Date())}.md`
}

function App() {
  const [initialSession] = useState(loadSession)
  const [viewState, setViewState] = useState<ViewState>(
    initialSession?.viewState ?? 'form',
  )
  const [questions, setQuestions] = useState<QuestionsConfig | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [formData, setFormData] = useState<Record<string, string>>(() => ({
    ...loadStoredFormDraft(),
    ...(initialSession?.formData ?? {}),
  }))
  const [formError, setFormError] = useState('')
  const [messages, setMessages] = useState<ConversationMessage[]>(
    initialSession?.messages ?? [],
  )
  const [conversationId, setConversationId] = useState(
    () => initialSession?.conversationId || crypto.randomUUID(),
  )
  const [streamingContent, setStreamingContent] = useState('')
  const [streaming, setStreaming] = useState(false)
  const [chatError, setChatError] = useState('')
  const [lastChatAction, setLastChatAction] = useState<
    'start' | 'continue' | null
  >(null)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const [prdContent, setPrdContent] = useState(initialSession?.prdContent ?? '')
  const [apiDocsContent, setApiDocsContent] = useState(
    initialSession?.apiDocsContent ?? '',
  )
  const [promptsContent, setPromptsContent] = useState(
    initialSession?.promptsContent ?? '',
  )
  const [docStreamingContent, setDocStreamingContent] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [docError, setDocError] = useState('')
  const [docErrorKind, setDocErrorKind] = useState<DocErrorKind | null>(null)
  /** 完成页下载相关的可见提示（如内容为空） */
  const [doneNotice, setDoneNotice] = useState('')
  const abortControllerRef = useRef<AbortController | null>(null)
  const docInFlightRef = useRef(false)
  /** 是否有进行中的请求：统一用于按钮禁用、重置与跳转守卫 */
  const isBusy = streaming || isGenerating

  const requestQuestions = () => {
    getQuestions()
      .then((data) => setQuestions(data))
      .catch((err: unknown) => setError(formatQuestionsError(err)))
      .finally(() => setLoading(false))
  }

  const handleRetryQuestions = () => {
    setLoading(true)
    setError('')
    requestQuestions()
  }

  useEffect(() => {
    let cancelled = false
    getQuestions()
      .then((data) => {
        if (!cancelled) setQuestions(data)
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(formatQuestionsError(err))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    try {
      if (Object.keys(formData).length === 0) {
        // 「重新开始」清空草稿后不留空对象键
        window.localStorage.removeItem(FORM_DRAFT_KEY)
        return
      }
      window.localStorage.setItem(FORM_DRAFT_KEY, JSON.stringify(formData))
    } catch {
      // localStorage 不可写时忽略持久化
    }
  }, [formData])

  // 统一会话持久化：300ms 节流，合并连续变更；表单态直接清空会话键
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (viewState === 'form') {
        saveSession(null)
        return
      }
      saveSession({
        viewState,
        conversationId,
        messages,
        formData,
        prdContent,
        apiDocsContent,
        promptsContent,
      })
    }, SESSION_SAVE_DELAY_MS)

    return () => window.clearTimeout(timer)
  }, [
    viewState,
    conversationId,
    messages,
    formData,
    prdContent,
    apiDocsContent,
    promptsContent,
  ])

  const handleChange = (name: string, value: string) => {
    setFormError('')
    setFormData((prev) => ({ ...prev, [name]: value }))
  }

  const allQuestions = questions
    ? [...questions.base_questions, ...questions.advanced_questions]
    : []

  const runChatStream = async (
    kind: 'start' | 'continue',
    history: ConversationMessage[],
  ) => {
    setStreaming(true)
    setStreamingContent('')
    setChatError('')
    setLastChatAction(kind)

    const controller = new AbortController()
    abortControllerRef.current = controller
    let received = ''

    try {
      const onChunk = (chunk: string) => {
        received += chunk
        setStreamingContent((prev) => prev + chunk)
      }

      const result =
        kind === 'start'
          ? await startConversationStream(
              {
                sessionId: conversationId,
                formData,
                messages: history,
                signal: controller.signal,
              },
              { onChunk },
            )
          : await continueConversationStream(
              {
                sessionId: conversationId,
                messages: history,
                signal: controller.signal,
              },
              { onChunk },
            )

      setMessages((prev) => [
        ...prev,
        { role: 'assistant', content: result.text },
      ])
      if (result.sessionId) setConversationId(result.sessionId)
    } catch (err) {
      if (isAbortError(err)) {
        // 主动停止：保留已生成的部分内容，不报错
        if (received) {
          setMessages((prev) => [
            ...prev,
            { role: 'assistant', content: received },
          ])
        }
      } else {
        setChatError(formatChatError(err))
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null
      }
      setStreamingContent('')
      setStreaming(false)
    }
  }

  const handleStopStreaming = () => {
    abortControllerRef.current?.abort()
  }

  /**
   * 唯一的会话清理实现：「重新填写」与「重新开始」共用。
   * 两者只有一处差异——是否保留表单草稿（prd-form-data）：
   * - 重新填写（keepFormDraft: true）：回到表单修改后重新提交；
   * - 重新开始（keepFormDraft: false）：连草稿一起清空，从零开始。
   * 表单草稿的落盘由 formData 的持久化 effect 负责（空对象即删除键）。
   */
  const resetSession = ({ keepFormDraft }: { keepFormDraft: boolean }) => {
    // 进行中不允许重置，避免流仍未结束时被清一半
    if (isBusy) return

    setMessages([])
    setStreamingContent('')
    setStreaming(false)
    setChatError('')
    setLastChatAction(null)
    setFormError('')
    setConfirmingReset(false)
    setPrdContent('')
    setApiDocsContent('')
    setPromptsContent('')
    setDocStreamingContent('')
    setDocError('')
    setDocErrorKind(null)
    setDoneNotice('')
    setIsGenerating(false)
    setConversationId(crypto.randomUUID())
    setViewState('form')
    if (!keepFormDraft) setFormData({})

    // 立即删除会话键与旧键（节流中的保存会因表单态直接清空，不会回写）
    removeStorageKeys(SESSION_KEY, LEGACY_CONVERSATION_KEY, LEGACY_DOCS_KEY)
  }

  const handleResetRequest = () => {
    if (isBusy) return

    // 轻量二次确认：首次点击只切换为确认态，再次点击才真正回退
    if (!confirmingReset) {
      setConfirmingReset(true)
      return
    }

    // 表单草稿刻意保留，方便修改后重新提交
    resetSession({ keepFormDraft: true })
  }

  const handleRestart = () => {
    resetSession({ keepFormDraft: false })
  }

  /** 进入完成页的唯一入口：仅允许在提示词审核页、且提示词已就绪时进入 */
  const canEndTask =
    viewState === 'review-prompts' &&
    !isBusy &&
    docErrorKind !== 'generate' &&
    promptsContent.trim().length > 0

  const handleEndTask = () => {
    if (!canEndTask) return
    setDocError('')
    setDocErrorKind(null)
    setDoneNotice('')
    setViewState('done')
  }

  /** 完成页回看提示词（只读入口，不重新生成） */
  const handleBackToPrompts = () => {
    if (viewState !== 'done' || isBusy) return
    setViewState('review-prompts')
  }

  /** 完成页下载单份文档：内容为空时 downloadFile 不生成文件，这里给出可见提示 */
  const handleDownloadDoc = (target: DocTarget) => {
    if (viewState !== 'done' || isBusy) return

    const content =
      target === 'prd'
        ? prdContent
        : target === 'api-docs'
          ? apiDocsContent
          : promptsContent
    const fileName = buildDocFileName(target)

    if (downloadFile(fileName, content)) {
      setDoneNotice(`已开始下载「${DOC_TITLE[target]}」（${fileName}）。`)
      return
    }
    setDoneNotice(`「${DOC_TITLE[target]}」暂无内容，未能生成下载文件。`)
  }

  const handleStartConversation = () => {
    // 只有停留在表单页且没有进行中的请求时才允许进入对话
    if (viewState !== 'form' || isBusy) return

    const missing = allQuestions.filter(
      (question) =>
        question.required && !(formData[question.name] ?? '').trim(),
    )
    if (missing.length > 0) {
      setFormError(
        `请先填写必填项：${missing.map((question) => question.label).join('、')}`,
      )
      return
    }

    // 表单内容通过 form_data 发送，可见消息只保留一句简短意图
    const firstMessage: ConversationMessage = {
      role: 'user',
      content: '请根据我提交的信息开始。',
    }

    setFormError('')
    setViewState('chatting')
    setMessages([firstMessage])
    void runChatStream('start', [firstMessage])
  }

  const handleSendMessage = (text: string) => {
    const content = text.trim()
    if (!content || streaming) return

    const userMessage: ConversationMessage = { role: 'user', content }
    const history = [...messages, userMessage]
    setMessages(history)
    void runChatStream('continue', history)
  }

  const handleRetryChat = () => {
    if (streaming || !lastChatAction) return
    void runChatStream(lastChatAction, messages)
  }

  const updateDocContent = (target: DocTarget, value: string) => {
    if (target === 'prd') setPrdContent(value)
    else if (target === 'api-docs') setApiDocsContent(value)
    else setPromptsContent(value)
  }

  const runDocGeneration = async (
    target: DocTarget,
    request: (onChunk: (chunk: string) => void) => Promise<DocumentStreamResult>,
  ) => {
    if (docInFlightRef.current || streaming) return

    docInFlightRef.current = true
    setDocError('')
    setDocErrorKind(null)
    setDocStreamingContent('')
    setIsGenerating(true)
    setViewState(DOC_GENERATING_VIEW[target])
    updateDocContent(target, '')

    let received = ''
    try {
      const result = await request((chunk) => {
        received += chunk
        setDocStreamingContent((prev) => prev + chunk)
      })

      updateDocContent(target, result.content || result.text || received)
      // 上游文档已更新：基于旧内容生成的下游文档一律失效，需要重新生成
      if (target === 'prd') {
        setApiDocsContent('')
        setPromptsContent('')
      } else if (target === 'api-docs') {
        setPromptsContent('')
      }
      if (result.sessionId) setConversationId(result.sessionId)
      setViewState(DOC_REVIEW_VIEW[target])
    } catch (err) {
      // 失败时保留已收到的部分内容，由 DocumentReview 的错误态展示
      updateDocContent(target, received)
      setDocError(formatDocError('生成', DOC_TITLE[target], err))
      setDocErrorKind('generate')
      setViewState(DOC_REVIEW_VIEW[target])
    } finally {
      docInFlightRef.current = false
      setIsGenerating(false)
      setDocStreamingContent('')
    }
  }

  /** 对话中是否已有可用的 AI 回复——生成 PRD 的前置条件 */
  const hasAssistantReply = messages.some(
    (message) =>
      message.role === 'assistant' && message.content.trim().length > 0,
  )

  /**
   * 文档生成的统一守卫：集中拦截「非法跳转」与「重复触发」。
   * - 任意请求进行中一律拒绝；
   * - PRD：首次生成只能从对话页发起，重新生成可在 PRD 审核页发起；
   * - 接口文档：必须有 PRD，且只能在 PRD / 接口文档页发起；
   * - 提示词：必须有 PRD，且只能在接口文档 / 提示词页发起。
   */
  const canStartDocGeneration = (target: DocTarget): boolean => {
    if (isBusy) return false
    switch (target) {
      case 'prd':
        return (
          (viewState === 'chatting' || viewState === 'review-prd') &&
          hasAssistantReply
        )
      case 'api-docs':
        return (
          !!prdContent.trim() &&
          (viewState === 'review-prd' || viewState === 'review-api-docs')
        )
      case 'prompts':
        return (
          !!prdContent.trim() &&
          (viewState === 'review-api-docs' || viewState === 'review-prompts')
        )
    }
  }

  const handleGeneratePrd = () => {
    if (!canStartDocGeneration('prd')) return
    void runDocGeneration('prd', (onChunk) =>
      generatePrdStream(
        { sessionId: conversationId, messages, formData },
        { onChunk },
      ),
    )
  }

  const handleGenerateApiDocs = () => {
    if (!canStartDocGeneration('api-docs')) return
    void runDocGeneration('api-docs', (onChunk) =>
      generateApiDocsStream(
        { prdContent, sessionId: conversationId, messages, formData },
        { onChunk },
      ),
    )
  }

  const handleGeneratePrompts = () => {
    if (!canStartDocGeneration('prompts')) return
    void runDocGeneration('prompts', (onChunk) =>
      generatePromptsStream(
        {
          prdContent,
          apiDocs: apiDocsContent.trim() ? apiDocsContent : undefined,
          sessionId: conversationId,
          messages,
          formData,
        },
        { onChunk },
      ),
    )
  }

  const handleOptimizeDocument = async (target: DocTarget): Promise<void> => {
    if (docInFlightRef.current || streaming) return

    docInFlightRef.current = true
    setDocError('')
    setDocErrorKind(null)
    setIsGenerating(true)

    const original =
      target === 'prd'
        ? prdContent
        : target === 'api-docs'
          ? apiDocsContent
          : promptsContent

    try {
      const result = await optimizeDocumentStream({
        originalDocument: original,
        documentType: target,
        sessionId: conversationId,
      })
      updateDocContent(target, result.content || result.text)
      if (result.sessionId) setConversationId(result.sessionId)
    } catch (err) {
      setDocError(formatDocError('优化', DOC_TITLE[target], err))
      setDocErrorKind('optimize')
      // 交由 DocumentReview 结束优化加载态，同时保留可见错误提示
      throw err
    } finally {
      docInFlightRef.current = false
      setIsGenerating(false)
    }
  }

  const handleRetryDoc = (target: DocTarget) => {
    if (target === 'prd') handleGeneratePrd()
    else if (target === 'api-docs') handleGenerateApiDocs()
    else handleGeneratePrompts()
  }

  const currentStepId = STEP_FOR_VIEW[viewState]
  const currentStepIndex =
    currentStepId === null
      ? STEPS.length
      : STEPS.findIndex((step) => step.id === currentStepId)

  const liveMessages: ConversationMessage[] = streaming
    ? [...messages, { role: 'assistant', content: streamingContent }]
    : messages

  const docTarget = docTargetForView(viewState)
  const docGenerating =
    viewState === 'generating-prd' ||
    viewState === 'generating-api-docs' ||
    viewState === 'generating-prompts'
  const docContent =
    docTarget === 'prd'
      ? prdContent
      : docTarget === 'api-docs'
        ? apiDocsContent
        : docTarget === 'prompts'
          ? promptsContent
          : ''
  const docStatus: DocumentReviewStatus = docGenerating
    ? 'generating'
    : docErrorKind === 'generate'
      ? 'error'
      : 'done'
  const canGeneratePrd =
    viewState === 'chatting' && !isBusy && hasAssistantReply
  // 审核页按钮的统一禁用条件：有请求在飞、或上一份文档生成失败（不能带着失败态往后走）
  const docActionBlocked = isBusy || docErrorKind === 'generate'

  /**
   * 各审核阶段的操作按钮矩阵。
   * 主按钮向后推进，次按钮重新生成当前文档，均受 docActionBlocked 约束；
   * 「完成」额外要求提示词已就绪（canEndTask）。
   */
  const buildDocActions = (target: DocTarget): DocumentAction[] => {
    const prdReady = !!prdContent.trim()
    switch (target) {
      case 'prd':
        return [
          {
            key: 'generate-api-docs',
            label: '生成接口文档',
            onClick: handleGenerateApiDocs,
            variant: 'primary',
            disabled: docActionBlocked || !prdReady,
          },
          {
            key: 'regenerate-prd',
            label: '重新生成 PRD',
            onClick: handleGeneratePrd,
            variant: 'secondary',
            disabled: docActionBlocked,
          },
        ]
      case 'api-docs':
        return [
          {
            key: 'generate-prompts',
            label: '生成提示词',
            onClick: handleGeneratePrompts,
            variant: 'primary',
            disabled: docActionBlocked || !prdReady,
          },
          {
            key: 'regenerate-api-docs',
            label: '重新生成接口文档',
            onClick: handleGenerateApiDocs,
            variant: 'secondary',
            disabled: docActionBlocked || !prdReady,
          },
        ]
      case 'prompts':
        return [
          {
            key: 'finish',
            label: '完成',
            onClick: handleEndTask,
            variant: 'primary',
            disabled: !canEndTask,
          },
          {
            key: 'regenerate-prompts',
            label: '重新生成提示词',
            onClick: handleGeneratePrompts,
            variant: 'secondary',
            disabled: docActionBlocked || !prdReady,
          },
        ]
    }
  }

  const docActions: DocumentAction[] =
    docTarget === null || docGenerating ? [] : buildDocActions(docTarget)

  const docSummaries: DocSummaryItem[] = [
    { key: 'prd', label: DOC_TITLE.prd, content: prdContent },
    { key: 'api-docs', label: DOC_TITLE['api-docs'], content: apiDocsContent },
    { key: 'prompts', label: DOC_TITLE.prompts, content: promptsContent },
  ]

  return (
    <div className="min-h-screen bg-gray-50 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <header className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">PRD 需求表单</h1>
            <p className="mt-1 text-sm text-gray-500">
              请填写以下信息，提交后将用于生成产品需求文档。
            </p>
          </div>

          {/* 完成页的清空入口在页面内（重新开始），这里不再重复展示 */}
          {viewState !== 'form' && viewState !== 'done' && (
            <div className="flex shrink-0 flex-col items-end gap-1">
              <button
                type="button"
                onClick={handleResetRequest}
                disabled={isBusy}
                title={isBusy ? '正在生成，请稍候' : '回到描述产品'}
                className={`rounded-md border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed ${
                  confirmingReset
                    ? 'border-primary-600 bg-primary-600 text-white hover:bg-primary-700 disabled:border-primary-300 disabled:bg-primary-300'
                    : 'border-primary-200 bg-white text-primary-700 hover:bg-primary-50 disabled:border-gray-200 disabled:text-gray-400'
                }`}
              >
                {confirmingReset ? '确认清空？' : '重新填写'}
              </button>
              {isBusy ? (
                <span className="text-xs text-gray-500">正在生成，请稍候</span>
              ) : (
                confirmingReset && (
                  <span className="text-xs text-gray-500">
                    再次点击将清空当前对话
                  </span>
                )
              )}
            </div>
          )}
        </header>

        <nav aria-label="步骤进度" className="mb-6 overflow-x-auto pb-1">
          <ol className="flex w-max items-center gap-2">
            {STEPS.map((step, index) => {
              const completed = index < currentStepIndex
              const current = index === currentStepIndex
              const stateClass = completed
                ? 'border-primary-600 bg-primary-600 text-white'
                : current
                  ? 'border-primary-600 bg-primary-50 text-primary-700'
                  : 'border-gray-300 bg-white text-gray-500'
              const indicatorClass = `flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${
                completed
                  ? 'bg-white text-primary-600'
                  : current
                    ? 'bg-primary-600 text-white'
                    : 'bg-gray-200 text-gray-500'
              }`
              const baseClass = `flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium sm:text-sm ${stateClass}`
              const content = (
                <>
                  <span aria-hidden="true" className={indicatorClass}>
                    {completed ? '✓' : index + 1}
                  </span>
                  {step.label}
                </>
              )
              // 仅「描述产品」在已完成时可点击回退，未到达的节点保持不可交互
              const canResetFromStep = step.id === 'form' && completed

              return (
                <li key={step.id} className="shrink-0">
                  {canResetFromStep ? (
                    <button
                      type="button"
                      onClick={handleResetRequest}
                      disabled={isBusy}
                      aria-label="回到描述产品（需二次确认）"
                      title={isBusy ? '正在生成，请稍候' : '回到描述产品'}
                      className={`${baseClass} transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-60`}
                    >
                      {content}
                    </button>
                  ) : (
                    <div
                      aria-current={current ? 'step' : undefined}
                      className={baseClass}
                    >
                      {content}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
        </nav>

        <div className="rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          {viewState === 'form' ? (
            <>
              {loading && (
                <p className="text-sm text-gray-500">正在加载问题配置…</p>
              )}

              {!loading && error && (
                <div className="rounded-md border border-red-200 bg-red-50 p-4">
                  <p className="text-sm text-red-700">{error}</p>
                  <button
                    type="button"
                    onClick={handleRetryQuestions}
                    className="mt-3 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700"
                  >
                    重试
                  </button>
                </div>
              )}

              {!loading && !error && questions && (
                <>
                  {allQuestions.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      暂无可填写的问题。
                    </p>
                  ) : (
                    <FormStep
                      questions={questions}
                      formData={formData}
                      onChange={handleChange}
                      onSubmit={handleStartConversation}
                    />
                  )}

                  {formError && (
                    <p className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                      {formError}
                    </p>
                  )}
                </>
              )}
            </>
          ) : viewState === 'chatting' ? (
            <div className="space-y-4">
              {chatError && (
                <div className="rounded-md border border-red-200 bg-red-50 p-3">
                  <p className="text-sm text-red-700">{chatError}</p>
                  <button
                    type="button"
                    onClick={handleRetryChat}
                    disabled={streaming}
                    className="mt-2 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-primary-300"
                  >
                    重试
                  </button>
                </div>
              )}

              <MessageList messages={liveMessages} />

              {streaming && (
                <div className="flex items-center justify-between gap-2">
                  <p className="animate-pulse text-xs text-primary-600">
                    AI 正在生成…
                  </p>
                  <button
                    type="button"
                    onClick={handleStopStreaming}
                    className="rounded-md border border-primary-200 bg-white px-2.5 py-1 text-xs font-medium text-primary-700 transition-colors hover:bg-primary-50"
                  >
                    停止生成
                  </button>
                </div>
              )}

              {canGeneratePrd && (
                <div className="flex items-center justify-end gap-2 border-t border-gray-100 pt-4">
                  <span className="text-xs text-gray-500">
                    对话完成后可生成 PRD
                  </span>
                  <button
                    type="button"
                    onClick={handleGeneratePrd}
                    className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-primary-700"
                  >
                    生成 PRD
                  </button>
                </div>
              )}

              <ChatInput
                onSubmit={handleSendMessage}
                loading={streaming}
                disabled={streaming}
              />
            </div>
          ) : docTarget !== null ? (
            <div className="space-y-3">
              {docError && docErrorKind === 'optimize' && (
                <div
                  role="alert"
                  className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700"
                >
                  {docError}
                </div>
              )}

              <DocumentReview
                title={DOC_TITLE[docTarget]}
                content={docContent}
                streamingContent={docGenerating ? docStreamingContent : ''}
                status={docStatus}
                errorMessage={
                  docErrorKind === 'generate' ? docError : undefined
                }
                onChange={(value) => updateDocContent(docTarget, value)}
                onOptimize={
                  docGenerating
                    ? undefined
                    : () => handleOptimizeDocument(docTarget)
                }
                onRetry={() => handleRetryDoc(docTarget)}
                actions={docActions}
              />
            </div>
          ) : (
            <section aria-labelledby="done-title" className="space-y-6">
              <div className="flex flex-col items-center text-center">
                <span
                  aria-hidden="true"
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-green-100 text-xl font-semibold text-green-600"
                >
                  ✓
                </span>
                <h2
                  id="done-title"
                  className="mt-3 text-xl font-semibold text-gray-900"
                >
                  三份文档已全部完成
                </h2>
                <p className="mt-1 text-sm text-gray-500">
                  PRD、接口文档与提示词已完成本流程，可分别下载为 Markdown，
                  或重新开始一轮新的需求。
                </p>
              </div>

              <ul className="grid gap-3 sm:grid-cols-3">
                {docSummaries.map((item) => {
                  const generated = item.content.trim().length > 0
                  return (
                    <li
                      key={item.key}
                      className="flex flex-col gap-2 rounded-lg border border-gray-200 p-4"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-gray-900">
                          {item.label}
                        </h3>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                            generated
                              ? 'border-green-200 bg-green-50 text-green-700'
                              : 'border-gray-200 bg-gray-50 text-gray-500'
                          }`}
                        >
                          {generated ? '已生成' : '未生成'}
                        </span>
                      </div>
                      <p className="text-xs text-gray-500">
                        {generated
                          ? `约 ${item.content.trim().length} 字`
                          : '暂无内容可下载'}
                      </p>
                      <button
                        type="button"
                        onClick={() => handleDownloadDoc(item.key)}
                        disabled={!generated || isBusy}
                        aria-label={`下载${item.label}（Markdown）`}
                        title={
                          generated
                            ? `下载 ${item.label}（.md）`
                            : `${item.label}尚未生成，无法下载`
                        }
                        className="mt-auto rounded-md border border-primary-200 bg-white px-3 py-1.5 text-sm font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:cursor-not-allowed disabled:border-gray-200 disabled:text-gray-400"
                      >
                        下载 .md
                      </button>
                    </li>
                  )
                })}
              </ul>

              {doneNotice && (
                <p
                  role="status"
                  className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-700"
                >
                  {doneNotice}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-4">
                <button
                  type="button"
                  onClick={handleBackToPrompts}
                  disabled={isBusy}
                  className="rounded-md border border-primary-200 bg-white px-3 py-1.5 text-sm font-medium text-primary-700 transition-colors hover:bg-primary-50 disabled:cursor-not-allowed disabled:border-gray-200 disabled:text-gray-400"
                >
                  查看提示词
                </button>
                <button
                  type="button"
                  onClick={handleRestart}
                  disabled={isBusy}
                  className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-primary-700 disabled:cursor-not-allowed disabled:bg-primary-300"
                >
                  重新开始
                </button>
              </div>
              <p className="text-right text-xs text-gray-400">
                「重新开始」会清空对话、三份文档与表单内容
              </p>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}

export default App
