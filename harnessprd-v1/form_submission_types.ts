// ============================================================
// 表单提交数据类型定义
// 基于 questions_config.json 自动推导
// key = 问题 id, value = 用户填写内容
// ============================================================

// ---- 基础字段类型 ----

/** 姓名 (text) */
type NameField = string;
/** 电子邮箱 (text) */
type EmailField = string;
/** 手机号码 (text, 选填) */
type PhoneField = string | null;
/** 年龄段 (select) */
type AgeGroupField = "under_18" | "18_24" | "25_34" | "35_44" | "45_54" | "55_plus";
/** 性别 (radio) */
type GenderField = "male" | "female" | "other" | "prefer_not" | null;
/** 职业 (checkbox, 多选) */
type OccupationField = ("student" | "developer" | "designer" | "product" | "marketing" | "finance" | "education" | "healthcare" | "other")[];
/** 公司/组织名称 (text, 选填) */
type CompanyNameField = string | null;
/** 行业领域 (select) */
type IndustryField = "internet" | "finance" | "education" | "healthcare" | "manufacturing" | "retail" | "media" | "real_estate" | "government" | "other";
/** 经验水平 (radio) */
type ExperienceLevelField = "beginner" | "intermediate" | "advanced" | "expert";
/** 使用目的 (checkbox, 多选) */
type UsagePurposeField = ("work" | "study" | "personal" | "research" | "entertainment")[];
/** 使用频率 (radio) */
type FrequencyField = "daily" | "weekly" | "monthly" | "rarely";
/** 注册渠道来源 (radio) */
type ReferralSourceField = "search_engine" | "social_media" | "friend_referral" | "advertisement" | "tech_community" | "workplace" | "other";
/** 建议反馈 (textarea, 选填) */
type FeedbackField = string | null;

// ---- 高级字段类型 ----

/** 技术栈偏好 (select) */
type TechStackField = "frontend" | "backend" | "fullstack" | "mobile" | "devops" | "data";
/** 团队规模 (select) */
type TeamSizeField = "1" | "2_5" | "6_20" | "21_100" | "100_plus";
/** 项目类型 (radio) */
type ProjectTypeField = "web_app" | "mobile_app" | "api_service" | "open_source" | "internal_tool";
/** 主要痛点 (checkbox, 多选, 选填) */
type PainPointsField = ("efficiency" | "code_quality" | "collaboration" | "deployment" | "performance" | "testing")[] | null;
/** 功能优先级 (checkbox, 多选) */
type FeaturePriorityField = ("better_docs" | "more_templates" | "ai_features" | "integration" | "performance_tools")[];

// ---- 法律字段 ----

/** 用户协议同意 (checkbox, 单选项 — 选中即为同意) */
type AgreeTermsField = ["agree_terms"] | [];

// ============================================================
// 分组结构
// ============================================================

/** 基础信息部分提交数据 */
export interface BaseQuestionsSubmission {
  name: NameField;
  email: EmailField;
  phone: PhoneField;
  age_group: AgeGroupField;
  gender: GenderField;
  occupation: OccupationField;
  company_name: CompanyNameField;
  industry: IndustryField;
  experience_level: ExperienceLevelField;
  usage_purpose: UsagePurposeField;
  frequency: FrequencyField;
  referral_source: ReferralSourceField;
  feedback: FeedbackField;
}

/** 高级信息部分提交数据 */
export interface AdvancedQuestionsSubmission {
  tech_stack: TechStackField;
  team_size: TeamSizeField;
  project_type: ProjectTypeField;
  pain_points: PainPointsField;
  feature_priority: FeaturePriorityField;
}

/** 法律部分提交数据 */
export interface LegalQuestionsSubmission {
  agree_terms: AgreeTermsField;
}

// ============================================================
// 最终提交数据结构
// ============================================================

/** 完整表单提交数据结构 */
export interface FormSubmission {
  /** 基础信息 */
  name: string;
  email: string;
  phone: string | null;
  age_group: string;
  gender: string | null;
  occupation: string[];
  company_name: string | null;
  industry: string;
  experience_level: string;
  usage_purpose: string[];
  frequency: string;
  referral_source: string;
  feedback: string | null;

  /** 高级信息 */
  tech_stack: string;
  team_size: string;
  project_type: string;
  pain_points: string[] | null;
  feature_priority: string[];

  /** 法律信息 */
  agree_terms: string[];
}

// ============================================================
// 通用类型工具
// ============================================================

/**
 * 动态提交数据类型（宽松版）
 * 适用于灵活场景，key 为 question id，value 由字段类型决定
 *
 * 映射规则：
 *   text/textarea → string
 *   radio/select  → string
 *   checkbox(多选) → string[]
 *   checkbox(单选) → string[]
 */
export interface DynamicFormSubmission {
  [questionId: string]: string | string[] | null;
}

/**
 * 空值检测辅助类型
 * - text/radio/select/textarea: null 或 空字符串 视为未填写
 * - checkbox(多选): null 或 [] 视为未填写
 * - checkbox(单选/协议): null 或 [] 视为未勾选
 */

// ============================================================
// 后端响应类型
// ============================================================

/** 后端保存成功后的响应 */
export interface SubmissionResponse {
  success: boolean;
  message: string;
  submission_id?: string;
  created_at?: string; // ISO 8601
}

/** 校验错误详情 */
export interface ValidationError {
  field: string;       // question id
  message: string;     // 错误描述
  code?: string;       // 错误码, e.g. "required", "format", "max_length"
}
