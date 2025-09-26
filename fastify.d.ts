import { type AIProvider } from './src/config/index.js'

declare module 'fastify' {
  interface FastifyInstance {
    env: {
      AI_PROVIDER: AIProvider
      OPENAI_API_KEY: string | undefined
      OLLAMA_API_URL: string | undefined
      GITLAB_TOKEN: string
      GITLAB_URL: string
      EXPECTED_GITLAB_TOKEN: string
      AI_MODEL: string
    }
  }
}
