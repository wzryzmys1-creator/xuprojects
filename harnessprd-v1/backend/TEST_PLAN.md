# Backend API 测试方案

## 一、测试范围

### 1. 单元测试 (Unit Tests)
- **schemas.py**: Pydantic 模型验证测试
- **conversation_service.py**: 服务层业务逻辑测试
- **document_service.py**: 文档服务测试

### 2. 常量与配置测试
- **prompts.py**: Prompt 模板常量测试
- **llm_factory.py**: LLM 工厂和 API Key 验证测试
- **config.py**: 配置加载和环境变量测试

### 3. 集成测试 (Integration Tests)
- **API 路由测试**: 使用 FastAPI TestClient
- **SSE 流式响应测试**
- **服务层与路由层交互测试**

---

## 二、测试用例设计

### 2.1 Schema 测试 (test_schemas.py)

| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_question_config_valid` | 完整的问题配置 | 验证通过 |
| `test_question_config_missing_required` | 缺少必填字段 | ValidationError |
| `test_session_create_request_valid` | 有效的创建请求 | 验证通过 |
| `test_questions_response_parse` | JSON 配置数据 | 正确解析为 QuestionsResponse |

### 2.2 Prompt 常量测试 (test_prompts.py)

| 测试用例 | 验证内容 | 预期结果 |
|---------|---------|----------|
| `test_system_prompt_not_empty` | 系统提示词非空 | 验证通过 |
| `test_system_prompt_length` | 系统提示词长度合理性 | 长度 > 100 字符 |
| `test_prd_generation_prompt_placeholders` | PRD 生成提示词占位符 | 包含 {product_name}, {product_type}, {target_users} 等 |
| `test_api_docs_generation_prompt_placeholders` | API 文档提示词占位符 | 包含 {api_name}, {api_version}, {parameters} 等 |
| `test_prompts_generation_prompt_placeholders` | 提示词套件提示词占位符 | 包含 {project_name}, {tech_stack}, {prd_document} 等 |
| `test_optimize_document_prompt_placeholders` | 文档优化提示词占位符 | 包含 {original_document}, {requirements} |
| `test_all_prompts_are_strings` | 所有提示词都是字符串类型 | 验证通过 |
| `test_prompt_placeholders_are_unique` | 占位符命名无重复冲突 | 无重复占位符 |
| `test_prompt_contains_markdown_instruction` | 提示词包含 Markdown 输出要求 | 包含 "Markdown" 关键词 |

### 2.3 LLM 工厂测试 (test_llm_factory.py)

#### 2.3.1 API Key 验证测试

| 测试用例 | 环境配置 | 预期结果 |
|---------|---------|----------|
| `test_get_llm_anthropic_no_api_key` | `anthropic_api_key=""` | ValueError: "ANTHROPIC_API_KEY 未配置" |
| `test_get_llm_openai_no_api_key` | `openai_api_key=""` + provider="openai" | ValueError: "OPENAI_API_KEY 未配置" |
| `test_get_llm_unsupported_provider` | provider="google" | ValueError: "不支持的 LLM provider: google" |

#### 2.3.2 LLM 实例创建测试

| 测试用例 | 环境配置 | 预期结果 |
|---------|---------|----------|
| `test_get_llm_anthropic_success` | `anthropic_api_key="sk-xxx"` + provider="anthropic" | 返回 ChatAnthropic 实例 |
| `test_get_llm_openai_success` | `openai_api_key="sk-xxx"` + provider="openai" | 返回 ChatOpenAI 实例 |
| `test_get_llm_anthropic_model_name` | 有效配置 | 使用配置的 model 名称 |
| `test_get_llm_openai_model_name` | 有效配置 | 使用配置的 model 名称 |
| `test_get_llm_temperature` | 有效配置 | temperature=0.7 |
| `test_get_llm_max_tokens` | 有效配置 | max_tokens=4096 (Anthropic) |

#### 2.3.3 配置集成测试

| 测试用例 | 环境配置 | 预期结果 |
|---------|---------|----------|
| `test_default_provider_is_anthropic` | 默认配置 | provider = "anthropic" |
| `test_default_model_is_set` | 默认配置 | model 名称非空 |

---

### 2.4 Conversation 路由测试 (test_conversation_api.py)

#### GET /api/conversation/questions
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_get_questions_success` | 无 | 200, 返回所有三类问题配置 |
| `test_get_questions_structure` | 无 | 包含 base_questions, advanced_questions, legal_questions |

#### POST /api/conversation/sessions
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_create_session_with_user_id` | `{"user_id": "test_user"}` | 201, 返回 session_id, status="active" |
| `test_create_session_without_user_id` | `{}` | 201, user_id=null |
| `test_create_session_with_metadata` | `{"metadata": {"source": "web"}}` | 201, metadata 正确保存 |

#### GET /api/conversation/sessions
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_list_sessions_default` | 无参数 | 200, 返回 sessions 列表 |
| `test_list_sessions_with_pagination` | `?limit=10&offset=0` | 200, 返回分页结果 |
| `test_list_sessions_with_user_filter` | `?user_id=test_user` | 200, 仅返回该用户的会话 |

#### GET /api/conversation/sessions/{session_id}
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_get_session_exists` | 存在的 session_id | 200, 返回会话详情 |
| `test_get_session_not_found` | 不存在的 session_id | 404, error="Session not found" |

#### DELETE /api/conversation/sessions/{session_id}
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_delete_session_success` | 存在的 session_id | 200, message="Session deleted successfully" |
| `test_delete_session_not_found` | 不存在的 session_id | 404 |

#### POST /api/conversation/messages
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_send_message_valid` | `{"session_id": "xxx", "content": "hello"}` | 200, 返回消息详情 |
| `test_send_message_empty_content` | `{"session_id": "xxx", "content": ""}` | 422, 验证错误 |

#### GET /api/conversation/sessions/{session_id}/messages
| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_get_messages_success` | 存在的 session_id | 200, 返回消息列表 |

### 2.5 Config 路由测试 (test_config_api.py)

| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_get_settings` | 无 | 200, 返回脱敏后的配置 |

### 2.6 SSE 流式测试 (test_sse.py)

| 测试用例 | 输入 | 预期输出 |
|---------|------|----------|
| `test_chat_sse_response_format` | POST /chat | Content-Type: text/event-stream |
| `test_chat_sse_event_structure` | 有效请求 | 包含 event 和 data 字段 |

---

## 三、测试环境准备

### 3.1 测试依赖
```
pytest
pytest-asyncio
httpx
pytest-mock
```

### 3.2 测试数据
- 使用 `questions_config.json` 作为测试数据源
- 模拟 session_id 和 message_id (UUID 格式)
- 使用 `unittest.mock.patch` 模拟环境变量

---

## 四、执行计划

### 阶段 1: 基础测试 - 常量与配置 (1天)
1. 创建测试目录和基础文件结构
2. 编写 prompts.py 常量测试
3. 编写 llm_factory.py API Key 验证测试
4. 编写 config.py 配置测试

### 阶段 2: Schema 测试 (1天)
1. 编写 Schema 单元测试
2. 验证 Pydantic 模型验证逻辑

### 阶段 3: 路由集成测试 (1-2天)
1. 使用 TestClient 测试各 API 端点
2. 验证请求/响应模型解析
3. 测试错误处理

### 阶段 4: 高级测试 (1天)
1. SSE 流式响应测试
2. 性能/并发测试
3. 测试覆盖率达到 80%+

---

## 五、验收标准

### 常量与配置测试
- [ ] Prompt 模板包含所有必要的占位符
- [ ] 占位符命名一致无冲突
- [ ] API Key 缺失时抛出正确的 ValueError
- [ ] 不支持的 provider 抛出正确的错误信息
- [ ] 成功的 LLM 实例创建使用正确的参数

### API 路由测试
- [ ] 所有路由端点返回正确的状态码
- [ ] 请求参数解析正确传递给服务层
- [ ] 响应模型符合 Schema 定义
- [ ] 错误情况返回正确的错误信息
- [ ] SSE 流式响应格式正确

### 整体验收
- [ ] 测试覆盖率 ≥ 70%
- [ ] 所有测试用例通过
- [ ] 测试代码符合项目规范