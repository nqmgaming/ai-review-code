import type { EvaluateTestSuite, TestCase } from 'promptfoo'
import { breakingChangesAndErrorsTestCase } from './test-cases/breaking-changes-and-errors/index.js'
import { dependencyDeletionTestCase } from './test-cases/dependency-deletion/index.js'
import { fileDeletionTestCase } from './test-cases/file-deletion/index.js'
import { newFileTestCase } from './test-cases/new-file/index.js'
import { subtleErrorsTestCase } from './test-cases/subtle-errors/index.js'
import { type BuildPromptParameters, buildPrompt } from '../src/prompt/index.js'

const prompts: EvaluateTestSuite['prompts'] = [
  ({ vars }: { vars: BuildPromptParameters }) => buildPrompt(vars)
]

const provider = process.env.AI_PROVIDER ?? 'openai'

const providers: EvaluateTestSuite['providers'] = [
  {
    id: `${provider}:${process.env.AI_MODEL}`
  }
]

const tests: Array<TestCase<
BuildPromptParameters
>> = [
  breakingChangesAndErrorsTestCase,
  dependencyDeletionTestCase,
  fileDeletionTestCase,
  newFileTestCase,
  subtleErrorsTestCase
]

export const promptTestSuite: EvaluateTestSuite = {
  description: 'Code review eval',
  prompts,
  providers,
  tests,
  writeLatestResults: true
}
