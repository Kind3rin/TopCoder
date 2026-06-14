import {
  createOllama,
  type OllamaChatSettings,
  type OllamaProvider,
  type Options,
} from 'ai-sdk-ollama';

const ollamaProvider = createOllama({
  baseURL: process.env.OLLAMA_HOST || 'http://localhost:11434',
});

/**
 * The model context window. Single source of truth: MAX_CONTEXT_SIZE drives both
 * the model `num_ctx` and the guardrail tool-result budget, so the two never
 * disagree. Defaults to the qwen3:4b-instruct value the challenge targets.
 */
const NUM_CTX = process.env.MAX_CONTEXT_SIZE
  ? parseInt(process.env.MAX_CONTEXT_SIZE, 10)
  : 43960;

export const OLLAMA_REVIEW_DEFAULT_OPTIONS: Partial<Options> = {
  // Result Consistency guardrail (Major #4): greedy decoding + a fixed seed make
  // the model deterministic, so the same requirement + same codebase yields the
  // same coverage score across repeated runs. Override SEED via env if needed.
  temperature: 0,
  top_k: 1,
  top_p: 1,
  seed: process.env.LLM_SEED ? parseInt(process.env.LLM_SEED, 10) : 42,

  // Reduce repeated phrasing across long multi-question audits.
  repeat_penalty: 1.1,
  repeat_last_n: 256,

  // Context window, coupled to the guardrail budget via MAX_CONTEXT_SIZE so the
  // model window and the tool-result budget stay in lockstep (see config.ts).
  num_ctx: NUM_CTX,
  num_predict: 2048,
  num_batch: 1024,
};

const withReviewDefaults = (settings?: OllamaChatSettings): OllamaChatSettings => ({
  ...(settings ?? {}),
  options: {
    ...OLLAMA_REVIEW_DEFAULT_OPTIONS,
    ...(settings?.options ?? {}),
  },
});

const ollamaWithDefaults = ((modelId: string, settings?: OllamaChatSettings) =>
  ollamaProvider(modelId, withReviewDefaults(settings))) as OllamaProvider;

ollamaWithDefaults.chat = (modelId, settings) =>
  ollamaProvider.chat(modelId, withReviewDefaults(settings));
ollamaWithDefaults.languageModel = (modelId, settings) =>
  ollamaProvider.languageModel(modelId, withReviewDefaults(settings));

ollamaWithDefaults.embedding = (modelId, settings) =>
  ollamaProvider.embedding(modelId, withReviewDefaults(settings));
ollamaWithDefaults.textEmbedding = (modelId, settings) =>
  ollamaProvider.textEmbedding(modelId, settings);
ollamaWithDefaults.textEmbeddingModel = (modelId, settings) =>
  ollamaProvider.textEmbeddingModel(modelId, settings);

ollamaWithDefaults.reranking = (modelId, settings) =>
  ollamaProvider.reranking(modelId, settings);
ollamaWithDefaults.rerankingModel = (modelId, settings) =>
  ollamaProvider.rerankingModel(modelId, settings);
ollamaWithDefaults.embeddingReranking = (modelId, settings) =>
  ollamaProvider.embeddingReranking(modelId, settings);

ollamaWithDefaults.tools = ollamaProvider.tools;

export const ollama = ollamaWithDefaults;
