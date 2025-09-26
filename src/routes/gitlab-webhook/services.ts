import OpenAI from 'openai'
import type { RepositoryCompareSchema } from '@gitbeaker/rest'
import type { ChatCompletion, ChatModel } from 'openai/resources/index.mjs'
import type { ChatCompletionMessageParam } from 'openai/resources/index.js'
import { type AIProvider } from '../../config/index.js'
import { type GitLabFetchHeaders, AIProviderError, GitLabError, type CommentPayload } from './types.js'
import { AI_MODEL_TEMPERATURE } from '../../prompt/index.js'

type GitLabFetchFunction<URLParams extends Record<string, any> = {}, Result = GitLabError> = (fetchParams: {
  gitLabBaseUrl: URL
  headers: GitLabFetchHeaders
} & URLParams, ...rest: any[]) => Promise<Result>

interface FetchBranchParams {
  gitLabBaseUrl: URL
  targetBranch: string
  sourceBranch: string
}
type FetchBranchResult = RepositoryCompareSchema | GitLabError
export const fetchBranchDiff: GitLabFetchFunction<FetchBranchParams, FetchBranchResult> = async ({
  gitLabBaseUrl,
  headers,
  targetBranch,
  sourceBranch
}) => {
  const compareUrl = new URL(`${gitLabBaseUrl}/repository/compare`)
  compareUrl.searchParams.append('from', targetBranch)
  compareUrl.searchParams.append('to', sourceBranch)
  compareUrl.searchParams.append('unidiff', String(true))

  let branchDiff: Response | Error
  try {
    branchDiff = (
      await fetch(compareUrl, { headers: {...headers} })
    )
  } catch (error: any) {
    branchDiff = error
  }
  if (branchDiff instanceof Error || !branchDiff.ok) {
    return new GitLabError({
      name: 'MISSING_DIFF',
      message: 'Failed to fetch branch diff'
    })
  }

  return await (branchDiff.json()) as RepositoryCompareSchema
}

interface FetchPreEditFilesParams {
  changesOldPaths: string[]
}
export interface OldFileVersion { fileName: string, fileContent: string }
type FetchPreEditFilesResult = OldFileVersion[] | GitLabError
export const fetchPreEditFiles: GitLabFetchFunction<FetchPreEditFilesParams, FetchPreEditFilesResult> = async ({
  gitLabBaseUrl,
  headers,
  changesOldPaths
}) => {
  const oldFilesRequestUrls = changesOldPaths.map(path =>
    new URL(`${gitLabBaseUrl}/repository/files/${encodeURIComponent(path)}/raw`)
  )
  let oldFiles: Array<PromiseSettledResult<string>> | Error
  try {
    oldFiles = await Promise.allSettled(
      oldFilesRequestUrls.map(async (url) => {
        const file = await (
          await fetch(url, { headers: {...headers} })
        ).text()
        return file
      })
    )
  } catch (error: any) {
    oldFiles = error
  }

  // We throw no error if no file is found because the file might have been created anew
  if (oldFiles instanceof Error) {
    return new GitLabError({
      name: 'MISSING_OLD_FILES',
      message: 'Failed to fetch old files'
    })
  }

  return oldFiles.reduce<OldFileVersion[]>((acc, file, index) => {
    if (file.status === 'fulfilled') {
      acc.push({
        fileName: changesOldPaths[index]!,
        fileContent: file.value
      })
    }
    return acc
  }, [])
}

export interface OllamaChatCompletion {
  model: string
  message?: {
    role?: string
    content?: string
  }
  response?: string
  done?: boolean
  error?: string
  [key: string]: unknown
}

export type AICompletionResponse = ChatCompletion | OllamaChatCompletion

type GenerateAICompletionParams =
  | {
    provider: 'openai'
    apiKey: string | undefined
    model: string
    messages: ChatCompletionMessageParam[]
  }
  | {
    provider: 'ollama'
    baseUrl: string | undefined
    model: string
    messages: ChatCompletionMessageParam[]
  }

const toPlainMessageContent = (content: ChatCompletionMessageParam['content']): string => {
  if (typeof content === 'string') {
    return content
  }
  if (content == null) {
    return ''
  }
  return content.map(part => {
    if (typeof part === 'string') {
      return part
    }
    if ('text' in part && part.text != null) {
      return part.text
    }
    return ''
  }).join('')
}

const mapMessagesForOllama = (messages: ChatCompletionMessageParam[]): Array<{ role: ChatCompletionMessageParam['role'], content: string }> =>
  messages.map(({ role, content }) => ({
    role,
    content: toPlainMessageContent(content)
  }))

export async function generateAICompletion (params: GenerateAICompletionParams): Promise<AICompletionResponse | AIProviderError> {
  switch (params.provider) {
    case 'openai': {
      if (params.apiKey == null || params.apiKey === '') {
        return new AIProviderError({
          name: 'INVALID_AI_CONFIGURATION',
          message: 'OpenAI API key is missing'
        })
      }

      let completion: ChatCompletion | Error

      try {
        const openaiInstance = new OpenAI({
          apiKey: params.apiKey
        })
        completion = await openaiInstance.chat.completions.create({
          model: params.model as ChatModel,
          temperature: AI_MODEL_TEMPERATURE,
          stream: false,
          messages: params.messages
        })
      } catch (error: any) {
        completion = error
      }

      if (completion instanceof Error) {
        return new AIProviderError({
          name: 'MISSING_AI_COMPLETION',
          message: `Failed to generate AI completion: ${completion.message ?? 'Unknown error'}`,
          cause: completion
        })
      }

      return completion
    }
    case 'ollama': {
      const baseUrl = params.baseUrl ?? 'http://127.0.0.1:11434'
      let response: Response | Error
      const endpoint = new URL('/api/chat', baseUrl)
      const body = JSON.stringify({
        model: params.model,
        stream: false,
        options: {
          temperature: AI_MODEL_TEMPERATURE
        },
        messages: mapMessagesForOllama(params.messages)
      })

      try {
        response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json'
          },
          body
        })
      } catch (error: any) {
        response = error
      }

      if (response instanceof Error || !response.ok) {
        const errorMessage = response instanceof Error
          ? response.message
          : `Status ${response.status}`
        return new AIProviderError({
          name: 'MISSING_AI_COMPLETION',
          message: `Failed to generate AI completion: ${errorMessage}`,
          cause: response
        })
      }

      let payload: OllamaChatCompletion
      try {
        payload = await response.json() as OllamaChatCompletion
      } catch (error: any) {
        return new AIProviderError({
          name: 'MISSING_AI_COMPLETION',
          message: `Failed to parse AI completion response: ${error instanceof Error ? error.message : 'Unknown error'}`,
          cause: error
        })
      }

      if (payload.error != null && payload.error !== '') {
        return new AIProviderError({
          name: 'MISSING_AI_COMPLETION',
          message: payload.error,
          cause: payload
        })
      }

      return payload
    }
    default:
      return new AIProviderError({
        name: 'UNSUPPORTED_AI_PROVIDER',
        message: `Provider ${(params as { provider: AIProvider }).provider} is not supported`
      })
  }
}

interface PostAICommentParams {
  mergeRequestIid: string | number
}
type PostAICommentResult = void | GitLabError
export const postAIComment: GitLabFetchFunction<PostAICommentParams, PostAICommentResult> = async ({
  gitLabBaseUrl,
  headers,
  mergeRequestIid
}, commentPayload: CommentPayload): Promise<void | GitLabError> => {
  const commentUrl = new URL(`${gitLabBaseUrl}/merge_requests/${mergeRequestIid}/notes`)
  let aiComment: Response | Error
  try {
    aiComment = await fetch(commentUrl, {
      method: 'POST',
      headers: {
        ...headers,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(commentPayload)
    })
  } catch (error: any) {
    aiComment = error
  }
  if (aiComment instanceof Error || !aiComment.ok) {
    return new GitLabError({
      name: 'FAILED_TO_POST_COMMENT',
      message: 'Failed to post AI comment'
    })
  }
}
