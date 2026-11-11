import { useState } from 'react'
import type { FormEvent } from 'react'
import type { QuestionConfig, QuestionsConfig } from '../types'

interface FormStepProps {
  questions: QuestionsConfig
  formData: Record<string, string>
  onChange: (name: string, value: string) => void
  onSubmit: () => void
}

export function FormStep({
  questions,
  formData,
  onChange,
  onSubmit,
}: FormStepProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})

  const handleChange = (name: string, value: string) => {
    onChange(name, value)
    setErrors((prev) => {
      if (!prev[name]) return prev
      const next = { ...prev }
      delete next[name]
      return next
    })
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()

    const nextErrors: Record<string, string> = {}
    for (const question of [
      ...questions.base_questions,
      ...questions.advanced_questions,
    ]) {
      if (question.required && !(formData[question.name] ?? '').trim()) {
        nextErrors[question.name] = `请填写${question.label}`
      }
    }

    setErrors(nextErrors)

    if (Object.keys(nextErrors).length > 0) {
      // 必填项在收起的“高级选项”里时自动展开，保证错误提示可见
      if (
        questions.advanced_questions.some(
          (question) => nextErrors[question.name],
        )
      ) {
        setAdvancedOpen(true)
      }
      return
    }

    onSubmit()
  }

  const renderField = (question: QuestionConfig) => {
    const value = formData[question.name] ?? ''
    const options = (question.options ?? []).filter((option) => option.trim())
    const hasError = Boolean(errors[question.name])
    const inputClass = `mt-1 w-full rounded-md border px-3 py-2 text-sm text-gray-800 outline-none focus:ring-2 focus:ring-primary-200 ${
      hasError
        ? 'border-red-400 focus:border-red-400'
        : 'border-gray-300 focus:border-primary-500'
    }`

    let control = (
      <input
        id={question.name}
        type="text"
        value={value}
        onChange={(event) => handleChange(question.name, event.target.value)}
        className={inputClass}
      />
    )

    if (question.type === 'textarea') {
      control = (
        <textarea
          id={question.name}
          rows={4}
          value={value}
          onChange={(event) => handleChange(question.name, event.target.value)}
          className={inputClass}
        />
      )
    } else if (question.type === 'select' && options.length > 0) {
      control = (
        <select
          id={question.name}
          value={value}
          onChange={(event) => handleChange(question.name, event.target.value)}
          className={inputClass}
        >
          <option value="">请选择</option>
          {options.map((option, index) => (
            <option key={`${option}-${index}`} value={option}>
              {option}
            </option>
          ))}
        </select>
      )
    } else if (question.type === 'radio' && options.length > 0) {
      control = (
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
          {options.map((option, index) => (
            <label
              key={`${option}-${index}`}
              className="flex items-center gap-2 text-sm text-gray-700"
            >
              <input
                type="radio"
                name={question.name}
                value={option}
                checked={value === option}
                onChange={(event) =>
                  handleChange(question.name, event.target.value)
                }
                className="accent-primary-500"
              />
              {option}
            </label>
          ))}
        </div>
      )
    }

    return (
      <div key={question.name}>
        <label
          htmlFor={question.name}
          className="block text-sm font-medium text-gray-800"
        >
          {question.label}
          {question.required && (
            <span className="ml-0.5 text-red-500" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {control}
        {hasError && (
          <p className="mt-1 text-xs text-red-600">{errors[question.name]}</p>
        )}
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-5">
      {questions.base_questions.map(renderField)}

      {questions.advanced_questions.length > 0 && (
        <div className="border-t border-gray-200 pt-5">
          <button
            type="button"
            onClick={() => setAdvancedOpen((open) => !open)}
            aria-expanded={advancedOpen}
            className="flex items-center gap-2 text-sm font-medium text-primary-600 hover:text-primary-700"
          >
            <span aria-hidden="true">{advancedOpen ? '−' : '+'}</span>
            {advancedOpen ? '收起高级选项' : '展开高级选项'}
          </button>

          {advancedOpen && (
            <div className="mt-4 space-y-5">
              {questions.advanced_questions.map(renderField)}
            </div>
          )}
        </div>
      )}

      <button
        type="submit"
        className="w-full rounded-md bg-primary-600 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-primary-700 focus:outline-none focus:ring-2 focus:ring-primary-300"
      >
        提交
      </button>
    </form>
  )
}
