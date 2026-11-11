/**
 * AI 需求收集工具 - 状态机类型定义
 * 基于 state-machine.json v2.0 生成
 * 最后更新: 2025-01-20
 */

// ============================================================
// 状态枚举
// ============================================================

/** 所有可能的状态 */
export enum ProcessState {
  // 表单阶段
  FORM = 'FORM',

  // AI 对话阶段（5 个子阶段）
  CONVERSATION_STAGE_1 = 'CONVERSATION_STAGE_1',
  CONVERSATION_STAGE_2 = 'CONVERSATION_STAGE_2',
  CONVERSATION_STAGE_3 = 'CONVERSATION_STAGE_3',
  CONVERSATION_STAGE_4 = 'CONVERSATION_STAGE_4',
  CONVERSATION_STAGE_5 = 'CONVERSATION_STAGE_5',

  // 生成阶段
  PRD_GENERATING = 'PRD_GENERATING',
  API_GENERATING = 'API_GENERATING',
  PROMPT_GENERATING = 'PROMPT_GENERATING',

  // 审核阶段
  PRD_REVIEW = 'PRD_REVIEW',
  API_REVIEW = 'API_REVIEW',
  PROMPT_REVIEW = 'PROMPT_REVIEW',

  // 终态
  COMPLETED = 'COMPLETED',
  ARCHIVED = 'ARCHIVED',

  // 特殊状态
  CANCELLING = 'CANCELLING',
  SYSTEM_ERROR = 'SYSTEM_ERROR',
  TIMEOUT_PENDING = 'TIMEOUT_PENDING',
}

/** AI 对话子阶段 */
export type ConversationStage =
  | ProcessState.CONVERSATION_STAGE_1
  | ProcessState.CONVERSATION_STAGE_2
  | ProcessState.CONVERSATION_STAGE_3
  | ProcessState.CONVERSATION_STAGE_4
  | ProcessState.CONVERSATION_STAGE_5;

/** 生成阶段 */
export type GeneratingState =
  | ProcessState.PRD_GENERATING
  | ProcessState.API_GENERATING
  | ProcessState.PROMPT_GENERATING;

/** 审核阶段 */
export type ReviewState =
  | ProcessState.PRD_REVIEW
  | ProcessState.API_REVIEW
  | ProcessState.PROMPT_REVIEW;

// ============================================================
// 用户操作类型
// ============================================================

/** 表单阶段用户操作 */
export type FormUserAction = 'fill_field' | 'save_draft' | 'submit';

/** AI 对话阶段用户操作 */
export type ConversationUserAction =
  | 'reply'
  | 'skip_stage'
  | 'share_scenario'
  | 'give_feedback'
  | 'define_boundary'
  | 'choose_plan'
  | 'express_concern'
  | 'review_plan'
  | 'adjust_step'
  | 'request_resource'
  | 'review_summary'
  | 'add_feedback'
  | 'confirm_done';

/** 生成阶段用户操作 */
export type GeneratingUserAction = 'view_progress' | 'cancel';

/** 审核阶段用户操作 */
export type ReviewUserAction =
  | 'view_content'
  | 'add_comment'
  | 'mark_section_approved'
  | 'approve'
  | 'request_revision'
  | 'regenerate';

/** 完成阶段用户操作 */
export type CompletedUserAction =
  | 'view_prd'
  | 'view_api'
  | 'view_prompt'
  | 'export_all'
  | 'copy_prompt'
  | 'start_new';

/** 归档阶段用户操作 */
export type ArchivedUserAction = 'view_summary' | 'restart';

/** 异常状态用户操作 */
export type ErrorUserAction = 'view_error' | 'retry' | 'contact_support' | 'restore_previous';

// ============================================================
// 数据类型定义
// ============================================================

/** 问卷表单数据（来自 questions_config.json） */
export interface FormData {
  // 基础问题
  name: string;
  email: string;
  phone?: string;
  age_group: string;
  gender?: string;
  occupation: string[];
  company_name?: string;
  industry: string;
  experience_level: string;
  usage_purpose: string[];
  frequency: string;
  referral_source: string;
  feedback?: string;

  // 高级问题
  tech_stack: string;
  team_size: string;
  project_type: string;
  pain_points?: string[];
  feature_priority: string[];

  // 法律问题
  agree_terms: string[];
}

/** 对话消息 */
export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  attachments?: { name: string; type: string; url: string }[];
}

/** 对话上下文摘要 */
export interface ContextSummary {
  core_needs: string[];
  pain_points: string[];
  excluded_items: string[];
  chosen_plan?: string;
  action_plan?: string[];
  boundary_confirmed: boolean;
}

/** PRD 内容 */
export interface PRDContent {
  version: string;
  title: string;
  overview: string;
  user_stories: UserStory[];
  functional_requirements: FunctionalRequirement[];
  non_functional_requirements: string[];
  user_flows: UserFlow[];
  data_models: DataModel[];
  created_at: string;
}

export interface UserStory {
  id: string;
  as_a: string;
  i_want: string;
  so_that: string;
  priority: 'must' | 'should' | 'could' | 'wont';
}

export interface FunctionalRequirement {
  id: string;
  description: string;
  acceptance_criteria: string[];
  priority: 'must' | 'should' | 'could' | 'wont';
}

export interface UserFlow {
  id: string;
  name: string;
  steps: { step: number; action: string; actor: string }[];
}

export interface DataModel {
  name: string;
  fields: { name: string; type: string; required: boolean; description: string }[];
}

/** API 文档内容 */
export interface APIDoc {
  version: string;
  openapi_version: string;
  info: { title: string; version: string; description: string };
  endpoints: Endpoint[];
  schemas: Record<string, Schema>;
  authentication: AuthConfig;
}

export interface Endpoint {
  id: string;
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH';
  summary: string;
  request_body?: { content_type: string; schema: string };
  responses: { code: number; description: string }[];
}

export interface Schema {
  type: string;
  properties: Record<string, { type: string; description?: string }>;
  required?: string[];
}

export interface AuthConfig {
  type: 'none' | 'api_key' | 'bearer' | 'basic';
  location?: 'header' | 'query';
  description?: string;
}

/** 提示词套件 */
export interface PromptSuite {
  version: string;
  system_prompts: SystemPrompt[];
  user_prompts: UserPrompt[];
  examples: Example[];
  constraints: string[];
}

export interface SystemPrompt {
  id: string;
  name: string;
  content: string;
  role: string;
}

export interface UserPrompt {
  id: string;
  name: string;
  template: string;
  variables: string[];
}

export interface Example {
  id: string;
  input: string;
  output: string;
  note?: string;
}

/** 审核意见 */
export interface ReviewComment {
  id: string;
  section: string;
  comment: string;
  created_at: string;
  resolved: boolean;
}

/** 审核状态 */
export type ReviewStatus = 'pending' | 'approved' | 'needs_revision' | 'regenerate';

/** 状态变更历史记录 */
export interface StateHistoryEntry {
  from_state: ProcessState;
  to_state: ProcessState;
  action: string;
  triggered_by: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

/** 重试计数 */
export interface RetryCount {
  prd: number;
  api: number;
  prompt: number;
}

/** 归档原因 */
export type ArchiveReason = 'user_abandon' | 'timeout' | 'admin_archive';

/** 错误上下文（用于 SYSTEM_ERROR 状态） */
export interface ErrorContext {
  error_code: string;
  error_message: string;
  failed_operation: string;
  timestamp: string;
  stack_trace?: string;
  recovery_options: ProcessState[];
}

// ============================================================
// 持久化数据类型
// ============================================================

/** localStorage 存储版本号 */
export const CURRENT_PERSISTENCE_VERSION = 2;

/** localStorage 键名 */
export const STORAGE_KEYS = {
  PROCESS: 'aiq_process',
  FORM_DATA: 'aiq_form_data',
  CONVERSATION: 'aiq_conversation',
  PRD: 'aiq_prd',
  API: 'aiq_api',
  PROMPT: 'aiq_prompt',
  UI_STATE: 'aiq_ui_state',
  ACTIVE_INPUT: 'aiq_active_input',
} as const;

/** 核心流程状态（localStorage: aiq_process） */
export interface PersistedProcess {
  version: number;
  process_id: string;
  current_state: ProcessState;
  created_at: string;
  updated_at: string;
  created_by: string;
  history: StateHistoryEntry[];
  retry_count: RetryCount;
  prd_completed: boolean;
  api_completed: boolean;
  prompt_completed: boolean;
  has_form_data: boolean;
  form_submitted_at?: string;
}

/** 表单数据（localStorage: aiq_form_data） */
export interface PersistedFormData {
  version: number;
  process_id: string;
  data: FormData;
  progress: number;
  is_draft: boolean;
  submitted_at?: string;
}

/** 对话数据（localStorage: aiq_conversation） */
export interface PersistedConversation {
  version: number;
  process_id: string;
  conversation_id: string;
  current_stage: ConversationStage;
  messages: Message[];
  context_summary?: ContextSummary;
  started_at?: string;
  last_message_at?: string;
  is_completed: boolean;
}

/** 生成/审核阶段数据（localStorage: aiq_prd/api/prompt） */
export interface PersistedStageData {
  version: number;
  process_id: string;
  state_key: 'prd' | 'api' | 'prompt';

  // 生成阶段
  version_number: number;
  content?: PRDContent | APIDoc | PromptSuite;
  generation_status: 'idle' | 'running' | 'completed' | 'failed';
  generation_started_at?: string;
  generation_completed_at?: string;
  generation_error?: string;
  stream_buffer?: string;

  // 审核阶段
  review_status: ReviewStatus;
  review_comments: ReviewComment[];
  reviewer?: string;
  reviewed_at?: string;

  // 引用版本
  reference_version?: number;
}

/** UI 临时状态（sessionStorage: aiq_ui_state） */
export interface PersistedUIState {
  version: number;
  process_id: string;
  scroll_position: number;
  active_tab?: string;
  active_section?: string;
  current_input_field?: string;
}

/** 输入草稿（sessionStorage: aiq_active_input） */
export interface PersistedActiveInput {
  version: number;
  process_id: string;
  field_path: string;
  value: string;
  saved_at: string;
}

// ============================================================
// 状态机配置
// ============================================================

/** 回退映射（生成中刷新时） */
export const GENERATION_ROLLBACK_MAP: Record<ProcessState, ProcessState> = {
  [ProcessState.PRD_GENERATING]: ProcessState.CONVERSATION_STAGE_5,
  [ProcessState.API_GENERATING]: ProcessState.PRD_REVIEW,
  [ProcessState.PROMPT_GENERATING]: ProcessState.API_REVIEW,
};

/** 生成阶段对应的审核状态 */
export const GENERATION_TO_REVIEW_MAP: Record<ProcessState, ReviewState> = {
  [ProcessState.PRD_GENERATING]: ProcessState.PRD_REVIEW,
  [ProcessState.API_GENERATING]: ProcessState.API_REVIEW,
  [ProcessState.PROMPT_GENERATING]: ProcessState.PROMPT_REVIEW,
};

/** 生成阶段对应的对话子阶段 */
export const GENERATION_TO_CONVERSATION_MAP: Record<ProcessState, ConversationStage> = {
  [ProcessState.PRD_GENERATING]: ProcessState.CONVERSATION_STAGE_5,
};

/** 取消操作的目标状态映射 */
export const CANCELLING_TARGET_MAP: Record<ProcessState, ProcessState> = {
  [ProcessState.PRD_GENERATING]: ProcessState.CONVERSATION_STAGE_5,
  [ProcessState.API_GENERATING]: ProcessState.PRD_REVIEW,
  [ProcessState.PROMPT_GENERATING]: ProcessState.API_REVIEW,
};

/** 超时配置 */
export const TIMEOUT_CONFIG = {
  conversation: {
    warningHours: 72,
    autoGenerateHours: 168, // 7 天
  },
  review: {
    warningDays: 7,
    reminderDays: 30,
  },
  archive: {
    inactiveDays: 90,
  },
} as const;

/** 重试配置 */
export const RETRY_CONFIG = {
  maxAttempts: 3,
} as const;

// ============================================================
// 工具函数类型
// ============================================================

/** 状态检查工具函数 */
export const StateChecks = {
  isConversationStage: (state: ProcessState): boolean => {
    return state.startsWith('CONVERSATION_STAGE_') && state !== 'CONVERSATION_STAGE_5';
  },

  isGeneratingState: (state: ProcessState): boolean => {
    return [ProcessState.PRD_GENERATING, ProcessState.API_GENERATING, ProcessState.PROMPT_GENERATING].includes(state);
  },

  isReviewState: (state: ProcessState): boolean => {
    return [ProcessState.PRD_REVIEW, ProcessState.API_REVIEW, ProcessState.PROMPT_REVIEW].includes(state);
  },

  isInProgress: (state: ProcessState): boolean => {
    return state !== ProcessState.COMPLETED && state !== ProcessState.ARCHIVED;
  },

  canRollback: (state: ProcessState): boolean => {
    return StateChecks.isGeneratingState(state);
  },

  getRollbackTarget: (state: ProcessState): ProcessState | null => {
    if (!StateChecks.canRollback(state)) return null;
    return GENERATION_ROLLBACK_MAP[state];
  },
} as const;

/** 获取友好状态名称 */
export function getStateDisplayName(state: ProcessState): string {
  const names: Record<ProcessState, string> = {
    [ProcessState.FORM]: '填写表单',
    [ProcessState.CONVERSATION_STAGE_1]: '破冰与确认',
    [ProcessState.CONVERSATION_STAGE_2]: '需求深挖',
    [ProcessState.CONVERSATION_STAGE_3]: '方案建议',
    [ProcessState.CONVERSATION_STAGE_4]: '行动规划',
    [ProcessState.CONVERSATION_STAGE_5]: '总结收尾',
    [ProcessState.PRD_GENERATING]: '生成 PRD',
    [ProcessState.PRD_REVIEW]: '审核 PRD',
    [ProcessState.API_GENERATING]: '生成接口文档',
    [ProcessState.API_REVIEW]: '审核接口文档',
    [ProcessState.PROMPT_GENERATING]: '生成提示词套件',
    [ProcessState.PROMPT_REVIEW]: '审核提示词套件',
    [ProcessState.COMPLETED]: '完成',
    [ProcessState.ARCHIVED]: '已归档',
    [ProcessState.CANCELLING]: '取消中',
    [ProcessState.SYSTEM_ERROR]: '系统异常',
    [ProcessState.TIMEOUT_PENDING]: '超时待处理',
  };
  return names[state] || state;
}