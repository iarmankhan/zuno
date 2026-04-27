import { describe, expect, it } from 'vitest';
import {
  createAnthropicModel,
  createAnthropicVertexModel,
  createGeminiVertexModel,
  createOpenAIModel,
} from './model-factories.js';

// These tests verify each factory returns a working LanguageModelV1
// shape — `specificationVersion: 'v1'`, callable doStream/doGenerate. They
// do not hit real APIs (no credentials, no network); smoke tests against
// real providers are gated by `RUN_REAL_PROVIDER=1` and live in the e2e
// suite.
describe('provider factories', () => {
  it('createAnthropicModel returns a v1 LanguageModel', () => {
    const model = createAnthropicModel({
      modelId: 'claude-sonnet-4-5-20250929',
      apiKey: 'sk-ant-test',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
    expect(typeof model.doGenerate).toBe('function');
  });

  it('createAnthropicVertexModel returns a v1 LanguageModel', () => {
    const model = createAnthropicVertexModel({
      modelId: 'claude-sonnet-4-5@20250929',
      project: 'test-project',
      location: 'us-east5',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
    expect(typeof model.doGenerate).toBe('function');
  });

  it('createGeminiVertexModel returns a v1 LanguageModel', () => {
    const model = createGeminiVertexModel({
      modelId: 'gemini-2.0-flash-001',
      project: 'test-project',
      location: 'us-central1',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
  });

  it('createOpenAIModel returns a v1 LanguageModel', () => {
    const model = createOpenAIModel({
      modelId: 'gpt-4o',
      apiKey: 'sk-test',
    });
    expect(model.specificationVersion).toBe('v1');
    expect(typeof model.doStream).toBe('function');
  });

  it('createOpenAIModel accepts baseUrl + organization for Azure / proxies', () => {
    const model = createOpenAIModel({
      modelId: 'gpt-4o',
      apiKey: 'sk-test',
      baseUrl: 'https://my-azure.openai.azure.com/v1',
      organization: 'org-x',
    });
    expect(model.specificationVersion).toBe('v1');
  });
});
