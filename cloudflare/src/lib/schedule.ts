import { CronExpressionParser } from 'cron-parser'
import { HTTPException } from 'hono/http-exception'
import type { JsonRecord } from './types'

export interface ScheduleInput {
  scheduleType: string
  cronExpression?: string | null
  timezone?: string | null
  scheduleConfig?: JsonRecord
}

export function calculateNextExecution(input: ScheduleInput, from = new Date()): string {
  const timezone = input.timezone || 'Asia/Ho_Chi_Minh'
  const config = input.scheduleConfig || {}
  const hour = Number(config.hour ?? 9)
  const minute = Number(config.minute ?? 0)
  let expression: string

  if (input.scheduleType === 'CRON') {
    if (!input.cronExpression) throw new HTTPException(400, { message: 'cronExpression is required' })
    expression = input.cronExpression
  } else {
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
      throw new HTTPException(400, { message: 'Invalid schedule time' })
    }

    if (input.scheduleType === 'DAILY') {
      expression = `${minute} ${hour} * * *`
    } else if (input.scheduleType === 'WEEKLY') {
      const weekday = Number(config.weekday ?? 1)
      if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
        throw new HTTPException(400, { message: 'weekday must be between 0 and 6' })
      }
      expression = `${minute} ${hour} * * ${weekday}`
    } else if (input.scheduleType === 'MONTHLY') {
      const day = Number(config.day ?? 1)
      if (!Number.isInteger(day) || day < 1 || day > 31) {
        throw new HTTPException(400, { message: 'day must be between 1 and 31' })
      }
      expression = `${minute} ${hour} ${day} * *`
    } else {
      throw new HTTPException(400, { message: 'Unsupported schedule type' })
    }
  }

  try {
    return CronExpressionParser.parse(expression, { currentDate: from, tz: timezone }).next().toDate().toISOString()
  } catch {
    throw new HTTPException(400, { message: 'Invalid cron expression or timezone' })
  }
}
