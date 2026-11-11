import axios from 'axios'
import type { QuestionConfig, QuestionsConfig } from '../types'

const api = axios.create({
  baseURL: '/api',
})

// ===== 后端 -> 前端契约适配层（仅 getQuestions 使用，后端对齐后可整体移除）=====
// 后端实际返回：id / question / options: { value, label }[]，且额外含 legal_questions；
// 前端唯一契约：name / label / type / required / options: string[]。
// 该映射同时兼容已经返回前端结构的响应，后端对齐后无需二次改动。

interface BackendOption {
  value?: string
  label?: string
}

interface BackendQuestion {
  id?: string
  name?: string
  label?: string
  question?: string
  type?: string
  required?: boolean
  options?: Array<string | BackendOption>
}

interface QuestionsPayload {
  base_questions?: BackendQuestion[]
  advanced_questions?: BackendQuestion[]
}

function isSupportedType(
  type: string | undefined,
): type is QuestionConfig['type'] {
  return (
    type === 'text' ||
    type === 'textarea' ||
    type === 'select' ||
    type === 'radio'
  )
}

function normalizeOptions(
  options: Array<string | BackendOption> | undefined,
): string[] {
  if (!options?.length) return []
  return options
    .map((option) =>
      typeof option === 'string' ? option : (option.label ?? option.value ?? ''),
    )
    .filter((option) => option.trim().length > 0)
}

function normalizeQuestion(raw: BackendQuestion): QuestionConfig {
  const options = normalizeOptions(raw.options)
  const name = raw.name ?? raw.id ?? ''
  const type = isSupportedType(raw.type)
    ? raw.type
    : options.length > 0
      ? 'select'
      : 'text'

  return {
    name,
    label: raw.label ?? raw.question ?? name,
    type,
    required: raw.required ?? false,
    ...(options.length > 0 ? { options } : {}),
  }
}

export function getQuestions(): Promise<QuestionsConfig> {
  return api
    .get<QuestionsPayload>('/conversation/questions')
    .then(({ data }) => ({
      base_questions: (data.base_questions ?? []).map(normalizeQuestion),
      advanced_questions: (data.advanced_questions ?? []).map(normalizeQuestion),
    }))
}

// ===== 流式对话（SSE）=====
// 浏览器端需要通过 fetch + ReadableStream 才能分块读取，故这里不复用上面的 axios 实例；
// 路径统一以 /api 开头，交给 vite 的 server.proxy 转发到后端。

export interface ConversationMessage {
  role: string
  content: string
}

export interface StartConversationParams {
  sessionId: string
  formData: Record<string, string>
  messages: ConversationMessage[]
  signal?: AbortSignal
}

export interface ContinueConversationParams {
  sessionId: string
  messages: ConversationMessage[]
  signal?: AbortSignal
}

export interface StreamResult {
  /** 所有 chunk 拼接后的完整文本 */
  text: string
  /** done 事件返回的完整历史消息；未收到 done 时为空数组 */
  messages: ConversationMessage[]
  /** done 事件返回的 session_id */
  sessionId?: string
}

/** 文档流的 done 结构：document_type / content / session_id，没有 messages */
export interface DocumentStreamResult {
  /** 所有 chunk 拼接后的完整文本 */
  text: string
  /** done 事件返回的文档类型 */
  documentType: string
  /** done 事件返回的文档正文 */
  content: string
  /** done 事件返回的 session_id */
  sessionId?: string
}

export interface StreamHandlers<TResult = StreamResult> {
  onChunk?: (content: string) => void
  onDone?: (result: TResult) => void
  /**
   * 错误通知：SSE 的 error 事件、HTTP 非 2xx（如 422）、网络错误都会先回调它，
   * 随后 Promise 仍会 reject，调用方必须自行 catch。
   */
  onError?: (error: Error) => void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeError(err: unknown): Error {
  if (err instanceof Error) return err

  const error = new Error(String(err))
  // 保留 AbortError 等 name，便于调用方区分主动取消
  if (isRecord(err) && typeof err.name === 'string') {
    error.name = err.name
  }
  return error
}

function parseMessages(value: unknown): ConversationMessage[] {
  if (!Array.isArray(value)) return []

  const messages: ConversationMessage[] = []
  for (const item of value) {
    if (isRecord(item) && typeof item.role === 'string' && typeof item.content === 'string') {
      messages.push({ role: item.role, content: item.content })
    }
  }
  return messages
}

/** done 事件的上下文：已拼接的文本与 session_id */
export interface DoneEventContext {
  text: string
  sessionId?: string
}

/** 把 done 事件的原始数据映射成调用方需要的结果结构 */
export type DoneMapper<TResult> = (
  data: Record<string, unknown>,
  context: DoneEventContext,
) => TResult

const conversationDoneMapper: DoneMapper<StreamResult> = (data, context) => ({
  text: context.text,
  messages: parseMessages(data.messages),
  sessionId: context.sessionId,
})

const documentDoneMapper: DoneMapper<DocumentStreamResult> = (data, context) => ({
  text: context.text,
  documentType:
    typeof data.document_type === 'string' ? data.document_type : '',
  content: typeof data.content === 'string' ? data.content : '',
  sessionId: context.sessionId,
})

/**
 * SSE 读取与解析核心（done 的处理通过 mapDone 参数化）。
 *
 * 回调契约：chunk 事件会依次触发 onChunk；done 事件按 mapDone 映射后触发 onDone；
 * error 事件抛 Error（不在此处调用 onError，由外层统一通知，避免重复回调）。
 * 支持：同一事件多行 data、`:` 注释与心跳、事件跨网络块、空 data、\r\n 与 \n 换行。
 */
async function readEventStream<TResult>(
  body: ReadableStream<Uint8Array>,
  handlers: StreamHandlers<TResult>,
  mapDone: DoneMapper<TResult>,
): Promise<TResult> {
  const reader = body.getReader()
  const decoder = new TextDecoder()

  let buffer = ''
  let eventType = ''
  let dataLines: string[] = []
  let fullText = ''
  let doneData: Record<string, unknown> | null = null
  let doneSessionId: string | undefined

  const dispatchEvent = () => {
    const type = eventType || 'message'
    const data = dataLines.join('\n')
    eventType = ''
    dataLines = []

    // 空 data（含心跳产生的空事件）直接忽略
    if (!data) return

    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      throw new Error(`无法解析 SSE ${type} 事件的数据：${data}`)
    }

    if (type === 'chunk') {
      if (!isRecord(parsed) || typeof parsed.content !== 'string') {
        throw new Error('SSE chunk 事件的数据缺少 content 字段')
      }
      fullText += parsed.content
      handlers.onChunk?.(parsed.content)
    } else if (type === 'done') {
      if (!isRecord(parsed)) {
        throw new Error('SSE done 事件的数据格式不正确')
      }
      doneData = parsed
      doneSessionId =
        typeof parsed.session_id === 'string' ? parsed.session_id : undefined
      handlers.onDone?.(
        mapDone(parsed, { text: fullText, sessionId: doneSessionId }),
      )
    } else if (type === 'error') {
      const message =
        isRecord(parsed) && typeof parsed.error === 'string'
          ? parsed.error
          : '流式响应返回未知错误'
      throw new Error(message)
    }
  }

  const processLine = (rawLine: string) => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine

    if (line === '') {
      dispatchEvent()
      return
    }
    if (line.startsWith(':')) return // 注释行 / 心跳

    const separator = line.indexOf(':')
    const field = separator === -1 ? line : line.slice(0, separator)
    let value = separator === -1 ? '' : line.slice(separator + 1)
    if (value.startsWith(' ')) value = value.slice(1)

    if (field === 'event') {
      eventType = value
    } else if (field === 'data') {
      dataLines.push(value)
    }
  }

  const consumeBuffer = () => {
    let newlineIndex = buffer.indexOf('\n')
    while (newlineIndex !== -1) {
      const line = buffer.slice(0, newlineIndex)
      buffer = buffer.slice(newlineIndex + 1)
      processLine(line)
      newlineIndex = buffer.indexOf('\n')
    }
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue

      buffer += decoder.decode(value, { stream: true })
      consumeBuffer()
    }

    buffer += decoder.decode()
    consumeBuffer()

    // 末尾可能还有一行没有换行符，或最后一个事件没有空行结尾
    if (buffer.length > 0) {
      processLine(buffer)
      buffer = ''
    }
    if (eventType !== '' || dataLines.length > 0) {
      dispatchEvent()
    }

    return mapDone(doneData ?? {}, {
      text: fullText,
      sessionId: doneSessionId,
    })
  } finally {
    reader.releaseLock()
  }
}

/** 对话流入口：done 结构为 messages / session_id，保持原有返回类型 */
export function readStream(
  body: ReadableStream<Uint8Array>,
  handlers: StreamHandlers = {},
): Promise<StreamResult> {
  return readEventStream(body, handlers, conversationDoneMapper)
}

type StreamReader<TResult> = (
  body: ReadableStream<Uint8Array>,
  handlers: StreamHandlers<TResult>,
) => Promise<TResult>

async function postStream<TResult>(
  url: string,
  payload: unknown,
  handlers: StreamHandlers<TResult>,
  read: StreamReader<TResult>,
  signal?: AbortSignal,
): Promise<TResult> {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  })

  if (!response.ok) {
    const rawBody = await response.text()
    let detail = rawBody
    try {
      const parsed: unknown = JSON.parse(rawBody)
      if (isRecord(parsed) && 'detail' in parsed) {
        detail =
          typeof parsed.detail === 'string'
            ? parsed.detail
            : JSON.stringify(parsed.detail)
      }
    } catch {
      // 非 JSON 响应体时直接使用原文
    }
    throw new Error(
      `请求失败（HTTP ${response.status}）：${detail || '无响应内容'}`,
    )
  }

  if (!response.body) {
    throw new Error('响应不包含可读取的流')
  }

  return read(response.body, handlers)
}

export async function startConversationStream(
  params: StartConversationParams,
  handlers: StreamHandlers = {},
): Promise<StreamResult> {
  try {
    return await postStream(
      '/api/conversation/start-stream',
      {
        session_id: params.sessionId,
        form_data: params.formData,
        messages: params.messages,
      },
      handlers,
      readStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}

export async function continueConversationStream(
  params: ContinueConversationParams,
  handlers: StreamHandlers = {},
): Promise<StreamResult> {
  try {
    return await postStream(
      '/api/conversation/continue-stream',
      {
        session_id: params.sessionId,
        messages: params.messages,
      },
      handlers,
      readStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}

// ===== 文档流式（SSE）=====
// 文档接口的 done 事件为 document_type / content / session_id（没有 messages），
// 因此单独定义 DocumentStreamResult，并通过 readEventStream 的 done 映射复用同一套解析逻辑。

export type DocumentStreamHandlers = StreamHandlers<DocumentStreamResult>

const readDocumentStream: StreamReader<DocumentStreamResult> = (
  body,
  handlers,
) => readEventStream(body, handlers, documentDoneMapper)

export interface GeneratePrdParams {
  sessionId?: string
  messages?: ConversationMessage[]
  formData?: Record<string, string>
  extraContext?: string
  signal?: AbortSignal
}

export interface GenerateApiDocsParams {
  /** 必填：PRD 正文 */
  prdContent: string
  sessionId?: string
  messages?: ConversationMessage[]
  formData?: Record<string, string>
  signal?: AbortSignal
}

export interface GeneratePromptsParams {
  /** 必填：PRD 正文 */
  prdContent: string
  apiDocs?: string
  sessionId?: string
  messages?: ConversationMessage[]
  formData?: Record<string, string>
  signal?: AbortSignal
}

export interface OptimizeDocumentParams {
  /** 必填：待优化的原始文档 */
  originalDocument: string
  requirements?: string
  documentType?: string
  sessionId?: string
  signal?: AbortSignal
}

/** 生成 PRD 文档（全部字段可选） */
export async function generatePrdStream(
  params: GeneratePrdParams = {},
  handlers: DocumentStreamHandlers = {},
): Promise<DocumentStreamResult> {
  try {
    return await postStream(
      '/api/conversation/generate-prd-stream',
      {
        session_id: params.sessionId,
        messages: params.messages,
        form_data: params.formData,
        extra_context: params.extraContext,
      },
      handlers,
      readDocumentStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}

/** 根据 PRD 生成接口文档（prd_content 必填） */
export async function generateApiDocsStream(
  params: GenerateApiDocsParams,
  handlers: DocumentStreamHandlers = {},
): Promise<DocumentStreamResult> {
  try {
    return await postStream(
      '/api/conversation/generate-api-docs-stream',
      {
        prd_content: params.prdContent,
        session_id: params.sessionId,
        messages: params.messages,
        form_data: params.formData,
      },
      handlers,
      readDocumentStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}

/** 根据 PRD（可选接口文档）生成提示词（prd_content 必填） */
export async function generatePromptsStream(
  params: GeneratePromptsParams,
  handlers: DocumentStreamHandlers = {},
): Promise<DocumentStreamResult> {
  try {
    return await postStream(
      '/api/conversation/generate-prompts-stream',
      {
        prd_content: params.prdContent,
        api_docs: params.apiDocs,
        session_id: params.sessionId,
        messages: params.messages,
        form_data: params.formData,
      },
      handlers,
      readDocumentStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}

/** AI 优化文档（original_document 必填） */
export async function optimizeDocumentStream(
  params: OptimizeDocumentParams,
  handlers: DocumentStreamHandlers = {},
): Promise<DocumentStreamResult> {
  try {
    return await postStream(
      '/api/conversation/optimize-document-stream',
      {
        original_document: params.originalDocument,
        requirements: params.requirements,
        document_type: params.documentType,
        session_id: params.sessionId,
      },
      handlers,
      readDocumentStream,
      params.signal,
    )
  } catch (err) {
    const error = normalizeError(err)
    handlers.onError?.(error)
    throw error
  }
}
